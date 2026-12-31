import { describe, expect, it, vi } from "vitest";
import { CHANNELS, INVOKE_CHANNELS } from "../shared/ipc.ts";
import type { Project } from "@atelier/schema";
import { BOARD_NAME_SENTENCE } from "./edit-messages.ts";
import { UserFacingError } from "./projects.ts";
import { registerHandlers, type HandlerDeps, type IpcEventLike, type NavigationDetailsLike } from "./ipc-handlers.ts";
import type { AgentSelectionInput, AgentState, EditResult, ProjectChange, ProjectEditInput } from "../shared/ipc.ts";
import type { Board } from "@atelier/schema";
import type { ModelId } from "../shared/models.ts";
import type { ProjectSessions } from "./project-session.ts";
import type { ProjectWatcher } from "./project-watcher.ts";

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

const fakeProject = {
  id: "0b6a7a34-5d0a-4d0e-9c43-6a0f4c8a2b11",
  name: "Harbor",
  createdAt: "2026-12-01T10:00:00.000Z",
} as Project;
const editResult: EditResult = {
  project: fakeProject,
  warnings: [],
  history: { undo: null, redo: null },
  revision: "0123456789abcdef",
  seq: 7,
};
const okAgent: AgentState = { status: "ok", requests: [], suggestions: [], activity: [] };
const fakeBoard = { id: "screens" } as Board;
const created = { project: fakeProject, path: "/p/a-folder" };
const opened = { project: fakeProject, path: "/real/a" };
const linked = {
  id: "6f1c2b0e-2f61-4a8c-9a53-0d7c1f4b9e21",
  claudeId: "abcdefgh",
  url: "https://claude.ai/artifact/abcdefgh",
  title: null,
  addedAt: "2026-12-18T10:00:00.000Z",
};

type FakeWatcher = ProjectWatcher & {
  path: string;
  emit: (change: ProjectChange) => void;
  emitAgent: () => void;
  closed: boolean;
};

/** A webContents stand-in that records the lifecycle listeners the handlers add. */
function makeSender(state: { destroyed: boolean }, send: (channel: string, ...args: unknown[]) => void) {
  const destroyedListeners = new Set<() => void>();
  const navigateListeners = new Set<(d: NavigationDetailsLike) => void>();
  const sender: IpcEventLike["sender"] = {
    send,
    isDestroyed: () => state.destroyed,
    mainFrame: {},
    once: (_event, l) => void destroyedListeners.add(l),
    on: (_event, l) => void navigateListeners.add(l),
    removeListener: ((event: string, l: never) => {
      if (event === "destroyed") destroyedListeners.delete(l);
      else navigateListeners.delete(l);
    }) as NonNullable<IpcEventLike["sender"]["removeListener"]>,
  };
  return {
    sender,
    destroyedListeners,
    navigateListeners,
    destroy: () => {
      state.destroyed = true;
      for (const l of [...destroyedListeners]) l();
    },
    navigate: (details: NavigationDetailsLike) => {
      for (const l of [...navigateListeners]) l(details);
    },
  };
}

function setup() {
  const handlers = new Map<string, Listener>();
  const ipcMain = { handle: (channel: string, l: Listener) => void handlers.set(channel, l) };
  const send = vi.fn();
  const state = { destroyed: false, trusted: true };
  const fake = makeSender(state, send);
  const event: IpcEventLike = { sender: fake.sender, senderFrame: null };
  const watchers: FakeWatcher[] = [];
  const watchProject = vi.fn((path: string, onChange: (c: ProjectChange) => void, onAgentChange?: () => void): ProjectWatcher => {
    const w: FakeWatcher = {
      path,
      closed: false,
      emit: onChange,
      emitAgent: () => onAgentChange?.(),
      current: async () => ({ path, state: "ok", project: fakeProject }),
      close: () => {
        w.closed = true;
      },
    };
    watchers.push(w);
    return w;
  });
  const deps = {
    userDataDir: "/ud",
    isTrustedSender: vi.fn(() => state.trusted),
    getAuthStatus: vi.fn(async () => ({ state: "signed-out" as const })),
    login: vi.fn(async (onUrl: (u: string) => void) => {
      onUrl("https://example.com/login");
      return { state: "signed-out" as const };
    }),
    cancelLogin: vi.fn(),
    listRecent: vi.fn(async () => []),
    createProject: vi.fn(async () => created),
    openProject: vi.fn(async () => opened),
    pickFolder: vi.fn(async () => null),
    openExternal: vi.fn(async () => undefined),
    account: {
      status: vi.fn(async () => ({ state: "signed-out" as const })),
      signUp: vi.fn(async () => ({ state: "signed-out" as const })),
      signIn: vi.fn(async () => ({ state: "signed-out" as const })),
      signOut: vi.fn(async () => ({ state: "signed-out" as const })),
    },
    apiHealth: vi.fn(async () => ({ state: "not-configured" as const })),
    saveBrain: vi.fn(async (_path: string, _brain: unknown) => fakeProject),
    watchProject,
    editing: {
      edit: vi.fn(async (_p: string, _e: ProjectEditInput) => editResult),
      undo: vi.fn(async (_p: string) => editResult),
      redo: vi.fn(async (_p: string) => editResult),
      history: vi.fn(async (_p: string) => ({ undo: null, redo: null })),
      exclusive: vi.fn() as unknown as ProjectSessions["exclusive"],
      settled: vi.fn(async () => undefined),
    },
    agent: {
      state: vi.fn(async (_p: string) => okAgent),
      ask: vi.fn(async (_i: { projectPath: string; boardId: string; nodeId: string | null; text: string }) => okAgent),
      cancelRequest: vi.fn(async (_i: { projectPath: string; id: string }) => okAgent),
      run: vi.fn(async (_i: { projectPath: string; id: string; model?: ModelId | undefined }) => okAgent),
      preview: vi.fn(async (_i: { projectPath: string; id: string }) => ({ board: fakeBoard })),
      accept: vi.fn(async (_i: { projectPath: string; id: string }) => ({ result: editResult, agent: okAgent })),
      dismiss: vi.fn(async (_i: { projectPath: string; id: string }) => okAgent),
      revert: vi.fn(async (_i: { projectPath: string; id: string }) => ({ result: editResult, agent: okAgent })),
      reset: vi.fn(async (_p: string) => okAgent),
      setSelection: vi.fn(async (_i: AgentSelectionInput) => undefined),
      clearSelection: vi.fn(async (_p: string) => undefined),
      shutdown: vi.fn(async () => undefined),
      clearAllSelectionsSync: vi.fn(),
      settled: vi.fn(async () => undefined),
    },
    runner: {
      subscribe: vi.fn((_cb: (folder: string) => void) => () => undefined),
      stopProject: vi.fn(async (_folder: string, _reason: string) => undefined),
      stopAll: vi.fn(async (_reason: string) => undefined),
    },
    artifacts: {
      list: vi.fn(async (_p: string) => ({ state: "ok" as const, items: [] })),
      add: vi.fn(async (_p: string, _i: { url: string; title?: string | undefined }) => linked),
      remove: vi.fn(async (_p: string, _id: string) => undefined),
    },
  } satisfies HandlerDeps;
  registerHandlers(ipcMain, deps);
  const call = (channel: string, ...args: unknown[]) => {
    const h = handlers.get(channel);
    if (!h) throw new Error(`no handler for ${channel}`);
    return Promise.resolve().then(() => h(event, ...args));
  };
  const callFrom = (otherEvent: IpcEventLike, channel: string, ...args: unknown[]) => {
    const h = handlers.get(channel);
    if (!h) throw new Error(`no handler for ${channel}`);
    return Promise.resolve().then(() => h(otherEvent, ...args));
  };
  return { handlers, deps, call, callFrom, send, state, fake, watchers };
}

describe("registerHandlers", () => {
  it("registers every invoke channel in the contract and nothing else", () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual([...INVOKE_CHANNELS].sort());
    expect(handlers.has(CHANNELS.authLoginUrl)).toBe(false);
  });

  it("rejects invalid projects:create input without calling the module", async () => {
    const { call, deps } = setup();
    await expect(call(CHANNELS.projectsCreate, { name: 5, parentDir: "/p" })).rejects.toThrow();
    await expect(call(CHANNELS.projectsCreate, { name: "x" })).rejects.toThrow();
    await expect(call(CHANNELS.projectsCreate)).rejects.toThrow();
    expect(deps.createProject).not.toHaveBeenCalled();
  });

  it("rejects invalid projects:open input without calling the module", async () => {
    const { call, deps } = setup();
    await expect(call(CHANNELS.projectsOpen, "../../")).rejects.toThrow();
    await expect(call(CHANNELS.projectsOpen, "")).rejects.toThrow();
    expect(deps.openProject).not.toHaveBeenCalled();
  });

  it.each(["http://x", "file:///c:/", "javascript:alert(1)", "not a url", 5])(
    "rejects app:open-external input %j",
    async (bad) => {
      const { call, deps } = setup();
      await expect(call(CHANNELS.openExternal, bad)).rejects.toThrow();
      expect(deps.openExternal).not.toHaveBeenCalled();
    },
  );

  it("passes valid input through to the modules", async () => {
    const { call, deps } = setup();
    await call(CHANNELS.openExternal, "https://claude.com/claude-code");
    expect(deps.openExternal).toHaveBeenCalledWith("https://claude.com/claude-code");
    await call(CHANNELS.projectsCreate, { name: "A", parentDir: "/p" });
    expect(deps.createProject).toHaveBeenCalledWith({ name: "A", parentDir: "/p" }, "/ud");
    await call(CHANNELS.projectsOpen, "/p/a");
    expect(deps.openProject).toHaveBeenCalledWith("/p/a", "/ud");
  });

  it("forwards login URLs to the calling renderer", async () => {
    const { call, send } = setup();
    await call(CHANNELS.authLogin);
    expect(send).toHaveBeenCalledWith(CHANNELS.authLoginUrl, "https://example.com/login");
  });

  it("rejects stray arguments on no-input channels", async () => {
    const { call, deps } = setup();
    await expect(call(CHANNELS.authStatus, "extra")).rejects.toThrow();
    expect(deps.getAuthStatus).not.toHaveBeenCalled();
  });

  it("forwards api:health and account:status/sign-out, rejecting stray arguments", async () => {
    const { call, deps } = setup();
    await expect(call(CHANNELS.apiHealth, "select 1")).rejects.toThrow();
    await expect(call(CHANNELS.accountSignOut, "x")).rejects.toThrow();
    expect(deps.apiHealth).not.toHaveBeenCalled();
    expect(deps.account.signOut).not.toHaveBeenCalled();
    await expect(call(CHANNELS.apiHealth)).resolves.toEqual({ state: "not-configured" });
    await call(CHANNELS.accountStatus);
    await call(CHANNELS.accountSignOut);
    expect(deps.account.status).toHaveBeenCalledOnce();
    expect(deps.account.signOut).toHaveBeenCalledOnce();
  });

  it("normalises sign-up input and refuses bad input without echoing the password", async () => {
    const { call, deps } = setup();
    await call(CHANNELS.accountSignUp, { name: " Ada ", email: " Ada@Example.COM ", password: "correct horse" });
    expect(deps.account.signUp).toHaveBeenCalledWith({ name: "Ada", email: "ada@example.com", password: "correct horse" });

    const bad: [unknown, RegExp][] = [
      [{ name: "A", email: "nope", password: "hunter2hunter2" }, /valid email/],
      [{ name: "", email: "a@b.co", password: "hunter2hunter2" }, /name/],
      [{ name: "A", email: "a@b.co", password: "short7!" }, /8 to 128/],
      [{ name: "A", email: "a@b.co", password: "x".repeat(129) }, /8 to 128/],
      [{ name: "A", email: "a@b.co", password: "hunter2hunter2", extra: 1 }, /Check the details/],
    ];
    for (const [input, message] of bad) {
      const err = await call(CHANNELS.accountSignUp, input).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).name).toBe("UserFacingError");
      expect((err as Error).message).toMatch(message);
      expect((err as Error).message).not.toMatch(/hunter2|short7/);
    }
    expect(deps.account.signUp).toHaveBeenCalledOnce();
  });

  it("validates sign-in input", async () => {
    const { call, deps } = setup();
    await expect(call(CHANNELS.accountSignIn, { email: "a@b.co" })).rejects.toThrow();
    await call(CHANNELS.accountSignIn, { email: "A@B.co", password: "anything" });
    expect(deps.account.signIn).toHaveBeenCalledWith({ email: "a@b.co", password: "anything" });
  });

  it("rejects every channel from an untrusted sender without calling any module", async () => {
    const { call, deps, handlers, state } = setup();
    state.trusted = false;
    for (const channel of handlers.keys()) {
      await expect(call(channel, "https://claude.com/x")).rejects.toThrow("Untrusted");
    }
    for (const fn of [deps.getAuthStatus, deps.login, deps.cancelLogin, deps.listRecent, deps.createProject, deps.openProject, deps.pickFolder, deps.openExternal, deps.apiHealth, deps.account.status, deps.account.signUp, deps.account.signIn, deps.account.signOut, deps.saveBrain, deps.watchProject, deps.artifacts.list, deps.artifacts.add, deps.artifacts.remove, deps.editing.edit, deps.editing.undo, deps.editing.redo, deps.editing.history, deps.agent.state, deps.agent.ask, deps.agent.cancelRequest, deps.agent.preview, deps.agent.accept, deps.agent.dismiss, deps.agent.revert, deps.agent.reset, deps.agent.setSelection, deps.agent.clearSelection]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  describe("editing", () => {
    const board = { type: "board", boardId: "screens", operations: [{ op: "rename_board", name: "New" }] };
    const input = (edit: unknown, projectPath = "/p/one") => ({ projectPath, edit });

    it("hands a valid edit to the session and returns its result", async () => {
      const { call, deps } = setup();
      const edit = { type: "create-board", kind: "research", name: "  Notes  " };
      await expect(call(CHANNELS.projectsEdit, input(edit))).resolves.toBe(editResult);
      expect(deps.editing.edit).toHaveBeenCalledWith("/p/one", { type: "create-board", kind: "research", name: "Notes" });

      await call(CHANNELS.projectsEdit, input(board));
      expect(deps.editing.edit).toHaveBeenLastCalledWith("/p/one", board);
      const link = { from: "a", to: "b", kind: "uses" };
      await call(CHANNELS.projectsEdit, input({ type: "add-link", link }));
      await call(CHANNELS.projectsEdit, input({ type: "remove-link", link }));
      expect(deps.editing.edit).toHaveBeenCalledTimes(4);
    });

    it("passes operations on unchecked, leaving the engine to judge each one", async () => {
      const { call, deps } = setup();
      const odd = { type: "board", boardId: "screens", operations: [{ op: "no-such-op" }, 5, null] };
      await call(CHANNELS.projectsEdit, input(odd));
      expect(deps.editing.edit).toHaveBeenCalledWith("/p/one", odd);
    });

    it("removes values a drag can leave behind, like saving and reading back would", async () => {
      const { call, deps } = setup();
      const op = { op: "set_position", nodeId: "home", position: { x: -0, y: 5 }, extra: undefined };
      await call(CHANNELS.projectsEdit, input({ type: "board", boardId: "screens", operations: [op] }));
      const sent = deps.editing.edit.mock.calls[0]![1] as { operations: Record<string, unknown>[] };
      expect(Object.is((sent.operations[0]!["position"] as { x: number }).x, 0)).toBe(true);
      expect("extra" in sent.operations[0]!).toBe(false);
    });

    const cyclic: Record<string, unknown> = { op: "update", nodeId: "a" };
    cyclic["set"] = cyclic;
    const deepNode = (levels: number) => {
      let node: Record<string, unknown> = { id: "leaf", type: "frame", name: "Leaf", size: { w: 1, h: 1 }, style: {}, children: [] };
      for (let i = 0; i < levels; i++) node = { id: `n${i}`, type: "frame", name: "N", size: { w: 1, h: 1 }, style: {}, children: [node] };
      return node;
    };
    const tooMany = Array.from({ length: 201 }, () => ({ op: "remove", nodeId: "a" }));
    const bad: Array<[string, unknown[]]> = [
      ["no arguments", []],
      ["an extra argument", [input(board), "x"]],
      ["a missing path", [{ edit: board }]],
      ["a relative path", [input(board, "relative/dir")]],
      ["a path with ..", [input(board, "/p/../etc")]],
      ["an unknown edit type", [input({ type: "delete-everything" })]],
      ["an unknown key on the edit", [input({ ...board, sneaky: true })]],
      ["an unknown key on the input", [{ ...input(board), sneaky: true }]],
      ["no operations", [input({ ...board, operations: [] })]],
      ["too many operations", [input({ ...board, operations: tooMany })]],
      ["operations that aren't a list", [input({ ...board, operations: { op: "remove" } })]],
      ["a board kind that doesn't exist", [input({ type: "create-board", kind: "secret", name: "x" })]],
      ["a blank board name", [input({ type: "create-board", kind: "flow", name: "   " })]],
      ["an over-long board name", [input({ type: "create-board", kind: "flow", name: "x".repeat(121) })]],
      ["a link with the wrong kind", [input({ type: "add-link", link: { from: "a", to: "b", kind: "owns" } })]],
      ["a cycle", [input({ ...board, operations: [cyclic] })]],
      ["nodes nested past the limit", [input({ ...board, operations: [{ op: "insert", parentId: "root", node: deepNode(70) }] })]],
      ["more than about 2 MB", [input({ ...board, operations: [{ op: "update", nodeId: "a", set: { text: "x".repeat(2 * 1024 * 1024 + 10) } }] })]],
      ["a value that isn't plain data", [input({ ...board, operations: [new Date()] })]],
      // JSON would turn these into null, which in an edit means "delete" or "clear".
      ["a number that isn't a number", [input({ ...board, operations: [{ op: "update", nodeId: "a", set: { style: { opacity: NaN } } }] })]],
      ["an infinite number", [input({ ...board, operations: [{ op: "set_position", nodeId: "a", position: { x: Infinity, y: 0 } }] })]],
      ["more than 2 MB once written out in UTF-8", [input({ ...board, operations: [{ op: "update", nodeId: "a", set: { text: "あ".repeat(750_000) } }] })]],
    ];
    it.each(bad)("refuses %s without calling the session", async (_name, args) => {
      const { call, deps } = setup();
      await expect(call(CHANNELS.projectsEdit, ...args)).rejects.toMatchObject({ name: "UserFacingError" });
      expect(deps.editing.edit).not.toHaveBeenCalled();
    });

    it("says plainly when a new board's name is blank or too long, and otherwise just that the edit isn't valid", async () => {
      const { call } = setup();
      for (const name of ["   ", "", "x".repeat(121)]) {
        await expect(call(CHANNELS.projectsEdit, input({ type: "create-board", kind: "flow", name }))).rejects.toThrow(BOARD_NAME_SENTENCE);
      }
      await expect(call(CHANNELS.projectsEdit, input({ type: "create-board", kind: "secret", name: "ok" }))).rejects.toThrow("That edit isn't valid");
    });

    it("refuses a sparse array of a billion slots without walking it", async () => {
      const { call, deps } = setup();
      // Built inside the test and never handed to the test runner as a parameter, which would try to print it.
      const args = [input({ ...board, operations: new Array(1_000_000_000) })];
      const started = Date.now();
      await expect(call(CHANNELS.projectsEdit, ...args)).rejects.toMatchObject({ name: "UserFacingError" });
      expect(Date.now() - started).toBeLessThan(2000);
      expect(deps.editing.edit).not.toHaveBeenCalled();
    });

    it("refuses a shared-reference tree that would blow up when walked", async () => {
      const { call, deps } = setup();
      let node: Record<string, unknown> = { leaf: "x" };
      for (let i = 0; i < 60; i++) node = { a: node, b: node }; // 2^60 paths, 60 objects
      await expect(call(CHANNELS.projectsEdit, input({ ...board, operations: [node] }))).rejects.toMatchObject({ name: "UserFacingError" });
      expect(deps.editing.edit).not.toHaveBeenCalled();
    });

    it("accepts nodes nested as deep as a node may be", async () => {
      const { call, deps } = setup();
      await call(CHANNELS.projectsEdit, input({ ...board, operations: [{ op: "insert", parentId: "root", node: deepNode(60) }] }));
      expect(deps.editing.edit).toHaveBeenCalledOnce();
    });

    it("checks the sender before reading anything", async () => {
      const { call, deps, state } = setup();
      state.trusted = false;
      for (const channel of [CHANNELS.projectsEdit, CHANNELS.projectsUndo, CHANNELS.projectsRedo, CHANNELS.projectsHistory]) {
        await expect(call(channel, cyclic)).rejects.toThrow("Untrusted IPC sender");
      }
      expect(deps.editing.edit).not.toHaveBeenCalled();
      expect(deps.editing.undo).not.toHaveBeenCalled();
    });

    it.each([
      [CHANNELS.projectsUndo, "undo"],
      [CHANNELS.projectsRedo, "redo"],
      [CHANNELS.projectsHistory, "history"],
    ] as const)("%s takes one full folder path and nothing else", async (channel, method) => {
      const { call, deps } = setup();
      await call(channel, "/p/one");
      expect(deps.editing[method]).toHaveBeenCalledWith("/p/one");
      for (const args of [[], [5], ["relative"], ["/p/../x"], ["/p/one", "extra"], [{ projectPath: "/p/one" }]]) {
        await expect(call(channel, ...args)).rejects.toThrow();
      }
      expect(deps.editing[method]).toHaveBeenCalledOnce();
    });
  });

  it("does not send a login URL to a destroyed webContents", async () => {
    const { call, send, state } = setup();
    state.destroyed = true;
    await call(CHANNELS.authLogin);
    expect(send).not.toHaveBeenCalled();
  });

  describe("projects:watch and projects:unwatch", () => {
    const folder = "/p/harbor";
    const change = (path: string): ProjectChange => ({ path, state: "ok", project: fakeProject });

    it("starts a watcher for the folder and returns what is on disk now", async () => {
      const { call, deps, watchers } = setup();
      await expect(call(CHANNELS.projectsWatch, folder)).resolves.toEqual(change(folder));
      expect(deps.watchProject).toHaveBeenCalledOnce();
      expect(watchers[0]?.path).toBe(folder);
    });

    it("sends changes to the window that asked, on the projects:changed channel", async () => {
      const { call, send, watchers } = setup();
      await call(CHANNELS.projectsWatch, folder);
      watchers[0]?.emit({ path: folder, state: "error", message: "Broken" });
      expect(send).toHaveBeenCalledWith(CHANNELS.projectsChanged, { path: folder, state: "error", message: "Broken" });
    });

    it.each([
      ["a relative path", "rel/dir"],
      ["a .. path", "C:\\a\\..\\b"],
      ["a UNC path", "\\\\server\\share\\p"],
      ["a // network path", "//server/share/p"],
      ["a device path", "\\\\?\\C:\\x"],
      ["an empty string", ""],
      ["a number", 5],
      ["an object", { path: folder }],
    ])("rejects %s before starting a watcher", async (_label, bad) => {
      const { call, deps } = setup();
      await expect(call(CHANNELS.projectsWatch, bad)).rejects.toThrow();
      await expect(call(CHANNELS.projectsWatch)).rejects.toThrow();
      await expect(call(CHANNELS.projectsWatch, folder, "extra")).rejects.toThrow();
      expect(deps.watchProject).not.toHaveBeenCalled();
    });

    it("rejects an untrusted sender before reading the path", async () => {
      const { call, deps, state } = setup();
      state.trusted = false;
      await expect(call(CHANNELS.projectsWatch, folder)).rejects.toThrow("Untrusted");
      await expect(call(CHANNELS.projectsUnwatch)).rejects.toThrow("Untrusted");
      expect(deps.watchProject).not.toHaveBeenCalled();
    });

    it("a second watch closes the first, which then sends nothing", async () => {
      const { call, send, watchers } = setup();
      await call(CHANNELS.projectsWatch, "/p/one");
      await call(CHANNELS.projectsWatch, "/p/two");
      expect(watchers).toHaveLength(2);
      expect(watchers[0]?.closed).toBe(true);
      expect(watchers[1]?.closed).toBe(false);
      watchers[0]?.emit(change("/p/one"));
      expect(send).not.toHaveBeenCalled();
      watchers[1]?.emit(change("/p/two"));
      expect(send).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledWith(CHANNELS.projectsChanged, change("/p/two"));
    });

    it("two quick watch calls leave only the second watching", async () => {
      const { call, send, watchers } = setup();
      const first = call(CHANNELS.projectsWatch, "/p/one");
      const second = call(CHANNELS.projectsWatch, "/p/two");
      await Promise.all([first, second]);
      expect(watchers.filter((w) => !w.closed).map((w) => w.path)).toEqual(["/p/two"]);
      for (const w of watchers) w.emit(change(w.path));
      expect(send.mock.calls.map((c) => (c[1] as ProjectChange).path)).toEqual(["/p/two"]);
    });

    it("unwatch closes the watcher, sends nothing afterwards and always resolves", async () => {
      const { call, send, watchers } = setup();
      await expect(call(CHANNELS.projectsUnwatch)).resolves.toBeUndefined(); // nothing to stop
      await call(CHANNELS.projectsWatch, folder);
      await expect(call(CHANNELS.projectsUnwatch)).resolves.toBeUndefined();
      expect(watchers[0]?.closed).toBe(true);
      watchers[0]?.emit(change(folder));
      expect(send).not.toHaveBeenCalled();
      await expect(call(CHANNELS.projectsUnwatch)).resolves.toBeUndefined();
      await expect(call(CHANNELS.projectsUnwatch, "extra")).rejects.toThrow();
    });

    it("never sends to a destroyed window, and closes the watcher when the window goes away", async () => {
      const { call, send, watchers, fake } = setup();
      await call(CHANNELS.projectsWatch, folder);
      expect(fake.destroyedListeners.size).toBe(1);
      fake.destroy();
      expect(watchers[0]?.closed).toBe(true);
      watchers[0]?.emit(change(folder));
      expect(send).not.toHaveBeenCalled();
    });

    it("does not send when the window is already destroyed even if the watcher was not closed", async () => {
      const { call, send, watchers, state } = setup();
      await call(CHANNELS.projectsWatch, folder);
      state.destroyed = true; // destroyed without the event reaching us
      watchers[0]?.emit(change(folder));
      expect(send).not.toHaveBeenCalled();
    });

    it("stops watching when the page reloads or navigates, but not for in-page navigation or subframes", async () => {
      const { call, watchers, fake } = setup();
      await call(CHANNELS.projectsWatch, folder);
      fake.navigate({ isMainFrame: true, isSameDocument: true });
      fake.navigate({ isMainFrame: false, isSameDocument: false });
      expect(watchers[0]?.closed).toBe(false);
      fake.navigate({ isMainFrame: true, isSameDocument: false });
      expect(watchers[0]?.closed).toBe(true);
      expect(fake.navigateListeners.size).toBe(0);
      expect(fake.destroyedListeners.size).toBe(0);
    });

    it("keeps a watcher per window", async () => {
      const { call, callFrom, send, watchers, state } = setup();
      const otherSend = vi.fn();
      const other = makeSender({ destroyed: false }, otherSend);
      const otherEvent: IpcEventLike = { sender: other.sender, senderFrame: null };
      expect(state.trusted).toBe(true);
      await call(CHANNELS.projectsWatch, "/p/one");
      await callFrom(otherEvent, CHANNELS.projectsWatch, "/p/two");
      expect(watchers.map((w) => w.closed)).toEqual([false, false]);
      watchers[0]?.emit(change("/p/one"));
      watchers[1]?.emit(change("/p/two"));
      expect(send).toHaveBeenCalledOnce();
      expect(otherSend).toHaveBeenCalledOnce();
      await callFrom(otherEvent, CHANNELS.projectsUnwatch);
      expect(watchers.map((w) => w.closed)).toEqual([false, true]);
    });

    it("turns a watcher that cannot be created into a plain message", async () => {
      const { call, deps } = setup();
      deps.watchProject.mockImplementationOnce(() => {
        throw new Error("EPERM: C:\\secret\\path");
      });
      const err = await call(CHANNELS.projectsWatch, folder).catch((e: Error) => e);
      expect((err as Error).name).toBe("UserFacingError");
      expect((err as Error).message).not.toMatch(/secret|EPERM/);
    });

    it("works with a sender that has no lifecycle hooks", async () => {
      const { call, watchers, fake } = setup();
      delete fake.sender.once;
      delete fake.sender.on;
      delete fake.sender.removeListener;
      await call(CHANNELS.projectsWatch, folder);
      await call(CHANNELS.projectsUnwatch);
      expect(watchers[0]?.closed).toBe(true);
    });
  });

  describe("artifacts (stored in the project folder)", () => {
    const projectPath = "/p/harbor";
    const url = "https://claude.ai/artifact/abcdefgh";
    const artifactId = linked.id;

    it("list passes the project folder path to local storage", async () => {
      const { call, deps } = setup();
      await expect(call(CHANNELS.artifactsList, projectPath)).resolves.toEqual({ state: "ok", items: [] });
      expect(deps.artifacts.list).toHaveBeenCalledWith(projectPath);
    });

    it.each([undefined, 5, "rel/dir", "../../", { projectPath }, ["/a", "/b"]])("list rejects input %j before any read", async (bad) => {
      const { call, deps } = setup();
      await expect((bad === undefined ? call(CHANNELS.artifactsList) : call(CHANNELS.artifactsList, bad))).rejects.toThrow();
      await expect(call(CHANNELS.artifactsList, projectPath, "extra")).rejects.toThrow();
      expect(deps.artifacts.list).not.toHaveBeenCalled();
    });

    it("add canonicalises the link and trims the title", async () => {
      const { call, deps } = setup();
      await expect(call(CHANNELS.artifactsAdd, { projectPath, url: ` ${url}?utm=1 `, title: " Hero " })).resolves.toEqual(linked);
      expect(deps.artifacts.add).toHaveBeenCalledWith(projectPath, { url, title: "Hero" });
      await call(CHANNELS.artifactsAdd, { projectPath, url, title: "  " });
      expect(deps.artifacts.add).toHaveBeenLastCalledWith(projectPath, { url, title: undefined });
    });

    it.each([
      ["https://claude.ai.evil.com/artifact/abcdefgh"],
      ["https://evil.com/claude.ai/artifact/abcdefgh"],
      ["http://claude.ai/artifact/abcdefgh"],
      ["https://u:p@claude.ai/artifact/abcdefgh"],
      ["https://claude.ai:444/artifact/abcdefgh"],
      ["https:claude.ai/artifact/abcdefgh"],
      ["https://claude.ai/artifact/short"],
      ["x".repeat(3000)],
      [5],
    ])("add rejects the link %j with the invalid-link message before any write", async (badUrl) => {
      const { call, deps } = setup();
      const err = await call(CHANNELS.artifactsAdd, { projectPath, url: badUrl }).catch((e: Error) => e);
      expect((err as Error).name).toBe("UserFacingError");
      expect((err as Error).message).toBe("Paste a claude.ai artifact link, like https://claude.ai/artifact/…");
      expect(deps.artifacts.add).not.toHaveBeenCalled();
    });

    it.each([
      [undefined],
      [{ url }],
      [{ projectPath: "rel", url }],
      [{ projectPath, url, projectId: "x" }],
      [{ projectPath, url, title: "t".repeat(201) }],
      [{ projectPath, url, title: 5 }],
    ])("add rejects other bad input %j before any write", async (bad) => {
      const { call, deps } = setup();
      const err = await (bad === undefined ? call(CHANNELS.artifactsAdd) : call(CHANNELS.artifactsAdd, bad)).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect(deps.artifacts.add).not.toHaveBeenCalled();
    });

    it("add passes UserFacingErrors through", async () => {
      const { call, deps } = setup();
      deps.artifacts.add.mockRejectedValueOnce(new UserFacingError("That artifact is already linked to this project"));
      await expect(call(CHANNELS.artifactsAdd, { projectPath, url })).rejects.toThrow("already linked");
    });

    it("remove passes the folder and artifact id", async () => {
      const { call, deps } = setup();
      await expect(call(CHANNELS.artifactsRemove, { projectPath, artifactId })).resolves.toBeUndefined();
      expect(deps.artifacts.remove).toHaveBeenCalledWith(projectPath, artifactId);
    });

    it.each([
      [undefined],
      [{ projectPath }],
      [{ projectPath, artifactId: "not-a-uuid" }],
      [{ projectPath, artifactId: "../x" }],
      [{ projectPath: "rel", artifactId }],
      [{ projectPath, artifactId, extra: 1 }],
    ])("remove rejects bad input %j before any write", async (bad) => {
      const { call, deps } = setup();
      await expect(bad === undefined ? call(CHANNELS.artifactsRemove) : call(CHANNELS.artifactsRemove, bad)).rejects.toThrow();
      expect(deps.artifacts.remove).not.toHaveBeenCalled();
    });
  });

  describe("projects:save-brain", () => {
    const projectPath = "/p/harbor";
    const brain = {
      brand: "  Calm and clear  ",
      audience: "Freelance designers",
      rules: [" No emoji "],
      tokens: {
        color: { ink: { light: "#1d1c19", dark: "#FFFFFF" } },
        space: { "4": 16 },
        radius: { md: 8 },
        type: { body: { family: "Inter", size: 14, weight: 400, lineHeight: 20 } },
      },
    };

    it("saves the trimmed brain to the folder and returns the saved project", async () => {
      const { call, deps } = setup();
      await expect(call(CHANNELS.projectsSaveBrain, { projectPath, brain })).resolves.toBe(fakeProject);
      expect(deps.saveBrain).toHaveBeenCalledWith(projectPath, {
        ...brain,
        brand: "Calm and clear",
        rules: ["No emoji"],
      });
    });

    it.each([
      ["a relative path", { projectPath: "rel", brain }],
      ["a bad colour", { projectPath, brain: { ...brain, tokens: { ...brain.tokens, color: { ink: { light: "red", dark: "#fff" } } } } }],
      ["a token name with a dot", { projectPath, brain: { ...brain, tokens: { ...brain.tokens, space: { "a.b": 4 } } } }],
      ["a negative size", { projectPath, brain: { ...brain, tokens: { ...brain.tokens, radius: { md: -1 } } } }],
      ["a font weight of 450.5", { projectPath, brain: { ...brain, tokens: { ...brain.tokens, type: { body: { ...brain.tokens.type.body, weight: 450.5 } } } } }],
      ["a component map (not editable here)", { projectPath, brain: { ...brain, componentMap: [] } }],
      ["too many rules", { projectPath, brain: { ...brain, rules: Array.from({ length: 51 }, (_, i) => `r${i}`) } }],
      ["a blank rule", { projectPath, brain: { ...brain, rules: ["  "] } }],
      ["a brand that is too long", { projectPath, brain: { ...brain, brand: "b".repeat(1001) } }],
    ])("rejects %s with a plain message before saving", async (_label, input) => {
      const { call, deps } = setup();
      const err = await call(CHANNELS.projectsSaveBrain, input).catch((e: Error) => e);
      expect((err as Error).name).toBe("UserFacingError");
      expect((err as Error).message).toBe("Check the brain details and try again");
      expect(deps.saveBrain).not.toHaveBeenCalled();
    });
  });

  describe("the agent loop", () => {
    const here = "/real/a"; // what the fake openProject hands back
    const sel = { projectPath: here, boardId: "screens", artboardId: "home", nodeId: "title" };

    it("refuses every agent call until this window has opened the project, and for any other folder", async () => {
      const { call, deps } = setup();
      const attempts: Array<[string, unknown]> = [
        [CHANNELS.agentState, here],
        [CHANNELS.agentAsk, { projectPath: here, boardId: "b", nodeId: null, text: "Hi" }],
        [CHANNELS.agentCancelRequest, { projectPath: here, id: "r" }],
        [CHANNELS.agentRun, { projectPath: here, id: "r", model: "haiku" }],
        [CHANNELS.agentPreview, { projectPath: here, id: "s" }],
        [CHANNELS.agentAccept, { projectPath: here, id: "s" }],
        [CHANNELS.agentDismiss, { projectPath: here, id: "s" }],
        [CHANNELS.agentRevert, { projectPath: here, id: "a" }],
        [CHANNELS.agentSetSelection, sel],
        [CHANNELS.agentReset, here],
      ];
      for (const [channel, input] of attempts) await expect(call(channel, input), channel).rejects.toThrow(/isn't open in this window/);
      await call(CHANNELS.projectsOpen, "/p/a");
      for (const [channel, input] of attempts) await call(channel, input);
      await expect(call(CHANNELS.agentState, "/somewhere/else")).rejects.toThrow(/isn't open in this window/);
      expect(deps.agent.state).toHaveBeenCalledTimes(1);
    });

    it("stops what Atelier is running for a project when the window moves to another project, and when the person signs out", async () => {
      const { call, deps } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      expect(deps.runner.stopProject).not.toHaveBeenCalled();
      deps.openProject.mockResolvedValueOnce({ project: fakeProject, path: "/real/b" });
      await call(CHANNELS.projectsOpen, "/p/b");
      await vi.waitFor(() => expect(deps.runner.stopProject).toHaveBeenCalledWith(expect.stringMatching(/real.a$/), expect.stringMatching(/project was closed/)));
      await call(CHANNELS.accountSignOut);
      expect(deps.runner.stopAll).toHaveBeenCalledWith(expect.stringMatching(/signed out/));
    });

    it("does not let another window use a project this one opened", async () => {
      const { call, callFrom, deps, send } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      const other = makeSender({ destroyed: false, trusted: true } as { destroyed: boolean }, send);
      await expect(callFrom({ sender: other.sender, senderFrame: null }, CHANNELS.agentState, here)).rejects.toThrow(/isn't open/);
      expect(deps.agent.state).not.toHaveBeenCalled();
    });

    it("counts a created project as open", async () => {
      const { call, deps } = setup();
      await call(CHANNELS.projectsCreate, { name: "A", parentDir: "/p" });
      await expect(call(CHANNELS.agentState, created.path)).resolves.toEqual(okAgent);
      expect(deps.agent.state).toHaveBeenCalledWith(created.path);
    });

    it("passes valid input through, and returns what the service returns", async () => {
      const { call, deps } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      await call(CHANNELS.agentAsk, { projectPath: here, boardId: "screens", nodeId: "title", text: "Friendlier" });
      expect(deps.agent.ask).toHaveBeenCalledWith({ projectPath: here, boardId: "screens", nodeId: "title", text: "Friendlier" });
      await call(CHANNELS.agentAsk, { projectPath: here, boardId: "screens", nodeId: null, text: "Smaller", model: "haiku" });
      expect(deps.agent.ask).toHaveBeenLastCalledWith({ projectPath: here, boardId: "screens", nodeId: null, text: "Smaller", model: "haiku" });
      await call(CHANNELS.agentRun, { projectPath: here, id: "r1", model: "opus" });
      expect(deps.agent.run).toHaveBeenCalledWith({ projectPath: here, id: "r1", model: "opus" });
      await expect(call(CHANNELS.agentAccept, { projectPath: here, id: "s1" })).resolves.toEqual({ result: editResult, agent: okAgent });
      await expect(call(CHANNELS.agentPreview, { projectPath: here, id: "s1" })).resolves.toEqual({ board: fakeBoard });
      await call(CHANNELS.agentCancelRequest, { projectPath: here, id: "r1" });
      await call(CHANNELS.agentDismiss, { projectPath: here, id: "s1" });
      await call(CHANNELS.agentRevert, { projectPath: here, id: "a1" });
      await call(CHANNELS.agentReset, here);
      for (const fn of [deps.agent.cancelRequest, deps.agent.dismiss, deps.agent.revert, deps.agent.preview, deps.agent.accept]) expect(fn).toHaveBeenCalledOnce();
      expect(deps.agent.reset).toHaveBeenCalledWith(here);
    });

    it("refuses bad input with a plain message, and never reaches the service", async () => {
      const { call, deps } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      const bad: Array<[string, unknown[]]> = [
        [CHANNELS.agentAsk, [{ projectPath: here, boardId: "b", nodeId: null, text: "" }]],
        [CHANNELS.agentAsk, [{ projectPath: here, boardId: "b", nodeId: null, text: "x".repeat(4001) }]],
        [CHANNELS.agentAsk, [{ projectPath: here, boardId: "b", nodeId: null, text: "Hi", extra: 1 }]],
        [CHANNELS.agentAsk, [{ projectPath: here, boardId: "", nodeId: null, text: "Hi" }]],
        [CHANNELS.agentAsk, [{ projectPath: here, boardId: "b", nodeId: 5, text: "Hi" }]],
        [CHANNELS.agentAsk, [{ projectPath: "relative", boardId: "b", nodeId: null, text: "Hi" }]],
        [CHANNELS.agentAsk, [{ projectPath: "\\\\host\\share", boardId: "b", nodeId: null, text: "Hi" }]],
        [CHANNELS.agentAsk, []],
        // only the three known aliases may reach a command line
        [CHANNELS.agentAsk, [{ projectPath: here, boardId: "b", nodeId: null, text: "Hi", model: "claude-opus-5-6" }]],
        [CHANNELS.agentAsk, [{ projectPath: here, boardId: "b", nodeId: null, text: "Hi", model: "haiku --dangerously-skip-permissions" }]],
        [CHANNELS.agentRun, [{ projectPath: here, id: "r", model: "gpt" }]],
        [CHANNELS.agentRun, [{ projectPath: here, id: "" }]],
        [CHANNELS.agentRun, [{ projectPath: here, id: "r", extra: 1 }]],
        [CHANNELS.agentAccept, [{ projectPath: here }]],
        [CHANNELS.agentAccept, [{ projectPath: here, id: "" }]],
        [CHANNELS.agentAccept, [{ projectPath: here, id: "s", steps: [] }]],
        [CHANNELS.agentRevert, [{ projectPath: here, id: "x".repeat(201) }]],
        [CHANNELS.agentDismiss, [{ projectPath: here, id: "s" }, "extra"]],
        [CHANNELS.agentState, ["../x"]],
        [CHANNELS.agentSetSelection, [{ projectPath: here, boardId: "b" }]],
        [CHANNELS.agentSetSelection, [{ projectPath: here, boardId: null, nodeId: "n" }]],
        [CHANNELS.agentSetSelection, [{ projectPath: here, boardId: "b", artboardId: 1, nodeId: null }]],
      ];
      for (const [channel, args] of bad) {
        const err = await call(channel, ...args).catch((e: Error) => e);
        expect((err as Error).name, `${channel} ${JSON.stringify(args)}`).toBe("UserFacingError");
      }
      const ask = await call(CHANNELS.agentAsk, { projectPath: here, boardId: "b", nodeId: null, text: "" }).catch((e: Error) => e);
      expect((ask as Error).message).toBe("Write what you'd like changed first");
      for (const fn of [deps.agent.ask, deps.agent.accept, deps.agent.revert, deps.agent.dismiss, deps.agent.setSelection]) expect(fn).not.toHaveBeenCalled();
    });

    it("takes both forms of setSelection, and clears when the board is null", async () => {
      const { call, deps } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      await call(CHANNELS.agentSetSelection, sel);
      expect(deps.agent.setSelection).toHaveBeenLastCalledWith(sel);
      await call(CHANNELS.agentSetSelection, { projectPath: here, boardId: null });
      expect(deps.agent.setSelection).toHaveBeenLastCalledWith({ projectPath: here, boardId: null });
    });

    it("clears the selection of the old project when the window opens another, but not for the same one", async () => {
      const { call, deps } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      await call(CHANNELS.projectsOpen, "/p/a");
      expect(deps.agent.clearSelection).not.toHaveBeenCalled();
      deps.openProject.mockResolvedValueOnce({ project: fakeProject, path: "/real/b" });
      await call(CHANNELS.projectsOpen, "/p/b");
      expect(deps.agent.clearSelection).toHaveBeenCalledTimes(1);
      expect(deps.agent.clearSelection).toHaveBeenCalledWith(expect.stringMatching(/real.a$/));
      await expect(call(CHANNELS.agentState, here)).rejects.toThrow(/isn't open/); // the old one no longer works
    });

    it("clears the selection when the window closes", async () => {
      const { call, deps, fake } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      fake.destroy();
      expect(deps.agent.clearSelection).toHaveBeenCalledWith(expect.stringMatching(/real.a$/));
    });

    it("sends the agent state on agent:changed when the agent file changes, only while watching and only to its window", async () => {
      const { call, deps, send, watchers, fake } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      await call(CHANNELS.projectsWatch, here);
      expect(deps.watchProject).toHaveBeenCalledWith(here, expect.any(Function), expect.any(Function));
      watchers[0]?.emitAgent();
      await vi.waitFor(() => expect(send).toHaveBeenCalledWith(CHANNELS.agentChanged, { projectPath: here, state: okAgent }));
      send.mockClear();
      await call(CHANNELS.projectsUnwatch);
      watchers[0]?.emitAgent();
      await new Promise((done) => setTimeout(done, 20));
      expect(send).not.toHaveBeenCalled();
      await call(CHANNELS.projectsWatch, here);
      fake.destroy();
      watchers[1]?.emitAgent();
      await new Promise((done) => setTimeout(done, 20));
      expect(send).not.toHaveBeenCalled();
    });

    it("sends nothing when the state can't be read", async () => {
      const { call, deps, send, watchers } = setup();
      await call(CHANNELS.projectsOpen, "/p/a");
      await call(CHANNELS.projectsWatch, here);
      deps.agent.state.mockRejectedValueOnce(new Error("nope"));
      watchers[0]?.emitAgent();
      await new Promise((done) => setTimeout(done, 20));
      expect(send).not.toHaveBeenCalledWith(CHANNELS.agentChanged, expect.anything());
    });
  });

  it("create and open return the project and the folder path main used, and send nothing to the cloud", async () => {
    const { call } = setup();
    await expect(call(CHANNELS.projectsCreate, { name: "A", parentDir: "/p" })).resolves.toEqual({
      project: fakeProject,
      path: "/p/a-folder",
    });
    await expect(call(CHANNELS.projectsOpen, "/p/a")).resolves.toEqual({ project: fakeProject, path: "/real/a" });
  });
});

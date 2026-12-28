import { describe, expect, it, vi } from "vitest";
import { CHANNELS, INVOKE_CHANNELS } from "../shared/ipc.ts";
import type { Project } from "@atelier/schema";
import { UserFacingError } from "./projects.ts";
import { registerHandlers, type HandlerDeps, type IpcEventLike, type NavigationDetailsLike } from "./ipc-handlers.ts";
import type { ProjectChange } from "../shared/ipc.ts";
import type { ProjectWatcher } from "./project-watcher.ts";

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

const fakeProject = {
  id: "0b6a7a34-5d0a-4d0e-9c43-6a0f4c8a2b11",
  name: "Harbor",
  createdAt: "2026-12-01T10:00:00.000Z",
} as Project;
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
  const watchProject = vi.fn((path: string, onChange: (c: ProjectChange) => void): ProjectWatcher => {
    const w: FakeWatcher = {
      path,
      closed: false,
      emit: onChange,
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
    for (const fn of [deps.getAuthStatus, deps.login, deps.cancelLogin, deps.listRecent, deps.createProject, deps.openProject, deps.pickFolder, deps.openExternal, deps.apiHealth, deps.account.status, deps.account.signUp, deps.account.signIn, deps.account.signOut, deps.saveBrain, deps.watchProject, deps.artifacts.list, deps.artifacts.add, deps.artifacts.remove]) {
      expect(fn).not.toHaveBeenCalled();
    }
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

  it("create and open return the project and the folder path main used, and send nothing to the cloud", async () => {
    const { call } = setup();
    await expect(call(CHANNELS.projectsCreate, { name: "A", parentDir: "/p" })).resolves.toEqual({
      project: fakeProject,
      path: "/p/a-folder",
    });
    await expect(call(CHANNELS.projectsOpen, "/p/a")).resolves.toEqual({ project: fakeProject, path: "/real/a" });
  });
});

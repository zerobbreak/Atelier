import { vi, type Mock } from "vitest";
import {
  addBoardLink,
  applyBoardEdit,
  createBoard,
  describeSteps,
  removeBoardLink,
  type BoardOperation,
  type Project,
} from "@atelier/schema";
import type {
  AtelierApi,
  AuthStatus,
  EditHistory,
  EditResult,
  OpenedProject,
  ProjectChange,
  ProjectEdit,
  RecentProject,
} from "../../shared/ipc.ts";

export function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    schemaVersion: 1,
    id: "0b6a7a34-5d0a-4d0e-9c43-6a0f4c8a2b11",
    name: "Harbor Studio",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    brain: {
      brand: "",
      audience: "",
      rules: [],
      tokens: { color: {}, space: {}, radius: {}, type: {} },
      componentMap: [],
    },
    boards: [],
    links: [],
    skills: [],
    ...overrides,
  };
}

/** What `projects.create` / `projects.open` resolve to. The default path is deliberately not derived from the name. */
export function makeOpened(project: Project = makeProject(), path = "C:\\Atelier\\opened-project"): OpenedProject {
  return { project, path };
}

export const signedIn: AuthStatus = {
  state: "signed-in",
  email: "you@example.com",
  plan: "pro",
  expiresAt: null,
};

export type MockApi = {
  api: AtelierApi;
  status: Mock<AtelierApi["auth"]["status"]>;
  login: Mock<AtelierApi["auth"]["login"]>;
  cancelLogin: Mock<AtelierApi["auth"]["cancelLogin"]>;
  onLoginUrl: Mock<AtelierApi["auth"]["onLoginUrl"]>;
  unsubscribe: Mock<() => void>;
  emitLoginUrl: (url: string) => void;
  listRecent: Mock<AtelierApi["projects"]["listRecent"]>;
  pickFolder: Mock<AtelierApi["projects"]["pickFolder"]>;
  create: Mock<AtelierApi["projects"]["create"]>;
  open: Mock<AtelierApi["projects"]["open"]>;
  saveBrain: Mock<AtelierApi["projects"]["saveBrain"]>;
  edit: Mock<AtelierApi["projects"]["edit"]>;
  undo: Mock<AtelierApi["projects"]["undo"]>;
  redo: Mock<AtelierApi["projects"]["redo"]>;
  history: Mock<AtelierApi["projects"]["history"]>;
  /** Sets the project the mocked folder "holds on disk": what the next edit changes and what `watch` returns. */
  setProject: (project: Project) => void;
  watch: Mock<AtelierApi["projects"]["watch"]>;
  unwatch: Mock<AtelierApi["projects"]["unwatch"]>;
  onChanged: Mock<AtelierApi["projects"]["onChanged"]>;
  unsubscribeChanged: Mock<() => void>;
  emitChanged: (change: ProjectChange) => void;
  openExternal: Mock<AtelierApi["openExternal"]>;
  apiHealth: Mock<AtelierApi["api"]["health"]>;
  accountStatus: Mock<AtelierApi["account"]["status"]>;
  accountSignUp: Mock<AtelierApi["account"]["signUp"]>;
  accountSignIn: Mock<AtelierApi["account"]["signIn"]>;
  accountSignOut: Mock<AtelierApi["account"]["signOut"]>;
  artifactsList: Mock<AtelierApi["artifacts"]["list"]>;
  artifactsAdd: Mock<AtelierApi["artifacts"]["add"]>;
  artifactsRemove: Mock<AtelierApi["artifacts"]["remove"]>;
};

/** Installs a mocked window.atelier. Defaults: signed in, no recent projects. */
export function installApi(overrides: { status?: AuthStatus; recent?: RecentProject[] } = {}): MockApi {
  let urlCallback: ((url: string) => void) | null = null;
  const unsubscribe = vi.fn<() => void>();
  const status = vi.fn<AtelierApi["auth"]["status"]>(async () => overrides.status ?? signedIn);
  const login = vi.fn<AtelierApi["auth"]["login"]>(async () => signedIn);
  const cancelLogin = vi.fn<AtelierApi["auth"]["cancelLogin"]>(async () => undefined);
  const onLoginUrl = vi.fn<AtelierApi["auth"]["onLoginUrl"]>((cb) => {
    urlCallback = cb;
    return unsubscribe;
  });
  const listRecent = vi.fn<AtelierApi["projects"]["listRecent"]>(async () => overrides.recent ?? []);
  const pickFolder = vi.fn<AtelierApi["projects"]["pickFolder"]>(async () => null);
  const create = vi.fn<AtelierApi["projects"]["create"]>(async ({ name, parentDir }) =>
    makeOpened(makeProject({ name }), `${parentDir}\\${name.toLowerCase().replace(/\s+/g, "-")}`),
  );
  const open = vi.fn<AtelierApi["projects"]["open"]>(async (path) => makeOpened(makeProject(), path));
  // Echoes the brain back on a project, like main does after writing atelier.json.
  const saveBrain = vi.fn<AtelierApi["projects"]["saveBrain"]>(async ({ brain }) =>
    makeProject({ brain: { ...brain, rules: brain.rules, componentMap: [] } }),
  );
  // Resolves with the project as it is "on disk"; tests emit later changes with emitChanged.
  // Unless a test called setProject or made an edit, that is a fresh default project, as it always was.
  let served: Project | null = null;
  const watch = vi.fn<AtelierApi["projects"]["watch"]>(async (path) => ({ path, state: "ok", project: served ?? makeProject() }));
  const unwatch = vi.fn<AtelierApi["projects"]["unwatch"]>(async () => undefined);
  const unsubscribeChanged = vi.fn<() => void>();
  const changedCallbacks = new Set<(change: ProjectChange) => void>();
  const onChanged = vi.fn<AtelierApi["projects"]["onChanged"]>((cb) => {
    changedCallbacks.add(cb);
    return () => {
      changedCallbacks.delete(cb);
      unsubscribeChanged();
    };
  });
  const openExternal = vi.fn<AtelierApi["openExternal"]>(async () => undefined);
  const apiHealth = vi.fn<AtelierApi["api"]["health"]>(async () => ({ state: "signed-out" }));
  const accountStatus = vi.fn<AtelierApi["account"]["status"]>(async () => ({ state: "signed-out" }));
  const accountSignUp = vi.fn<AtelierApi["account"]["signUp"]>(async () => ({ state: "signed-out" }));
  const accountSignIn = vi.fn<AtelierApi["account"]["signIn"]>(async () => ({ state: "signed-out" }));
  const accountSignOut = vi.fn<AtelierApi["account"]["signOut"]>(async () => ({ state: "signed-out" }));
  const artifactsList = vi.fn<AtelierApi["artifacts"]["list"]>(async () => ({ state: "ok", items: [] }));
  const artifactsAdd = vi.fn<AtelierApi["artifacts"]["add"]>(async () => {
    throw new Error("artifactsAdd was not set up for this test");
  });
  const artifactsRemove = vi.fn<AtelierApi["artifacts"]["remove"]>(async () => undefined);

  // ---- editing: the real edit engine on an in-memory project, so renderer tests can check results ----
  // What the mocked folder holds, as far as an edit is concerned. `opens` is how many times a project was opened or
  // created when it was set, so an open that comes later (a test opening some other project) wins over it.
  let known: { project: Project; opens: number } | null = null;
  const opensSoFar = (): number => open.mock.calls.length + create.mock.calls.length;
  const remember = (project: Project): void => {
    known = { project, opens: opensSoFar() };
  };
  const latestOpened = (): Project | null => {
    const opened: { order: number; project: Project }[] = [];
    for (const fn of [open, create]) {
      fn.mock.settledResults.forEach((r, i) => {
        if (r.type === "fulfilled") opened.push({ order: fn.mock.invocationCallOrder[i] ?? 0, project: r.value.project });
      });
    }
    opened.sort((a, b) => b.order - a.order);
    return opened[0]?.project ?? null;
  };
  const currentProject = (): Project => {
    if (known && known.opens === opensSoFar()) return known.project;
    return latestOpened() ?? known?.project ?? makeProject();
  };

  type MockStep = { label: string; before: Project; after: Project };
  const stacks = { undo: [] as MockStep[], redo: [] as MockStep[] };
  let seq = 0;
  const historyNow = (): EditHistory => ({ undo: stacks.undo.at(-1)?.label ?? null, redo: stacks.redo.at(-1)?.label ?? null });
  const finish = (project: Project, warnings: EditResult["warnings"] = [], createdBoardId?: string): EditResult => {
    remember(project);
    served = project;
    seq += 1;
    const result: EditResult = { project, warnings, history: historyNow(), revision: `mock-${seq}`, seq };
    if (createdBoardId !== undefined) result.createdBoardId = createdBoardId;
    return result;
  };
  const planEdit = (project: Project, edit: ProjectEdit): { project: Project; label: string; warnings: EditResult["warnings"]; createdBoardId?: string } => {
    switch (edit.type) {
      case "board": {
        const r = applyBoardEdit(project, edit.boardId, edit.operations as BoardOperation[]);
        const board = r.project.boards.find((b) => b.id === edit.boardId)!;
        return { project: r.project, label: r.steps.length === 0 ? "" : describeSteps(r.steps, board), warnings: r.warnings };
      }
      case "create-board": {
        const r = createBoard(project, { kind: edit.kind, name: edit.name });
        return { project: r.project, label: `Added the board "${r.board.name}"`, warnings: r.warnings, createdBoardId: r.board.id };
      }
      case "add-link":
        return { project: addBoardLink(project, edit.link), label: "Added a link", warnings: [] };
      case "remove-link":
        return { project: removeBoardLink(project, edit.link), label: "Removed a link", warnings: [] };
    }
  };
  const edit = vi.fn<AtelierApi["projects"]["edit"]>(async ({ edit: change }) => {
    const before = currentProject();
    const planned = planEdit(before, change); // throws the engine's own message on a bad edit
    if (planned.label !== "") {
      stacks.undo.push({ label: planned.label, before, after: planned.project });
      stacks.redo.length = 0;
    }
    return finish(planned.project, planned.warnings, planned.createdBoardId);
  });
  const undo = vi.fn<AtelierApi["projects"]["undo"]>(async () => {
    const step = stacks.undo.pop();
    if (!step) throw new Error("There's nothing to undo");
    stacks.redo.push(step);
    return finish(step.before);
  });
  const redo = vi.fn<AtelierApi["projects"]["redo"]>(async () => {
    const step = stacks.redo.pop();
    if (!step) throw new Error("There's nothing to redo");
    stacks.undo.push(step);
    return finish(step.after);
  });
  const history = vi.fn<AtelierApi["projects"]["history"]>(async () => historyNow());

  const api: AtelierApi = {
    auth: { status, login, cancelLogin, onLoginUrl },
    projects: { listRecent, pickFolder, create, open, saveBrain, edit, undo, redo, history, watch, unwatch, onChanged },
    account: { status: accountStatus, signUp: accountSignUp, signIn: accountSignIn, signOut: accountSignOut },
    api: { health: apiHealth },
    artifacts: { list: artifactsList, add: artifactsAdd, remove: artifactsRemove },
    openExternal,
  };
  Object.defineProperty(window, "atelier", { configurable: true, value: api });

  return {
    api,
    status,
    login,
    cancelLogin,
    onLoginUrl,
    unsubscribe,
    emitLoginUrl: (url) => urlCallback?.(url),
    listRecent,
    pickFolder,
    create,
    open,
    saveBrain,
    edit,
    undo,
    redo,
    history,
    setProject: (project) => {
      remember(project);
      served = project;
    },
    watch,
    unwatch,
    onChanged,
    unsubscribeChanged,
    emitChanged: (change) => {
      if (change.state === "ok") remember(change.project); // what a later edit works on
      for (const cb of [...changedCallbacks]) cb(change);
    },
    openExternal,
    apiHealth,
    accountStatus,
    accountSignUp,
    accountSignIn,
    accountSignOut,
    artifactsList,
    artifactsAdd,
    artifactsRemove,
  };
}

/** Rejection shaped like Electron's wrapper around a handler error. */
export function ipcError(channel: string, name: string, message: string): Error {
  return new Error(`Error invoking remote method '${channel}': ${name}: ${message}`);
}

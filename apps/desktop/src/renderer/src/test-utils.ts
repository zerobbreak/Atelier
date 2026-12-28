import { vi, type Mock } from "vitest";
import type { Project } from "@atelier/schema";
import type { AtelierApi, AuthStatus, OpenedProject, ProjectChange, RecentProject } from "../../shared/ipc.ts";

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
  const watch = vi.fn<AtelierApi["projects"]["watch"]>(async (path) => ({ path, state: "ok", project: makeProject() }));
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

  const api: AtelierApi = {
    auth: { status, login, cancelLogin, onLoginUrl },
    projects: { listRecent, pickFolder, create, open, saveBrain, watch, unwatch, onChanged },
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
    watch,
    unwatch,
    onChanged,
    unsubscribeChanged,
    emitChanged: (change) => {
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

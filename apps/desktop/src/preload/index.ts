import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS } from "../shared/channels.ts";
import type { AtelierApi, ProjectChange } from "../shared/ipc.ts";

// Events come from main, but check the shape anyway: the page only ever sees a well-formed change.
function isProjectChange(value: unknown): value is ProjectChange {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v["path"] !== "string") return false;
  if (v["seq"] !== undefined && typeof v["seq"] !== "number") return false;
  if (v["state"] === "ok") {
    if (v["revision"] !== undefined && typeof v["revision"] !== "string") return false;
    return typeof v["project"] === "object" && v["project"] !== null;
  }
  return v["state"] === "error" && typeof v["message"] === "string";
}

const api: AtelierApi = {
  auth: {
    status: () => ipcRenderer.invoke(CHANNELS.authStatus),
    login: () => ipcRenderer.invoke(CHANNELS.authLogin),
    cancelLogin: () => ipcRenderer.invoke(CHANNELS.authCancelLogin),
    onLoginUrl: (cb) => {
      const listener = (_event: unknown, url: unknown): void => {
        if (typeof url === "string") cb(url);
      };
      ipcRenderer.on(CHANNELS.authLoginUrl, listener);
      return () => {
        ipcRenderer.removeListener(CHANNELS.authLoginUrl, listener);
      };
    },
  },
  projects: {
    listRecent: () => ipcRenderer.invoke(CHANNELS.projectsListRecent),
    pickFolder: () => ipcRenderer.invoke(CHANNELS.projectsPickFolder),
    create: (input) => ipcRenderer.invoke(CHANNELS.projectsCreate, input),
    open: (path) => ipcRenderer.invoke(CHANNELS.projectsOpen, path),
    saveBrain: (input) => ipcRenderer.invoke(CHANNELS.projectsSaveBrain, input),
    edit: (input) => ipcRenderer.invoke(CHANNELS.projectsEdit, input),
    undo: (projectPath) => ipcRenderer.invoke(CHANNELS.projectsUndo, projectPath),
    redo: (projectPath) => ipcRenderer.invoke(CHANNELS.projectsRedo, projectPath),
    history: (projectPath) => ipcRenderer.invoke(CHANNELS.projectsHistory, projectPath),
    watch: (path) => ipcRenderer.invoke(CHANNELS.projectsWatch, path),
    unwatch: () => ipcRenderer.invoke(CHANNELS.projectsUnwatch),
    onChanged: (cb) => {
      const listener = (_event: unknown, change: unknown): void => {
        if (isProjectChange(change)) cb(change);
      };
      ipcRenderer.on(CHANNELS.projectsChanged, listener);
      return () => {
        ipcRenderer.removeListener(CHANNELS.projectsChanged, listener);
      };
    },
  },
  account: {
    status: () => ipcRenderer.invoke(CHANNELS.accountStatus),
    signUp: (input) => ipcRenderer.invoke(CHANNELS.accountSignUp, input),
    signIn: (input) => ipcRenderer.invoke(CHANNELS.accountSignIn, input),
    signOut: () => ipcRenderer.invoke(CHANNELS.accountSignOut),
  },
  api: {
    health: () => ipcRenderer.invoke(CHANNELS.apiHealth),
  },
  artifacts: {
    list: (projectPath) => ipcRenderer.invoke(CHANNELS.artifactsList, projectPath),
    add: (input) => ipcRenderer.invoke(CHANNELS.artifactsAdd, input),
    remove: (input) => ipcRenderer.invoke(CHANNELS.artifactsRemove, input),
  },
  openExternal: (url) => ipcRenderer.invoke(CHANNELS.openExternal, url),
};

contextBridge.exposeInMainWorld("atelier", api);

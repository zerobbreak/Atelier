import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS } from "../shared/channels.ts";
import type { AtelierDrawApi } from "../shared/handoff-ipc.ts";
import type { AgentChange, AtelierApi, ProjectChange } from "../shared/ipc.ts";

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

// Same for agent events: a plain state with lists, or a plain message.
function isAgentChange(value: unknown): value is AgentChange {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v["projectPath"] !== "string") return false;
  const state = v["state"];
  if (typeof state !== "object" || state === null) return false;
  const s = state as Record<string, unknown>;
  if (s["status"] === "broken") return typeof s["message"] === "string";
  return s["status"] === "ok" && Array.isArray(s["requests"]) && Array.isArray(s["suggestions"]) && Array.isArray(s["activity"]);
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
  agent: {
    state: (projectPath) => ipcRenderer.invoke(CHANNELS.agentState, projectPath),
    onChanged: (cb) => {
      const listener = (_event: unknown, change: unknown): void => {
        if (isAgentChange(change)) cb(change);
      };
      ipcRenderer.on(CHANNELS.agentChanged, listener);
      return () => {
        ipcRenderer.removeListener(CHANNELS.agentChanged, listener);
      };
    },
    ask: (input) => ipcRenderer.invoke(CHANNELS.agentAsk, input),
    cancelRequest: (input) => ipcRenderer.invoke(CHANNELS.agentCancelRequest, input),
    run: (input) => ipcRenderer.invoke(CHANNELS.agentRun, input),
    preview: (input) => ipcRenderer.invoke(CHANNELS.agentPreview, input),
    accept: (input) => ipcRenderer.invoke(CHANNELS.agentAccept, input),
    dismiss: (input) => ipcRenderer.invoke(CHANNELS.agentDismiss, input),
    revert: (input) => ipcRenderer.invoke(CHANNELS.agentRevert, input),
    setSelection: (input) => ipcRenderer.invoke(CHANNELS.agentSetSelection, input),
    reset: (projectPath) => ipcRenderer.invoke(CHANNELS.agentReset, projectPath),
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
  handoff: {
    agents: () => ipcRenderer.invoke(CHANNELS.handoffAgents),
    pickCodeFolder: () => ipcRenderer.invoke(CHANNELS.handoffPickCodeFolder),
    make: (input) => ipcRenderer.invoke(CHANNELS.handoffMake, input),
    launch: (input) => ipcRenderer.invoke(CHANNELS.handoffLaunch, input),
    openFolder: (input) => ipcRenderer.invoke(CHANNELS.handoffOpenFolder, input),
  },
  openExternal: (url) => ipcRenderer.invoke(CHANNELS.openExternal, url),
};

contextBridge.exposeInMainWorld("atelier", api);

// Only the hidden drawing window (the page opened with #draw) is given these two. Main answers them to that window alone,
// by the webContents it made, so this check is only so that the app's own page doesn't carry them around.
if ((globalThis as { location?: { hash?: string } }).location?.hash === "#draw") {
  const draw: AtelierDrawApi = {
    job: () => ipcRenderer.invoke(CHANNELS.handoffDrawJob),
    done: (result) => ipcRenderer.invoke(CHANNELS.handoffDrawDone, result),
  };
  contextBridge.exposeInMainWorld("atelierDraw", draw);
}

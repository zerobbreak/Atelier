import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS } from "../shared/channels.ts";
import type { AtelierApi } from "../shared/ipc.ts";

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

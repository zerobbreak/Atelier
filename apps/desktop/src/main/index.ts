import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from "electron";
import { cancelLogin, getAuthStatus, login } from "./auth.ts";
import { readProjectSnapshot } from "@atelier/project-store";
import { createAccount } from "./account.ts";
import { createApiClient } from "./api-client.ts";
import { createChangeSequence } from "./change-sequence.ts";
import { registerHandlers } from "./ipc-handlers.ts";
import { createLocalArtifacts } from "./local-artifacts.ts";
import { createProject, listRecent, openProject, readProject, saveBrain, updateProject } from "./projects.ts";
import { createProjectSessions } from "./project-session.ts";
import { watchProject } from "./project-watcher.ts";
import { publicConfig } from "./public-config.ts";
import { isAppUrl, isTrustedSender, resolveAppLocation, windowOptions } from "./window.ts";

const location = resolveAppLocation({
  isPackaged: app.isPackaged,
  rendererUrlEnv: process.env["ELECTRON_RENDERER_URL"],
  indexPath: join(__dirname, "../renderer/index.html"),
});

function createWindow(): void {
  const win = new BrowserWindow(windowOptions(join(__dirname, "../preload/index.js")));

  win.once("ready-to-show", () => win.show());

  if (location.devServerUrl) void win.loadURL(location.devServerUrl);
  else void win.loadFile(join(__dirname, "../renderer/index.html"));
}

// Applies to every webContents, including any created later.
app.on("web-contents-created", (_event, contents) => {
  // The renderer may only ever show the app. External links go through the validated app:open-external IPC.
  const guard = (event: { preventDefault(): void }, url: string): void => {
    if (!isAppUrl(url, location)) event.preventDefault();
  };
  contents.on("will-navigate", (event, url) => guard(event, url));
  contents.on("will-redirect", (event, url) => guard(event, url));
  contents.on("will-frame-navigate", (event) => guard(event, event.url));
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
});

// No database credentials live in this process. Data goes through Atelier's Neon Function, which
// checks the Neon Auth JWT this account hands out.
const account = createAccount({
  authBaseUrl: publicConfig.authBaseUrl,
  authOrigin: publicConfig.authOrigin,
  userDataDir: app.getPath("userData"),
  secretBox: {
    isAvailable: async () =>
      (await safeStorage.isAsyncEncryptionAvailable()) &&
      // On Linux without a keyring, "basic_text" is a hardcoded key: don't persist the session then.
      !(process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text"),
    encrypt: (plain) => safeStorage.encryptStringAsync(plain),
    decrypt: (encrypted) => safeStorage.decryptStringAsync(encrypted),
  },
  fetch,
  now: Date.now,
});
const apiClient = createApiClient({ apiBaseUrl: publicConfig.apiBaseUrl, account, fetch });

// One order for everything main tells the renderer about a project (edit results and watcher events alike).
const sequence = createChangeSequence();

registerHandlers(ipcMain, {
  userDataDir: app.getPath("userData"),
  isTrustedSender: (event) => isTrustedSender(event, location),
  getAuthStatus,
  login,
  cancelLogin,
  listRecent,
  createProject,
  openProject,
  pickFolder: async () => {
    const result = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    const [first] = result.filePaths;
    return result.canceled || first === undefined ? null : first;
  },
  openExternal: (url) => shell.openExternal(url),
  account,
  apiHealth: () => apiClient.health(),
  saveBrain: async (path, brain) => {
    const saved = await saveBrain(path, brain);
    sequence.write(); // so a folder read that began before this save is never sent as if it were newer
    return saved;
  },
  watchProject: (path, onChange) => watchProject(path, onChange, { readSnapshot: readProjectSnapshot, sequence }),
  editing: createProjectSessions({ sequence }),
  // Stored in the project folder. The Atelier account and Neon Function stay wired above for a later,
  // optional cloud sync, but no project data is sent to them.
  artifacts: createLocalArtifacts({
    readProject,
    updateProject: async (path, change) => {
      const saved = await updateProject(path, change);
      sequence.write();
      return saved;
    },
  }),
});

void app.whenReady().then(() => {
  // No File/Edit/View/Window bar. macOS keeps its menu: copy, paste and quit shortcuts depend on it.
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// A sign-in still running when the app quits would leave `claude auth login` (and its localhost
// callback) alive after Atelier is gone, so kill it first.
app.on("before-quit", () => {
  void cancelLogin();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

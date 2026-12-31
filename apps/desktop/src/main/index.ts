import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from "electron";
import { cancelLogin, getAuthStatus, login } from "./auth.ts";
import { readProjectSnapshot } from "@atelier/project-store";
import { createAccount } from "./account.ts";
import { createAgentService, createActivityHooks } from "./agent-service.ts";
import { createAgentRunner } from "./agent-runner.ts";
import { locateMcpServer } from "./mcp-server-path.ts";
import { createApiClient } from "./api-client.ts";
import { createChangeSequence } from "./change-sequence.ts";
import { createLauncher } from "./handoff-agents.ts";
import { createDrawer, type DrawEvent, type DrawWindow } from "./handoff-draw.ts";
import { createHandoffService } from "./handoff-service.ts";
import { registerHandlers } from "./ipc-handlers.ts";
import { createLocalArtifacts } from "./local-artifacts.ts";
import { createProject, listRecent, openProject, readProject, saveBrain, updateProject } from "./projects.ts";
import { createProjectSessions } from "./project-session.ts";
import { watchProject } from "./project-watcher.ts";
import { publicConfig } from "./public-config.ts";
import { drawWindowOptions, isAppUrl, isTrustedSender, resolveAppLocation, windowOptions } from "./window.ts";

const location = resolveAppLocation({
  isPackaged: app.isPackaged,
  rendererUrlEnv: process.env["ELECTRON_RENDERER_URL"],
  indexPath: join(__dirname, "../renderer/index.html"),
});

// The hidden window that draws pictures for a handoff. It is a copy of the app window (see drawWindowOptions) that loads the
// same page with #draw, is never shown, and is destroyed after every picture. It may call only the two draw channels.
function createDrawWindow(): DrawWindow {
  const win = new BrowserWindow(drawWindowOptions(join(__dirname, "../preload/index.js")));
  return {
    webContents: win.webContents,
    load: () =>
      new Promise<void>((resolve, reject) => {
        win.webContents.once("did-finish-load", () => resolve());
        win.webContents.once("did-fail-load", () => reject(new Error("The page didn't load")));
        if (location.devServerUrl) void win.loadURL(`${location.devServerUrl}#draw`).catch(reject);
        else void win.loadFile(join(__dirname, "../renderer/index.html"), { hash: "draw" }).catch(reject);
      }),
    destroy: () => {
      if (!win.isDestroyed()) win.destroy();
    },
  };
}

const drawer = createDrawer({
  createWindow: createDrawWindow,
  ipc: { handle: (channel, listener) => ipcMain.handle(channel, (event, ...args) => listener(event as unknown as DrawEvent, ...args)) },
  isAppUrl: (url) => isAppUrl(url, location),
});

/** The app's own windows: the hidden drawing window is not one, so it can't keep the app open or stop `activate` from opening one. */
const appWindows = (): BrowserWindow[] => BrowserWindow.getAllWindows().filter((w) => !drawer.isDrawContents(w.webContents));

function createWindow(): void {
  const win = new BrowserWindow(windowOptions(join(__dirname, "../preload/index.js")));

  win.once("ready-to-show", () => win.show());
  // A picture still being drawn when the last app window closes must not keep the app alive.
  win.on("closed", () => drawer.destroyAll());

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
const editing = createProjectSessions({ sequence, activity: createActivityHooks() });
// Runs a request in the person's own Claude Code, with the model they picked, when they press Send or Run.
const runner = createAgentRunner({
  workDir: join(app.getPath("userData"), "runs"),
  mcpServerPath: () => locateMcpServer({ appPath: app.getAppPath(), envPath: process.env["ATELIER_MCP_PATH"] }),
});
const agent = createAgentService({ sessions: editing, runner });

const handoff = createHandoffService({
  drawer,
  readProject: readProjectSnapshot,
  launcher: createLauncher(),
  pickFolder: async () => {
    const result = await dialog.showOpenDialog({ properties: ["openDirectory"], title: "Choose your code folder" });
    const [first] = result.filePaths;
    return result.canceled || first === undefined ? null : first;
  },
  openPath: (path) => shell.openPath(path),
});

registerHandlers(ipcMain, {
  userDataDir: app.getPath("userData"),
  // The hidden drawing window shows the app's page too, so it would pass the address check: it is refused here by what it is.
  isTrustedSender: (event) => {
    const id = (event.sender as { id?: unknown }).id;
    return !(typeof id === "number" && drawer.isDrawContents({ id })) && isTrustedSender(event, location);
  },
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
  watchProject: (path, onChange, onAgentChange) =>
    watchProject(path, onChange, { readSnapshot: readProjectSnapshot, sequence, ...(onAgentChange ? { onAgentChange } : {}) }),
  editing,
  agent,
  runner,
  handoff,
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
    if (appWindows().length === 0) createWindow();
  });
});

// A sign-in still running when the app quits would leave `claude auth login` (and its localhost
// callback) alive after Atelier is gone, so kill it first.
// Quitting also takes the selection file away, which needs a moment of async work (an activity line or a selection
// write may be on its way): the first quit is held back for at most 1.5 seconds, then quits for real.
let quitting = false;
app.on("before-quit", (event) => {
  void cancelLogin();
  drawer.destroyAll();
  runner.killAllSync(); // a run left going would keep spending the person's Claude limit with no window to show it
  agent.clearAllSelectionsSync(); // at once, whatever happens next
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  const timeout = new Promise<void>((done) => setTimeout(done, 1500));
  void Promise.race([Promise.all([runner.stopAll("Stopped when Atelier closed. Press Run to try again."), agent.shutdown()]).catch(() => undefined), timeout]).finally(() => app.quit());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

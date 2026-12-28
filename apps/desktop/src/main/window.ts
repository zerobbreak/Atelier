import { pathToFileURL } from "node:url";
import type { BrowserWindowConstructorOptions } from "electron";

/** Window options, including the security-critical webPreferences. Kept pure so it can be tested. */
export function windowOptions(preloadPath: string): BrowserWindowConstructorOptions {
  return {
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: "#F6F4EE",
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  };
}

export interface AppLocation {
  /** Dev server URL; only ever set when the app is not packaged. */
  devServerUrl: string | undefined;
  /** file: URL of the renderer index.html (packaged build). */
  indexUrl: string;
}

/** Decide where the app lives. ELECTRON_RENDERER_URL is ignored in a packaged app. */
export function resolveAppLocation(opts: {
  isPackaged: boolean;
  rendererUrlEnv: string | undefined;
  indexPath: string;
}): AppLocation {
  return {
    devServerUrl: opts.isPackaged ? undefined : opts.rendererUrlEnv || undefined,
    indexUrl: pathToFileURL(opts.indexPath).href,
  };
}

/**
 * True only for the app itself: the dev server origin (dev), or exactly the renderer index.html
 * (packaged), ignoring hash and query. Any other file: URL is not the app.
 */
export function isAppUrl(url: string, loc: AppLocation): boolean {
  try {
    const target = new URL(url);
    if (loc.devServerUrl) return target.origin === new URL(loc.devServerUrl).origin;
    target.hash = "";
    target.search = "";
    return target.href === loc.indexUrl;
  } catch {
    return false;
  }
}

export interface TrustCheckEvent {
  sender: { mainFrame: unknown };
  senderFrame: { url: string } | null;
}

/** An IPC call is trusted only from the main frame of a window showing the app. */
export function isTrustedSender(event: TrustCheckEvent, loc: AppLocation): boolean {
  const frame = event.senderFrame;
  return frame != null && frame === event.sender.mainFrame && isAppUrl(frame.url, loc);
}

import { CHANNELS } from "../shared/channels.ts";
import { handoffDrawDoneSchema, type HandoffDrawJob } from "../shared/handoff-ipc.ts";

// Draws one artboard at a time in a hidden window and captures it to a PNG.
//
// The window is a copy of the app window (same webPreferences, preload and page; see `drawWindowOptions`) that loads the page
// with `#draw`. It may call two things and nothing else, and only while a job is waiting for it:
//   handoff-draw:job   gives it the artboard to draw (once)
//   handoff-draw:done  says how big the page is (once)
// Who is asking is decided here, by the webContents main made, never by a value the page sends. The app's own window is
// refused on those two, and `isDrawContents` lets the app's other handlers refuse this window.

/** The longest side of a picture, in design pixels. A bigger artboard is scaled down to fit. */
export const MAX_SIDE = 4096;
/** Pictures are drawn at twice the design size. */
export const PICTURE_SCALE = 2;
/** One picture, from opening the window to the PNG. */
export const DRAW_TIMEOUT_MS = 15_000;
/** The page cannot be bigger than this to be captured at all. */
export const MAX_PAGE = 16_384;

/** A reason in plain words, safe to show. Anything else that goes wrong is turned into one of these. */
export class DrawError extends Error {}

export interface DrawDebugger {
  attach(version: string): void;
  detach(): void;
  sendCommand(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface DrawContents {
  id: number;
  mainFrame: unknown;
  debugger: DrawDebugger;
  setBackgroundThrottling(allowed: boolean): void;
}

/** What the drawer needs of a window. The real one is made in index.ts from a BrowserWindow. */
export interface DrawWindow {
  webContents: DrawContents;
  /** Loads the page with `#draw`; resolves when it has loaded, rejects when it can't. */
  load(): Promise<void>;
  destroy(): void;
}

export interface DrawIpc {
  handle(channel: string, listener: (event: DrawEvent, ...args: unknown[]) => unknown): void;
}
export interface DrawEvent {
  sender: { id: number; mainFrame: unknown };
  senderFrame: { url: string } | null;
}

export type DrawnPicture = { png: Buffer; width: number; height: number; /** Pixels of the PNG. */ pixelWidth: number; pixelHeight: number; scaled: boolean };

export interface Drawer {
  /** Draws one artboard. Rejects with a short plain reason. One at a time: calls queue up. */
  draw(job: HandoffDrawJob): Promise<DrawnPicture>;
  /** True for the webContents of a window this drawer made (and has not yet destroyed). */
  isDrawContents(contents: { id: number }): boolean;
  /** Destroys every window it made, now. Pending draws reject. */
  destroyAll(): void;
}

export interface DrawerDeps {
  createWindow(): DrawWindow;
  /** Registers the two draw channels. Called once. */
  ipc: DrawIpc;
  isAppUrl(url: string): boolean;
  timeoutMs?: number;
}

/** The size of a PNG from its header, or null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 33) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((b, i) => bytes[i] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(12) !== 0x49484452) return null; // "IHDR"
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** What the capture should be for a page of this size: the scale and the pixels the PNG will have. */
export function captureSize(width: number, height: number): { scale: number; scaled: boolean; pixelWidth: number; pixelHeight: number } {
  const fit = Math.min(1, MAX_SIDE / Math.max(width, height));
  const scale = PICTURE_SCALE * fit;
  return { scale, scaled: fit < 1, pixelWidth: Math.max(1, Math.round(width * scale)), pixelHeight: Math.max(1, Math.round(height * scale)) };
}

type Active = {
  contentsId: number;
  job: HandoffDrawJob;
  jobTaken: boolean;
  size: { width: number; height: number } | null;
  onDone: (result: { width: number; height: number } | { failed: true }) => void;
};

export function createDrawer(deps: DrawerDeps): Drawer {
  const timeoutMs = deps.timeoutMs ?? DRAW_TIMEOUT_MS;
  const ownedIds = new Set<number>();
  const windows = new Set<DrawWindow>();
  let active: Active | null = null;
  let tail: Promise<unknown> = Promise.resolve();
  let abort: (() => void) | null = null;

  /** The page of the one window that is being drawn into, asked from its main frame, at the app's own address. */
  const fromDrawWindow = (event: DrawEvent): boolean =>
    active !== null && event.sender.id === active.contentsId && event.senderFrame != null && event.senderFrame === event.sender.mainFrame && deps.isAppUrl(event.senderFrame.url);

  deps.ipc.handle(CHANNELS.handoffDrawJob, (event, ...args) => {
    if (!fromDrawWindow(event) || args.length > 0 || active === null || active.jobTaken) throw new Error("Not allowed");
    active.jobTaken = true;
    return active.job;
  });
  deps.ipc.handle(CHANNELS.handoffDrawDone, (event, ...args) => {
    if (!fromDrawWindow(event) || active === null || !active.jobTaken || active.size !== null) throw new Error("Not allowed");
    const parsed = handoffDrawDoneSchema.safeParse(args[0]);
    if (!parsed.success || args.length !== 1) throw new Error("Not allowed");
    active.onDone(parsed.data);
  });

  async function drawOne(job: HandoffDrawJob): Promise<DrawnPicture> {
    const win = deps.createWindow();
    const contents = win.webContents;
    const id = contents.id;
    windows.add(win);
    ownedIds.add(id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attached = false;
    try {
      contents.setBackgroundThrottling(false);
      const sized = new Promise<{ width: number; height: number }>((resolve, reject) => {
        active = {
          contentsId: id,
          job,
          jobTaken: false,
          size: null,
          onDone: (r) => {
            if ("failed" in r) return reject(new DrawError("The page couldn't be drawn"));
            if (active) active.size = { width: r.width, height: r.height };
            resolve({ width: r.width, height: r.height });
          },
        };
        abort = () => reject(new DrawError("Stopped"));
      });
      sized.catch(() => undefined);
      const limit = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DrawError("It took longer than 15 seconds to draw")), timeoutMs);
      });
      const size = await Promise.race([win.load().then(() => sized), sized, limit]);
      if (!(size.width >= 1 && size.height >= 1)) throw new DrawError("It has no size");
      if (size.width > MAX_PAGE || size.height > MAX_PAGE) throw new DrawError(`It is bigger than ${MAX_PAGE.toLocaleString("en-US")} pixels`);
      const width = Math.ceil(size.width);
      const height = Math.ceil(size.height);
      const want = captureSize(width, height);
      const shot = (async (): Promise<Buffer> => {
        contents.debugger.attach("1.3");
        attached = true;
        await contents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        const reply = await contents.debugger.sendCommand("Page.captureScreenshot", {
          format: "png",
          fromSurface: true,
          captureBeyondViewport: false,
          clip: { x: 0, y: 0, width, height, scale: want.scale },
        });
        const data = typeof reply === "object" && reply !== null ? (reply as { data?: unknown }).data : undefined;
        if (typeof data !== "string" || data === "") throw new DrawError("The picture came back empty");
        return Buffer.from(data, "base64");
      })();
      const png = await Promise.race([shot, limit]);
      const got = pngSize(png);
      if (got === null) throw new DrawError("The picture came back empty");
      if (Math.abs(got.width - want.pixelWidth) > 1 || Math.abs(got.height - want.pixelHeight) > 1) throw new DrawError("The picture came back at the wrong size");
      return { png, width, height, pixelWidth: got.width, pixelHeight: got.height, scaled: want.scaled };
    } catch (e) {
      throw e instanceof DrawError ? e : new DrawError("The picture couldn't be captured");
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      active = null;
      abort = null;
      if (attached) {
        try {
          contents.debugger.detach();
        } catch {
          // The window may be gone already.
        }
      }
      windows.delete(win);
      ownedIds.delete(id);
      try {
        win.destroy();
      } catch {
        // Already destroyed.
      }
    }
  }

  return {
    draw(job) {
      const run = tail.then(() => drawOne(job));
      tail = run.catch(() => undefined);
      return run;
    },
    isDrawContents: (contents) => ownedIds.has(contents.id),
    destroyAll() {
      abort?.();
      for (const win of windows) {
        try {
          win.destroy();
        } catch {
          // Already destroyed.
        }
      }
      windows.clear();
      ownedIds.clear();
    },
  };
}

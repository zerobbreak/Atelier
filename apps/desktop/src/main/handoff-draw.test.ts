import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANNELS } from "../shared/channels.ts";
import { DRAW_TIMEOUT_MS, MAX_PAGE, MAX_SIDE, captureSize, createDrawer, pngSize, type DrawEvent, type DrawWindow } from "./handoff-draw.ts";

afterEach(() => vi.useRealTimers());

/** A PNG header of the given size, with the rest filled in (enough for pngSize, which reads only the header). */
function fakePng(width: number, height: number): Buffer {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

type Calls = { method: string; params?: Record<string, unknown> }[];

function setup(options: { png?: (clip: { width: number; height: number; scale: number }) => Buffer | string; load?: () => Promise<void>; timeoutMs?: number } = {}) {
  const handlers = new Map<string, (event: DrawEvent, ...args: unknown[]) => unknown>();
  const mainFrame = { name: "main" };
  const windows: { win: DrawWindow; id: number; destroyed: boolean; calls: Calls; detached: boolean; throttling: boolean | null; frame: unknown }[] = [];
  let nextId = 100;
  const created: (() => void)[] = [];
  const drawer = createDrawer({
    ipc: { handle: (channel, listener) => void handlers.set(channel, listener) },
    isAppUrl: (url) => url.startsWith("app://index.html"),
    timeoutMs: options.timeoutMs,
    createWindow: () => {
      const id = nextId++;
      const rec = { win: null as unknown as DrawWindow, id, destroyed: false, calls: [] as Calls, detached: false, throttling: null as boolean | null, frame: mainFrame };
      rec.win = {
        webContents: {
          id,
          mainFrame,
          setBackgroundThrottling: (allowed: boolean) => void (rec.throttling = allowed),
          debugger: {
            attach: () => void rec.calls.push({ method: "attach" }),
            detach: () => void (rec.detached = true),
            sendCommand: async (method: string, params?: Record<string, unknown>) => {
              rec.calls.push({ method, ...(params !== undefined ? { params } : {}) });
              if (method === "Page.captureScreenshot") {
                const clip = (params as { clip: { width: number; height: number; scale: number } }).clip;
                const out = options.png ? options.png(clip) : fakePng(Math.round(clip.width * clip.scale), Math.round(clip.height * clip.scale));
                return { data: typeof out === "string" ? out : out.toString("base64") };
              }
              return {};
            },
          },
        },
        load: options.load ?? (async () => undefined),
        destroy: () => void (rec.destroyed = true),
      };
      windows.push(rec);
      created.forEach((f) => f());
      return rec.win;
    },
  });
  const ev = (id: number, url = "app://index.html#draw", frame: unknown = mainFrame): DrawEvent => ({ sender: { id, mainFrame }, senderFrame: { url, ...(frame === mainFrame ? {} : {}) } as never });
  // senderFrame must be the very same object as sender.mainFrame to count as the main frame
  const fromMain = (id: number, url = "app://index.html#draw"): DrawEvent => ({ sender: { id, mainFrame }, senderFrame: Object.assign(mainFrame, { url }) });
  void ev;
  return { drawer, handlers, windows, fromMain, mainFrame };
}

const job = { artboard: { id: "a" }, tokens: {}, componentBoards: [] };

describe("pngSize and captureSize", () => {
  it("reads a PNG header and refuses everything else", () => {
    expect(pngSize(fakePng(780, 1400))).toEqual({ width: 780, height: 1400 });
    expect(pngSize(Buffer.from("not a png at all, not a png at all, not a png at all"))).toBeNull();
    expect(pngSize(Buffer.alloc(0))).toBeNull();
    expect(pngSize(fakePng(0, 5))).toBeNull();
  });
  it("draws at twice the size and scales a big artboard down to fit 4096 design pixels", () => {
    expect(captureSize(390, 800)).toEqual({ scale: 2, scaled: false, pixelWidth: 780, pixelHeight: 1600 });
    const big = captureSize(1000, 8192);
    expect(big.scaled).toBe(true);
    expect(big.scale).toBeCloseTo(1, 5);
    // 8192 design pixels are fitted to 4096, which is drawn at 2x: 8192 picture pixels
    expect(big.pixelHeight).toBe(MAX_SIDE * 2);
    expect(captureSize(4096, 100).scaled).toBe(false);
    expect(captureSize(4097, 100).scaled).toBe(true);
  });
});

describe("the drawing window", () => {
  it("gives its artboard once, takes the size once, captures at 2x with a clip and destroys the window", async () => {
    const t = setup();
    const done = t.drawer.draw(job);
    await vi.waitFor(() => expect(t.windows).toHaveLength(1));
    const w = t.windows[0]!;
    expect(w.throttling).toBe(false);
    expect(t.drawer.isDrawContents({ id: w.id })).toBe(true);
    expect(t.handlers.get(CHANNELS.handoffDrawJob)!(t.fromMain(w.id))).toBe(job);
    expect(() => t.handlers.get(CHANNELS.handoffDrawJob)!(t.fromMain(w.id))).toThrow("Not allowed"); // once
    t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(w.id), { width: 390, height: 800.4 });
    const pic = await done;
    expect(pic).toMatchObject({ width: 390, height: 801, pixelWidth: 780, pixelHeight: 1602, scaled: false });
    expect(w.calls.map((c) => c.method)).toEqual(["attach", "Emulation.setDeviceMetricsOverride", "Page.captureScreenshot"]);
    expect(w.calls[1]!.params).toMatchObject({ width: 390, height: 801, deviceScaleFactor: 1 });
    expect(w.calls[2]!.params).toMatchObject({ format: "png", clip: { x: 0, y: 0, width: 390, height: 801, scale: 2 } });
    expect(w.destroyed).toBe(true);
    expect(w.detached).toBe(true);
    expect(t.drawer.isDrawContents({ id: w.id })).toBe(false);
  });

  it("answers only that window: not another window, not another frame, not another address, not before the job, not twice", async () => {
    const t = setup();
    const done = t.drawer.draw(job);
    await vi.waitFor(() => expect(t.windows).toHaveLength(1));
    const w = t.windows[0]!;
    const jobCall = t.handlers.get(CHANNELS.handoffDrawJob)!;
    const doneCall = t.handlers.get(CHANNELS.handoffDrawDone)!;
    expect(() => jobCall(t.fromMain(999))).toThrow("Not allowed"); // the app's own window
    expect(() => jobCall({ sender: { id: w.id, mainFrame: t.mainFrame }, senderFrame: { url: "app://index.html" } })).toThrow("Not allowed"); // a frame inside the page
    expect(() => jobCall({ sender: { id: w.id, mainFrame: t.mainFrame }, senderFrame: null })).toThrow("Not allowed");
    expect(() => jobCall(t.fromMain(w.id, "https://evil.example/"))).toThrow("Not allowed");
    expect(() => doneCall(t.fromMain(w.id), { width: 10, height: 10 })).toThrow("Not allowed"); // before it took the job
    jobCall(t.fromMain(w.id));
    expect(() => doneCall(t.fromMain(999), { width: 10, height: 10 })).toThrow("Not allowed");
    expect(() => doneCall(t.fromMain(w.id), { width: "10", height: 10 })).toThrow("Not allowed");
    expect(() => doneCall(t.fromMain(w.id), { width: 10, height: 10, extra: 1 })).toThrow("Not allowed");
    expect(() => doneCall(t.fromMain(w.id), { width: 10, height: 10 }, "second")).toThrow("Not allowed");
    expect(w.calls).toEqual([]); // nothing was captured for a refused call
    doneCall(t.fromMain(w.id), { width: 10, height: 10 });
    await done;
    // and after the draw is over, nobody may call
    expect(() => jobCall(t.fromMain(w.id))).toThrow("Not allowed");
    expect(() => doneCall(t.fromMain(w.id), { width: 10, height: 10 })).toThrow("Not allowed");
  });

  it("scales a big artboard to fit and reports it", async () => {
    const t = setup();
    const done = t.drawer.draw(job);
    await vi.waitFor(() => expect(t.windows).toHaveLength(1));
    const w = t.windows[0]!;
    t.handlers.get(CHANNELS.handoffDrawJob)!(t.fromMain(w.id));
    t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(w.id), { width: 800, height: 8192 });
    const pic = await done;
    expect(pic.scaled).toBe(true);
    expect(pic.pixelHeight).toBe(MAX_SIDE * 2);
  });

  it("fails and still destroys the window when the page says it failed, can't be measured, is too big, or the PNG is empty or the wrong size", async () => {
    const cases: [string, (t: ReturnType<typeof setup>, id: number) => void, Parameters<typeof setup>[0]?][] = [
      ["The page couldn't be drawn", (t, id) => t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(id), { failed: true })],
      ["It has no size", (t, id) => t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(id), { width: 0, height: 5 })],
      ["It is bigger than", (t, id) => t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(id), { width: 100, height: MAX_PAGE + 1 })],
      ["The picture came back empty", (t, id) => t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(id), { width: 10, height: 10 }), { png: () => "" }],
      ["The picture came back empty", (t, id) => t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(id), { width: 10, height: 10 }), { png: () => Buffer.from("junk") }],
      ["The picture came back at the wrong size", (t, id) => t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(id), { width: 10, height: 10 }), { png: () => fakePng(10, 10) }],
    ];
    for (const [message, act, opts] of cases) {
      const t = setup(opts);
      const done = t.drawer.draw(job);
      const failure = expect(done).rejects.toThrow(message);
      await vi.waitFor(() => expect(t.windows).toHaveLength(1));
      const w = t.windows[0]!;
      t.handlers.get(CHANNELS.handoffDrawJob)!(t.fromMain(w.id));
      act(t, w.id);
      await failure;
      expect(w.destroyed).toBe(true);
    }
  });

  it("gives up after the time limit, destroys the window, and a late answer is refused", async () => {
    vi.useFakeTimers();
    const t = setup({ load: () => new Promise<void>(() => undefined) });
    const done = t.drawer.draw(job);
    const failure = expect(done).rejects.toThrow("longer than 15 seconds");
    await vi.advanceTimersByTimeAsync(DRAW_TIMEOUT_MS + 10);
    await failure;
    const w = t.windows[0]!;
    expect(w.destroyed).toBe(true);
    expect(() => t.handlers.get(CHANNELS.handoffDrawJob)!(t.fromMain(w.id))).toThrow("Not allowed");
  });

  it("draws one at a time, each in a fresh window", async () => {
    const t = setup();
    const first = t.drawer.draw(job);
    const second = t.drawer.draw(job);
    await vi.waitFor(() => expect(t.windows).toHaveLength(1));
    const a = t.windows[0]!;
    t.handlers.get(CHANNELS.handoffDrawJob)!(t.fromMain(a.id));
    t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(a.id), { width: 10, height: 10 });
    await first;
    await vi.waitFor(() => expect(t.windows).toHaveLength(2));
    const b = t.windows[1]!;
    expect(b.id).not.toBe(a.id);
    // the first window can't answer for the second job
    expect(() => t.handlers.get(CHANNELS.handoffDrawJob)!(t.fromMain(a.id))).toThrow("Not allowed");
    t.handlers.get(CHANNELS.handoffDrawJob)!(t.fromMain(b.id));
    t.handlers.get(CHANNELS.handoffDrawDone)!(t.fromMain(b.id), { width: 10, height: 10 });
    await second;
    expect(t.windows.every((w) => w.destroyed)).toBe(true);
  });

  it("destroyAll destroys the window and stops the draw", async () => {
    const t = setup({ load: () => new Promise<void>(() => undefined) });
    const done = t.drawer.draw(job);
    const failure = expect(done).rejects.toThrow();
    await vi.waitFor(() => expect(t.windows).toHaveLength(1));
    t.drawer.destroyAll();
    await failure;
    expect(t.windows[0]!.destroyed).toBe(true);
    expect(t.drawer.isDrawContents({ id: t.windows[0]!.id })).toBe(false);
  });
});

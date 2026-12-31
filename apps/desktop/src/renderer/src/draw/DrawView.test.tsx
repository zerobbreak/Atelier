import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AtelierDrawApi } from "../../../shared/handoff-ipc.ts";
import { DrawView, fontsReady } from "./DrawView.tsx";

// The hidden window's page: asks for the job once, draws it, waits for fonts (but not for ever) and reports a size or a failure.

const text = (id: string, t: string) => ({ id, type: "text", name: id, text: t, size: { w: "hug", h: "hug" }, style: {}, children: [] });
const job = { artboard: { id: "a", type: "frame", name: "A", size: { w: 300, h: 200 }, style: {}, children: [text("t", "Hello")] }, tokens: { color: {}, space: {}, radius: {}, type: {} }, componentBoards: [] };

function install(api: Partial<AtelierDrawApi>): { job: ReturnType<typeof vi.fn>; done: ReturnType<typeof vi.fn> } {
  const j = vi.fn(api.job ?? (async () => job));
  const d = vi.fn(api.done ?? (async () => undefined));
  Object.defineProperty(window, "atelierDraw", { configurable: true, value: { job: j, done: d } });
  return { job: j, done: d };
}

beforeEach(() => {
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "atelierDraw");
  Reflect.deleteProperty(document, "fonts");
  vi.restoreAllMocks();
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 120))));

describe("DrawView", () => {
  it("asks for the job once, draws it and reports a size", async () => {
    const { job: j, done } = install({});
    render(<DrawView />);
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(j).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("draw-box").textContent).toContain("Hello");
    const arg = done.mock.calls[0]![0] as { width?: number; height?: number; failed?: true };
    // jsdom does no layout: sizes are 0, so the page reports a failure rather than a 0 by 0 picture.
    expect(arg).toEqual({ failed: true });
  });

  it("reports a failure when the job can't be had", async () => {
    const { done } = install({ job: async () => Promise.reject(new Error("no")) });
    render(<DrawView />);
    await settle();
    expect(done).toHaveBeenCalledWith({ failed: true });
  });

  it("does nothing without the draw api", async () => {
    render(<DrawView />);
    await settle();
    expect(screen.getByTestId("draw-box").childNodes.length).toBe(0);
  });

  it("reports the measured size when the page has one", async () => {
    const { done } = install({});
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 200, top: 0, left: 0, right: 300, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    render(<DrawView />);
    await waitFor(() => expect(done).toHaveBeenCalledWith({ width: 300, height: 200 }));
  });
});

describe("fontsReady", () => {
  it("returns at once when there is no font api", async () => {
    await expect(fontsReady(10, undefined)).resolves.toBeUndefined();
  });
  it("gives up after the limit when fonts never arrive", async () => {
    const t = Date.now();
    await fontsReady(40, { ready: new Promise(() => undefined) });
    expect(Date.now() - t).toBeGreaterThanOrEqual(30);
  });
  it("survives a rejected ready", async () => {
    await expect(fontsReady(40, { ready: Promise.reject(new Error("x")) })).resolves.toBeUndefined();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import type { Selection } from "@atelier/project-store";
import { createSelectionWriter, type SelectionInput } from "./selection-writer.ts";

// The timing rules of the selection writer, with a fake file so each step can be held still.

const FOLDER = "C:\\Atelier\\one";
const input = (nodeId: string): SelectionInput => ({ boardId: "b", artboardId: null, nodeId });

afterEach(() => {
  vi.useRealTimers();
});

function setup(options: { slowWrites?: boolean } = {}) {
  const log: Array<string | null> = [];
  const releases: Array<() => void> = [];
  const writer = createSelectionWriter({
    debounceMs: 150,
    resolveName: async (_f, i) => `name of ${i.nodeId}`,
    write: async (_f, selection: Selection | null) => {
      log.push(selection === null ? null : (selection.nodeId ?? ""));
      if (options.slowWrites) await new Promise<void>((done) => releases.push(done));
    },
    now: () => new Date("2026-12-01T10:00:00.000Z"),
  });
  return { writer, log, releases };
}

describe("selection writer", () => {
  it("waits 150 ms after the last change, and writes only the latest", async () => {
    vi.useFakeTimers();
    const { writer, log } = setup();
    writer.set(FOLDER, input("a"));
    await vi.advanceTimersByTimeAsync(100);
    writer.set(FOLDER, input("b"));
    await vi.advanceTimersByTimeAsync(100); // 200 ms after the first, 100 after the second
    expect(log).toEqual([]);
    writer.set(FOLDER, input("c"));
    await vi.advanceTimersByTimeAsync(149);
    expect(log).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    await writer.settled();
    expect(log).toEqual(["c"]);
  });

  it("keeps projects apart", async () => {
    vi.useFakeTimers();
    const { writer, log } = setup();
    writer.set(FOLDER, input("a"));
    writer.set("C:\\Atelier\\two", input("b"));
    await vi.advanceTimersByTimeAsync(200);
    await writer.settled();
    expect([...log].sort()).toEqual(["a", "b"]);
  });

  it("drops a write that was waiting when it is cleared", async () => {
    vi.useFakeTimers();
    const { writer, log } = setup();
    writer.set(FOLDER, input("a"));
    await vi.advanceTimersByTimeAsync(50);
    await writer.clear(FOLDER);
    await vi.advanceTimersByTimeAsync(500);
    await writer.settled();
    expect(log).toEqual([null]); // only the removal
  });

  it("waits for a write that is already running, then clears, so the selection can't come back", async () => {
    vi.useFakeTimers();
    const { writer, log, releases } = setup({ slowWrites: true });
    writer.set(FOLDER, input("a"));
    await vi.advanceTimersByTimeAsync(200);
    expect(log).toEqual(["a"]); // the write has started and is held
    const cleared = writer.clear(FOLDER);
    await vi.advanceTimersByTimeAsync(10);
    expect(log).toEqual(["a"]); // the removal waits its turn
    releases.shift()?.();
    await vi.advanceTimersByTimeAsync(10);
    expect(log).toEqual(["a", null]);
    releases.shift()?.();
    await cleared;
    expect(log).toEqual(["a", null]);
  });

  it("writes a new selection after a clear", async () => {
    vi.useFakeTimers();
    const { writer, log } = setup();
    writer.set(FOLDER, input("a"));
    await writer.clear(FOLDER);
    writer.set(FOLDER, input("b"));
    await vi.advanceTimersByTimeAsync(200);
    await writer.settled();
    expect(log).toEqual([null, "b"]);
  });

  it("does not write when the name lookup finishes after a clear", async () => {
    vi.useFakeTimers();
    const log: Array<string | null> = [];
    let finishLookup: (() => void) | undefined;
    const writer = createSelectionWriter({
      debounceMs: 150,
      resolveName: () => new Promise((done) => (finishLookup = () => done("late"))),
      write: async (_f, s) => void log.push(s === null ? null : (s.nodeId ?? "")),
    });
    writer.set(FOLDER, input("a"));
    await vi.advanceTimersByTimeAsync(200); // the lookup is running
    const cleared = writer.clear(FOLDER);
    finishLookup?.();
    await cleared;
    expect(log).toEqual([null]);
  });

  it("a failing write never throws out of the writer", async () => {
    vi.useFakeTimers();
    const writer = createSelectionWriter({
      debounceMs: 10,
      resolveName: async () => null,
      write: async () => {
        throw new Error("disk full");
      },
    });
    writer.set(FOLDER, input("a"));
    await vi.advanceTimersByTimeAsync(50);
    await expect(writer.settled()).resolves.toBeUndefined();
    await expect(writer.clear(FOLDER)).resolves.toBeUndefined();
  });
});

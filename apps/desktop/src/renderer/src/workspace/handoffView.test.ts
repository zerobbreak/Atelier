import { describe, expect, it, vi } from "vitest";
import type { HandoffRow, Node } from "@atelier/schema";
import type { AgentState } from "../../../shared/ipc.ts";
import { EXPORT_H, MAX_VISIBLE_ROWS, ROW_H, copyText, editsOnScreen, emptyNames, idsInScreen, keepVisible, panelHeight, stepIndex, tableBodyHeight, windowRange } from "./handoffView.ts";

const rowOf = (name: string, hasContent: boolean): HandoffRow => ({ key: name, boardId: "s", boardName: "S", boardIndex: 0, artboardIndex: 0, artboardId: name, name, size: "390 × hug", hasContent });
const n = (id: string, children: Node[] = []): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children });

describe("the table's size", () => {
  it("is known from the row count alone, and stops growing after six rows", () => {
    expect(tableBodyHeight(0)).toBe(72);
    expect(tableBodyHeight(1)).toBe(ROW_H);
    expect(tableBodyHeight(MAX_VISIBLE_ROWS)).toBe(MAX_VISIBLE_ROWS * ROW_H);
    expect(tableBodyHeight(5000)).toBe(MAX_VISIBLE_ROWS * ROW_H);
    expect(panelHeight(5000)).toBe(panelHeight(MAX_VISIBLE_ROWS));
    expect(panelHeight(0)).toBeLessThan(panelHeight(3));
    expect(panelHeight(3)).toBeGreaterThan(EXPORT_H);
  });
});

describe("windowRange", () => {
  it("draws what is in view and a few rows more", () => {
    expect(windowRange(0, 264, 44, 1000)).toEqual({ start: 0, end: 10 });
    expect(windowRange(4400, 264, 44, 1000)).toEqual({ start: 96, end: 110 });
  });
  it("holds to the ends and copes with odd numbers", () => {
    expect(windowRange(0, 264, 44, 0)).toEqual({ start: 0, end: 0 });
    expect(windowRange(1_000_000, 264, 44, 10).end).toBe(10);
    expect(windowRange(Number.NaN, Number.NaN, 44, 10).start).toBe(0);
    expect(windowRange(-50, 100, 0, 10)).toEqual({ start: 0, end: 0 });
    const r = windowRange(1_000_000, 264, 44, 10);
    expect(r.start).toBeLessThanOrEqual(r.end);
  });
});

describe("keepVisible and stepIndex", () => {
  it("moves the scroll by the least amount, or not at all", () => {
    expect(keepVisible(0, 264, 44, 3)).toBe(0);
    expect(keepVisible(0, 264, 44, 10)).toBe(10 * 44 + 44 - 264);
    expect(keepVisible(440, 264, 44, 2)).toBe(88);
  });
  it("steps one row and holds at the ends", () => {
    expect(stepIndex(0, -1, 5)).toBe(0);
    expect(stepIndex(4, 1, 5)).toBe(4);
    expect(stepIndex(2, 1, 5)).toBe(3);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

describe("emptyNames", () => {
  it("names the first empty screens and counts the rest", () => {
    expect(emptyNames([rowOf("a", true)])).toBe("Nothing is empty");
    expect(emptyNames([rowOf("a", false)])).toBe("a");
    expect(emptyNames([rowOf("a", false), rowOf("b", false), rowOf("c", false), rowOf("d", true), rowOf("e", false)])).toBe("a, b and 2 more");
  });
});

describe("copyText", () => {
  it("is true only when the clipboard took the text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyText("hello", { clipboard: { writeText } })).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });
  it("is false when it was refused, throws, or there is no clipboard", async () => {
    expect(await copyText("x", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("no")) } })).toBe(false);
    expect(await copyText("x", { clipboard: { writeText: () => { throw new Error("sync"); } } })).toBe(false);
    expect(await copyText("x", { clipboard: {} })).toBe(false);
    expect(await copyText("x", {})).toBe(false);
    expect(await copyText("x", undefined)).toBe(false);
  });
});

describe("one screen's activity", () => {
  it("finds the ids of a screen and everything in it", () => {
    expect([...idsInScreen(n("a", [n("b", [n("c")]), n("d")]))].sort()).toEqual(["a", "b", "c", "d"]);
  });
  const state: AgentState = {
    status: "ok",
    requests: [],
    suggestions: [
      { id: "s1", boardId: "b", nodeId: "c", status: "pending", title: "Shorter", by: "Agent", createdAt: "2026-01-01T00:00:00Z" } as never,
      { id: "s2", boardId: "b", nodeId: "x", status: "pending", title: "Elsewhere", by: "Agent", createdAt: "2026-01-01T00:00:00Z" } as never,
      { id: "s3", boardId: "b", nodeId: "c", status: "accepted", title: "Done", by: "Agent", createdAt: "2026-01-01T00:00:00Z" } as never,
    ],
    activity: [
      { id: "a1", at: "2026-01-01T00:00:00Z", by: { kind: "person" }, boardId: "b", nodeIds: ["c"], summary: "One", via: "edit", canRevert: true },
      { id: "a2", at: "2026-01-02T00:00:00Z", by: { kind: "person" }, boardId: "b", nodeIds: ["x"], summary: "Other screen", via: "edit", canRevert: true },
      { id: "a3", at: "2026-01-03T00:00:00Z", by: { kind: "person" }, boardId: "other", nodeIds: ["c"], summary: "Other board", via: "edit", canRevert: true },
      { id: "a4", at: "2026-01-04T00:00:00Z", by: { kind: "person" }, boardId: "b", nodeIds: ["a"], summary: "Two", via: "edit", canRevert: true },
    ],
  };
  it("lists waiting suggestions first, then edits, newest first, only for this screen on this board", () => {
    const items = editsOnScreen(state, "b", idsInScreen(n("a", [n("c")])));
    expect(items.map((i) => i.id)).toEqual(["s1", "a4", "a1"]);
  });
  it("is empty without a usable agent file", () => {
    expect(editsOnScreen(null, "b", new Set(["a"]))).toEqual([]);
    expect(editsOnScreen({ status: "broken", message: "x" }, "b", new Set(["a"]))).toEqual([]);
  });
});

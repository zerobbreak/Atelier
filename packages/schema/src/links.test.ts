import { describe, expect, it } from "vitest";
import { addBoardLink, BoardOpError, createEmptyProject, MAX_BOARD_LINKS, removeBoardLink, type Board, type BoardLink, type Project } from "./index.ts";

function board(id: string, kind: Board["kind"] = "screens"): Board {
  return { id, kind, name: id, chatIds: [], root: { id: "root", type: "frame", name: "Root", size: { w: 100, h: 100 }, style: {}, children: [] } };
}

function project(links: BoardLink[] = []): Project {
  const base = createEmptyProject({ id: "6f1c9d1e-2f0a-4c4e-9d6a-1d6f0a9b7c11", name: "Test", now: "2026-01-01T00:00:00.000Z" });
  return { ...base, boards: [board("a"), board("b", "flow"), board("c", "components")], links };
}

function refusal(fn: () => unknown): BoardOpError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BoardOpError);
    return e as BoardOpError;
  }
  throw new Error("expected a BoardOpError");
}

describe("addBoardLink", () => {
  it("adds a link, with or without a target node, and leaves the input alone", () => {
    const start = Object.freeze(project());
    const one = addBoardLink(start, { from: "b", to: "a", kind: "uses" });
    const two = addBoardLink(one, { from: "b", to: "a", kind: "uses", targetNode: "screenA" });
    expect(two.links).toEqual([
      { from: "b", to: "a", kind: "uses" },
      { from: "b", to: "a", kind: "uses", targetNode: "screenA" },
    ]);
    expect(start.links).toEqual([]);
    expect(two.boards).toBe(start.boards);
  });

  it("refuses boards that don't exist, a board linked to itself, and an exact duplicate", () => {
    const start = project([{ from: "b", to: "a", kind: "uses" }]);
    expect(refusal(() => addBoardLink(start, { from: "nope", to: "a", kind: "uses" })).message).toMatch(/"nope" doesn't exist/);
    expect(refusal(() => addBoardLink(start, { from: "a", to: "nope", kind: "uses" })).message).toMatch(/"nope" doesn't exist/);
    expect(refusal(() => addBoardLink(start, { from: "a", to: "a", kind: "uses" })).message).toMatch(/itself/);
    expect(refusal(() => addBoardLink(start, { from: "b", to: "a", kind: "uses" })).message).toMatch(/already/);
    // a different kind or target node is a different link
    addBoardLink(start, { from: "b", to: "a", kind: "references" });
    addBoardLink(start, { from: "b", to: "a", kind: "uses", targetNode: "x" });
  });

  it("refuses a link that isn't valid, and more than the limit", () => {
    refusal(() => addBoardLink(project(), { from: "a", to: "b", kind: "likes" } as unknown as BoardLink));
    const full = project(Array.from({ length: MAX_BOARD_LINKS }, (_, i) => ({ from: "a", to: "b", kind: "uses" as const, targetNode: `n${i}` })));
    expect(refusal(() => addBoardLink(full, { from: "b", to: "a", kind: "uses" })).message).toMatch(/limit is 1000/);
  });
});

describe("removeBoardLink", () => {
  it("removes the exact link only", () => {
    const start = project([
      { from: "b", to: "a", kind: "uses" },
      { from: "b", to: "a", kind: "uses", targetNode: "x" },
      { from: "a", to: "c", kind: "exports" },
    ]);
    const next = removeBoardLink(start, { from: "b", to: "a", kind: "uses" });
    expect(next.links).toEqual([
      { from: "b", to: "a", kind: "uses", targetNode: "x" },
      { from: "a", to: "c", kind: "exports" },
    ]);
    expect(start.links).toHaveLength(3);
  });

  it("refuses a link that isn't there", () => {
    expect(refusal(() => removeBoardLink(project(), { from: "a", to: "b", kind: "uses" })).message).toMatch(/no link/);
  });
});

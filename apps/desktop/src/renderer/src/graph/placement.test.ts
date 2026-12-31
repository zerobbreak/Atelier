import { describe, expect, it } from "vitest";
import type { BoardKind } from "@atelier/schema";
import { CARD_H, CARD_W, STACK_GAP, boundsOf, placeBoards } from "./placement.ts";
import type { Place } from "./placement.ts";

const overlaps = (a: Place, b: Place) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const noOverlaps = (places: Place[]) => {
  for (let i = 0; i < places.length; i++) for (let j = i + 1; j < places.length; j++) if (overlaps(places[i]!, places[j]!)) return false;
  return true;
};

describe("placeBoards", () => {
  it("puts one board of each kind exactly where the design has it", () => {
    const places = placeBoards(["research", "flow", "screens", "components", "handoff"]);
    expect(places.map((p) => [p.x, p.y])).toEqual([
      [64, 152],
      [384, 152],
      [704, 92],
      [704, 332],
      [424, 552],
    ]);
    expect(places.every((p) => p.w === CARD_W && p.h === CARD_H)).toBe(true);
  });

  it("gives the same places whatever order the boards are in the file", () => {
    const a = placeBoards(["handoff", "screens", "research"]);
    expect(a.map((p) => [p.x, p.y])).toEqual([
      [424, 552],
      [704, 92],
      [64, 152],
    ]);
  });

  it("is the same every time", () => {
    const kinds: BoardKind[] = ["screens", "flow", "screens", "handoff", "components", "research", "flow"];
    expect(placeBoards(kinds)).toEqual(placeBoards(kinds));
  });

  it("stacks more boards of a kind below, 72 px apart, and pushes the rest down", () => {
    const places = placeBoards(["screens", "screens", "components", "flow", "flow", "handoff"]);
    expect(places[0]!.y).toBe(92);
    expect(places[1]!.y).toBe(92 + CARD_H + STACK_GAP);
    // The components start below the last screens board.
    expect(places[2]!.y).toBe(places[1]!.y + CARD_H + STACK_GAP);
    expect(places[4]!.y).toBe(places[3]!.y + CARD_H + STACK_GAP);
    // Handoff is below the flows that share its columns.
    expect(places[5]!.y).toBe(places[4]!.y + CARD_H + STACK_GAP);
    expect(noOverlaps(places)).toBe(true);
  });

  it("has no overlaps with 100 boards, several of each kind", () => {
    const kinds: BoardKind[] = ["research", "flow", "screens", "components", "handoff"];
    const list = Array.from({ length: 100 }, (_, i) => kinds[(i * 7) % 5]!);
    const places = placeBoards(list);
    expect(places).toHaveLength(100);
    expect(noOverlaps(places)).toBe(true);
  });

  it("has no overlaps with 100 boards of one kind", () => {
    for (const kind of ["research", "flow", "screens", "components", "handoff"] as const) {
      expect(noOverlaps(placeBoards(Array<BoardKind>(100).fill(kind)))).toBe(true);
    }
  });

  it("copes with no boards, and with a kind the file should not have", () => {
    expect(placeBoards([])).toEqual([]);
    expect(boundsOf([])).toBeNull();
    const odd = placeBoards(["constructor" as BoardKind, "screens"]);
    expect(odd[0]!.x).toBe(704);
    expect(noOverlaps(odd)).toBe(true);
  });

  it("bounds hold every card", () => {
    const places = placeBoards(["research", "flow", "screens", "components", "handoff"]);
    expect(boundsOf(places)).toEqual({ x: 64, y: 92, w: 880, h: 628 });
  });
});

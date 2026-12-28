import { describe, expect, it } from "vitest";
import type { Board, Node } from "@atelier/schema";
import { ARTBOARD_GAP, DEFAULT_ARTBOARD_WIDTH, flowNodeId, placeArtboards } from "./placement.ts";

const frame = (id: string, w: Node["size"]["w"] = "hug", children: Node[] = []): Node => ({
  id,
  type: "frame",
  name: id,
  size: { w, h: "hug" },
  style: {},
  children,
});

const boardOf = (artboards: Node[], layout?: Board["layout"]): Board => ({
  id: "b",
  kind: "screens",
  name: "Board",
  chatIds: [],
  root: frame("root", "fill", artboards),
  ...(layout ? { layout } : {}),
});

describe("placeArtboards", () => {
  it("puts unplaced artboards in a row from 0,0, spaced by their widths and 80px", () => {
    const board = boardOf([frame("a", 300), frame("b", 500), frame("c", 200)]);
    expect(placeArtboards(board)).toEqual([
      { x: 0, y: 0 },
      { x: 300 + ARTBOARD_GAP, y: 0 },
      { x: 300 + ARTBOARD_GAP + 500 + ARTBOARD_GAP, y: 0 },
    ]);
  });

  it("uses a placed artboard's saved position and puts the rest right of everything placed, level with the top", () => {
    const board = boardOf([frame("a", 300), frame("b", 200), frame("c", 100), frame("d", 100)], {
      a: { x: 100, y: 50 },
      c: { x: 1000, y: -20 },
    });
    expect(placeArtboards(board)).toEqual([
      { x: 100, y: 50 },
      { x: 1000 + 100 + ARTBOARD_GAP, y: -20 }, // right edge of c is 1100
      { x: 1000, y: -20 },
      { x: 1180 + 200 + ARTBOARD_GAP, y: -20 },
    ]);
  });

  it("takes the width from size.w, then the measured width, then 400", () => {
    const board = boardOf([frame("a", "hug"), frame("b", "fill"), frame("c", 250), frame("d", "hug")]);
    const measured = { [flowNodeId(0, "a")]: 120 };
    const at = placeArtboards(board, measured);
    expect(at[1]!.x).toBe(120 + ARTBOARD_GAP); // measured
    expect(at[2]!.x).toBe(120 + ARTBOARD_GAP + DEFAULT_ARTBOARD_WIDTH + ARTBOARD_GAP); // fill, not measured: 400
    expect(at[3]!.x).toBe(at[2]!.x + 250 + ARTBOARD_GAP); // numeric wins
  });

  it("ignores measured widths that are not usable numbers", () => {
    const board = boardOf([frame("a"), frame("b")]);
    expect(placeArtboards(board, { [flowNodeId(0, "a")]: Number.NaN })[1]!.x).toBe(DEFAULT_ARTBOARD_WIDTH + ARTBOARD_GAP);
    expect(placeArtboards(board, { [flowNodeId(0, "a")]: -5 })[1]!.x).toBe(DEFAULT_ARTBOARD_WIDTH + ARTBOARD_GAP);
  });

  it("reads layout through own keys only (no prototype names)", () => {
    const board = boardOf([frame("constructor", 100), frame("toString", 100)]);
    expect(placeArtboards(board)).toEqual([
      { x: 0, y: 0 },
      { x: 100 + ARTBOARD_GAP, y: 0 },
    ]);
  });

  it("ignores layout entries for ids that are not artboards", () => {
    const board = boardOf([frame("a", 100)], { ghost: { x: 5000, y: 5000 } });
    expect(placeArtboards(board)).toEqual([{ x: 0, y: 0 }]);
  });

  it("with the root as the only artboard, places it at its saved spot or 0,0", () => {
    const lone: Board = { ...boardOf([]), root: { ...frame("root", 200), children: [{ ...frame("t", 10), type: "text", text: "x" }] } };
    expect(placeArtboards(lone)).toEqual([{ x: 0, y: 0 }]);
    expect(placeArtboards({ ...lone, layout: { root: { x: 7, y: 9 } } })).toEqual([{ x: 7, y: 9 }]);
  });

  it("when an id repeats, only the first one uses the saved position and the rest are placed in the row", () => {
    const board = boardOf([frame("a", 100), frame("a", 100), frame("b", 100)], { a: { x: 10, y: 20 } });
    expect(placeArtboards(board)).toEqual([
      { x: 10, y: 20 },
      { x: 10 + 100 + ARTBOARD_GAP, y: 20 },
      { x: 10 + 100 + ARTBOARD_GAP + 100 + ARTBOARD_GAP, y: 20 },
    ]);
  });

  it("returns nothing for a board with no usable root", () => {
    expect(placeArtboards({ ...boardOf([]), root: null } as unknown as Board)).toEqual([]);
  });
});

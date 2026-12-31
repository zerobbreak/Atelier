import { describe, expect, it } from "vitest";
import { PANEL_GAP, panelHeight } from "../workspace/handoffView.ts";
import { panelPlace } from "./handoffCanvas.ts";

describe("where the panel sits", () => {
  it("is above the topmost artboard and level with the leftmost, leaving the artboards where they are", () => {
    const places = [
      { x: 100, y: 50 },
      { x: 600, y: -20 },
    ];
    const place = panelPlace(places, 2, 4);
    expect(place.height).toBe(panelHeight(4));
    expect(place.x).toBe(100);
    expect(place.y).toBe(-20 - PANEL_GAP - place.height);
    expect(places).toEqual([{ x: 100, y: 50 }, { x: 600, y: -20 }]);
  });
  it("starts at the origin when the board has no artboards of its own", () => {
    expect(panelPlace([], 0, 0)).toEqual({ x: 0, y: 0, height: panelHeight(0) });
    expect(panelPlace([{ x: 5, y: 5 }], 0, 3).y).toBe(0);
  });
  it("only counts the artboards there are, and ignores places that are not numbers", () => {
    const place = panelPlace([{ x: Number.NaN, y: 0 }, { x: 40, y: 10 }, { x: -900, y: -900 }], 2, 1);
    expect(place.x).toBe(40);
    expect(place.y).toBe(10 - PANEL_GAP - place.height);
  });
  it("is quick with thousands of artboards", () => {
    const many = Array.from({ length: 20000 }, (_, i) => ({ x: i, y: -i }));
    expect(panelPlace(many, many.length, 100).x).toBe(0);
  });
});

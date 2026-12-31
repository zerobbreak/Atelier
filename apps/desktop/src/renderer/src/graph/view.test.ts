import { describe, expect, it } from "vitest";
import type { BoardKind } from "@atelier/schema";
import { MIN_ZOOM, centreOn, fitAll, firstView, revealPlace } from "./view.ts";
import { placeBoards } from "./placement.ts";

const one = placeBoards(["research", "flow", "screens", "components", "handoff"]);

describe("firstView", () => {
  it("is exactly 100 percent from the corner when the design's graph fits (1440 x 900: a 1080 x 852 canvas)", () => {
    expect(firstView(one, { w: 1080, h: 852 })).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("shrinks and centres when the cards don't fit (1280 x 672: a 920 x 624 canvas)", () => {
    const view = firstView(one, { w: 920, h: 624 });
    expect(view.zoom).toBeLessThan(1);
    expect(view.zoom).toBeGreaterThan(0.6);
    // Every card is inside the canvas.
    for (const p of one) {
      expect(p.x * view.zoom + view.x).toBeGreaterThanOrEqual(0);
      expect((p.x + p.w) * view.zoom + view.x).toBeLessThanOrEqual(920);
      expect(p.y * view.zoom + view.y).toBeGreaterThanOrEqual(72 - 0.001);
      expect((p.y + p.h) * view.zoom + view.y).toBeLessThanOrEqual(624 - 72);
    }
  });

  it("shows every card of 100 boards, with a zoom the graph can reach", () => {
    const kinds: BoardKind[] = Array(100).fill("screens");
    const places = placeBoards(kinds);
    const view = firstView(places, { w: 1080, h: 852 });
    expect(view.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
    expect(view.zoom).toBeLessThan(0.1);
    const last = places[99]!;
    expect((last.y + last.h) * view.zoom + view.y).toBeLessThanOrEqual(852);
  });

  it("is the plain view with no cards or no size yet", () => {
    expect(firstView([], { w: 1000, h: 800 })).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(firstView(one, { w: 0, h: 0 })).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe("fitAll, centreOn and revealPlace", () => {
  it("fit never zooms in past 100 percent", () => {
    expect(fitAll(placeBoards(["screens"]), { w: 3000, h: 2000 }).zoom).toBe(1);
  });

  it("centres a card without changing the zoom", () => {
    const v = centreOn(one[2]!, { x: 0, y: 0, zoom: 0.5 }, { w: 1000, h: 800 });
    expect(v.zoom).toBe(0.5);
    expect((one[2]!.x + 120) * 0.5 + v.x).toBeCloseTo(500);
  });

  it("pans only when the card is out of view", () => {
    const view = { x: 0, y: 0, zoom: 1 };
    expect(revealPlace(one[0]!, view, { w: 1080, h: 852 })).toBe(view);
    const moved = revealPlace(one[4]!, { x: 0, y: -800, zoom: 1 }, { w: 1080, h: 852 });
    expect(moved.y).toBeGreaterThan(-800);
    expect(moved.zoom).toBe(1);
  });
});

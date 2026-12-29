import { describe, expect, it } from "vitest";
import { CARD_GAP, CHIP_GAP, EDGE, placeCard, placeDistance, placeQuickBar, placeSizeChip, revealDelta, showHandles } from "./overlay.ts";

const pane = { w: 800, h: 600 };
const chip = { w: 60, h: 20 };

describe("placeSizeChip", () => {
  it("centres the chip 7px below the selection", () => {
    expect(placeSizeChip({ x: 100, y: 100, w: 200, h: 40 }, chip, pane)).toEqual({ x: 170, y: 100 + 40 + CHIP_GAP });
  });

  it("flips above when there is no room below", () => {
    expect(placeSizeChip({ x: 100, y: 540, w: 200, h: 40 }, chip, pane)).toEqual({ x: 170, y: 540 - CHIP_GAP - 20 });
  });

  it("hides when it fits neither below nor above", () => {
    expect(placeSizeChip({ x: 100, y: 0, w: 200, h: 600 }, chip, pane)).toBeNull();
  });

  it("stays inside the pane sideways", () => {
    expect(placeSizeChip({ x: -50, y: 100, w: 20, h: 20 }, chip, pane)!.x).toBe(EDGE);
    expect(placeSizeChip({ x: 790, y: 100, w: 20, h: 20 }, chip, pane)!.x).toBe(800 - 60 - EDGE);
  });
});

describe("placeDistance", () => {
  const artboard = { x: 60, y: 0, w: 300, h: 500 };

  it("draws the line from the artboard's edge to the selection and puts the chip outside the artboard", () => {
    const mark = placeDistance({ x: 90, y: 300, w: 100, h: 40 }, artboard, { w: 24, h: 20 }, pane)!;
    expect(mark.line).toEqual({ x: 60, y: 320, w: 30 });
    expect(mark.chip).toEqual({ x: 60 - 4 - 24, y: 310 });
  });

  it("hides when the edges nearly touch, or the artboard's edge or the middle is out of the pane", () => {
    expect(placeDistance({ x: 63, y: 300, w: 100, h: 40 }, artboard, { w: 24, h: 20 }, pane)).toBeNull();
    expect(placeDistance({ x: 90, y: 300, w: 100, h: 40 }, { ...artboard, x: -20 }, { w: 24, h: 20 }, pane)).toBeNull();
    expect(placeDistance({ x: 90, y: 590, w: 100, h: 40 }, artboard, { w: 24, h: 20 }, pane)).toBeNull();
  });

  it("keeps the line but drops the chip when there is no room left of the artboard", () => {
    const mark = placeDistance({ x: 50, y: 300, w: 100, h: 40 }, { ...artboard, x: 10 }, { w: 24, h: 20 }, pane)!;
    expect(mark.line.w).toBe(40);
    expect(mark.chip).toBeNull();
  });
});

describe("placeQuickBar", () => {
  const bar = { w: 400, h: 44 };
  it("sits above the selection", () => {
    expect(placeQuickBar({ x: 100, y: 300, w: 200, h: 40 }, bar, pane, 20)).toEqual({ x: 100, y: 300 - 8 - 44 });
  });
  it("goes below the size chip when there is no room above", () => {
    expect(placeQuickBar({ x: 100, y: 20, w: 200, h: 40 }, bar, pane, 20)).toEqual({ x: 100, y: 20 + 40 + CHIP_GAP + 20 + 8 });
  });
  it("stays at the top of the pane when there is room nowhere, and inside it sideways", () => {
    expect(placeQuickBar({ x: 700, y: 10, w: 100, h: 580 }, bar, pane, 20)).toEqual({ x: 800 - 400 - EDGE, y: EDGE });
  });
});

describe("handles and reveal", () => {
  it("handles are for nodes at least 20px on both sides", () => {
    expect(showHandles({ x: 0, y: 0, w: 20, h: 20 })).toBe(true);
    expect(showHandles({ x: 0, y: 0, w: 300, h: 19 })).toBe(false);
  });

  it("reveal moves nothing for a part that is fully in view", () => {
    expect(revealDelta({ x: 10, y: 10, w: 100, h: 100 }, pane)).toEqual({ x: 0, y: 0 });
  });

  it("reveal brings an off-screen part in with a margin, never touching the zoom", () => {
    expect(revealDelta({ x: 900, y: 100, w: 100, h: 100 }, pane)).toEqual({ x: 800 - 40 - 1000, y: 0 });
    expect(revealDelta({ x: -300, y: -200, w: 100, h: 100 }, pane)).toEqual({ x: 40 + 300, y: 40 + 200 });
  });

  it("reveal aligns the top left of a part bigger than the pane", () => {
    expect(revealDelta({ x: -100, y: 50, w: 2000, h: 100 }, pane)).toEqual({ x: 140, y: 0 });
  });
});

describe("revealDelta with the prompt bar in the way", () => {
  it("brings a part up above the bar instead of leaving it behind it", () => {
    // 600 high, the bar covers the bottom 140: a part at y 450..500 is "in view" without the inset, behind the bar with it.
    expect(revealDelta({ x: 100, y: 450, w: 100, h: 50 }, pane, 40, 0)).toEqual({ x: 0, y: 0 });
    expect(revealDelta({ x: 100, y: 450, w: 100, h: 50 }, pane, 40, 140).y).toBeLessThan(0);
  });

  it("ignores an inset that would take half the pane or more", () => {
    expect(revealDelta({ x: 100, y: 400, w: 100, h: 50 }, pane, 40, 400)).toEqual({ x: 0, y: 0 });
  });
});

describe("placeCard", () => {
  it("tries below first when asked, and still goes above when there is no room below", () => {
    const size = { w: 200, h: 100 };
    const room = { w: 800, h: 600 };
    expect(placeCard({ x: 300, y: 300, w: 100, h: 40 }, size, room, { belowFirst: true }).side).toBe("below");
    expect(placeCard({ x: 300, y: 400, w: 100, h: 40 }, size, room, { belowFirst: true, reserveBottom: 150 }).side).toBe("above");
  });

  const card = { w: 304, h: 150 };

  it("goes above the selection, centred, when there is room", () => {
    const place = placeCard({ x: 300, y: 300, w: 100, h: 40 }, card, pane);
    expect(place.side).toBe("above");
    expect(place.y).toBe(300 - CARD_GAP - 150);
    expect(place.x).toBe(350 - 152);
  });

  it("flips below when there is no room above, leaving room for the size chip", () => {
    const place = placeCard({ x: 300, y: 40, w: 100, h: 40 }, card, pane, { belowGap: 35 });
    expect(place.side).toBe("below");
    expect(place.y).toBe(40 + 40 + 35);
  });

  it("keeps clear of the quick bar above the selection", () => {
    const place = placeCard({ x: 300, y: 300, w: 100, h: 40 }, card, pane, { aboveGap: 60 });
    expect(place.y).toBe(300 - 60 - 150);
  });

  it("stays out of the room kept for the prompt bar when it can", () => {
    // Below would put it at 460..610, over the bottom 140. Above fits, so it goes above.
    const place = placeCard({ x: 300, y: 200, w: 100, h: 40 }, card, pane, { reserveBottom: 140 });
    expect(place.side).toBe("above");
  });

  it("goes beside the selection when above and below do not fit", () => {
    const place = placeCard({ x: 50, y: 150, w: 100, h: 300 }, card, { w: 800, h: 460 });
    expect(place.side).toBe("right");
    expect(place.x).toBe(150 + CARD_GAP);
  });

  it("stays inside the pane sideways", () => {
    const place = placeCard({ x: 760, y: 300, w: 30, h: 30 }, card, pane);
    expect(place.x + card.w).toBeLessThanOrEqual(pane.w - EDGE);
    expect(place.arrowX).toBeGreaterThanOrEqual(16);
    expect(place.arrowX).toBeLessThanOrEqual(card.w - 16);
  });

  it("goes inside a selection that fills the pane, and never leaves the pane", () => {
    const place = placeCard({ x: -50, y: -50, w: 1000, h: 800 }, card, pane);
    expect(place.side).toBe("inside");
    expect(place.x).toBeGreaterThanOrEqual(EDGE);
    expect(place.y).toBeGreaterThanOrEqual(EDGE);
    expect(place.y + card.h).toBeLessThanOrEqual(pane.h - EDGE);
  });

  it("goes over the foot of a tall selection rather than under the prompt bar", () => {
    // Below would leave the pane's last 140px to share with the prompt bar, which covers the card's buttons.
    const place = placeCard({ x: 24, y: 24, w: 330, h: 318 }, card, { w: 600, h: 544 }, { reserveBottom: 140, belowGap: 35 });
    expect(place.side).toBe("inside");
    expect(place.y).toBeGreaterThan(24);
    expect(place.y + card.h).toBeLessThanOrEqual(544 - 140 - EDGE);
  });

  it("falls back to leaving the reserve rather than going nowhere", () => {
    const place = placeCard({ x: 300, y: 40, w: 100, h: 500 }, card, { w: 800, h: 560 }, { reserveBottom: 140 });
    expect(place.y + card.h).toBeLessThanOrEqual(560 - EDGE);
  });
});

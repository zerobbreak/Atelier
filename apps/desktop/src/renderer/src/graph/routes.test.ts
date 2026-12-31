import { describe, expect, it } from "vitest";
import { placeBoards } from "./placement.ts";
import { defaultSides, portAt, routeLink } from "./routes.ts";

const [research, flows, screens, components, handoff] = placeBoards(["research", "flow", "screens", "components", "handoff"]) as [
  ReturnType<typeof placeBoards>[number],
  ReturnType<typeof placeBoards>[number],
  ReturnType<typeof placeBoards>[number],
  ReturnType<typeof placeBoards>[number],
  ReturnType<typeof placeBoards>[number],
];

describe("routeLink", () => {
  it("joins side to side along the longer gap, as the design does", () => {
    expect(defaultSides(research, flows)).toEqual({ fromSide: "right", toSide: "left" });
    expect(defaultSides(flows, screens)).toEqual({ fromSide: "right", toSide: "left" });
    expect(defaultSides(flows, components)).toEqual({ fromSide: "right", toSide: "left" });
    expect(defaultSides(components, handoff)).toEqual({ fromSide: "bottom", toSide: "top" });
    expect(defaultSides(handoff, components)).toEqual({ fromSide: "top", toSide: "bottom" });
  });

  it("leaves one card from its port and arrives at the other's", () => {
    const route = routeLink(flows, screens);
    expect(route.curve.p0).toEqual(portAt(flows, "right"));
    expect(route.curve.p3).toEqual(portAt(screens, "left"));
    expect(route.d).toBe("M624 236 C664 236 664 176 704 176");
  });

  it("puts the label at the middle", () => {
    const route = routeLink(research, flows);
    expect(route.mid).toEqual({ x: 344, y: 236 });
  });

  it("keeps links between the same two cards apart, whichever way they point", () => {
    const a = routeLink(research, flows, { lane: 0, lanes: 2 });
    const b = routeLink(flows, research, { lane: 1, lanes: 2 });
    expect(a.mid.y).not.toBe(b.mid.y);
    expect(Math.abs(a.mid.y - b.mid.y)).toBeGreaterThanOrEqual(20);
    const single = routeLink(research, flows, { lane: 0, lanes: 1 });
    expect(single.mid.y).toBe(236);
  });

  it("goes round the outside when a card is in the way", () => {
    const direct = routeLink(screens, handoff);
    expect(direct.fromSide).toBe("bottom");
    const round = routeLink(screens, handoff, { others: [research, flows, components] });
    expect(round.fromSide).toBe("right");
    expect(round.toSide).toBe("right");
    // The bulge stays clear of the card it avoids.
    expect(Math.max(round.curve.c1.x, round.curve.c2.x)).toBeGreaterThan(components.x + components.w);
  });

  it("makes a path for any two places, even on top of each other", () => {
    const r = routeLink(screens, screens);
    expect(r.d).toMatch(/^M-?[\d.]+ -?[\d.]+ C/);
    expect(Number.isFinite(r.mid.x) && Number.isFinite(r.mid.y)).toBe(true);
  });
});

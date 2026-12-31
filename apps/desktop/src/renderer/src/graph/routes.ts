import type { Place } from "./placement.ts";

// How a link is drawn between two cards: a smooth curve that leaves one side of a card and arrives at a side of the other,
// with its label at the middle. Pure: cards in, numbers out. The same rule draws the picture and places the ports.

export type Side = "left" | "right" | "top" | "bottom";
export type Pt = { x: number; y: number };

/** A cubic curve: start, two control points, end. */
export type Curve = { p0: Pt; c1: Pt; c2: Pt; p3: Pt };

export type Route = {
  fromSide: Side;
  toSide: Side;
  curve: Curve;
  /** The SVG path data. */
  d: string;
  /** Where the label pill is centred. */
  mid: Pt;
};

/** How far a curve leaves a card straight out before it bends. */
const REACH = 40;
/** The space between two links that join the same two cards. */
export const LANE_GAP = 28;

const DIR: Record<Side, Pt> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };

/** The middle of one side of a card: where its port is. */
export function portAt(place: Place, side: Side): Pt {
  switch (side) {
    case "left":
      return { x: place.x, y: place.y + place.h / 2 };
    case "right":
      return { x: place.x + place.w, y: place.y + place.h / 2 };
    case "top":
      return { x: place.x + place.w / 2, y: place.y };
    case "bottom":
      return { x: place.x + place.w / 2, y: place.y + place.h };
  }
}

const at = (c: Curve, t: number): Pt => {
  const u = 1 - t;
  const f = (a: number, b: number, c2: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c2 + t * t * t * d;
  return { x: f(c.p0.x, c.c1.x, c.c2.x, c.p3.x), y: f(c.p0.y, c.c1.y, c.c2.y, c.p3.y) };
};

const round = (n: number): number => Math.round(n * 100) / 100;

function curveFor(from: Place, to: Place, fromSide: Side, toSide: Side, shift: Pt, reach = REACH): Curve {
  const p0 = portAt(from, fromSide);
  const p3 = portAt(to, toSide);
  const a = DIR[fromSide];
  const b = DIR[toSide];
  return {
    p0,
    p3,
    c1: { x: p0.x + a.x * reach + shift.x, y: p0.y + a.y * reach + shift.y },
    c2: { x: p3.x + b.x * reach + shift.x, y: p3.y + b.y * reach + shift.y },
  };
}

/** A curve that leaves and arrives on the same side of both cards, bulging out beyond the farther one. */
function loopCurve(from: Place, to: Place, side: Side, out: number): Curve {
  const p0 = portAt(from, side);
  const p3 = portAt(to, side);
  switch (side) {
    case "right": {
      const x = Math.max(p0.x, p3.x) + out;
      return { p0, p3, c1: { x, y: p0.y }, c2: { x, y: p3.y } };
    }
    case "left": {
      const x = Math.min(p0.x, p3.x) - out;
      return { p0, p3, c1: { x, y: p0.y }, c2: { x, y: p3.y } };
    }
    case "bottom": {
      const y = Math.max(p0.y, p3.y) + out;
      return { p0, p3, c1: { x: p0.x, y }, c2: { x: p3.x, y } };
    }
    case "top": {
      const y = Math.min(p0.y, p3.y) - out;
      return { p0, p3, c1: { x: p0.x, y }, c2: { x: p3.x, y } };
    }
  }
}

/** The sides a link would use if nothing were in the way: along the longer gap between the two cards. */
export function defaultSides(from: Place, to: Place): { fromSide: Side; toSide: Side } {
  const gapX = to.x >= from.x + from.w ? to.x - (from.x + from.w) : to.x + to.w <= from.x ? from.x - (to.x + to.w) : -1;
  const gapY = to.y >= from.y + from.h ? to.y - (from.y + from.h) : to.y + to.h <= from.y ? from.y - (to.y + to.h) : -1;
  const goesRight = to.x + to.w / 2 >= from.x + from.w / 2;
  const goesDown = to.y + to.h / 2 >= from.y + from.h / 2;
  const horizontal = { fromSide: goesRight ? "right" : "left", toSide: goesRight ? "left" : "right" } as const;
  const vertical = { fromSide: goesDown ? "bottom" : "top", toSide: goesDown ? "top" : "bottom" } as const;
  if (gapX < 0 && gapY < 0) return horizontal; // the cards overlap: any way is as good
  if (gapY < 0) return horizontal;
  if (gapX < 0) return vertical;
  return gapX >= gapY ? horizontal : vertical;
}

/** Whether the curve passes through a card (sampled; a small margin keeps a curve that only grazes a card clear). */
function crosses(curve: Curve, cards: readonly Place[]): boolean {
  const margin = 4;
  for (let i = 1; i < 24; i++) {
    const p = at(curve, i / 24);
    for (const c of cards) {
      if (p.x > c.x - margin && p.x < c.x + c.w + margin && p.y > c.y - margin && p.y < c.y + c.h + margin) return true;
    }
  }
  return false;
}

/**
 * The route of one link. `lane` and `lanes` say which of the links between this pair of cards it is, so they don't lie on top of
 * each other (the sideways shift is in the page's own directions, so a link and the one that goes back never share a lane).
 * `others` are the cards in the way: a route that would pass through one goes round the outside instead, when that is clear.
 */
export function routeLink(
  from: Place,
  to: Place,
  options: { lane?: number; lanes?: number; others?: readonly Place[] } = {},
): Route {
  const { lane = 0, lanes = 1, others = [] } = options;
  const first = defaultSides(from, to);
  const offset = (lane - (lanes - 1) / 2) * LANE_GAP;

  const attempt = (fromSide: Side, toSide: Side, reach: number): { curve: Curve; fromSide: Side; toSide: Side } => {
    const a = DIR[fromSide];
    const across = a.x !== 0 ? { x: 0, y: 1 } : { x: 1, y: 0 };
    return { curve: curveFor(from, to, fromSide, toSide, { x: across.x * offset, y: across.y * offset }, reach), fromSide, toSide };
  };

  let chosen = attempt(first.fromSide, first.toSide, REACH);
  if (others.length > 0 && crosses(chosen.curve, others)) {
    // Round the outside: both ends on the same side, with the curve bulging past both cards. Try the right first (as the
    // design does), then the left, the bottom and the top.
    search: for (const side of ["right", "left", "bottom", "top"] as const) {
      for (const out of [64, 128, 192, 256]) {
        const loop = { curve: loopCurve(from, to, side, out + Math.abs(offset)), fromSide: side, toSide: side };
        if (!crosses(loop.curve, others)) {
          chosen = loop;
          break search;
        }
      }
    }
  }
  const { curve } = chosen;
  const d = `M${round(curve.p0.x)} ${round(curve.p0.y)} C${round(curve.c1.x)} ${round(curve.c1.y)} ${round(curve.c2.x)} ${round(curve.c2.y)} ${round(curve.p3.x)} ${round(curve.p3.y)}`;
  const mid = at(curve, 0.5);
  return { fromSide: chosen.fromSide, toSide: chosen.toSide, curve, d, mid: { x: round(mid.x), y: round(mid.y) } };
}

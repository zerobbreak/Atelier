// Where the steps of one flow, their arrows and their pills go. Pure and deterministic: the same flow gives the same
// places, and nothing here reads names or the order of rows saved anywhere, so adding or renaming a step moves nothing
// that does not have to move. Nothing is saved in the file.
//
// The plan, in canvas units (the same at every zoom):
//   - Steps sit in cells: a column every COL_PITCH and a row every ROW_PITCH, so there is a 26 wide lane between
//     columns and a 144 high lane between rows. Arrows run in those lanes, never over a card.
//   - The main path (see flow-check.ts) is row 0, left to right. A branch of a step on row 0 starts in that step's
//     column one row down; a branch of a step further down goes on to the right. Steps no arrow reaches from the main
//     path start a new band below; steps with no arrows wait in a grid below that.
//   - An arrow leaves the side of a card that faces where it is going and enters the side that faces where it came
//     from. Where several arrows share a side they get their own places along it, and where several run along one
//     lane they get their own lines.

import { warningPill } from "@atelier/schema";
import type { FlowReport } from "@atelier/schema";

export const CARD_W = 112;
export const CARD_H = 76;
/** Between the left edges of neighbouring columns. */
export const COL_PITCH = 138;
/** Between the top edges of neighbouring rows. */
export const ROW_PITCH = 220;
/** Where the first cell is while the parts are being placed. The box is cut to what is drawn at the end (see TOP_PAD). */
const PAD_X = 48;
const PAD_Y = 96;
/** Room above the highest part of a flow, under its name. */
export const TOP_PAD = 24;
export const PILL_H = 20;
export const MAX_PILL_W = 200;
export const WARNING_H = 28;
/** How many steps wait side by side in the grid of steps with no arrows. */
export const GRID_COLUMNS = 8;

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

export type LayoutStep = { id: string; duplicate: boolean };
export type LayoutArrow = { index: number; from: string; to: string; kind: "next" | "return"; label: string };
export type LayoutWarning = { stepId: string; text: string };

export type LayoutInput = {
  steps: readonly LayoutStep[];
  arrows: readonly LayoutArrow[];
  mainPath: readonly string[];
  warnings: readonly LayoutWarning[];
  /** Step ids whose screen is missing: an arrow to one is dashed. */
  missing: ReadonlySet<string>;
};

export type PlacedArrow = { points: Point[]; dashed: boolean; pill: Rect | null };

export type FlowLayout = {
  /** Parallel to `input.steps`. */
  cards: Rect[];
  cells: { col: number; row: number }[];
  /** Parallel to `input.arrows`. */
  arrows: PlacedArrow[];
  /** Parallel to `input.warnings`. */
  warnings: Rect[];
  /** The box that holds everything, from 0,0. */
  width: number;
  height: number;
};

// ---- text sizes: estimated on purpose, then drawn at exactly this width, so what is tested is what is drawn ----

/** The width of an arrow's label pill (12px text, 8px padding each side, one line). */
export const pillWidth = (label: string): number => Math.min(MAX_PILL_W, 18 + Math.ceil([...label].length * 6.6));
/** The width of a warning pill (an icon, 12px medium text, 10px padding each side). */
export const warningWidth = (text: string): number => Math.min(260, 20 + 14 + 6 + Math.ceil([...text].length * 6.8));

// ---- cells ----

const key = (col: number, row: number) => row * 1_000_000 + col;

type Cell = { col: number; row: number };

/** Chooses the cell of every step. */
function placeCells(input: LayoutInput): Cell[] {
  const { steps, arrows, mainPath } = input;
  const at = new Map<string, number>();
  steps.forEach((s, i) => {
    if (!s.duplicate && !at.has(s.id)) at.set(s.id, i);
  });
  const out: number[][] = steps.map(() => []);
  for (const a of arrows) {
    const f = at.get(a.from);
    const t = at.get(a.to);
    if (f === undefined || t === undefined) continue;
    out[f]!.push(t);
  }

  const cells: (Cell | null)[] = steps.map(() => null);
  const taken = new Set<number>();
  let lastRow = -1;
  const put = (i: number, col: number, row: number) => {
    cells[i] = { col, row };
    taken.add(key(col, row));
    if (row > lastRow) lastRow = row;
  };

  // The forward arrows (everything but a return), by step, in file order: the same walk flow-check does for the main path.
  const forward = new Map<number, number[]>();
  for (const a of arrows) {
    const f = at.get(a.from);
    const t = at.get(a.to);
    if (f === undefined || t === undefined || a.kind === "return") continue;
    const list = forward.get(f);
    if (list) list.push(t);
    else forward.set(f, [t]);
  }
  const walk = (root: number): number[] => {
    const chain = [root];
    const onChain = new Set<number>([root]);
    for (let cur = root; ; ) {
      const next = (forward.get(cur) ?? []).find((t) => !onChain.has(t) && cells[t] === null);
      if (next === undefined) break;
      chain.push(next);
      onChain.add(next);
      cur = next;
    }
    return chain;
  };

  /** A chain goes left to right on `home`; each branch of a chain step goes one row down from it, and a branch of a branch goes on to the right. */
  const band = (chain: number[], home: number) => {
    chain.forEach((i, col) => put(i, col, home));
    const queue = [...chain];
    for (let head = 0; head < queue.length; head++) {
      const p = queue[head]!;
      const here = cells[p]!;
      for (const t of out[p]!) {
        if (cells[t] !== null) continue;
        let col: number;
        let row: number;
        if (here.row === home) {
          // Below its own column; a second branch of the same step goes on along that row, never into a taken cell.
          col = here.col;
          row = home + 1;
          while (taken.has(key(col, row))) col++;
        } else {
          col = here.col + 1;
          row = here.row;
          while (taken.has(key(col, row))) row++;
        }
        put(t, col, row);
        queue.push(t);
      }
    }
  };

  // The main path first, exactly as flow-check found it.
  const mainIndexes = mainPath.map((id) => at.get(id)).filter((i): i is number => i !== undefined);
  if (mainIndexes.length > 0) band(mainIndexes, 0);

  // Anything with arrows going out that the main path did not reach starts a band of its own, below what is placed.
  for (let i = 0; i < steps.length; i++) {
    if (cells[i] !== null || out[i]!.length === 0) continue;
    band(walk(i), lastRow + 1);
  }
  // A step that only has arrows coming in was placed with the step they come from.

  // Steps with no arrows (and repeated ids) wait in a grid below everything.
  const rest = steps.map((_s, i) => i).filter((i) => cells[i] === null);
  const gridTop = lastRow + 1;
  rest.forEach((i, n) => put(i, n % GRID_COLUMNS, gridTop + Math.floor(n / GRID_COLUMNS)));
  return cells as Cell[];
}

// ---- boxes ----

const cardOf = (cell: Cell): Rect => ({ x: PAD_X + cell.col * COL_PITCH, y: PAD_Y + cell.row * ROW_PITCH, w: CARD_W, h: CARD_H });
/** The middle of the lane between rows `g - 1` and `g`. */
const laneY = (g: number) => PAD_Y + g * ROW_PITCH - 72;
/** The middle of the lane between columns `g - 1` and `g`. */
const laneX = (g: number) => PAD_X + g * COL_PITCH - 13;

const overlaps = (a: Rect, b: Rect, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

type Side = "T" | "B" | "L" | "R";
type Plan = {
  arrow: number;
  from: number;
  to: number;
  out: Side;
  into: Side;
  /** Lane rows and columns the route uses, in order, see `route`. */
  kind: "adjacent-row" | "adjacent-col" | "same-row" | "same-col" | "rows";
};

function planArrow(a: Cell, b: Cell, taken: ReadonlySet<number>): { out: Side; into: Side; kind: Plan["kind"] } {
  const dc = b.col - a.col;
  const dr = b.row - a.row;
  if (dr === 0 && Math.abs(dc) === 1) return dc > 0 ? { out: "R", into: "L", kind: "adjacent-row" } : { out: "L", into: "R", kind: "adjacent-row" };
  if (dc === 0 && Math.abs(dr) === 1) return dr > 0 ? { out: "B", into: "T", kind: "adjacent-col" } : { out: "T", into: "B", kind: "adjacent-col" };
  if (dr === 0) return { out: "B", into: "B", kind: "same-row" };
  if (dc === 0) {
    // Straight down or up the column when nothing stands between, else round by the lane beside it.
    let free = true;
    for (let r = Math.min(a.row, b.row) + 1; r < Math.max(a.row, b.row); r++) if (taken.has(key(a.col, r))) free = false;
    if (free) return dr > 0 ? { out: "B", into: "T", kind: "same-col" } : { out: "T", into: "B", kind: "same-col" };
  }
  return dr > 0 ? { out: "B", into: "T", kind: "rows" } : { out: "T", into: "B", kind: "rows" };
}

/** Offsets along a side for `n` arrows that share it: centred, 20 apart (closer when there are many). */
function spread(n: number): number[] {
  if (n <= 1) return [0];
  const step = Math.min(20, 80 / (n - 1));
  return Array.from({ length: n }, (_, i) => Math.round((i - (n - 1) / 2) * step * 100) / 100);
}

/** A lane's own lines, so two arrows that run along one lane at the same time don't lie on each other. */
const LANE_OFFSETS = [0, 8, -8, 16, -16, 24, -24, 32, -32, 40, -40, 48, -48, 56, -56, 64, -64];
const COLUMN_LANE_OFFSETS = [0, 5, -5, 10, -10];

type Run = { lane: number; from: number; to: number; arrow: number; id: number };

function pickLane(runs: Run[], lane: number, from: number, to: number, arrow: number, offsets: readonly number[]): number {
  const lo = Math.min(from, to) - 8;
  const hi = Math.max(from, to) + 8;
  const used = new Set<number>();
  for (const r of runs) {
    if (r.lane === lane && r.arrow !== arrow && r.from <= hi && lo <= r.to) used.add(r.id);
  }
  let id = 0;
  while (used.has(id) && id < offsets.length - 1) id++;
  runs.push({ lane, from: lo, to: hi, arrow, id });
  return offsets[id]!;
}

const dropRedundant = (points: Point[]): Point[] => {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last !== undefined && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    out.push(p);
  }
  // Points in a straight line add nothing.
  const lean: Point[] = [];
  for (const p of out) {
    while (lean.length >= 2) {
      const a = lean[lean.length - 2]!;
      const b = lean[lean.length - 1]!;
      const sameX = Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - p.x) < 0.01;
      const sameY = Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - p.y) < 0.01;
      if (sameX || sameY) lean.pop();
      else break;
    }
    lean.push(p);
  }
  return lean;
};

/** The segments of a route as thin boxes, for collision checks. */
export function segmentBoxes(points: readonly Point[], thickness = 2): Rect[] {
  const boxes: Rect[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    boxes.push({ x: Math.min(a.x, b.x) - thickness / 2, y: Math.min(a.y, b.y) - thickness / 2, w: Math.abs(a.x - b.x) + thickness, h: Math.abs(a.y - b.y) + thickness });
  }
  return boxes;
}

/**
 * Places a flow. `steps` and `arrows` may be anything the checks let through: arrows whose ends are not in `steps` are
 * given an empty route and drawn nowhere.
 */
export function layoutFlow(input: LayoutInput): FlowLayout {
  const { steps, arrows } = input;
  const cells = placeCells(input);
  const cards = cells.map(cardOf);
  const taken = new Set(cells.map((c) => key(c.col, c.row)));
  const at = new Map<string, number>();
  steps.forEach((s, i) => {
    if (!s.duplicate && !at.has(s.id)) at.set(s.id, i);
  });

  // 1. What each arrow does at each end.
  const plans: (Plan | null)[] = arrows.map((a, arrow) => {
    const from = at.get(a.from);
    const to = at.get(a.to);
    if (from === undefined || to === undefined || from === to) return null;
    return { arrow, from, to, ...planArrow(cells[from]!, cells[to]!, taken) };
  });

  // 2. Places along each side. Two sides that face each other across one lane (the bottom of a card and the top of the
  // one under it) share one set of places, so two arrows can never run on one line there. An arrow's place is chosen by
  // where its other end is, so lines cross as little as they can.
  type Use = { arrow: number; role: "out" | "in"; sort: number };
  const sides = new Map<string, Use[]>();
  const cellAt = new Map<number, number>();
  cells.forEach((c, i) => cellAt.set(key(c.col, c.row), i));
  const facing: Record<Side, Side> = { T: "B", B: "T", L: "R", R: "L" };
  const sideKey = (card: number, side: Side) => {
    const c = cells[card]!;
    const next = side === "B" ? cellAt.get(key(c.col, c.row + 1)) : side === "T" ? cellAt.get(key(c.col, c.row - 1)) : side === "R" ? cellAt.get(key(c.col + 1, c.row)) : cellAt.get(key(c.col - 1, c.row));
    if (next === undefined) return `${card}:${side}`;
    const mine = `${card}:${side}`;
    const theirs = `${next}:${facing[side]}`;
    return mine < theirs ? `${mine}|${theirs}` : `${theirs}|${mine}`;
  };
  const addUse = (card: number, side: Side, use: Use) => {
    const k = sideKey(card, side);
    const list = sides.get(k);
    if (list) list.push(use);
    else sides.set(k, [use]);
  };
  const horizontal = (s: Side) => s === "L" || s === "R";
  plans.forEach((p) => {
    if (p === null) return;
    const a = cells[p.from]!;
    const b = cells[p.to]!;
    addUse(p.from, p.out, { arrow: p.arrow, role: "out", sort: horizontal(p.out) ? b.row : b.col });
    addUse(p.to, p.into, { arrow: p.arrow, role: "in", sort: horizontal(p.into) ? a.row : a.col });
  });
  const portOf = new Map<string, number>(); // `${arrow}:${role}` -> offset along the side
  for (const list of sides.values()) {
    list.sort((x, y) => x.sort - y.sort || x.arrow - y.arrow || (x.role === "out" ? -1 : 1) - (y.role === "out" ? -1 : 1));
    // One place for an arrow that has both its ends in this group (it runs straight across the lane).
    const slots: Use[][] = [];
    const slotOf = new Map<number, Use[]>();
    for (const u of list) {
      const have = slotOf.get(u.arrow);
      if (have) have.push(u);
      else {
        const slot = [u];
        slotOf.set(u.arrow, slot);
        slots.push(slot);
      }
    }
    const offsets = spread(slots.length);
    slots.forEach((slot, i) => slot.forEach((u) => portOf.set(`${u.arrow}:${u.role}`, offsets[i]!)));
  }
  const port = (card: Rect, side: Side, offset: number): Point => {
    switch (side) {
      case "R":
        return { x: card.x + card.w, y: card.y + card.h / 2 + offset };
      case "L":
        return { x: card.x, y: card.y + card.h / 2 + offset };
      case "T":
        return { x: card.x + card.w / 2 + offset, y: card.y };
      case "B":
        return { x: card.x + card.w / 2 + offset, y: card.y + card.h };
    }
  };

  // 3. Routes, lane by lane (in arrow order, so one arrow's line never depends on a later one).
  const hRuns: Run[] = [];
  const vRuns: Run[] = [];
  const routes: Point[][] = arrows.map(() => []);
  plans.forEach((p) => {
    if (p === null) return;
    const a = cells[p.from]!;
    const b = cells[p.to]!;
    const ca = cards[p.from]!;
    const cb = cards[p.to]!;
    const start = port(ca, p.out, portOf.get(`${p.arrow}:out`) ?? 0);
    const end = port(cb, p.into, portOf.get(`${p.arrow}:in`) ?? 0);
    const dc = b.col - a.col;
    const dr = b.row - a.row;
    const pts: Point[] = [start];
    if (p.kind === "adjacent-row") {
      // Across the lane between two columns: level, or with a short step in the lane's middle.
      const g = Math.max(a.col, b.col);
      const x = laneX(g) + pickLane(vRuns, g, Math.min(start.y, end.y), Math.max(start.y, end.y), p.arrow, COLUMN_LANE_OFFSETS);
      pts.push({ x, y: start.y }, { x, y: end.y });
    } else if (p.kind === "adjacent-col" || p.kind === "same-col" || (p.kind === "rows" && Math.abs(dr) === 1)) {
      // Down or up through the lane between the rows: out, along, in.
      const g = dr > 0 ? a.row + 1 : a.row;
      const y = laneY(g) + pickLane(hRuns, g, start.x, end.x, p.arrow, LANE_OFFSETS);
      pts.push({ x: start.x, y }, { x: end.x, y });
    } else if (p.kind === "same-row") {
      // Under the row, from one bottom to the other.
      const g = a.row + 1;
      const y = laneY(g) + pickLane(hRuns, g, start.x, end.x, p.arrow, LANE_OFFSETS);
      pts.push({ x: start.x, y }, { x: end.x, y });
    } else {
      // Rows apart: out into the lane next to the first step, along it to a lane between columns, down or up that to the
      // lane next to the second step, then along to the second step's place and in.
      const g1 = dr > 0 ? a.row + 1 : a.row;
      const g2 = dr > 0 ? b.row : b.row + 1;
      const gv = dc > 0 ? a.col + 1 : a.col;
      const y1 = laneY(g1) + pickLane(hRuns, g1, start.x, laneX(gv), p.arrow, LANE_OFFSETS);
      const x = laneX(gv) + pickLane(vRuns, gv, Math.min(laneY(g1), laneY(g2)), Math.max(laneY(g1), laneY(g2)), p.arrow, COLUMN_LANE_OFFSETS);
      const y2 = laneY(g2) + pickLane(hRuns, g2, x, end.x, p.arrow, LANE_OFFSETS);
      pts.push({ x: start.x, y: y1 }, { x, y: y1 }, { x, y: y2 }, { x: end.x, y: y2 });
    }
    pts.push(end);
    routes[p.arrow] = dropRedundant(pts);
  });

  // 4. Pills. Each looks for a place that touches nothing else; the first free one wins.
  const obstacles: Rect[] = cards.map((c) => ({ ...c }));
  const lineBoxes = routes.map((r) => segmentBoxes(r, 2));

  const warningRects: Rect[] = [];
  const placedWarnings: Rect[] = [];
  const clear = (r: Rect, ignore: ReadonlySet<Rect> = new Set(), extra: readonly Rect[] = []) => {
    let hits = 0;
    for (const o of obstacles) if (overlaps(r, o, 4)) hits++;
    for (const w of placedWarnings) if (overlaps(r, w, 4)) hits++;
    for (const boxes of lineBoxes) for (const box of boxes) if (!ignore.has(box) && overlaps(r, box, 2)) hits++;
    for (const e of extra) if (overlaps(r, e, 4)) hits++;
    return hits;
  };

  for (const w of input.warnings) {
    const i = at.get(w.stepId);
    if (i === undefined) {
      warningRects.push({ x: 0, y: 0, w: 0, h: 0 });
      continue;
    }
    const c = cards[i]!;
    const width = warningWidth(w.text);
    const below = c.y + c.h + 10;
    // A little out from the card, but not past the flow's left edge: a new warning there would move every step.
    const inset = cells[i]!.col === 0 ? 0 : 6;
    // Left of the stubs under the card, right of them, then lower down, then above the card.
    const stubs = routes.flatMap((route, arrow) => {
      const p = plans[arrow];
      if (p === null || p === undefined) return [] as number[];
      return [p.from === i && p.out === "B" ? route[0]!.x : null, p.to === i && p.into === "B" ? route[route.length - 1]!.x : null].filter((x): x is number => x !== null);
    });
    const left = stubs.length > 0 ? Math.min(...stubs) : c.x + c.w / 2;
    const right = stubs.length > 0 ? Math.max(...stubs) : c.x + c.w / 2;
    const options: Rect[] = [
      { x: c.x - inset, y: below, w: width, h: WARNING_H },
      { x: c.x + c.w + 6 - width, y: below, w: width, h: WARNING_H },
      { x: left - 10 - width, y: below, w: width, h: WARNING_H },
      { x: right + 10, y: below, w: width, h: WARNING_H },
      { x: c.x - inset, y: below + WARNING_H + 6, w: width, h: WARNING_H },
      { x: c.x - inset, y: c.y - 10 - WARNING_H, w: width, h: WARNING_H },
      { x: c.x + c.w + 6 - width, y: c.y - 10 - WARNING_H, w: width, h: WARNING_H },
    ];
    let best = options[0]!;
    let bestHits = Infinity;
    for (const o of options) {
      const hits = clear(o);
      if (hits < bestHits) {
        best = o;
        bestHits = hits;
      }
      if (hits === 0) break;
    }
    warningRects.push(best);
    placedWarnings.push(best);
  }

  const pills: (Rect | null)[] = arrows.map(() => null);
  const placedPills: Rect[] = [];
  routes.forEach((route, arrow) => {
    const label = arrows[arrow]!.label.trim();
    if (label === "" || route.length < 2) return;
    const w = pillWidth(label);
    const own = new Set(lineBoxes[arrow]!);
    const segments = route
      .slice(1)
      .map((b, i) => ({ a: route[i]!, b, len: Math.abs(b.x - route[i]!.x) + Math.abs(b.y - route[i]!.y) }))
      .sort((s, t) => t.len - s.len);
    const options: Rect[] = [];
    const rect = (cx: number, cy: number): Rect => ({ x: Math.round(cx - w / 2), y: Math.round(cy - PILL_H / 2), w, h: PILL_H });
    for (const s of segments) options.push(rect((s.a.x + s.b.x) / 2, (s.a.y + s.b.y) / 2));
    for (const s of segments) {
      const mx = (s.a.x + s.b.x) / 2;
      const my = (s.a.y + s.b.y) / 2;
      if (Math.abs(s.a.y - s.b.y) < 0.01) {
        options.push(rect(mx, my - 24), rect(mx, my + 24), rect(mx, my - 48), rect(mx, my + 48));
      } else {
        // Beside the line: at its middle, else nearer one end (another arrow often turns off in the middle of the lane).
        for (const cy of [my, (s.a.y + my) / 2, (s.b.y + my) / 2]) {
          const y = Math.round(cy - PILL_H / 2);
          options.push({ x: Math.round(mx - w - 8), y, w, h: PILL_H }, { x: Math.round(mx + 8), y, w, h: PILL_H });
        }
      }
    }
    // Above and below the row of the first step: the lane between two columns is too narrow for a pill.
    const first = cards[at.get(arrows[arrow]!.from) ?? 0];
    if (first !== undefined) {
      const mx = (route[0]!.x + route[route.length - 1]!.x) / 2;
      options.push(rect(mx, first.y - 14), rect(mx, first.y + first.h + 14), rect(mx, first.y - 38), rect(mx, first.y + first.h + 38));
    }
    let best = options[0]!;
    let bestHits = Infinity;
    for (const o of options) {
      const hits = clear(o, own, placedPills);
      if (hits < bestHits) {
        best = o;
        bestHits = hits;
      }
      if (hits === 0) break;
    }
    pills[arrow] = best;
    placedPills.push(best);
  });

  // The box that holds it all, from 0,0: everything moves so the leftmost part is at 0 (level with the flow's name) and
  // the highest is TOP_PAD down.
  let left = steps.length > 0 ? Infinity : PAD_X;
  let top = steps.length > 0 ? Infinity : PAD_Y;
  let width = PAD_X + CARD_W;
  let height = PAD_Y + CARD_H;
  const grow = (r: Rect) => {
    left = Math.min(left, r.x);
    top = Math.min(top, r.y);
    width = Math.max(width, r.x + r.w);
    height = Math.max(height, r.y + r.h);
  };
  cards.forEach(grow);
  placedWarnings.forEach(grow);
  placedPills.forEach(grow);
  for (const r of routes) for (const p of r) grow({ x: p.x, y: p.y, w: 0, h: 0 });

  const dx = -left;
  const dy = TOP_PAD - top;
  const shift = <T extends Point>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });
  return {
    cards: cards.map(shift),
    cells,
    arrows: routes.map((points, arrow) => {
      const pill = pills[arrow] ?? null;
      return { points: points.map(shift), dashed: input.missing.has(arrows[arrow]!.to), pill: pill && shift(pill) };
    }),
    warnings: warningRects.map((r) => (r.w > 0 ? shift(r) : r)),
    width: Math.ceil(width + dx),
    height: Math.ceil(height + dy),
  };
}

/** What `layoutFlow` needs from one flow's report. */
export function layoutInputFor(report: FlowReport): LayoutInput {
  return {
    steps: report.steps.map((s) => ({ id: s.id, duplicate: s.duplicate })),
    arrows: report.arrows.map((a) => ({ index: a.index, from: a.from, to: a.to, kind: a.kind, label: a.label })),
    mainPath: report.mainPath,
    warnings: report.warnings.map((w) => ({ stepId: w.stepId, text: warningPill(w.kind) })),
    missing: new Set(report.steps.filter((s) => s.status === "missing" && !s.duplicate).map((s) => s.id)),
  };
}

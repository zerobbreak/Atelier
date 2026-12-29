// The maths of the canvas gestures, with no React and no DOM: screen to canvas units, resizing, and where in a frame a
// dragged or drawn part goes. Everything takes plain numbers, so it can be tested without a browser and is right at
// any zoom. "Canvas units" are the design's own pixels (what a part measures at zoom 100%).

import { CLICK_SLOP_PX } from "./view.ts";

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
export type View = { x: number; y: number; zoom: number };

/** The most a part may be drawn at; the same limit the renderer uses. */
export const MAX_DRAWN_PX = 20_000;

const finite = (n: number) => Number.isFinite(n);

/** A press that moved no farther than this (in screen px) is still a click. */
export const movedPastSlop = (from: Point, to: Point, slop = CLICK_SLOP_PX): boolean => Math.hypot(to.x - from.x, to.y - from.y) > slop;

/** A point on the screen (client px) to canvas units. `pane` is the canvas pane's top left corner, in client px. */
export function screenToCanvas(point: Point, pane: Point, view: View): Point {
  const zoom = view.zoom > 0 && finite(view.zoom) ? view.zoom : 1;
  return { x: (point.x - pane.x - view.x) / zoom, y: (point.y - pane.y - view.y) / zoom };
}

/** A point in canvas units to client px. */
export function canvasToScreen(point: Point, pane: Point, view: View): Point {
  return { x: point.x * view.zoom + view.x + pane.x, y: point.y * view.zoom + view.y + pane.y };
}

// ---- resizing ----

export type Handle = "nw" | "ne" | "sw" | "se";
export const HANDLES: readonly Handle[] = ["nw", "ne", "sw", "se"];

const west = (h: Handle) => h === "nw" || h === "sw";
const north = (h: Handle) => h === "nw" || h === "ne";

export type ResizeOptions = {
  /** Shift: both sides keep the ratio they started with. */
  keepRatio: boolean;
  /** The least a side may be. */
  min?: number;
  /** `opposite`: the corner across from the handle stays where it is (an artboard). `origin`: the top left stays (a part inside a frame, whose place layout decides). */
  anchor: "opposite" | "origin";
};

/**
 * The box a handle drag makes. `start` is the box when the press began and `dx`, `dy` how far the pointer has moved,
 * both in canvas units (so the result is the same at any zoom). Sizes are whole pixels.
 */
export function resizeBox(start: Box, handle: Handle, dx: number, dy: number, options: ResizeOptions): Box {
  const min = options.min ?? 1;
  const sx = west(handle) ? -1 : 1;
  const sy = north(handle) ? -1 : 1;
  let w = start.w + sx * dx;
  let h = start.h + sy * dy;
  if (options.keepRatio && start.w > 0 && start.h > 0) {
    const fw = w / start.w;
    const fh = h / start.h;
    // The side that changed more leads; the other follows.
    let f = Math.abs(fw - 1) >= Math.abs(fh - 1) ? fw : fh;
    f = Math.max(f, min / start.w, min / start.h);
    f = Math.min(f, MAX_DRAWN_PX / start.w, MAX_DRAWN_PX / start.h);
    w = start.w * f;
    h = start.h * f;
  }
  w = Math.round(Math.min(Math.max(w, min), MAX_DRAWN_PX));
  h = Math.round(Math.min(Math.max(h, min), MAX_DRAWN_PX));
  if (options.anchor === "origin") return { x: start.x, y: start.y, w, h };
  return { x: west(handle) ? start.x + start.w - w : start.x, y: north(handle) ? start.y + start.h - h : start.y, w, h };
}

// ---- drawing ----

/** The box between two corners, in whole pixels, at least `min` on each side. */
export function boxBetween(a: Point, b: Point, min = 1): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x: Math.round(x),
    y: Math.round(y),
    w: Math.min(MAX_DRAWN_PX, Math.max(min, Math.round(Math.abs(b.x - a.x)))),
    h: Math.min(MAX_DRAWN_PX, Math.max(min, Math.round(Math.abs(b.y - a.y)))),
  };
}

// ---- where in a frame ----

/** How a frame lays out its children: along `row` or `column`; `grid` reads like a wrapped row. A frame with no layout stacks its children. */
export type Flow = { axis: "row" | "column"; wrap: boolean };

/** The flow of a stored layout (an untrusted value: anything odd means a plain column). */
export function flowOf(layout: unknown): Flow {
  const l = typeof layout === "object" && layout !== null ? (layout as Record<string, unknown>) : {};
  const mode = l["mode"];
  if (mode === "grid") return { axis: "row", wrap: true };
  return { axis: mode === "row" ? "row" : "column", wrap: l["wrap"] === true };
}

/**
 * Where among the children (0 to `boxes.length`) a pointer at `p` would put a part. `boxes` are the children in order,
 * in the same space as `p`. A child is "before" the pointer when the pointer is past its middle along the main axis;
 * in a wrapped frame it is also before when the pointer is on a later line. Empty frames always give 0.
 */
export function insertionIndex(boxes: readonly Box[], flow: Flow, p: Point): number {
  const along = flow.axis === "row" ? "x" : "y";
  const across = flow.axis === "row" ? "y" : "x";
  const alongSize = flow.axis === "row" ? "w" : "h";
  const acrossSize = flow.axis === "row" ? "h" : "w";
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    const past = p[along] >= b[along] + b[alongSize] / 2;
    const laterLine = flow.wrap && p[across] > b[across] + b[acrossSize];
    const sameLine = !flow.wrap || (p[across] >= b[across] && p[across] <= b[across] + b[acrossSize]);
    const before = flow.wrap ? laterLine || (sameLine && past) : past;
    if (!before) return i;
  }
  return boxes.length;
}

export type Line = { x1: number; y1: number; x2: number; y2: number };

/** The insertion line for an index: along the near edge of the child it goes before, or the far edge of the last one. Null in an empty frame. */
export function insertionLine(boxes: readonly Box[], flow: Flow, index: number): Line | null {
  if (boxes.length === 0) return null;
  const last = index >= boxes.length;
  const b = boxes[last ? boxes.length - 1 : Math.max(0, index)]!;
  if (flow.axis === "row") {
    const x = last ? b.x + b.w : b.x;
    return { x1: x, y1: b.y, x2: x, y2: b.y + b.h };
  }
  const y = last ? b.y + b.h : b.y;
  return { x1: b.x, y1: y, x2: b.x + b.w, y2: y };
}

/** Which place among a parent's stored children a position among the drawn children means. `stored[i]` is the stored index of drawn child `i`. */
export function storedIndex(position: number, stored: readonly number[], storedCount: number): number {
  if (stored.length === 0) return storedCount;
  if (position < stored.length) return stored[Math.max(0, position)]!;
  return Math.min(stored[stored.length - 1]! + 1, storedCount);
}

/**
 * One level of frame under the pointer, deepest first. When the pointer is within `edge` of a frame's own border and
 * there is a frame around it, the part goes into the outer frame (beside the inner one), which is how a part is put
 * between two frames that are full of children. Returns the position in `chain` to use.
 */
export function chooseContainer(chain: readonly Box[], p: Point, edge: number): number {
  let at = 0;
  while (at + 1 < chain.length) {
    const b = chain[at]!;
    const inside = p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
    const nearBorder = inside && (p.x - b.x < edge || b.x + b.w - p.x < edge || p.y - b.y < edge || b.y + b.h - p.y < edge);
    if (!nearBorder) break;
    at++;
  }
  return at;
}

// ---- moving a part ----

/**
 * The index the edit engine wants for a move. The engine counts after the part is taken out, so a drop later in the same
 * frame is one less than where it was shown. `null` when the part would stay where it is.
 */
export function engineIndex(from: { parentId: string; index: number }, to: { parentId: string; index: number }): number | null {
  const index = from.parentId === to.parentId && to.index > from.index ? to.index - 1 : to.index;
  return from.parentId === to.parentId && index === from.index ? null : index;
}

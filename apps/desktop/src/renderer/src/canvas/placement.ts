import { artboardsOf } from "@atelier/schema";
import type { Board } from "@atelier/schema";

/** Width used for an artboard that has no fixed width and has not been measured yet. */
export const DEFAULT_ARTBOARD_WIDTH = 400;
/** Space between neighbours in the row of artboards that have no saved position. */
export const ARTBOARD_GAP = 80;

export type Placement = { x: number; y: number };

/** React Flow node ids must be unique even when the file repeats an artboard id, so they carry the index. */
export const flowNodeId = (index: number, id: string): string => `${index}:${id}`;

const finitePositive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

function widthOf(artboard: unknown, key: string, measured: Readonly<Record<string, number>> | undefined): number {
  const size = (artboard as { size?: unknown } | null)?.size;
  const w = typeof size === "object" && size !== null ? (size as { w?: unknown }).w : undefined;
  if (finitePositive(w)) return w;
  const m = measured !== undefined && Object.hasOwn(measured, key) ? measured[key] : undefined;
  return finitePositive(m) ? m : DEFAULT_ARTBOARD_WIDTH;
}

function savedPosition(layout: unknown, id: unknown): Placement | null {
  if (typeof id !== "string" || typeof layout !== "object" || layout === null || !Object.hasOwn(layout, id)) return null;
  const entry = (layout as Record<string, unknown>)[id];
  if (typeof entry !== "object" || entry === null) return null;
  const { x, y } = entry as { x?: unknown; y?: unknown };
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * Where each artboard of the board sits, in the same order as `artboardsOf(board)`.
 *
 * An artboard with an entry in `board.layout` (own keys only) goes there. The others go in a row to the
 * right of everything placed, `ARTBOARD_GAP` apart and level with the top of the placed ones; with nothing
 * placed the row starts at 0,0. An artboard's width is its numeric `size.w`, else its measured width
 * (`measured`, keyed by `flowNodeId`), else `DEFAULT_ARTBOARD_WIDTH`. When the file repeats an id, only the
 * first artboard with it uses the saved position; the others are placed in the row.
 */
export function placeArtboards(board: Board, measured?: Readonly<Record<string, number>>): Placement[] {
  const artboards = artboardsOf(board);
  const layout = (board as { layout?: unknown } | null | undefined)?.layout;
  const widths = artboards.map((a, i) => widthOf(a, flowNodeId(i, String(a.id)), measured));
  const seen = new Set<string>();
  const saved = artboards.map((a) => {
    const id = a.id;
    if (typeof id !== "string" || seen.has(id)) return null;
    seen.add(id);
    return savedPosition(layout, id);
  });

  let top = Infinity;
  let right = -Infinity;
  saved.forEach((p, i) => {
    if (p === null) return;
    top = Math.min(top, p.y);
    right = Math.max(right, p.x + widths[i]!);
  });
  const anyPlaced = saved.some((p) => p !== null);

  let nextX = anyPlaced ? right + ARTBOARD_GAP : 0;
  const rowY = anyPlaced ? top : 0;
  return artboards.map((_a, i) => {
    const p = saved[i];
    if (p) return p;
    const here = { x: nextX, y: rowY };
    nextX += widths[i]! + ARTBOARD_GAP;
    return here;
  });
}

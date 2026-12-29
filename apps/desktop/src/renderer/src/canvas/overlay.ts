// Where the on-canvas chips and the quick bar go. All numbers are screen pixels inside the canvas pane, so the
// chips keep their size at any zoom. Pure, so the flip-and-hide rules can be tested without a browser.

export type Rect = { x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
export type Spot = { x: number; y: number };

/** Gap between the selection and the size chip below it. */
export const CHIP_GAP = 7;
/** Chips never touch the pane's edge. */
export const EDGE = 4;
export const HANDLE = 8;
/** A node smaller than this (in screen px) on a side has no handles: they would cover it. */
export const MIN_FOR_HANDLES = 20;
/** The least distance (screen px) worth drawing a line and a chip for. */
export const MIN_DISTANCE = 6;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, Math.max(min, max)));

/** The size chip: centred under the selection; above it when there is no room below; null when neither fits. */
export function placeSizeChip(box: Rect, chip: Size, pane: Size): Spot | null {
  const x = clamp(box.x + box.w / 2 - chip.w / 2, EDGE, pane.w - chip.w - EDGE);
  const below = box.y + box.h + CHIP_GAP;
  if (below + chip.h <= pane.h - EDGE) return { x, y: below };
  const above = box.y - CHIP_GAP - chip.h;
  if (above >= EDGE) return { x, y: above };
  return null;
}

export type DistanceMark = {
  /** The thin line from the artboard's left edge to the selection's. */
  line: { x: number; y: number; w: number };
  /** The chip, left of the artboard's edge; null when there is no room for it. */
  chip: Spot | null;
  /** The distance as drawn, in design px (the caller rounds it). */
};

/**
 * The distance from the selection's left edge to its artboard's left edge. Hidden when the two edges are
 * nearly the same, when either is outside the pane, or when the line's height is outside it.
 */
export function placeDistance(box: Rect, artboard: Rect, chip: Size, pane: Size): DistanceMark | null {
  const distance = box.x - artboard.x;
  if (distance < MIN_DISTANCE) return null;
  const y = box.y + box.h / 2;
  if (artboard.x < 0 || box.x > pane.w || y < EDGE + chip.h / 2 || y > pane.h - EDGE - chip.h / 2) return null;
  const chipX = artboard.x - 4 - chip.w;
  return {
    line: { x: artboard.x, y, w: Math.min(distance, pane.w - artboard.x) },
    chip: chipX >= EDGE ? { x: chipX, y: y - chip.h / 2 } : null,
  };
}

/** The quick bar sits above the selection; below its size chip when there is no room above; else at the pane's top. */
export function placeQuickBar(box: Rect, bar: Size, pane: Size, chipHeight: number): Spot {
  const x = clamp(box.x, EDGE, pane.w - bar.w - EDGE);
  const above = box.y - 8 - bar.h;
  if (above >= EDGE) return { x, y: above };
  const below = box.y + box.h + CHIP_GAP + chipHeight + 8;
  if (below + bar.h <= pane.h - EDGE) return { x, y: below };
  return { x, y: EDGE };
}

export const showHandles = (box: Rect): boolean => Math.min(box.w, box.h) >= MIN_FOR_HANDLES;

/**
 * How far to move the view (screen px) so a part that is partly or wholly off screen comes into view.
 * Nothing moves when it is already fully in view, and the zoom is never touched.
 */
export function revealDelta(rect: Rect, pane: Size, margin = 40): Spot {
  const axis = (start: number, size: number, extent: number): number => {
    if (start >= 0 && start + size <= extent) return 0;
    if (size + 2 * margin > extent || start < margin) return margin - start;
    return extent - margin - (start + size);
  };
  return { x: axis(rect.x, rect.w, pane.w), y: axis(rect.y, rect.h, pane.h) };
}

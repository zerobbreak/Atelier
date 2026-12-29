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
 * Nothing moves when it is already fully in view, and the zoom is never touched. `bottomInset` is room at the
 * bottom that something else covers (the prompt bar): a part must come into view above it.
 */
export function revealDelta(rect: Rect, pane: Size, margin = 40, bottomInset = 0): Spot {
  const axis = (start: number, size: number, extent: number): number => {
    if (start >= 0 && start + size <= extent) return 0;
    if (size + 2 * margin > extent || start < margin) return margin - start;
    return extent - margin - (start + size);
  };
  const inset = bottomInset > 0 && bottomInset < pane.h / 2 ? bottomInset : 0;
  const y = axis(rect.y, rect.h, pane.h - inset);
  return { x: axis(rect.x, rect.w, pane.w), y };
}

/** Where the suggestion card goes, and where its pointer points. `side` is the side of the selection the card is on. */
export type CardPlace = { x: number; y: number; side: "above" | "below" | "right" | "left" | "inside"; arrowX: number };
export const CARD_GAP = 12;

/**
 * The suggestion card sits above the selection, else below, else beside it, else inside it. It stays inside the pane
 * (EDGE from each side) and out of `reserveBottom` (the prompt bar's room) when it can. `aboveGap` and `belowGap` say
 * how much the selection's own chips take (the quick bar above it, the size chip below it). `belowFirst` tries below
 * before above (on the flow view the arrows that a suggestion changes come in from above). With no good place the
 * card still stays inside the pane: it then covers part of the selection, which is better than being cut off.
 */
export function placeCard(
  box: Rect,
  card: Size,
  pane: Size,
  options: { reserveBottom?: number; aboveGap?: number; belowGap?: number; belowFirst?: boolean } = {},
): CardPlace {
  const { reserveBottom = 0, aboveGap = CARD_GAP, belowGap = CARD_GAP, belowFirst = false } = options;
  const clampX = (x: number) => clamp(x, EDGE, pane.w - card.w - EDGE);
  const clampY = (y: number) => clamp(y, EDGE, pane.h - card.h - EDGE);
  const centredX = clampX(box.x + box.w / 2 - card.w / 2);
  const centredY = clampY(box.y + box.h / 2 - card.h / 2);
  const make = (side: CardPlace["side"], x: number, y: number): CardPlace => ({
    side,
    x,
    y,
    arrowX: clamp(box.x + box.w / 2 - x, 16, Math.max(16, card.w - 16)),
  });
  const candidates: CardPlace[] = [
    make("above", centredX, box.y - aboveGap - card.h),
    make("below", centredX, box.y + box.h + belowGap),
    make("right", box.x + box.w + CARD_GAP, centredY),
    make("left", box.x - CARD_GAP - card.w, centredY),
  ];
  if (belowFirst) candidates.unshift(...candidates.splice(1, 1));
  const inside = (c: CardPlace, bottom: number) =>
    c.x >= EDGE && c.y >= EDGE && c.x + card.w <= pane.w - EDGE && c.y + card.h <= pane.h - bottom - EDGE;
  const roomy = candidates.find((c) => inside(c, reserveBottom));
  if (roomy) return roomy;
  // Under the prompt bar its buttons couldn't be pressed: over the foot of the selection is better, when it fits there.
  const floor = pane.h - reserveBottom;
  if (reserveBottom > 0 && card.h + 2 * EDGE <= floor) {
    const y = Math.min(box.y + box.h, floor) - card.h - EDGE;
    return make("inside", clampX(Math.max(box.x, 0) + CARD_GAP), clamp(y, EDGE, floor - card.h - EDGE));
  }
  const any = candidates.find((c) => inside(c, 0));
  if (any) return any;
  // Nowhere clear: inside the visible part of the selection, near its top.
  return make("inside", clampX(Math.max(box.x, 0) + CARD_GAP), clampY(Math.max(box.y, 0) + CARD_GAP));
}

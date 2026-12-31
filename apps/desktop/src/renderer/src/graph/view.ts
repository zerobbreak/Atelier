import { boundsOf } from "./placement.ts";
import type { Place } from "./placement.ts";

// The first view of the graph, and the zoom limits. Pure, so the rule is tested without a screen.

export type View = { x: number; y: number; zoom: number };

/** The graph's own smallest zoom: 100 stacked boards are about 24,000 px tall, and "fit every card" must still hold. */
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 2;

/**
 * Room the controls take at the edges of the canvas: the filter bar on top (16 + 40 + 16), the zoom group, the legend and
 * the overview map at the bottom. A first view keeps the cards out of these strips.
 */
export const INSETS = { top: 72, right: 16, bottom: 72, left: 16 } as const;

const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(zoom) ? zoom : 1));

/**
 * What to show at first. When every card fits in the free area at 100 percent, the view is exactly the one the design
 * draws (no shift, so the cards are where the artboard puts them). Otherwise everything is shrunk to fit and centred.
 * With no cards it is the plain 100 percent view.
 */
export function firstView(places: readonly Place[], size: { w: number; h: number }, insets = INSETS): View {
  const b = boundsOf(places);
  const plain: View = { x: 0, y: 0, zoom: 1 };
  if (b === null || !(size.w > 0) || !(size.h > 0)) return plain;
  const free = { x: insets.left, y: insets.top, w: size.w - insets.left - insets.right, h: size.h - insets.top - insets.bottom };
  if (b.x >= free.x && b.y >= free.y && b.x + b.w <= free.x + free.w && b.y + b.h <= free.y + free.h) return plain;
  return fitTo(b, free);
}

/** The view that shows the whole rectangle inside the free area: as large as fits (at most 100 percent), centred. */
export function fitTo(b: { x: number; y: number; w: number; h: number }, free: { x: number; y: number; w: number; h: number }): View {
  const room = { w: Math.max(free.w, 1), h: Math.max(free.h, 1) };
  const zoom = clampZoom(Math.min(1, room.w / Math.max(b.w, 1), room.h / Math.max(b.h, 1)));
  return {
    zoom,
    x: free.x + (room.w - b.w * zoom) / 2 - b.x * zoom,
    y: free.y + (room.h - b.h * zoom) / 2 - b.y * zoom,
  };
}

/** The view that shows the whole graph in the canvas, as a fit button asks. */
export function fitAll(places: readonly Place[], size: { w: number; h: number }, insets = INSETS): View {
  const b = boundsOf(places);
  if (b === null || !(size.w > 0) || !(size.h > 0)) return { x: 0, y: 0, zoom: 1 };
  return fitTo(b, { x: insets.left, y: insets.top, w: size.w - insets.left - insets.right, h: size.h - insets.top - insets.bottom });
}

/** The view that puts one card's middle in the middle of the free area, without changing the zoom. */
export function centreOn(place: Place, view: View, size: { w: number; h: number }, insets = INSETS): View {
  const cx = insets.left + (size.w - insets.left - insets.right) / 2;
  const cy = insets.top + (size.h - insets.top - insets.bottom) / 2;
  return { zoom: view.zoom, x: cx - (place.x + place.w / 2) * view.zoom, y: cy - (place.y + place.h / 2) * view.zoom };
}

/** Pans only when the card is partly outside the free area, by the least amount that brings it in. */
export function revealPlace(place: Place, view: View, size: { w: number; h: number }, insets = INSETS): View {
  const left = place.x * view.zoom + view.x;
  const top = place.y * view.zoom + view.y;
  const right = left + place.w * view.zoom;
  const bottom = top + place.h * view.zoom;
  const min = { x: insets.left, y: insets.top };
  const max = { x: size.w - insets.right, y: size.h - insets.bottom };
  let dx = 0;
  let dy = 0;
  if (right - left > max.x - min.x) dx = min.x - left;
  else if (left < min.x) dx = min.x - left;
  else if (right > max.x) dx = max.x - right;
  if (bottom - top > max.y - min.y) dy = min.y - top;
  else if (top < min.y) dy = min.y - top;
  else if (bottom > max.y) dy = max.y - bottom;
  return dx === 0 && dy === 0 ? view : { ...view, x: view.x + dx, y: view.y + dy };
}

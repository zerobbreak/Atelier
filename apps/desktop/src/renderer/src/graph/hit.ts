import type { Place } from "./placement.ts";
import type { Pt } from "./routes.ts";

/** The card under a point (in graph coordinates), by position in the list, or null. Cards don't overlap, so there is at most one. */
export function cardAt(places: readonly Place[], point: Pt): number | null {
  for (let i = 0; i < places.length; i++) {
    const p = places[i]!;
    if (point.x >= p.x && point.x <= p.x + p.w && point.y >= p.y && point.y <= p.y + p.h) return i;
  }
  return null;
}

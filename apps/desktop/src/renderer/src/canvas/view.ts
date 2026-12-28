/** A pointer that moves farther than this between press and release was a pan, not a click. */
export const CLICK_SLOP_PX = 4;

/** How the view moves, in px per key press and how it fits what is on the board. */
export const KEY_PAN_PX = 80;
/** Space kept free at the bottom of the canvas for the prompt bar (64px high, with its chips above). */
export const PROMPT_BAR_RESERVE_PX = 140;
// Units are required: React Flow 13 reads a bare number as pixels. Room for the artboard names on top and the prompt bar below.
export const FIT_OPTIONS = {
  padding: { top: "56px", right: "40px", bottom: `${PROMPT_BAR_RESERVE_PX}px`, left: "40px" },
  maxZoom: 1,
} as const;

/** Whether to animate view changes: not when the person asked for less motion (and not where it can't be asked). */
export function viewDuration(): number {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return 0;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 150;
}

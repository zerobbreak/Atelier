// What the Handoff board's panel needs from the workspace, and where it sits on the canvas. The rules for the rows, the
// package and the prompt are in @atelier/schema (handoff.ts); this only places the panel above the board's own artboards.

import type { HandoffPackage, HandoffRow, HandoffSummary } from "@atelier/schema";
import { PANEL_GAP, panelHeight } from "../workspace/handoffView.ts";
import type { Placement } from "./placement.ts";

/** The status panel of a Handoff board, as the canvas draws it. It is a view: nothing in it is saved. */
export type HandoffCanvas = {
  rows: readonly HandoffRow[];
  summary: HandoffSummary;
  /** The row that is selected, by key; null when none is. */
  selectedKey: string | null;
  /** A row was chosen (mouse, or Enter or Space on it). */
  onSelect: (key: string) => void;
  /** The selected row's package; null with no row. */
  pack: HandoffPackage | null;
  /** The selected row's prompt: only what the panel says about it. */
  prompt: { cut: boolean; fullLength: number } | null;
  /** The last thing the copy button did, in words ("Copied"), when it applies to the selected row. */
  note: string | null;
  onPreview: () => void;
  onCopy: () => void;
  /** Opens the Hand off window for the selected row. */
  onHandoff: () => void;
  /** What a package of the selected row will hold: screen pictures and component pictures. Null with no row. */
  pictures: { screens: number; components: number } | null;
  /** Asks the table to bring a row into view. It changes with every ask, so asking for the same row again works. */
  reveal: { key: string; n: number } | null;
};

/** The id of the panel's node in the canvas. */
export const PANEL_NODE_ID = "handoff-panel";

/**
 * Where the panel goes: level with the board's leftmost artboard and `PANEL_GAP` above its topmost one. The artboards
 * keep the places the file gives them (nothing is moved or shifted, so every gesture saves true positions); the panel
 * follows them. Only the first `artboardCount` places count (an empty board has none).
 */
export function panelPlace(places: readonly Placement[], artboardCount: number, rowCount: number): Placement & { height: number } {
  const height = panelHeight(rowCount);
  const own = places.slice(0, Math.max(0, artboardCount)).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (own.length === 0) return { x: 0, y: 0, height };
  let x = Infinity;
  let top = Infinity;
  for (const p of own) {
    if (p.x < x) x = p.x;
    if (p.y < top) top = p.y;
  }
  return { x, y: top - PANEL_GAP - height, height };
}

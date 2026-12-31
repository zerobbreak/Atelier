import { artboardsOf } from "@atelier/schema";
import type { Board } from "@atelier/schema";
import { isEmptyRoot } from "../canvas/selection.ts";

/** The number a board's tab shows, and the board graph's card says: its artboards, none for a board with nothing on it. */
export function countOf(board: Board): number {
  return isEmptyRoot(board.root) ? 0 : artboardsOf(board).length;
}

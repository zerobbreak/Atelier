import { artboardsOf, BOARD_LIMITS, walkNodes } from "@atelier/schema";
import type { Board, BoardOperation, Node } from "@atelier/schema";
import { childNodes } from "../canvas/selection.ts";
import { findInBoard } from "./fieldOps.ts";

// Operations for whole parts: delete and duplicate. Pure, from the board as it is now.

export type PartResult = { ok: true; ops: BoardOperation[]; select: string | null; newId?: string } | { ok: false; reason: string };

/** The node's parent in the whole board, and its place among the parent's children. */
export function parentOf(board: Board, nodeId: string): { parent: Node; index: number } | null {
  for (const { node } of walkNodes(board.root)) {
    const index = childNodes(node).findIndex((c) => c.id === nodeId);
    if (index !== -1) return { parent: node, index };
  }
  return null;
}

/** What to select once a part is gone: the next one beside it, else the one before, else its parent. */
function afterRemoval(board: Board, nodeId: string): string | null {
  const place = parentOf(board, nodeId);
  if (place === null) return null;
  const siblings = childNodes(place.parent);
  const next = siblings[place.index + 1] ?? siblings[place.index - 1];
  if (next !== undefined) return next.id;
  // The root is only something to select when it is the board's one artboard.
  return place.parent !== board.root || artboardsOf(board).includes(place.parent) ? place.parent.id : null;
}

/** Deletes a part with everything inside it. The board's root can't be deleted. */
export function deleteOps(board: Board, nodeId: string): PartResult {
  if (nodeId === board.root.id) return { ok: false, reason: "The root of a board can't be deleted." };
  if (findInBoard(board, nodeId) === null) return { ok: false, reason: "That part isn't on the board any more." };
  return { ok: true, ops: [{ op: "remove", nodeId }], select: afterRemoval(board, nodeId) };
}

const ID_SAFE = /[^a-zA-Z0-9_-]/g;

/** A new id for a copy: the old one with "-copy" (and a number when taken), in the characters new ids may use. */
export function freshId(base: string, taken: Set<string>): string {
  let stem = base.replace(ID_SAFE, "-").replace(/^[^a-zA-Z0-9]+/, "");
  if (stem === "") stem = "part";
  const room = BOARD_LIMITS.idLength - 12;
  if (stem.length > room) stem = stem.slice(0, room);
  let candidate = `${stem}-copy`;
  for (let n = 2; taken.has(candidate); n++) candidate = `${stem}-copy-${n}`;
  taken.add(candidate);
  return candidate;
}

/** A deep copy of a part whose every node has a new id. */
export function copyWithNewIds(node: Node, taken: Set<string>): Node {
  const copy = structuredClone(node);
  const stack: Node[] = [copy];
  while (stack.length > 0) {
    const current = stack.pop()!;
    current.id = freshId(current.id, taken);
    for (const child of childNodes(current)) stack.push(child);
  }
  return copy;
}

/** Copies a part right after the original, with new ids all the way down. */
export function duplicateOps(board: Board, nodeId: string): PartResult {
  if (nodeId === board.root.id) return { ok: false, reason: "The root of a board can't be duplicated." };
  const found = findInBoard(board, nodeId);
  const place = parentOf(board, nodeId);
  if (found === null || place === null) return { ok: false, reason: "That part isn't on the board any more." };
  const taken = new Set<string>();
  for (const { node } of walkNodes(board.root)) taken.add(node.id);
  const copy = copyWithNewIds(found.node, taken);
  return { ok: true, ops: [{ op: "insert", parentId: place.parent.id, index: place.index + 1, node: copy }], select: copy.id, newId: copy.id };
}

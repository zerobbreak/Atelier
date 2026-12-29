import type { Node } from "@atelier/schema";
import { childNodes } from "../canvas/selection.ts";
import { rowKey } from "./layersTree.ts";
import type { TreeRow } from "./layersTree.ts";

// Dragging layers, as plain data: which place a pointer over a row means, how fast the tree scrolls near its edges,
// and how the open rows follow their parts when parts move. No React and no DOM.

export const ROW_HEIGHT = 32;

export type RowDrop = {
  /** The frame the part goes into, and the place among its children as shown (counting the dragged part if it is there). */
  parentId: string;
  index: number;
  /** Where to draw it: a line along a row's top or bottom edge (indented to `depth`), or a highlight on a whole row. */
  indicator: { type: "line"; row: number; depth: number; edge: "top" | "bottom" } | { type: "into"; row: number };
};

const isContainer = (node: Node): boolean => node.type === "frame";

/** The row's parent node: the board's root for an artboard of a board that has frames, else the parent row's node. */
function parentNodeOf(rows: readonly TreeRow[], rowIndex: number, root: Node): Node | null {
  const row = rows[rowIndex]!;
  if (row.parentKey !== null) {
    for (let i = rowIndex - 1; i >= 0; i--) if (rows[i]!.key === row.parentKey) return rows[i]!.node;
    return null;
  }
  // A top row: its parent is the root, unless the root is itself the one artboard.
  return row.node === root ? null : root;
}

/**
 * What a pointer `offset` px down from the top of row `rowIndex` means. A frame's row has three zones: the top
 * quarter is before it, the bottom quarter after it (as its first child when it is open), the middle is into it. Any
 * other row has two halves: before and after. Null when nothing can be dropped there (beside the root of a board whose
 * root is its one artboard).
 */
export function rowDrop(rows: readonly TreeRow[], rowIndex: number, offset: number, root: Node, rowHeight = ROW_HEIGHT): RowDrop | null {
  const row = rows[rowIndex];
  if (row === undefined) return null;
  const f = Math.min(Math.max(offset / rowHeight, 0), 1);
  const container = isContainer(row.node);
  const zone: "before" | "after" | "into" = container ? (f < 0.25 ? "before" : f > 0.75 ? "after" : "into") : f < 0.5 ? "before" : "after";

  const into = (): RowDrop => ({
    parentId: row.node.id,
    index: childNodes(row.node).length,
    indicator: { type: "into", row: rowIndex },
  });
  if (zone === "into") return into();

  if (zone === "after" && container && row.hasChildren && row.expanded) {
    return { parentId: row.node.id, index: 0, indicator: { type: "line", row: rowIndex, depth: row.depth + 1, edge: "bottom" } };
  }
  const parent = parentNodeOf(rows, rowIndex, root);
  if (parent === null) return container ? into() : null;
  const at = childNodes(parent).indexOf(row.node);
  if (at === -1) return null;
  return {
    parentId: parent.id,
    index: zone === "before" ? at : at + 1,
    indicator: { type: "line", row: rowIndex, depth: row.depth, edge: zone === "before" ? "top" : "bottom" },
  };
}

/**
 * Alt+Up (-1) or Alt+Down (1): the place one step along among the row's siblings, as a move into the same frame (the
 * index counts the part itself, like a drop). Null at the first or last place, and for a root that is its own artboard.
 */
export function siblingMove(rows: readonly TreeRow[], rowIndex: number, root: Node, step: -1 | 1): { parentId: string; index: number } | null {
  const row = rows[rowIndex];
  if (row === undefined) return null;
  const parent = parentNodeOf(rows, rowIndex, root);
  if (parent === null) return null;
  const kids = childNodes(parent);
  const at = kids.indexOf(row.node);
  if (at === -1 || at + step < 0 || at + step >= kids.length) return null;
  return { parentId: parent.id, index: step < 0 ? at - 1 : at + 2 };
}

/** How far to scroll (px per frame) when the pointer is near the top or bottom of the tree: negative is up, 0 is none. */
export function autoScrollDelta(pointerY: number, top: number, bottom: number, edge = 36, maxStep = 18): number {
  if (!(bottom > top)) return 0;
  const reach = Math.min(edge, (bottom - top) / 2);
  if (pointerY < top + reach) return -Math.ceil(maxStep * Math.min(1, (top + reach - pointerY) / reach));
  if (pointerY > bottom - reach) return Math.ceil(maxStep * Math.min(1, (pointerY - (bottom - reach)) / reach));
  return 0;
}

/** Row keys by node id for one artboard list, and the other way round. */
function walk(artboards: readonly Node[], visit: (key: string, node: Node) => void): void {
  artboards.forEach((artboard, artboardIndex) => {
    const stack: { node: Node; path: number[] }[] = [{ node: artboard, path: [] }];
    while (stack.length > 0) {
      const { node, path } = stack.pop()!;
      visit(rowKey(artboardIndex, path), node);
      const kids = childNodes(node);
      for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i]!, path: [...path, i] });
    }
  });
}

/**
 * Row keys are made of child positions, so when parts move (a drag, Alt+Up, an agent's edit) an open row would stay
 * open at its old place and a different part would open. This carries each open row to where its part is now. Rows
 * whose part is gone are dropped. The same set comes back when nothing moved.
 */
export function remapOpen(before: readonly Node[], after: readonly Node[], open: ReadonlySet<string>): ReadonlySet<string> {
  if (open.size === 0 || before === after) return open;
  const idAt = new Map<string, string>();
  walk(before, (key, node) => {
    if (open.has(key)) idAt.set(key, node.id);
  });
  const nowAt = new Map<string, string>();
  const keysOfId = new Map<string, string[]>();
  walk(after, (key, node) => {
    nowAt.set(key, node.id);
    const list = keysOfId.get(node.id);
    if (list) list.push(key);
    else keysOfId.set(node.id, [key]);
  });
  const next = new Set<string>();
  for (const key of open) {
    const id = idAt.get(key);
    if (id === undefined) continue;
    if (nowAt.get(key) === id) {
      next.add(key); // still the same part at the same place
      continue;
    }
    const moved = keysOfId.get(id);
    if (moved !== undefined && moved.length === 1) next.add(moved[0]!);
  }
  if (next.size === open.size && [...next].every((k) => open.has(k))) return open;
  return next;
}

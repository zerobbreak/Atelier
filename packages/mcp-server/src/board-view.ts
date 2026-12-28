import { artboardsOf, walkNodes, type Board, type Node } from "@atelier/schema";
import { clip } from "./results.ts";

// Shapes of what get_board returns. A project file is untrusted and can be big, so every list here
// has a bound and says how much it left out.

const NAME_CHARS = 60;
const MAX_LAYOUT_ENTRIES = 100;
/** How many children of one node an outline lists before it only counts the rest. */
const OUTLINE_BREADTH = 300;

export type OutlineNode = { id: string; type: string; name: string; children?: OutlineNode[]; more?: number };

function countDescendants(node: Node): number {
  let total = 0;
  for (const _ of walkNodes(node)) total++;
  return total - 1; // walkNodes yields the node itself first
}

/** Deepest level below `node` (0 for a node with no children). */
export function depthOf(node: Node): number {
  let deepest = 0;
  for (const loc of walkNodes(node)) deepest = Math.max(deepest, loc.path.length);
  return deepest;
}

/** Only id, type, name and children. `more` counts the descendants left out by the depth or breadth cut. */
export function outlineOf(node: Node, maxDepth: number, maxChildren: number): OutlineNode {
  const out: OutlineNode = { id: node.id, type: node.type, name: clip(String(node.name), NAME_CHARS) };
  const kids = node.children;
  if (kids.length === 0) return out;
  if (maxDepth <= 0) {
    out.more = countDescendants(node);
    return out;
  }
  out.children = kids.slice(0, maxChildren).map((kid) => outlineOf(kid, maxDepth - 1, maxChildren));
  const hidden = kids.slice(maxChildren).reduce((sum, kid) => sum + 1 + countDescendants(kid), 0);
  if (hidden > 0) out.more = hidden;
  return out;
}

/**
 * The most complete outline whose text fits: all levels first, then fewer levels, then fewer children
 * per node. The last resort (only the starting node and a count) always fits.
 */
export function fitOutline(start: Node, fits: (tree: OutlineNode) => boolean): OutlineNode {
  for (let depth = depthOf(start); depth >= 1; depth--) {
    const tree = outlineOf(start, depth, OUTLINE_BREADTH);
    if (fits(tree)) return tree;
  }
  for (const breadth of [100, 30, 10]) {
    const tree = outlineOf(start, 1, breadth);
    if (fits(tree)) return tree;
  }
  return outlineOf(start, 0, 0);
}

/** Canvas positions of the board's current artboards only (stale entries are ignored by the canvas anyway). */
export function artboardPositions(board: Board): { layout: Record<string, { x: number; y: number }>; layoutOmitted?: number } {
  const ids = new Set(artboardsOf(board).map((a) => a.id));
  const entries = Object.entries(board.layout ?? {}).filter(([id]) => ids.has(id));
  const layout = Object.fromEntries(entries.slice(0, MAX_LAYOUT_ENTRIES));
  return entries.length > MAX_LAYOUT_ENTRIES ? { layout, layoutOmitted: entries.length - MAX_LAYOUT_ENTRIES } : { layout };
}

export function countNodes(root: Node): number {
  let total = 0;
  for (const _ of walkNodes(root)) total++;
  return total;
}


import type { Board, Node } from "./project.ts";

// Pure helpers over a node tree. `atelier.json` is untrusted input, so nothing
// here throws on odd data (a missing `children`, a non-object child) and nothing
// recurses: a deep tree cannot overflow the stack.

export type NodeLocation = {
  node: Node;
  parent: Node | null;
  /** Position of `node` in `parent.children`; 0 for the root. */
  index: number;
  /** Child indexes from the root; the root is []. */
  path: number[];
};

function isNodeLike(value: unknown): value is Node {
  return typeof value === "object" && value !== null;
}

function childrenOf(node: Node): readonly unknown[] {
  const c = (node as { children?: unknown }).children;
  return Array.isArray(c) ? c : [];
}

/** Pre-order (a node before its children, children in order), iterative, children only. */
export function* walkNodes(root: Node): Iterable<NodeLocation> {
  if (!isNodeLike(root)) return;
  const stack: NodeLocation[] = [{ node: root, parent: null, index: 0, path: [] }];
  while (stack.length > 0) {
    const loc = stack.pop()!;
    yield loc;
    const kids = childrenOf(loc.node);
    for (let i = kids.length - 1; i >= 0; i--) {
      const child = kids[i];
      if (isNodeLike(child)) stack.push({ node: child, parent: loc.node, index: i, path: [...loc.path, i] });
    }
  }
}

/** First node with this id in pre-order, or null. */
export function findNode(root: Node, id: string): NodeLocation | null {
  for (const loc of walkNodes(root)) {
    if (loc.node.id === id) return loc;
  }
  return null;
}

/** Ancestors of the node, root first, not including the node itself. [] if the node is the root or isn't found. */
export function ancestorsOf(root: Node, id: string): Node[] {
  const found = findNode(root, id);
  if (!found) return [];
  const out: Node[] = [];
  let current: Node = root;
  for (const i of found.path) {
    out.push(current);
    current = childrenOf(current)[i] as Node;
  }
  return out;
}

/** Ids used by more than one node, each listed once, in the order the second use is met. */
export function duplicateNodeIds(root: Node): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const { node } of walkNodes(root)) {
    if (seen.has(node.id)) dupes.add(node.id);
    else seen.add(node.id);
  }
  return [...dupes];
}

/**
 * The artboards of a board. If `root` has at least one direct child that is a
 * frame, every direct child of `root` is an artboard; otherwise `root` is the only one.
 */
export function artboardsOf(board: Board): Node[] {
  const root = (board as { root?: unknown } | null | undefined)?.root as Node;
  if (!isNodeLike(root)) return [];
  const kids = childrenOf(root).filter(isNodeLike);
  if (kids.some((k) => k.type === "frame")) return kids;
  return [root];
}

/**
 * The flows of a board of kind `flow`: each artboard is one flow and its steps are its direct children.
 * Any other kind of board has none. Tolerant like the helpers above: odd data gives fewer steps, never an error.
 */
export function flowsOf(board: Board): Array<{ artboard: Node; steps: Node[] }> {
  if ((board as { kind?: unknown } | null | undefined)?.kind !== "flow") return [];
  return artboardsOf(board).map((artboard) => ({ artboard, steps: childrenOf(artboard).filter(isNodeLike) }));
}

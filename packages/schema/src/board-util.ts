import type { Board, BoardPosition, FlowEdge, Node, ScreenRef } from "./project.ts";
import { flowsOf, walkNodes } from "./tree.ts";

// Small helpers shared by board-ops.ts (which records edits) and edit-steps.ts (which replays them).
// Internal: index.ts does not export this file, except BOARD_LIMITS through board-ops.ts.

export const BOARD_LIMITS = {
  opsPerPatch: 200,
  nodesPerBoard: 5000,
  boards: 200,
  textLength: 10000,
  idLength: 80,
  nameLength: 120,
} as const;

/** Anything JSON can hold. Values in edit steps are this. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export const clip = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max)}…` : s);
export const q = (s: string) => JSON.stringify(clip(s));

/**
 * Copy of plain JSON-like data. Own `__proto__` keys stay plain keys (fromEntries defines, it doesn't assign).
 * A key whose value is undefined is left out: it means "absent", and steps kept in memory must read like steps read from a file.
 */
export function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clone) as T;
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, clone(v)])) as T;
  }
  return value;
}

/** Own entries whose value isn't undefined: a key set to undefined counts as absent. */
function definedKeys(obj: object): string[] {
  return Object.keys(obj).filter((k) => (obj as Record<string, unknown>)[k] !== undefined);
}

/** Deep equality of JSON-like data. Object key order is ignored unless `ordered` (then it has to match too). */
export function sameJson(a: unknown, b: unknown, ordered = false): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameJson(v, b[i], ordered));
  }
  const ka = definedKeys(a);
  const kb = definedKeys(b);
  if (ka.length !== kb.length) return false;
  if (ordered && ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => Object.hasOwn(b, k) && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], ordered));
}

/** True when objects and arrays inside `value` nest more than `max` levels. Iterative, so nothing recurses on untrusted data. */
export function jsonDepthExceeds(value: unknown, max: number): boolean {
  const stack: Array<[unknown, number]> = [[value, 1]];
  while (stack.length > 0) {
    const [v, depth] = stack.pop()!;
    if (typeof v !== "object" || v === null) continue;
    if (depth > max) return true;
    for (const child of Object.values(v)) stack.push([child, depth + 1]);
  }
  return false;
}

/** The value of an own property, or undefined. Ids such as `constructor` are plain keys, not members of Object.prototype. */
export function getOwn<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  if (record === undefined || !Object.hasOwn(record, key)) return undefined;
  return record[key];
}

// --- Node-like trees ---------------------------------------------------------------------------

/** `isOverride` marks the objects inside `states` and `responsive`: they hold node fields but aren't nodes. */
export type NodeLike = { node: Partial<Node>; path: string; isOverride: boolean };

/**
 * A node plus anything hidden in its `states` and `responsive` overrides (and children inside those),
 * but not its ordinary children, which are nodes of their own. `path` says where an override sits.
 */
export function* ownNodeLikes(tree: Partial<Node>): Iterable<NodeLike> {
  const stack: NodeLike[] = [{ node: tree, path: "", isOverride: false }];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    yield cur;
    if (cur.path !== "") {
      (cur.node.children ?? []).forEach((child, i) => stack.push({ node: child, path: `${cur.path}.children.${i}`, isOverride: false }));
    }
    for (const group of ["states", "responsive"] as const) {
      for (const [key, override] of Object.entries(cur.node[group] ?? {})) {
        if (override) stack.push({ node: override, path: `${cur.path === "" ? "" : `${cur.path}.`}${group}.${key}`, isOverride: true });
      }
    }
  }
}

/** Real nodes: the tree, plus any nodes inside override children. The override objects themselves don't count. */
export function countNodes(root: Node): number {
  let total = 0;
  for (const { node } of walkNodes(root)) for (const item of ownNodeLikes(node)) if (!item.isOverride) total++;
  return total;
}

/** Every node of the board by id; an id used twice maps to null, because it isn't clear which node is meant. */
export function nodesById(root: Node): Map<string, Node | null> {
  const map = new Map<string, Node | null>();
  for (const { node } of walkNodes(root)) map.set(node.id, map.has(node.id) ? null : node);
  return map;
}

// --- Layout and flow data ----------------------------------------------------------------------

/** Step id -> id of the flow (artboard) it belongs to. Empty for boards that aren't flow boards. First one wins for a repeated id. */
export function stepMembership(board: Board): Map<string, string> {
  const map = new Map<string, string>();
  for (const { artboard, steps } of flowsOf(board)) {
    for (const step of steps) if (!map.has(step.id)) map.set(step.id, artboard.id);
  }
  return map;
}

/** Writes the positions back, leaving out `layout` altogether when none is left. */
export function writeLayout(board: Board, positions: Map<string, BoardPosition>) {
  if (positions.size > 0) board.layout = Object.fromEntries(positions);
  else delete board.layout;
}

/** Writes the flow data back, leaving out `screens`, and `flow` itself, when nothing is left in them. */
export function writeFlow(board: Board, edges: FlowEdge[], screens: Map<string, ScreenRef>) {
  if (edges.length === 0 && screens.size === 0) delete board.flow;
  else board.flow = screens.size > 0 ? { edges, screens: Object.fromEntries(screens) } : { edges };
}

export function readScreens(board: Board): Map<string, ScreenRef> {
  return new Map(Object.entries(board.flow?.screens ?? {}));
}

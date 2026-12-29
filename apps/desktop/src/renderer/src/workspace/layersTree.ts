import { findNode } from "@atelier/schema";
import type { Node } from "@atelier/schema";
import { childNodes, labelFor } from "../canvas/selection.ts";
import type { Located } from "../canvas/selection.ts";

// The layers tree as plain data: which rows exist for a set of artboards, an expansion and a filter. No React.
// Keys are made from the artboard's index and the child indexes down to the node, because ids may repeat in a file.

export type NodeKind = "artboard" | "frame" | "text" | "component" | "slot";

export type TreeRow = {
  key: string;
  node: Node;
  artboardIndex: number;
  depth: number;
  path: number[];
  label: string;
  kind: NodeKind;
  hasChildren: boolean;
  expanded: boolean;
  parentKey: string | null;
  /** 1-based position among the rows shown beside it, and how many there are (for the tree's accessibility info). */
  posInSet: number;
  setSize: number;
};

/** More nodes than this in one board are not walked: a file can't freeze the window. */
export const MAX_TREE_NODES = 60_000;

export const rowKey = (artboardIndex: number, path: readonly number[]): string => `${artboardIndex}:${path.join(".")}`;

function kindOf(node: Node, depth: number): NodeKind {
  if (depth === 0) return "artboard";
  const t: unknown = node.type;
  return t === "text" || t === "component" || t === "slot" ? t : "frame";
}

/** `matches` is how many layers hold the filter text themselves (their parents are shown too, but are not counted). */
export type Built = { rows: TreeRow[]; total: number; matches: number; truncated: boolean };

/**
 * The rows to show. With a filter, every layer whose name holds the text appears with its parents, all open.
 * Without one, only artboards and children of expanded rows appear.
 */
export function buildRows(artboards: readonly Node[], expanded: ReadonlySet<string>, query: string): Built {
  type Entry = { node: Node; artboardIndex: number; path: number[]; depth: number; parent: number; key: string; kids: number };
  const entries: Entry[] = [];
  let truncated = false;
  artboards.forEach((artboard, artboardIndex) => {
    const stack: Entry[] = [{ node: artboard, artboardIndex, path: [], depth: 0, parent: -1, key: rowKey(artboardIndex, []), kids: 0 }];
    // Pre-order with an explicit stack; each entry already knows its parent's index.
    while (stack.length > 0) {
      const entry = stack.pop()!;
      if (entries.length >= MAX_TREE_NODES) {
        truncated = true;
        break;
      }
      const index = entries.length;
      entries.push(entry);
      const kids = childNodes(entry.node);
      entry.kids = kids.length;
      for (let i = kids.length - 1; i >= 0; i--) {
        stack.push({ node: kids[i]!, artboardIndex, path: [...entry.path, i], depth: entry.depth + 1, parent: index, key: rowKey(artboardIndex, [...entry.path, i]), kids: 0 });
      }
    }
  });

  const q = query.trim().toLowerCase();
  const visible = new Array<boolean>(entries.length).fill(false);
  const open = new Array<boolean>(entries.length).fill(false);
  let matches = 0;
  if (q !== "") {
    for (let i = 0; i < entries.length; i++) {
      visible[i] = labelFor(entries[i]!.node).toLowerCase().includes(q);
      if (visible[i]) matches++;
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      if (visible[i] && entries[i]!.parent >= 0) {
        visible[entries[i]!.parent] = true;
        open[entries[i]!.parent] = true;
      }
    }
  } else {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      open[i] = e.kids > 0 && expanded.has(e.key);
      visible[i] = e.parent < 0 || (visible[e.parent]! && open[e.parent]!);
    }
  }

  const rows: TreeRow[] = [];
  const counts = new Map<number, number>();
  const rowOfEntry = new Map<number, TreeRow>();
  for (let i = 0; i < entries.length; i++) {
    if (!visible[i]) continue;
    const e = entries[i]!;
    const pos = (counts.get(e.parent) ?? 0) + 1;
    counts.set(e.parent, pos);
    const row: TreeRow = {
      key: e.key,
      node: e.node,
      artboardIndex: e.artboardIndex,
      depth: e.depth,
      path: e.path,
      label: labelFor(e.node),
      kind: kindOf(e.node, e.depth),
      hasChildren: e.kids > 0,
      expanded: open[i]!,
      parentKey: e.parent < 0 ? null : entries[e.parent]!.key,
      posInSet: pos,
      setSize: 0,
    };
    rowOfEntry.set(i, row);
    rows.push(row);
  }
  rowOfEntry.forEach((row, i) => {
    row.setSize = counts.get(entries[i]!.parent) ?? 1;
  });
  return { rows, total: entries.length, matches, truncated };
}

/** The keys of the rows that must be open for this selection to show: its artboard and every parent. */
export function pathKeys(located: Located): string[] {
  const found = findNode(located.artboard, String(located.node.id));
  if (found === null) return [];
  const keys: string[] = [rowKey(located.artboardIndex, [])];
  for (let i = 1; i < found.path.length; i++) keys.push(rowKey(located.artboardIndex, found.path.slice(0, i)));
  return keys;
}

/** The key of the selected row. */
export function selectedKey(located: Located | null): string | null {
  if (located === null) return null;
  const found = findNode(located.artboard, String(located.node.id));
  return found === null ? null : rowKey(located.artboardIndex, found.path);
}

/** The key of the first row after `from` (wrapping) whose name starts with `prefix`; `from` itself counts only when `includeFrom`. */
export function typeAhead(rows: readonly TreeRow[], from: number, prefix: string, includeFrom: boolean): number {
  const p = prefix.toLowerCase();
  if (p === "" || rows.length === 0) return -1;
  for (let step = includeFrom ? 0 : 1; step <= rows.length; step++) {
    const i = (from + step + rows.length) % rows.length;
    if (rows[i]!.label.toLowerCase().startsWith(p)) return i;
  }
  return -1;
}

/** Which row index the arrow keys etc. lead to. Pure, so the rules are testable without a browser. */
export type TreeMove =
  | { type: "next" | "prev" | "first" | "last" }
  | { type: "right" | "left" };

export type TreeStep = { active: number; toggle: { key: string; open: boolean } | null };

export function moveActive(rows: readonly TreeRow[], active: number, move: TreeMove): TreeStep {
  const last = rows.length - 1;
  if (last < 0) return { active: 0, toggle: null };
  const row = rows[Math.min(Math.max(active, 0), last)]!;
  const at = Math.min(Math.max(active, 0), last);
  switch (move.type) {
    case "next":
      return { active: Math.min(at + 1, last), toggle: null };
    case "prev":
      return { active: Math.max(at - 1, 0), toggle: null };
    case "first":
      return { active: 0, toggle: null };
    case "last":
      return { active: last, toggle: null };
    case "right":
      if (row.hasChildren && !row.expanded) return { active: at, toggle: { key: row.key, open: true } };
      if (row.hasChildren && row.expanded && rows[at + 1]?.parentKey === row.key) return { active: at + 1, toggle: null };
      return { active: at, toggle: null };
    case "left": {
      if (row.hasChildren && row.expanded) return { active: at, toggle: { key: row.key, open: false } };
      const parent = row.parentKey === null ? -1 : rows.findIndex((r) => r.key === row.parentKey);
      return { active: parent === -1 ? at : parent, toggle: null };
    }
  }
}

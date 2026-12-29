import { NODE_STATES, statesOf } from "@atelier/schema";
import type { Node, NodeStateName, VariantSheet } from "@atelier/schema";

// The variant sheet as numbers and words: what to draw and where, with no React in it. It is a view: nothing here
// is read back or written to the file, and a cell is always a real variant and a state it really has.

export const STATE_TITLE: Record<NodeStateName, string> = {
  hover: "Hover",
  focus: "Focus",
  disabled: "Disabled",
  loading: "Loading",
  empty: "Empty",
  error: "Error",
};

/** The width of a column whose variant has no fixed width. */
export const DEFAULT_CELL_W = 112;
export const MIN_ROW_H = 40;
const MAX_CELL = 2000;

export type SheetCell = {
  variant: Node;
  /** null is the Default cell: the real node, not a copy. */
  state: NodeStateName | null;
  /** Place in the grid (0 based, not counting the label column or the header row). */
  row: number;
  col: number;
};

export type SheetModel = {
  mode: "grid" | "row";
  title: string;
  /** "15 variants": the cells that are drawn. */
  count: number;
  countText: string;
  columns: { title: string; width: number }[];
  /** Grid only: the label of each row. */
  rows: { title: string; state: NodeStateName | null }[];
  /** Only the cells that exist: a variant with no such state has none. */
  cells: SheetCell[];
};

const dims = (node: Node): { w: number | null; h: number | null } => {
  const size = (node as { size?: unknown }).size;
  const rec = typeof size === "object" && size !== null ? (size as Record<string, unknown>) : {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), MAX_CELL) : null);
  return { w: num(rec["w"]), h: num(rec["h"]) };
};

const nameOf = (node: Node): string => {
  const name = typeof node.name === "string" ? node.name.trim() : "";
  return name !== "" ? name : typeof node.id === "string" ? node.id : "variant";
};

/** "md · 44px": the variant's name and its height when that is a fixed number. */
export function columnTitle(variant: Node): string {
  const { h } = dims(variant);
  return h === null ? nameOf(variant) : `${nameOf(variant)} · ${h}px`;
}

export function sheetModel(artboard: Node, sheet: VariantSheet): SheetModel {
  const title = nameOf(artboard);
  const cells: SheetCell[] = [];
  if (sheet.mode === "grid") {
    const columns = sheet.variants.map((v) => ({ title: columnTitle(v), width: dims(v).w ?? DEFAULT_CELL_W }));
    const rows: SheetModel["rows"] = [{ title: "Default", state: null }, ...sheet.states.map((s) => ({ title: STATE_TITLE[s], state: s as NodeStateName | null }))];
    sheet.variants.forEach((variant, col) => {
      const has = statesOf(variant);
      rows.forEach((row, r) => {
        if (row.state === null || has.includes(row.state)) cells.push({ variant, state: row.state, row: r, col });
      });
    });
    return { mode: "grid", title, count: cells.length, countText: `${cells.length} variant${cells.length === 1 ? "" : "s"}`, columns, rows, cells };
  }
  const variant = sheet.variants[0]!;
  const width = dims(variant).w ?? 196;
  const has = statesOf(variant);
  const states = NODE_STATES.filter((s) => has.includes(s));
  const shown: { title: string; state: NodeStateName | null }[] = [{ title: "Default", state: null }, ...states.map((s) => ({ title: STATE_TITLE[s], state: s as NodeStateName | null }))];
  shown.forEach((c, col) => cells.push({ variant, state: c.state, row: 0, col }));
  return {
    mode: "row",
    title,
    count: cells.length,
    countText: `${cells.length} variant${cells.length === 1 ? "" : "s"}`,
    columns: shown.map((c) => ({ title: c.title, width })),
    rows: [],
    cells,
  };
}

/** The tallest cell of a row of the grid, so the row is as tall as the biggest thing in it plus the gap. */
export function rowHeight(cells: SheetCell[]): number {
  let h = MIN_ROW_H;
  for (const c of cells) h = Math.max(h, dims(c.variant).h ?? 0);
  return h;
}

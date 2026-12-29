import { createElement } from "react";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { MAX_INSTANCE_PARTS, applyState, resolveInstance, variantSheet } from "@atelier/schema";
import type { ComponentInfo, ComponentIndex, InstanceDraw, Node, NodeStateName, ResolvedStyle, StyleIssue } from "@atelier/schema";
import { childrenOf, computeNode, isPlaceholder, kindOf, mixesShorthands, placeholderLabel, textOf } from "./compute.ts";
import type { RenderContext } from "./compute.ts";
import type { ParentInfo } from "./layout.ts";
import { DEFAULT_CELL_W, sheetModel } from "./sheet.ts";
import type { SheetCell, SheetModel } from "./sheet.ts";
import { breakpointFor, effectiveNode, isRecord } from "./responsive.ts";
import type { Breakpoint } from "./responsive.ts";

// The renderer reads an untrusted file, so: one plain `div` per node, only
// `data-*` attributes and an allow-listed inline style, text as a React text child,
// never a role, aria attribute, tabIndex, title or event handler, and never a throw.

/** A valid board is at most 64 levels deep; this leaves room and stops runaway data. */
export const MAX_RENDER_DEPTH = 100;
/** Stops a tree that is enormous (or shares nodes) from freezing the app. */
export const MAX_RENDERED_NODES = 20_000;

/** `left` is what the artboard may still draw in all; `parts` is what its instances may add (see resolveInstance). */
type Budget = { left: number; parts: { left: number } };

/**
 * Where a node is drawn from. `inside` is true for the parts an instance (or a state copy on a variant sheet) draws:
 * the same component is drawn in many places, so those parts carry no id or type for hit testing, measuring or
 * selection, only `data-instance-part`. `stack` is the components being drawn around the node (for the cycle guard).
 */
type Scope = { inside: boolean; stack: readonly ComponentInfo[] };
const TOP: Scope = { inside: false, stack: [] };
/** A copy drawn as one cell of a variant sheet: which variant and which state it shows. */
type CellMark = { cell: string; state: NodeStateName };

const NO_PARENT: ParentInfo = { kind: "none", alignItems: "stretch" };

function attr(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 200) : "";
}

function buildNode(
  raw: unknown,
  ctx: RenderContext,
  breakpoint: Breakpoint | undefined,
  parent: ParentInfo,
  isRoot: boolean,
  depth: number,
  budget: Budget,
  scope: Scope,
  key?: number | string,
  mark?: CellMark,
): ReactElement | null {
  if (!isRecord(raw) || depth > MAX_RENDER_DEPTH || budget.left <= 0) return null;
  budget.left -= 1;
  try {
    const node = effectiveNode(raw as unknown as Node, breakpoint);
    const real = node as unknown as Record<string, unknown>;
    // An instance draws the component it names, with its own id, size and style on the root.
    let drawn: Node = node;
    let stack = scope.stack;
    let instance = false;
    if (ctx.components !== undefined && kindOf(real) === "component") {
      const r = resolveInstance(ctx.components, node, scope.stack, budget.parts);
      if (r.ok) {
        drawn = r.root;
        stack = [...scope.stack, r.component];
        instance = true;
      }
    }
    const rec = drawn as unknown as Record<string, unknown>;
    const { style, container } = computeNode(drawn, ctx, parent, isRoot);
    const inside = scope.inside || mark !== undefined;
    const below: Scope = { inside: scope.inside || instance || mark !== undefined, stack };

    const content: ReactNode[] = [];
    if (isPlaceholder(rec)) {
      content.push(createElement("span", { key: "label", style: { display: "block" } }, placeholderLabel(rec)));
    }
    const text = textOf(rec);
    if (text !== "") content.push(text);
    childrenOf(rec).forEach((child, index) => {
      const el = buildNode(child, ctx, breakpoint, container, false, depth + 1, budget, below, index);
      if (el !== null) content.push(el);
    });

    const identity: Record<string, string> = inside
      ? { "data-instance-part": kindOf(rec) }
      : { "data-node-id": attr(real["id"]), "data-node-type": instance ? "component" : kindOf(real) };
    if (!inside && ctx.quotes !== undefined && kindOf(real) === "text" && ctx.quotes.has(attr(real["id"]))) identity["data-quote"] = "true";
    if (mark !== undefined) {
      identity["data-sheet-cell"] = attr(mark.cell);
      identity["data-sheet-state"] = mark.state;
    }
    return createElement(
      "div",
      {
        key: mixesShorthands(style) ? `${key ?? "root"}:${JSON.stringify(style)}` : key,
        ...identity,
        style,
      },
      content.length > 0 ? content : undefined,
    );
  } catch {
    return null;
  }
}

/** The artboards that are components of this index, so a board of anything else never gets a sheet. */
const componentArtboards = new WeakMap<ComponentIndex, Set<unknown>>();
function isComponentArtboard(index: ComponentIndex, node: unknown): boolean {
  let set = componentArtboards.get(index);
  if (set === undefined) {
    set = new Set(index.components.map((c) => c.artboard));
    componentArtboards.set(index, set);
  }
  return set.has(node);
}

/** The components an artboard is itself: drawing it never draws it again inside (the start of the cycle guard). */
function ownComponents(index: ComponentIndex, node: unknown): ComponentInfo[] {
  return index.components.filter((c) => c.artboard === node);
}

/** Renders one artboard. The only function here that produces elements; never throws. */
export function renderArtboard(node: Node, ctx: RenderContext): ReactElement {
  const breakpoint = breakpointFor(node);
  const budget: Budget = { left: MAX_RENDERED_NODES, parts: { left: MAX_INSTANCE_PARTS } };
  const scope: Scope = ctx.components !== undefined ? { inside: false, stack: ownComponents(ctx.components, node) } : TOP;
  try {
    if (ctx.components !== undefined && isComponentArtboard(ctx.components, node)) {
      const sheet = variantSheet(node);
      if (sheet !== null) {
        const el = renderSheet(node, sheetModel(node, sheet), ctx, breakpoint, budget, scope);
        if (el !== null) return el;
      }
    }
  } catch {
    // a sheet that can't be drawn falls back to the normal drawing below
  }
  const el = buildNode(node, ctx, breakpoint, NO_PARENT, true, 0, budget, scope);
  return el ?? createElement("div", { "data-node-id": "", "data-node-type": "frame", style: { all: "initial", display: "block" } });
}

const MUTED = { light: "#5f5b52", dark: "#b9b4a8" } as const;
const CELL_PARENT: ParentInfo = { kind: "column", alignItems: "stretch" };

/**
 * One components artboard as a variant sheet (a column per variant and a row per state, or one row of states for a
 * single variant). The Default cell is the real variant; a state cell is a copy with the state put on it. The artboard
 * keeps its own look (fill, border, corners) from its style. Returns null when it can't be drawn.
 */
function renderSheet(
  node: Node,
  model: SheetModel,
  ctx: RenderContext,
  breakpoint: Breakpoint | undefined,
  budget: Budget,
  scope: Scope,
): ReactElement | null {
  budget.left -= 1;
  const { style: base } = computeNode(effectiveNode(node, breakpoint), ctx, NO_PARENT, true);
  const muted = MUTED[ctx.theme === "dark" ? "dark" : "light"];
  const style: Record<string, unknown> = { ...base };
  // The sheet lays its own grid out: what the artboard's layout would have said about its children is dropped.
  for (const k of ["flexDirection", "alignItems", "justifyContent", "gap", "rowGap", "columnGap", "padding", "flexWrap", "gridTemplateColumns"]) delete style[k];
  const cellsOf = (cell: SheetCell): ReactElement | null => {
    const at = { gridColumn: model.mode === "grid" ? cell.col + 2 : undefined, gridRow: model.mode === "grid" ? cell.row + 3 : undefined };
    let el: ReactElement | null;
    if (cell.state === null) {
      el = buildNode(cell.variant, ctx, breakpoint, CELL_PARENT, false, 1, budget, scope, "cell");
    } else {
      const copy = applyState(effectiveNode(cell.variant, breakpoint), cell.state);
      el = buildNode(copy, ctx, undefined, CELL_PARENT, false, 1, budget, { inside: true, stack: scope.stack }, "cell", {
        cell: typeof cell.variant.id === "string" ? cell.variant.id : "",
        state: cell.state,
      });
    }
    if (el === null) return null;
    const width = model.columns[cell.col]?.width ?? DEFAULT_CELL_W;
    return createElement(
      "div",
      { key: `${cell.col}:${cell.row}`, style: { display: "flex", flexDirection: "column", width, justifySelf: "start", alignSelf: "center", ...(model.mode === "grid" ? { gridColumn: at.gridColumn, gridRow: at.gridRow } : {}) } },
      el,
    );
  };
  const heading = createElement(
    "div",
    { key: "title", style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, ...(model.mode === "grid" ? { gridColumn: "1 / -1" } : { marginBottom: 10 }) } },
    createElement("span", { style: { fontSize: 14, fontWeight: 600, lineHeight: "20px", overflowWrap: "anywhere" } }, model.title),
    createElement("span", { style: { fontSize: 12, color: muted, whiteSpace: "nowrap" } }, model.countText),
  );
  const label = (text: string, k: string, extra: Record<string, unknown> = {}) =>
    createElement("div", { key: k, style: { fontSize: 12, color: muted, ...extra } }, text);

  let children: ReactNode[];
  if (model.mode === "grid") {
    Object.assign(style, {
      display: "grid",
      gridTemplateColumns: `88px ${model.columns.map((c) => `${c.width}px`).join(" ")}`,
      columnGap: 12,
      rowGap: 12,
      padding: "14px 16px 20px",
      minWidth: 16 + 88 + model.columns.reduce((n, c) => n + c.width + 12, 0) + 20,
    });
    children = [
      heading,
      ...model.columns.map((c, i) => label(c.title, `h${i}`, { gridColumn: i + 2, gridRow: 2, fontWeight: 600 })),
      ...model.rows.map((r, i) => createElement("div", { key: `r${i}`, style: { fontSize: 13, gridColumn: 1, gridRow: i + 3, alignSelf: "center" } }, r.title)),
      ...model.cells.map(cellsOf),
    ].filter((c): c is ReactElement => c !== null);
  } else {
    Object.assign(style, { display: "flex", flexDirection: "column", padding: "14px 16px" });
    children = [
      heading,
      createElement(
        "div",
        { key: "row", style: { display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" } },
        ...model.cells.map((cell) =>
          createElement(
            "div",
            { key: `c${cell.col}`, style: { width: model.columns[cell.col]?.width ?? DEFAULT_CELL_W } },
            label(model.columns[cell.col]?.title ?? "", "l", { marginBottom: 4 }),
            cellsOf({ ...cell, col: cell.col }),
          ),
        ),
      ),
    ];
  }
  return createElement(
    "div",
    { "data-node-id": attr(node.id), "data-node-type": "frame", "data-sheet": "true", style: style as CSSProperties },
    children,
  );
}

/** What the inspector shows for a node: its resolved style and everything that was left out. */
export function describeNode(
  node: Node,
  ctx: RenderContext,
  breakpoint?: Breakpoint,
): { style: ResolvedStyle["style"]; issues: StyleIssue[] } {
  try {
    const { resolved, issues } = computeNode(effectiveNode(node, breakpoint), ctx, NO_PARENT, false);
    return { style: resolved.style, issues };
  } catch {
    return { style: {}, issues: [] };
  }
}

/** What an instance resolves to where it sits (for the inspector): the component and variant, or why not. */
export function describeInstance(node: Node, ctx: RenderContext, artboard?: Node): InstanceDraw | null {
  if (ctx.components === undefined || kindOf(node as unknown as Record<string, unknown>) !== "component") return null;
  try {
    return resolveInstance(ctx.components, node, artboard === undefined ? [] : ownComponents(ctx.components, artboard), { left: MAX_INSTANCE_PARTS });
  } catch {
    return null;
  }
}

/** Whether this artboard is drawn as a variant sheet. */
export function isSheetArtboard(node: Node, ctx: RenderContext): boolean {
  return ctx.components !== undefined && isComponentArtboard(ctx.components, node) && variantSheet(node) !== null;
}

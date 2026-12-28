import type { CSSProperties } from "react";
import { resolveToken } from "@atelier/schema";
import type { StyleIssue, Theme, Tokens } from "@atelier/schema";
import { isRecord } from "./responsive.ts";

// Pure functions that turn `layout` and `size` into CSS. No React elements here,
// so jsdom's habit of dropping values it doesn't know cannot hide a mistake.

/** What a node's children are laid out by. `block` is a text node, `none` is "no parent" (an artboard root). */
export type ContainerKind = "row" | "column" | "grid" | "block" | "none";

export type ParentInfo = {
  kind: ContainerKind;
  /** CSS value of the parent's `align-items`. */
  alignItems: string;
};

export const MAX_SIZE_PX = 20_000;
const DEFAULT_GRID_COLUMNS = "repeat(auto-fill, minmax(min(160px, 100%), 1fr))";

const ITEMS = new Map<string, string>([
  ["start", "flex-start"],
  ["flex-start", "flex-start"],
  ["center", "center"],
  ["end", "flex-end"],
  ["flex-end", "flex-end"],
  ["stretch", "stretch"],
  ["baseline", "baseline"],
]);

const CONTENT = new Map<string, string>([
  ["start", "flex-start"],
  ["flex-start", "flex-start"],
  ["center", "center"],
  ["end", "flex-end"],
  ["flex-end", "flex-end"],
  ["between", "space-between"],
  ["space-between", "space-between"],
  ["around", "space-around"],
  ["space-around", "space-around"],
  ["evenly", "space-evenly"],
  ["space-evenly", "space-evenly"],
]);

/** `layout.align` is `<items> [<content>]`. Unknown words are ignored; the defaults are stretch and start. */
export function parseAlign(value: unknown): { alignItems: string; justifyContent: string } {
  let alignItems = "stretch";
  let justifyContent = "flex-start";
  if (typeof value !== "string") return { alignItems, justifyContent };
  const words = value.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 2);
  words.forEach((word, i) => {
    const item = ITEMS.get(word);
    const content = CONTENT.get(word);
    if (i === 0) {
      if (item !== undefined) alignItems = item;
      else if (content !== undefined) justifyContent = content; // "between" on its own is a content word
    } else if (content !== undefined) {
      justifyContent = content;
    }
  });
  return { alignItems, justifyContent };
}

export function clampPx(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(Math.max(n, 0), MAX_SIZE_PX);
}

function shortText(value: unknown): string {
  return (typeof value === "string" ? value : String(value)).slice(0, 200);
}

function spacePx(ref: unknown, property: string, tokens: Tokens, theme: Theme, issues: StyleIssue[]): number {
  const v = typeof ref === "string" ? resolveToken(ref, tokens, theme) : null;
  if (typeof v === "number") return clampPx(v);
  issues.push({ property, value: shortText(ref), reason: "unknown-token" });
  return 0;
}

export type LayoutResult = {
  /** `display` first so a root can keep `all: initial` before it. */
  style: CSSProperties;
  issues: StyleIssue[];
  /** How this node lays out its own children. */
  container: ParentInfo;
};

/**
 * Container styles for a node. A node with a valid `layout` uses it; a frame, slot
 * or component without one is a column with no gap or padding; a text node is a block.
 */
export function layoutStyle(
  node: Record<string, unknown>,
  type: string,
  tokens: Tokens,
  theme: Theme,
  gridColumns: string | number | undefined,
): LayoutResult {
  const issues: StyleIssue[] = [];
  const layout = node["layout"];
  const mode = isRecord(layout) ? layout["mode"] : undefined;

  if (!isRecord(layout) || (mode !== "row" && mode !== "column" && mode !== "grid")) {
    if (type === "text") return { style: {}, issues, container: { kind: "block", alignItems: "stretch" } };
    return {
      style: { display: "flex", flexDirection: "column", alignItems: "stretch", justifyContent: "flex-start" },
      issues,
      container: { kind: "column", alignItems: "stretch" },
    };
  }

  const { alignItems, justifyContent } = parseAlign(layout["align"]);
  const gap = spacePx(layout["gap"], "layout.gap", tokens, theme, issues);
  const padding = spacePx(layout["padding"], "layout.padding", tokens, theme, issues);

  if (mode === "grid") {
    return {
      style: {
        display: "grid",
        gridTemplateColumns: gridColumns !== undefined ? gridColumns : DEFAULT_GRID_COLUMNS,
        alignItems,
        justifyContent,
        gap,
        padding,
      },
      issues,
      container: { kind: "grid", alignItems },
    };
  }

  const style: CSSProperties = {
    display: "flex",
    flexDirection: mode,
    alignItems,
    justifyContent,
    gap,
    padding,
  };
  if (layout["wrap"] === true) style.flexWrap = "wrap";
  return { style, issues, container: { kind: mode, alignItems } };
}

type Role = "main" | "cross" | "grid" | "block" | "none";

function roleOf(dim: "width" | "height", parent: ParentInfo): Role {
  switch (parent.kind) {
    case "row":
      return dim === "width" ? "main" : "cross";
    case "column":
      return dim === "height" ? "main" : "cross";
    case "grid":
      return "grid";
    case "block":
      return "block";
    default:
      return "none";
  }
}

/** `width` and `height` from `size`, which depends on the parent's direction. */
export function sizeStyle(size: unknown, parent: ParentInfo): CSSProperties {
  const out: Record<string, string | number> = {};
  if (!isRecord(size)) return out;

  for (const dim of ["width", "height"] as const) {
    const value = size[dim === "width" ? "w" : "h"];
    const role = roleOf(dim, parent);
    const minKey = dim === "width" ? "minWidth" : "minHeight";

    if (typeof value === "number") {
      out[dim] = `${clampPx(value)}px`;
      out["flexShrink"] = 0;
    } else if (value === "fill" && role !== "none") {
      if (role === "main") {
        out["flexGrow"] = 1;
        // A percentage, not 0: in a parent that hugs its content it falls back to the content size
        // instead of collapsing the child to nothing.
        out["flexBasis"] = "0%";
        out[minKey] = 0;
      } else if (role === "cross") {
        out["alignSelf"] = "stretch";
      } else {
        out[dim] = "100%";
      }
    } else if (value === "hug" || value === "fill") {
      // `fill` on an artboard root has no parent to fill, so it hugs.
      out[dim] = "fit-content";
      if (role === "cross") out["alignSelf"] = parent.alignItems === "stretch" ? "flex-start" : parent.alignItems;
    }
  }
  return out as CSSProperties;
}

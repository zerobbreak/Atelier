import type { CSSProperties } from "react";
import { resolveStyle } from "@atelier/schema";
import type { ComponentIndex, Node, ResolvedStyle, StyleIssue, Theme, Tokens } from "@atelier/schema";
import { layoutStyle, sizeStyle } from "./layout.ts";
import type { ParentInfo } from "./layout.ts";
import { isRecord } from "./responsive.ts";

/**
 * What an artboard needs to be drawn. `components` is the project's component index, built once per project change:
 * with it an instance draws the real component and a components artboard may be drawn as a variant sheet. Without it
 * (a plain tree with no project behind it) an instance stays a labelled box.
 */
export type RenderContext = {
  tokens: Tokens;
  theme: Theme;
  components?: ComponentIndex;
  /**
   * "Show quotes only" on a Research board: the ids of the texts that stay in view. Everything else is drawn in place
   * but not painted (so layout, measuring and hits are unchanged). Absent when the view is normal.
   */
  quotes?: ReadonlySet<string>;
};

export const ROOT_COLORS = {
  light: { color: "#1d1c19", background: "#ffffff" },
  dark: { color: "#f6f4ee", background: "#1d1c19" },
} as const;

export type NodeKind = "frame" | "text" | "component" | "slot";

export function kindOf(node: Record<string, unknown>): NodeKind {
  const t = node["type"];
  return t === "text" || t === "component" || t === "slot" ? t : "frame";
}

export function childrenOf(node: Record<string, unknown>): unknown[] {
  const c = node["children"];
  return Array.isArray(c) ? c : [];
}

export function textOf(node: Record<string, unknown>): string {
  const t = node["text"];
  return typeof t === "string" ? t : "";
}

/** A component, or a slot with nothing in it, shows as a labelled box. */
export function isPlaceholder(node: Record<string, unknown>): boolean {
  const kind = kindOf(node);
  return kind === "component" || (kind === "slot" && childrenOf(node).length === 0);
}

export function placeholderLabel(node: Record<string, unknown>): string {
  if (kindOf(node) === "slot") {
    const name = node["name"];
    return `Slot: ${typeof name === "string" && name !== "" ? name : "unnamed"}`;
  }
  const component = node["component"];
  const ref = isRecord(component) && typeof component["ref"] === "string" && component["ref"] !== "" ? component["ref"] : "Component";
  const variant = isRecord(component) && typeof component["variant"] === "string" && component["variant"] !== "" ? component["variant"] : "";
  return variant === "" ? ref : `${ref} / ${variant}`;
}

const PLACEHOLDER_STYLE: CSSProperties = {
  border: "1px dashed currentColor",
  padding: 8,
  fontSize: "12px",
};

const LONGHANDS_OUTSIDE_PREFIX: Record<string, readonly string[]> = {
  gap: ["rowGap", "columnGap"],
  borderRadius: ["borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius"],
  borderColor: borderSides("Color"),
  borderWidth: borderSides("Width"),
  borderStyle: borderSides("Style"),
};

function borderSides(form: string): string[] {
  return ["Top", "Right", "Bottom", "Left"].flatMap((side) => [`border${side}`, `border${side}${form}`]);
}

/**
 * True when a style holds a shorthand and one of its longhands (`padding` with `paddingTop`).
 * React updates only the property that changed, so changing the shorthand on reload would wipe
 * the longhand. Such nodes are remounted instead of updated (see `render.ts`).
 */
export function mixesShorthands(style: CSSProperties): boolean {
  const keys = Object.keys(style);
  return keys.some(
    (a) =>
      keys.some((b) => b.length > a.length && b.startsWith(a) && /[A-Z]/.test(b.charAt(a.length))) ||
      (Object.hasOwn(LONGHANDS_OUTSIDE_PREFIX, a) && LONGHANDS_OUTSIDE_PREFIX[a]!.some((b) => keys.includes(b))),
  );
}

export type Computed = {
  style: CSSProperties;
  issues: StyleIssue[];
  /** The node's own `style`, resolved (what the inspector shows). */
  resolved: ResolvedStyle;
  /** How this node lays out its children. */
  container: ParentInfo;
};

/**
 * Everything one node's `div` needs, in the order it has to be written:
 * `all: initial` (root only), then the box basics, the root defaults, layout,
 * size, and last the node's own resolved style so it wins over all of them.
 */
export function computeNode(node: Node, ctx: RenderContext, parent: ParentInfo, isRoot: boolean): Computed {
  const rec: Record<string, unknown> = isRecord(node) ? node : {};
  const kind = kindOf(rec);
  const resolved = resolveStyle(rec["style"] as Node["style"], ctx.tokens, ctx.theme);
  const gridColumns = resolved.style["gridTemplateColumns"];
  const layout = layoutStyle(rec, kind, ctx.tokens, ctx.theme, gridColumns);

  const { display, ...layoutRest } = layout.style;
  const style: CSSProperties = {};
  if (isRoot) style.all = "initial";
  const shownDisplay = display ?? (isRoot ? "block" : undefined);
  if (shownDisplay !== undefined) style.display = shownDisplay;
  style.boxSizing = "border-box";
  style.minWidth = 0;

  if (isRoot) {
    const colors = ROOT_COLORS[ctx.theme === "dark" ? "dark" : "light"];
    Object.assign(style, {
      fontFamily: "Inter, system-ui, sans-serif",
      fontSize: "16px",
      lineHeight: 1.5,
      color: colors.color,
      contain: "layout paint style",
      isolation: "isolate",
      position: "relative",
    } satisfies CSSProperties);
    // Only when the node sets neither form, so the shorthand and longhand never sit side by side.
    if (!Object.hasOwn(resolved.style, "background") && !Object.hasOwn(resolved.style, "backgroundColor")) {
      style.backgroundColor = colors.background;
    }
  }

  if (isPlaceholder(rec)) Object.assign(style, PLACEHOLDER_STYLE);
  Object.assign(style, layoutRest);
  if (textOf(rec) !== "") style.whiteSpace = "pre-wrap";
  Object.assign(style, sizeStyle(rec["size"], isRoot ? { kind: "none", alignItems: "stretch" } : parent));
  Object.assign(style, resolved.style);

  return { style, issues: [...resolved.issues, ...layout.issues], resolved, container: layout.container };
}

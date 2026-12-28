import { createElement } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Node, ResolvedStyle, StyleIssue } from "@atelier/schema";
import { childrenOf, computeNode, isPlaceholder, kindOf, mixesShorthands, placeholderLabel, textOf } from "./compute.ts";
import type { RenderContext } from "./compute.ts";
import type { ParentInfo } from "./layout.ts";
import { breakpointFor, effectiveNode, isRecord } from "./responsive.ts";
import type { Breakpoint } from "./responsive.ts";

// The renderer reads an untrusted file, so: one plain `div` per node, only
// `data-*` attributes and an allow-listed inline style, text as a React text child,
// never a role, aria attribute, tabIndex, title or event handler, and never a throw.

/** A valid board is at most 64 levels deep; this leaves room and stops runaway data. */
export const MAX_RENDER_DEPTH = 100;
/** Stops a tree that is enormous (or shares nodes) from freezing the app. */
export const MAX_RENDERED_NODES = 20_000;

type Budget = { left: number };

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
  key?: number,
): ReactElement | null {
  if (!isRecord(raw) || depth > MAX_RENDER_DEPTH || budget.left <= 0) return null;
  budget.left -= 1;
  try {
    const node = effectiveNode(raw as unknown as Node, breakpoint);
    const rec = node as unknown as Record<string, unknown>;
    const { style, container } = computeNode(node, ctx, parent, isRoot);

    const content: ReactNode[] = [];
    if (isPlaceholder(rec)) {
      content.push(createElement("span", { key: "label", style: { display: "block" } }, placeholderLabel(rec)));
    }
    const text = textOf(rec);
    if (text !== "") content.push(text);
    childrenOf(rec).forEach((child, index) => {
      const el = buildNode(child, ctx, breakpoint, container, false, depth + 1, budget, index);
      if (el !== null) content.push(el);
    });

    return createElement(
      "div",
      {
        key: mixesShorthands(style) ? `${key ?? "root"}:${JSON.stringify(style)}` : key,
        "data-node-id": attr(rec["id"]),
        "data-node-type": kindOf(rec),
        style,
      },
      content.length > 0 ? content : undefined,
    );
  } catch {
    return null;
  }
}

/** Renders one artboard. The only function here that produces elements; never throws. */
export function renderArtboard(node: Node, ctx: RenderContext): ReactElement {
  const breakpoint = breakpointFor(node);
  const el = buildNode(node, ctx, breakpoint, NO_PARENT, true, 0, { left: MAX_RENDERED_NODES });
  return el ?? createElement("div", { "data-node-id": "", "data-node-type": "frame", style: { all: "initial", display: "block" } });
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

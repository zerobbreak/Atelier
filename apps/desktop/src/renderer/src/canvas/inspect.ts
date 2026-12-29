import { resolveToken } from "@atelier/schema";
import type { Node, StyleIssue, Theme, Tokens } from "@atelier/schema";
import {
  checkContrast,
  checkOneLine,
  checkTarget,
  looksInteractive,
  showRatio,
} from "./checks.ts";
import type { ContrastResult, LineResult, TargetResult } from "./checks.ts";
import { clip, isColour, isRecord, plain } from "./plain.ts";
import { breakpointFor, describeNode, effectiveNode } from "./render/index.ts";
import type { Breakpoint, RenderContext } from "./render/index.ts";
import { labelFor } from "./selection.ts";
import type { Located } from "./selection.ts";

// What the inspector and the quick bar show about one node, worked out from the stored node (never from the
// DOM) plus what was measured. Pure and total: the file is untrusted, so odd data gives fewer rows, never a throw.

/** What a node was measured at while drawn. For an artboard x and y are its place on the canvas, else they are relative to its artboard. */
export type Measured = {
  w: number;
  h: number;
  x: number;
  y: number;
  /** The drawn top-left corner radius in px, when the browser could say. */
  radius: number | null;
  /** How many lines its own text takes, when it has text and the browser could measure it. */
  lines: number | null;
};

/** One value as the design shows it: a swatch, the token or raw value, and what it resolves to at the right. */
export type FieldValue = {
  text: string;
  /** True when `text` is a token written in slash form (`color/accent`). */
  token: boolean;
  /** A colour that is safe to draw as a swatch. */
  swatch: string | null;
  resolved: string | null;
  /** Names a token this project doesn't have. */
  missing: boolean;
};

export type Row = { id: string; label: string; value: FieldValue; /** "md" when this comes from the artboard's responsive override. */ from: Breakpoint | null };

const EXACT = /^(color|space|radius|type)\.([\w-]+)$/;
const INNER = /(?<![\w.-])(color|space|radius|type)\.([\w-]+)(?![\w.])/g;
const MAX_TEXT = 2000;

/** `color.accent` as `color/accent`, wherever a token is written inside a value. */
export const slashForm = (value: string): string => value.replace(INNER, "$1/$2");

const upperHex = (v: string) => (/^#[0-9a-f]{3,8}$/i.test(v.trim()) ? v.trim().toUpperCase() : v);

function ownRecord(obj: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(obj) || !Object.hasOwn(obj, key)) return null;
  const v = obj[key];
  return isRecord(v) ? v : null;
}

/** "Inter 600 14/20" for a type token, or null when the token or its numbers aren't usable. */
export function typeSummary(name: string, tokens: Tokens): string | null {
  const group = ownRecord(tokens, "type");
  const t = group !== null && Object.hasOwn(group, name) ? group[name] : undefined;
  if (!isRecord(t)) return null;
  const { family, size, weight, lineHeight } = t;
  if (typeof family !== "string" || typeof size !== "number" || typeof weight !== "number" || typeof lineHeight !== "number") return null;
  const first = (family.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
  return `${clip(first, 30)} ${weight} ${size}/${lineHeight}`;
}

function resolvedOf(value: string | number, property: string): string {
  if (property === "opacity" && typeof value === "number") return `${Math.round(value * 100)}%`;
  return typeof value === "string" ? upperHex(value) : String(value);
}

/**
 * One stored style value for display. `drawn` is what the renderer made of the property (a string or number), when
 * it drew it. Tokens are shown in slash form, with what they resolve to at the right.
 */
export function describeValue(property: string, raw: unknown, ctx: RenderContext, drawn: string | number | undefined): FieldValue {
  const empty: FieldValue = { text: "", token: false, swatch: null, resolved: null, missing: false };
  if (typeof raw === "number") {
    if (property === "opacity") return { ...empty, text: `${Math.round(raw * 100)}%` };
    return { ...empty, text: String(raw) };
  }
  if (typeof raw !== "string") return { ...empty, text: plain(raw, 200) };
  const exact = EXACT.exec(raw);
  if (exact) {
    const text = slashForm(raw);
    if (exact[1] === "type") {
      const summary = typeSummary(exact[2]!, ctx.tokens);
      return { text, token: true, swatch: null, resolved: summary, missing: summary === null };
    }
    const value = resolveToken(raw, ctx.tokens, ctx.theme);
    if (value === null) return { text, token: true, swatch: null, resolved: null, missing: true };
    const shown = resolvedOf(value, property);
    return { text, token: true, swatch: typeof value === "string" && isColour(value) ? value : null, resolved: shown, missing: false };
  }
  const tokenised = slashForm(raw) !== raw;
  const text = clip(tokenised ? slashForm(raw) : raw, 200);
  const shown = drawn !== undefined ? resolvedOf(drawn, property) : null;
  return {
    text,
    token: tokenised,
    swatch: !tokenised && isColour(raw) ? raw : drawn !== undefined && typeof drawn === "string" && isColour(drawn) ? drawn : null,
    resolved: tokenised && shown !== null && shown !== text ? clip(shown, 80) : null,
    missing: false,
  };
}

const AUTO_KEYS = ["gap", "padding"] as const;
const hasTokenRef = (value: unknown) => typeof value === "string" && (EXACT.test(value) || slashForm(value) !== value);

/** How many layout, style and type values use tokens, and how many are written out as raw values. */
export function countBinding(node: Node): { bound: number; hard: number } {
  let bound = 0;
  let hard = 0;
  const count = (value: unknown) => {
    if (value === undefined) return;
    if (hasTokenRef(value)) bound++;
    else hard++;
  };
  if (isRecord(node.style)) for (const value of Object.values(node.style)) count(value);
  if (isRecord(node.layout)) for (const key of AUTO_KEYS) if (Object.hasOwn(node.layout, key)) count(node.layout[key]);
  return { bound, hard };
}

/** The responsive override for this width, as far as the node has one. */
function overrideOf(node: Node, breakpoint: Breakpoint | undefined): Record<string, unknown> | null {
  if (breakpoint === undefined) return null;
  const responsive = ownRecord(node, "responsive");
  return responsive === null ? null : ownRecord(responsive, breakpoint);
}

export type Auto = {
  mode: string;
  align: string;
  padding: string | null;
  gap: string | null;
  wrap: boolean;
  from: Breakpoint | null;
} | null;

function spaceText(ref: unknown, ctx: RenderContext): string | null {
  if (typeof ref === "number") return String(ref);
  if (typeof ref !== "string") return null;
  const v = resolveToken(ref, ctx.tokens, ctx.theme);
  return typeof v === "number" ? String(v) : clip(slashForm(ref), 40);
}

export type Check =
  | { id: "contrast"; label: string; status: "pass" | "fail" | "unknown"; detail: string }
  | { id: "target"; label: string; status: "pass" | "fail" | "unknown"; detail: string }
  | { id: "line"; label: string; status: "pass" | "fail" | "unknown"; detail: string };

export type Inspection = {
  id: string;
  name: string;
  typeLabel: string;
  subtitle: string;
  isArtboard: boolean;
  isInstance: boolean;
  isText: boolean;
  kind: "frame" | "text" | "component" | "slot";
  layout: {
    x: string;
    y: string;
    w: string;
    h: string;
    wHint: "hug" | "fill" | null;
    hHint: "hug" | "fill" | null;
    sizeFrom: Breakpoint | null;
    auto: Auto;
  };
  appearance: Row[];
  text: { content: string; style: Row | null; color: Row } | null;
  more: Row[];
  component: { ref: string; variant: string; props: string } | null;
  states: { states: string[]; breakpoints: string[]; artboard: string } | null;
  a11y: { role: string; label: string } | null;
  issues: StyleIssue[];
  counts: { bound: number; hard: number };
  checks: Check[];
  /** The contrast ratio at the right of the Color row, or null. */
  contrast: { text: string; status: "pass" | "fail" | "unknown" } | null;
};

const SHOWN_IN_APPEARANCE = new Set([
  "backgroundColor",
  "background",
  "borderRadius",
  "opacity",
  "border",
  "borderColor",
  "borderWidth",
  "borderStyle",
  "boxShadow",
]);
const SHOWN_IN_TEXT = new Set(["font", "color"]);

const capital = (s: string) => (s === "" ? s : s.charAt(0).toUpperCase() + s.slice(1));
const wholePx = (n: number | undefined) => (n === undefined || !Number.isFinite(n) ? "—" : String(Math.round(n)));

function hint(value: unknown): "hug" | "fill" | null {
  return value === "hug" || value === "fill" ? value : null;
}

function describeContrast(result: ContrastResult): Check {
  if (result.status === "unknown") return { id: "contrast", label: "Contrast", status: "unknown", detail: `Can't tell: ${result.reason}` };
  const ratio = showRatio(result.ratio);
  return {
    id: "contrast",
    label: `Contrast ${ratio}`,
    status: result.status,
    detail: result.status === "pass" ? "Pass" : `Fail, needs ${result.required}:1`,
  };
}

function describeTarget(result: TargetResult): Check {
  if (result.status === "unknown") return { id: "target", label: "Target size", status: "unknown", detail: "Can't tell" };
  return {
    id: "target",
    label: `Target ${result.w} × ${result.h}, minimum 24`,
    status: result.status,
    detail: result.status === "fail" ? "Fail" : result.note === null ? "Pass" : `Pass · ${result.note}`,
  };
}

function describeLine(result: LineResult): Check {
  if (result.status === "unknown") return { id: "line", label: "Text fits on one line", status: "unknown", detail: "Can't tell" };
  return {
    id: "line",
    label: result.status === "pass" ? "Text fits on one line" : `Text takes ${result.lines} lines`,
    status: result.status,
    detail: result.status === "pass" ? "Pass" : "Fail",
  };
}

function ownText(node: Node): string {
  return typeof node.text === "string" ? node.text : "";
}

/** Everything the inspector shows for one selected node. Never throws. */
export function inspect(located: Located, ctx: RenderContext, measuredIn: Measured | null): Inspection {
  // A box with no size means the element wasn't laid out (hidden, or no layout engine): that is "not measured", not "0 wide".
  const measured = measuredIn !== null && measuredIn.w > 0 && measuredIn.h > 0 ? measuredIn : null;
  const { artboard, ancestors } = located;
  const breakpoint = breakpointFor(artboard);
  const raw = located.node;
  const node = effectiveNode(raw, breakpoint);
  const override = overrideOf(raw, breakpoint);
  const overrideStyle = override ? ownRecord(override, "style") : null;
  const overrideSize = override ? ownRecord(override, "size") : null;
  const from = (set: Record<string, unknown> | null, key: string): Breakpoint | null =>
    set !== null && Object.hasOwn(set, key) && set[key] !== undefined ? (breakpoint ?? null) : null;

  const { style: drawn, issues } = describeNode(raw, ctx, breakpoint);
  const style = isRecord(node.style) ? node.style : {};
  const isArtboard = ancestors.length === 0;
  const kind = node.type === "text" || node.type === "component" || node.type === "slot" ? node.type : "frame";
  const component = isRecord(node.component) ? node.component : null;
  const layout = isRecord(node.layout) ? node.layout : null;
  const size = isRecord(node.size) ? node.size : null;
  const content = ownText(node);
  const isText = kind === "text" || content !== "";

  const row = (id: string, label: string, property: string, rawValue: unknown): Row => ({
    id,
    label,
    value: describeValue(property, rawValue, ctx, drawn[property]),
    from: from(overrideStyle, property),
  });

  // Appearance: fill, radius and opacity are always there for anything that isn't a bare text node.
  const appearance: Row[] = [];
  const noValue: FieldValue = { text: "", token: false, swatch: null, resolved: null, missing: false };
  const fillKey = Object.hasOwn(style, "backgroundColor") ? "backgroundColor" : Object.hasOwn(style, "background") ? "background" : null;
  if (fillKey !== null) appearance.push(row("fill", "Fill", fillKey, style[fillKey]));
  else if (kind !== "text") appearance.push({ id: "fill", label: "Fill", value: { ...noValue, text: "None" }, from: null });
  if (Object.hasOwn(style, "borderRadius")) appearance.push(row("radius", "Radius", "borderRadius", style["borderRadius"]));
  else if (kind !== "text") appearance.push({ id: "radius", label: "Radius", value: { ...noValue, text: "0" }, from: null });
  if (Object.hasOwn(style, "opacity")) appearance.push(row("opacity", "Opacity", "opacity", style["opacity"]));
  else if (kind !== "text") appearance.push({ id: "opacity", label: "Opacity", value: { ...noValue, text: "100%" }, from: null });
  const borderKeys = ["border", "borderWidth", "borderStyle", "borderColor"].filter((k) => Object.hasOwn(style, k));
  if (borderKeys.length > 0) {
    const first = borderKeys[0]!;
    const value = describeValue(first, style[first], ctx, drawn[first]);
    const more = borderKeys.length > 1 ? borderKeys.slice(1).map((k) => plain(style[k], 40)).join(" ") : "";
    appearance.push({
      id: "border",
      label: "Border",
      value: more === "" ? value : { ...value, text: clip(`${value.text} ${slashForm(more)}`, 200) },
      from: borderKeys.map((k) => from(overrideStyle, k)).find((b) => b !== null) ?? null,
    });
  }
  if (Object.hasOwn(style, "boxShadow")) appearance.push(row("shadow", "Shadow", "boxShadow", style["boxShadow"]));

  // Text
  let text: Inspection["text"] = null;
  let contrast: Inspection["contrast"] = null;
  const chain = [...ancestors, raw].map((n) => describeNode(n, ctx, breakpoint).style);
  let contrastCheck: Check | null = null;
  if (isText) {
    const fontRaw = Object.hasOwn(style, "font") ? style["font"] : undefined;
    let styleRow: Row | null = null;
    if (fontRaw !== undefined) styleRow = row("type-style", "Style", "font", fontRaw);
    else if (["fontFamily", "fontSize", "fontWeight", "lineHeight"].some((k) => Object.hasOwn(style, k))) {
      const summary = [drawn["fontFamily"], drawn["fontWeight"], drawn["fontSize"]].filter((v) => v !== undefined).join(" ");
      styleRow = { id: "type-style", label: "Style", value: { ...noValue, text: "Custom", resolved: summary === "" ? null : clip(summary, 60) }, from: from(overrideStyle, "fontSize") };
    }
    const colorRaw = Object.hasOwn(style, "color") ? style["color"] : undefined;
    const colorRow: Row =
      colorRaw !== undefined
        ? row("text-color", "Color", "color", colorRaw)
        : { id: "text-color", label: "Color", value: { ...noValue, text: "Inherited", resolved: null }, from: null };
    const result = content !== "" || kind === "text" ? checkContrast(chain, ctx.theme as Theme) : null;
    if (result !== null && content !== "") {
      contrastCheck = describeContrast(result);
      contrast = {
        text: result.status === "unknown" ? "Can't tell" : showRatio(result.ratio),
        status: result.status,
      };
    }
    text = { content: clip(content, MAX_TEXT), style: styleRow, color: colorRow };
  }

  // Everything else that is stored, so nothing is hidden.
  const more: Row[] = [];
  for (const property of Object.keys(style)) {
    if (SHOWN_IN_APPEARANCE.has(property) || (isText && SHOWN_IN_TEXT.has(property))) continue;
    const rawValue = style[property];
    const value = describeValue(property, rawValue, ctx, drawn[property]);
    const shown = drawn[property];
    more.push({
      id: `more:${property}`,
      label: clip(property, 40),
      value: shown === undefined && !value.token ? { ...value, resolved: "not drawn" } : value,
      from: from(overrideStyle, property),
    });
  }
  // Layout
  const layoutFrom = override !== null && Object.hasOwn(override, "layout") ? (breakpoint ?? null) : null;
  let auto: Auto = null;
  if (layout !== null && (layout["mode"] === "row" || layout["mode"] === "column" || layout["mode"] === "grid")) {
    const alignWords = typeof layout["align"] === "string" ? layout["align"].trim().split(/\s+/).slice(0, 2).join(" ") : "";
    auto = {
      mode: capital(layout["mode"]),
      align: clip(alignWords, 40),
      padding: spaceText(layout["padding"], ctx),
      gap: spaceText(layout["gap"], ctx),
      wrap: layout["wrap"] === true,
      from: layoutFrom,
    };
  }

  // Checks, only from what was really drawn
  const checks: Check[] = [];
  // An instance's colours come from its component, so what the instance itself says about them proves nothing.
  if (contrastCheck !== null && kind !== "component") checks.push(contrastCheck);
  const interactive = looksInteractive(node);
  if (interactive) {
    checks.push(describeTarget(checkTarget(measured?.w ?? null, measured?.h ?? null)));
  }
  const insideInteractive = ancestors.some((a) => looksInteractive(effectiveNode(a, breakpoint)));
  if (isText && content !== "" && (interactive || insideInteractive)) {
    checks.push(describeLine(checkOneLine(measured?.lines ?? null)));
  }

  const statesObj = ownRecord(node, "states");
  const responsiveObj = ownRecord(raw, "responsive");
  const a11y = isRecord(node.a11y) ? node.a11y : null;
  const typeName = typeof node.type === "string" ? node.type : "";
  const ref = component && typeof component["ref"] === "string" ? component["ref"] : "";
  const variant = component && typeof component["variant"] === "string" ? component["variant"] : "";
  const isInstance = kind === "component";

  return {
    id: plain(raw.id, 200),
    name: labelFor(raw),
    typeLabel: capital(clip(typeName, 20)),
    subtitle: isInstance
      ? clip(ref === "" ? "Component" : variant === "" ? ref : `${ref} / ${variant}`, 60)
      : `${capital(clip(typeName === "" ? "node" : typeName, 20))}${isArtboard ? " · artboard" : ""}`,
    isArtboard,
    isInstance,
    isText,
    kind,
    layout: {
      x: wholePx(measured?.x),
      y: wholePx(measured?.y),
      w: measured ? wholePx(measured.w) : typeof size?.["w"] === "number" ? wholePx(size["w"]) : "—",
      h: measured ? wholePx(measured.h) : typeof size?.["h"] === "number" ? wholePx(size["h"]) : "—",
      wHint: size ? hint(size["w"]) : null,
      hHint: size ? hint(size["h"]) : null,
      sizeFrom: overrideSize !== null && (Object.hasOwn(overrideSize, "w") || Object.hasOwn(overrideSize, "h")) ? (breakpoint ?? null) : null,
      auto,
    },
    appearance,
    text,
    more,
    component: component
      ? {
          ref: plain(component["ref"], 120),
          variant: component["variant"] === undefined ? "none" : plain(component["variant"], 120),
          props: component["props"] === undefined ? "none" : plain(component["props"], 600),
        }
      : null,
    states:
      statesObj !== null || responsiveObj !== null
        ? {
            states: statesObj ? Object.keys(statesObj).slice(0, 12).map((s) => plain(s, 20)) : [],
            breakpoints: responsiveObj ? Object.keys(responsiveObj).slice(0, 6).map((s) => plain(s, 20)) : [],
            artboard: breakpoint ?? "no fixed width, so no breakpoint",
          }
        : null,
    a11y: a11y
      ? {
          role: a11y["role"] === undefined ? "none" : plain(a11y["role"], 60),
          label: a11y["label"] === undefined ? "none" : plain(a11y["label"], 200),
        }
      : null,
    issues,
    counts: countBinding(node),
    checks,
    contrast,
  };
}

export type Quick = { name: string; fill: FieldValue | null; radius: string | null };

/** The few facts the quick bar shows above a selection in focus mode. */
export function quickFacts(located: Located, ctx: RenderContext, measuredRadius: number | null): Quick {
  const breakpoint = breakpointFor(located.artboard);
  const node = effectiveNode(located.node, breakpoint);
  const style = isRecord(node.style) ? node.style : {};
  const { style: drawn } = describeNode(located.node, ctx, breakpoint);
  const fillKey = Object.hasOwn(style, "backgroundColor") ? "backgroundColor" : Object.hasOwn(style, "background") ? "background" : null;
  const radiusRaw = Object.hasOwn(style, "borderRadius") ? style["borderRadius"] : undefined;
  const radiusValue = radiusRaw === undefined ? null : describeValue("borderRadius", radiusRaw, ctx, drawn["borderRadius"]);
  return {
    name: labelFor(located.node),
    fill: fillKey === null ? null : describeValue(fillKey, style[fillKey], ctx, drawn[fillKey]),
    radius: radiusValue !== null ? (radiusValue.resolved ?? radiusValue.text) : measuredRadius !== null && measuredRadius > 0 ? String(Math.round(measuredRadius)) : null,
  };
}

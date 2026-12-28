import type { Node, Tokens } from "./project.ts";

// Token lookup and the allow-list for `Node.style`. `atelier.json` is untrusted
// (agents and people write it by hand), so nothing here throws, and nothing that
// could load a remote resource or escape a declaration gets through.

export type Theme = "light" | "dark";

export type StyleIssue = {
  property: string;
  value: string;
  reason: "unknown-property" | "unknown-token" | "unsafe-value";
};

export type ResolvedStyle = {
  style: Record<string, string | number>;
  issues: StyleIssue[];
};

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;

/** camelCase CSS properties a node's `style` may set. Everything else is dropped as `unknown-property`. */
export const ALLOWED_STYLE_PROPERTIES: ReadonlySet<string> = new Set<string>([
  "color",
  "opacity",
  "background",
  "backgroundColor",
  "backgroundImage",
  // border: whole, per side, and colour / width / style forms
  "border",
  "borderColor",
  "borderWidth",
  "borderStyle",
  ...SIDES.flatMap((s) => [`border${s}`, `border${s}Color`, `border${s}Width`, `border${s}Style`]),
  "borderRadius",
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomLeftRadius",
  "borderBottomRightRadius",
  "boxShadow",
  "outline",
  "outlineColor",
  "outlineStyle",
  "outlineWidth",
  "outlineOffset",
  // text
  "font",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "textAlign",
  "textDecoration",
  "textTransform",
  "textOverflow",
  "textWrap",
  "whiteSpace",
  "wordBreak",
  "overflowWrap",
  "fontVariantNumeric",
  // box
  "overflow",
  "overflowX",
  "overflowY",
  "minWidth",
  "maxWidth",
  "minHeight",
  "maxHeight",
  "aspectRatio",
  "margin",
  ...SIDES.map((s) => `margin${s}`),
  "padding",
  ...SIDES.map((s) => `padding${s}`),
  // flex and grid
  "gap",
  "rowGap",
  "columnGap",
  "alignSelf",
  "justifySelf",
  "justifyContent",
  "alignItems",
  "flexGrow",
  "flexShrink",
  "flexBasis",
  "order",
  "gridTemplateColumns",
  "gridTemplateRows",
  "gridColumn",
  "gridRow",
  "gridAutoFlow",
  "gridAutoRows",
  "gridAutoColumns",
]);

const MAX_VALUE_LENGTH = 500;
const MAX_ISSUE_VALUE_LENGTH = 200;

// C0/C1 controls, plus line and paragraph separators.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Each function name that can fetch a resource or read outside the declaration; whitespace before "(" is allowed.
const FORBIDDEN_FUNCTIONS = /(?:url|image|image-set|cross-fade|element|src|var|env|attr|expression)\s*\(/i;
const FORBIDDEN_CHARS = /[@\\;{}<]|\/\*/;

/** False for anything that could load a resource, break out of a declaration or is simply too big. Pure. */
export function isSafeStyleValue(value: string | number): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "string") return false;
  if (value.length > MAX_VALUE_LENGTH) return false;
  if (CONTROL_CHARS.test(value)) return false;
  if (FORBIDDEN_CHARS.test(value)) return false;
  if (FORBIDDEN_FUNCTIONS.test(value)) return false;
  return true;
}

function ownRecord(obj: unknown, key: string): Record<string, unknown> | null {
  if (typeof obj !== "object" || obj === null || !Object.hasOwn(obj, key)) return null;
  const v = (obj as Record<string, unknown>)[key];
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
}

function ownValue(group: Record<string, unknown> | null, name: string): unknown {
  if (group === null || !Object.hasOwn(group, name)) return undefined;
  return group[name];
}

type TokenGroup = "color" | "space" | "radius" | "type";

/** Looks a token up as own properties only. Returns the raw value for the group, or undefined. */
function lookup(group: TokenGroup, name: string, tokens: Tokens, theme: Theme): string | number | Tokens["type"][string] | undefined {
  const entry = ownValue(ownRecord(tokens, group), name);
  if (group === "color") {
    if (typeof entry !== "object" || entry === null) return undefined;
    const c = (entry as { light?: unknown; dark?: unknown })[theme === "dark" ? "dark" : "light"];
    return typeof c === "string" ? c : undefined;
  }
  if (group === "space" || group === "radius") {
    return typeof entry === "number" && Number.isFinite(entry) ? entry : undefined;
  }
  if (typeof entry !== "object" || entry === null) return undefined;
  const t = entry as Record<string, unknown>;
  if (
    typeof t["family"] === "string" &&
    typeof t["size"] === "number" &&
    typeof t["weight"] === "number" &&
    typeof t["lineHeight"] === "number"
  ) {
    return t as Tokens["type"][string];
  }
  return undefined;
}

// Names are letters, digits and hyphens; underscores are matched too so `color.__proto__` is an unknown token, not plain text.
const EXACT_REF = /^(color|space|radius|type)\.([\w-]+)$/;
// Inside a longer string a reference must stand alone: not glued to a word, dot or hyphen on either side.
const INNER_REF = /(?<![\w.-])(color|space|radius|type)\.([\w-]+)(?![\w.])/g;

/** Resolves "color.ink", "space.4" or "radius.card". Null for a missing token, a malformed reference or the `type` group. */
export function resolveToken(ref: string, tokens: Tokens, theme: Theme): string | number | null {
  if (typeof ref !== "string") return null;
  const m = EXACT_REF.exec(ref);
  if (!m || m[1] === "type") return null;
  const v = lookup(m[1] as TokenGroup, m[2]!, tokens, theme);
  return typeof v === "string" || typeof v === "number" ? v : null;
}

function describeValue(value: unknown): string {
  let text: string;
  if (typeof value === "string") text = value;
  else if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) text = String(value);
  else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = Object.prototype.toString.call(value);
    }
  }
  return text.length > MAX_ISSUE_VALUE_LENGTH ? text.slice(0, MAX_ISSUE_VALUE_LENGTH) : text;
}

type Resolved = { ok: true; value: string | number } | { ok: false; reason: StyleIssue["reason"] };

function resolveValue(raw: unknown, tokens: Tokens, theme: Theme): Resolved {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? { ok: true, value: raw } : { ok: false, reason: "unsafe-value" };
  }
  if (typeof raw !== "string") return { ok: false, reason: "unsafe-value" };
  if (!isSafeStyleValue(raw)) return { ok: false, reason: "unsafe-value" };

  const exact = EXACT_REF.exec(raw);
  if (exact) {
    if (exact[1] === "type") return { ok: false, reason: "unknown-token" };
    const v = lookup(exact[1] as TokenGroup, exact[2]!, tokens, theme);
    if (typeof v !== "string" && typeof v !== "number") return { ok: false, reason: "unknown-token" };
    return isSafeStyleValue(v) ? { ok: true, value: v } : { ok: false, reason: "unsafe-value" };
  }

  let missing = false;
  const replaced = raw.replace(INNER_REF, (whole, group: string, name: string) => {
    if (group === "type") {
      missing = true;
      return whole;
    }
    const v = lookup(group as TokenGroup, name, tokens, theme);
    if (typeof v === "string") return v;
    if (typeof v === "number") return `${v}px`;
    missing = true;
    return whole;
  });
  if (missing) return { ok: false, reason: "unknown-token" };
  // Checked again after substitution: a token's own value must not smuggle anything in.
  return isSafeStyleValue(replaced) ? { ok: true, value: replaced } : { ok: false, reason: "unsafe-value" };
}

/**
 * Turns a node's `style` into values safe to hand to the renderer, plus a list of
 * what was left out. Never throws. `font: "type.body"` expands to family, size,
 * weight and line height; properties set explicitly (and kept) win over it.
 */
export function resolveStyle(style: Node["style"], tokens: Tokens, theme: Theme): ResolvedStyle {
  const out: Record<string, string | number> = {};
  const issues: StyleIssue[] = [];
  if (typeof style !== "object" || style === null || Array.isArray(style)) return { style: out, issues };

  const issue = (property: string, raw: unknown, reason: StyleIssue["reason"]) =>
    issues.push({ property, value: describeValue(raw), reason });

  let fontRaw: unknown;
  let hasFont = false;
  for (const property of Object.keys(style)) {
    const raw: unknown = (style as Record<string, unknown>)[property];
    if (!ALLOWED_STYLE_PROPERTIES.has(property)) {
      issue(property, raw, "unknown-property");
      continue;
    }
    if (property === "font") {
      hasFont = true;
      fontRaw = raw;
      continue;
    }
    const r = resolveValue(raw, tokens, theme);
    if (r.ok) out[property] = r.value;
    else issue(property, raw, r.reason);
  }

  if (hasFont) {
    const m = typeof fontRaw === "string" ? EXACT_REF.exec(fontRaw) : null;
    if (!m || m[1] !== "type") {
      issue("font", fontRaw, "unsafe-value");
    } else {
      const t = lookup("type", m[2]!, tokens, theme);
      if (typeof t !== "object") {
        issue("font", fontRaw, "unknown-token");
      } else if (!isSafeStyleValue(t.family) || ![t.size, t.weight, t.lineHeight].every(Number.isFinite)) {
        issue("font", fontRaw, "unsafe-value");
      } else {
        const parts: Record<string, string | number> = {
          fontFamily: t.family,
          fontSize: `${t.size}px`,
          fontWeight: t.weight,
          lineHeight: `${t.lineHeight}px`,
        };
        for (const [k, v] of Object.entries(parts)) {
          if (!Object.hasOwn(out, k)) out[k] = v;
        }
      }
    }
  }

  return { style: out, issues };
}

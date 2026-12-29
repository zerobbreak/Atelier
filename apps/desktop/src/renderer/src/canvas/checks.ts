import type { Theme } from "@atelier/schema";
import { ROOT_COLORS } from "./render/compute.ts";

// The maths behind the inspector's Checks. Pure: it reads resolved styles and measured sizes, never the DOM.
// When a colour can't be known for sure (translucent, a gradient, something we can't parse) the answer is
// "unknown", never a pass.

export type Rgba = { r: number; g: number; b: number; a: number };

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC = /^(rgb|hsl)a?\(\s*([^)]*)\)$/i;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function channel(part: string, scale: number): number | null {
  const percent = part.endsWith("%");
  const n = Number.parseFloat(part);
  if (!Number.isFinite(n) || !/^[+-]?(\d+\.?\d*|\.\d+)%?$/.test(part)) return null;
  return clamp(percent ? (n / 100) * scale : n, 0, scale);
}

function alphaOf(part: string | undefined): number | null {
  if (part === undefined) return 1;
  const n = Number.parseFloat(part);
  if (!Number.isFinite(n) || !/^[+-]?(\d+\.?\d*|\.\d+)%?$/.test(part)) return null;
  return clamp(part.endsWith("%") ? n / 100 : n, 0, 1);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f(hue + 1 / 3) * 255, f(hue) * 255, f(hue - 1 / 3) * 255];
}

/** A plain colour value as red, green, blue and alpha, or null for anything else (names, gradients, odd text). */
export function parseColour(value: unknown): Rgba | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.toLowerCase() === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = HEX.exec(text);
  if (hex) {
    let digits = hex[1]!;
    if (digits.length <= 4) digits = [...digits].map((c) => c + c).join("");
    const byte = (i: number) => Number.parseInt(digits.slice(i, i + 2), 16);
    return { r: byte(0), g: byte(2), b: byte(4), a: digits.length === 8 ? byte(6) / 255 : 1 };
  }
  const fn = FUNC.exec(text);
  if (!fn) return null;
  const parts = fn[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const a = alphaOf(parts[3]);
  if (a === null) return null;
  if (fn[1]!.toLowerCase() === "rgb") {
    const rgb = [channel(parts[0]!, 255), channel(parts[1]!, 255), channel(parts[2]!, 255)];
    if (rgb.some((c) => c === null)) return null;
    return { r: rgb[0]!, g: rgb[1]!, b: rgb[2]!, a };
  }
  const h = Number.parseFloat(parts[0]!);
  const s = channel(parts[1]!, 1);
  const l = channel(parts[2]!, 1);
  if (!Number.isFinite(h) || s === null || l === null || !parts[1]!.endsWith("%") || !parts[2]!.endsWith("%")) return null;
  const [r, g, b] = hslToRgb(h, s, l);
  return { r, g, b, a };
}

function luminance({ r, g, b }: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of two opaque colours, 1 to 21, not rounded. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The ratio text can pass with: 3 for large text (24px, or 18.66px and bold), else 4.5. */
export function requiredRatio(sizePx: number, weight: number): number {
  return sizePx >= 24 || (sizePx >= 18.66 && weight >= 700) ? 3 : 4.5;
}

/** A ratio for display, cut (never rounded up) to one decimal, so 4.46 can't read as a 4.5 pass. */
export function showRatio(ratio: number): string {
  return `${(Math.floor(ratio * 10 + 1e-9) / 10).toFixed(1)}:1`;
}

type StyleMap = Readonly<Record<string, string | number>>;

export type ContrastResult =
  | { status: "pass" | "fail"; ratio: number; required: number }
  | { status: "unknown"; reason: string };

const unknown = (reason: string): ContrastResult => ({ status: "unknown", reason });

function px(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const m = /^\s*(\d+\.?\d*|\.\d+)px\s*$/.exec(value);
  return m ? Number.parseFloat(m[1]!) : null;
}

function weightOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value === "bold") return 700;
  if (value === "normal") return 400;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value);
  return null;
}

const hasImage = (style: StyleMap) => {
  const image = style["backgroundImage"];
  if (typeof image === "string" && image.trim() !== "" && image.trim().toLowerCase() !== "none") return true;
  const shorthand = style["background"];
  return typeof shorthand === "string" && /gradient|image/i.test(shorthand);
};

/**
 * Contrast of a node's own text against what is behind it. `chain` is the resolved style of each node from the
 * artboard down to the text's node, last item = the text's node. Colour, size and weight are inherited from the
 * nearest ancestor that sets them; the background is the nearest opaque one, and the artboard's own is the
 * theme default. Translucent or gradient backgrounds, text with an alpha, or any `opacity` below 1 give "unknown".
 */
export function checkContrast(chain: readonly StyleMap[], theme: Theme): ContrastResult {
  if (chain.length === 0) return unknown("nothing to measure");
  const root = ROOT_COLORS[theme === "dark" ? "dark" : "light"];
  let colour: Rgba | null = null;
  let colourSet = false;
  let size: number | null = null;
  let weight: number | null = null;
  for (let i = chain.length - 1; i >= 0; i--) {
    const style = chain[i]!;
    const o = style["opacity"];
    if (o !== undefined && !(typeof o === "number" ? o >= 1 : String(o).trim() === "1")) return unknown("it is partly transparent");
    if (!colourSet && style["color"] !== undefined) {
      colourSet = true;
      colour = parseColour(style["color"]);
      if (colour === null) return unknown("the text colour isn't a plain colour");
    }
    if (size === null && style["fontSize"] !== undefined) size = px(style["fontSize"]);
    if (weight === null && style["fontWeight"] !== undefined) weight = weightOf(style["fontWeight"]);
  }
  if (!colourSet) colour = parseColour(root.color);
  if (colour === null) return unknown("the text colour isn't a plain colour");
  if (colour.a < 1) return unknown("the text colour is see-through");

  let background: Rgba | null = null;
  for (let i = chain.length - 1; i >= 0 && background === null; i--) {
    const style = chain[i]!;
    if (hasImage(style)) return unknown("the background is an image or gradient");
    const fill = style["backgroundColor"] ?? (style["background"] !== undefined && parseColour(style["background"]) !== null ? style["background"] : undefined);
    if (fill === undefined) continue;
    const parsed = parseColour(fill);
    if (parsed === null) return unknown("the background isn't a plain colour");
    if (parsed.a === 0) continue; // nothing there: what is behind it counts
    if (parsed.a < 1) return unknown("the background is see-through");
    background = parsed;
  }
  background ??= parseColour(root.background);
  if (background === null) return unknown("the background isn't a plain colour");

  const ratio = contrastRatio(colour, background);
  const required = requiredRatio(size ?? 16, weight ?? 400);
  return { status: ratio >= required ? "pass" : "fail", ratio, required };
}

export type TargetResult =
  | { status: "pass" | "fail"; w: number; h: number; note: string | null }
  | { status: "unknown" };

export const MIN_TARGET_PX = 24;
export const COMFORTABLE_TARGET_PX = 44;

/** Click and tap targets: at least 24 × 24 passes; under 44 is noted. */
export function checkTarget(w: number | null, h: number | null): TargetResult {
  if (w === null || h === null || !Number.isFinite(w) || !Number.isFinite(h)) return { status: "unknown" };
  const rw = Math.round(w);
  const rh = Math.round(h);
  if (w < MIN_TARGET_PX || h < MIN_TARGET_PX) return { status: "fail", w: rw, h: rh, note: null };
  const note = w < COMFORTABLE_TARGET_PX || h < COMFORTABLE_TARGET_PX ? `under ${COMFORTABLE_TARGET_PX}` : null;
  return { status: "pass", w: rw, h: rh, note };
}

export type LineResult = { status: "pass" | "fail"; lines: number } | { status: "unknown" };

/** Text inside something you click should stay on one line. `lines` is how many the drawn text takes. */
export function checkOneLine(lines: number | null): LineResult {
  if (lines === null || !Number.isFinite(lines) || lines < 1) return { status: "unknown" };
  return lines === 1 ? { status: "pass", lines } : { status: "fail", lines };
}

const INTERACTIVE_ROLES = new Set(["button", "link", "input", "textbox"]);

/** Whether a node looks like something a person presses or types in: an instance, a role, or hover/focus states. */
export function looksInteractive(node: unknown): boolean {
  if (typeof node !== "object" || node === null) return false;
  const n = node as { type?: unknown; a11y?: unknown; states?: unknown };
  if (n.type === "component") return true;
  const role = typeof n.a11y === "object" && n.a11y !== null ? (n.a11y as { role?: unknown }).role : undefined;
  if (typeof role === "string" && INTERACTIVE_ROLES.has(role.toLowerCase())) return true;
  const states = typeof n.states === "object" && n.states !== null ? (n.states as Record<string, unknown>) : null;
  return states !== null && (Object.hasOwn(states, "hover") || Object.hasOwn(states, "focus"));
}

import { ALLOWED_STYLE_PROPERTIES, artboardsOf, BOARD_LIMITS, findNode, MAX_BOARD_COORDINATE, resolveStyle } from "@atelier/schema";
import type { Board, BoardOperation, Node, Tokens } from "@atelier/schema";
import { MAX_SIZE_PX, parseAlign } from "../canvas/render/layout.ts";
import { breakpointFor } from "../canvas/render/index.ts";
import type { Breakpoint } from "../canvas/render/index.ts";
import { isRecord } from "../canvas/plain.ts";
import { placeArtboards } from "../canvas/placement.ts";

// Turns what a person typed into a field into board operations, and says why when it can't. Pure: it reads the
// board as it is now (the stored values, never what the inspector shows) and the project's tokens, nothing else.
// Where a value comes from a responsive override for the artboard's width, the edit changes that override (the whole
// `responsive` object is sent with that one value changed); otherwise it changes the base value.

export type FieldResult = { ok: true; ops: BoardOperation[] } | { ok: false; reason: string };
const done = (...ops: BoardOperation[]): FieldResult => ({ ok: true, ops });
const nothing: FieldResult = { ok: true, ops: [] };
const refuse = (reason: string): FieldResult => ({ ok: false, reason });

export type Found = { node: Node; artboard: Node; artboardIndex: number; isArtboard: boolean; breakpoint: Breakpoint | undefined };

/** The node with this id and the artboard it sits in. */
export function findInBoard(board: Board, nodeId: string): Found | null {
  const artboards = artboardsOf(board);
  for (let artboardIndex = 0; artboardIndex < artboards.length; artboardIndex++) {
    const artboard = artboards[artboardIndex]!;
    const hit = findNode(artboard, nodeId);
    if (hit !== null) return { node: hit.node, artboard, artboardIndex, isArtboard: artboard === hit.node, breakpoint: breakpointFor(artboard) };
  }
  return null;
}

const GONE = "That part isn't on the board any more.";

// ---- reading the stored value, override first ----

function overrideOf(node: Node, bp: Breakpoint | undefined): Record<string, unknown> | null {
  if (bp === undefined || !isRecord(node.responsive) || !Object.hasOwn(node.responsive, bp)) return null;
  const ov = (node.responsive as Record<string, unknown>)[bp];
  return isRecord(ov) ? ov : null;
}

/** A top-level field the override sets (anything but undefined counts), or undefined. */
const ovField = (node: Node, bp: Breakpoint | undefined, key: string): unknown => {
  const ov = overrideOf(node, bp);
  return ov !== null && Object.hasOwn(ov, key) ? ov[key] : undefined;
};

function ovStyle(node: Node, bp: Breakpoint | undefined): Record<string, unknown> | null {
  const s = ovField(node, bp, "style");
  return isRecord(s) ? s : null;
}

/** The stored value of a style key as drawn (an override wins), and whether it came from an override. */
export function readStyle(node: Node, bp: Breakpoint | undefined, key: string): { value: string | number | undefined; override: boolean } {
  const o = ovStyle(node, bp);
  if (o !== null && Object.hasOwn(o, key) && o[key] !== undefined) return { value: o[key] as string | number, override: true };
  const base: unknown = isRecord(node.style) && Object.hasOwn(node.style, key) ? node.style[key] : undefined;
  return { value: base === undefined ? undefined : (base as string | number), override: false };
}

/** The key that holds the fill: whichever of the two the node uses, else `backgroundColor`. */
export function fillKey(node: Node, bp: Breakpoint | undefined): "backgroundColor" | "background" {
  if (readStyle(node, bp, "backgroundColor").value !== undefined) return "backgroundColor";
  if (readStyle(node, bp, "background").value !== undefined) return "background";
  return "backgroundColor";
}

/** Which border keys the node stores, in a fixed order. With none stored, the one shorthand is what a person types into. */
export function borderKeys(node: Node, bp: Breakpoint | undefined): string[] {
  const stored = ["border", "borderWidth", "borderStyle", "borderColor"].filter((k) => readStyle(node, bp, k).value !== undefined);
  return stored.length > 0 ? stored : ["border"];
}

// ---- writing: base value or override ----

function overrideUpdate(node: Node, bp: Breakpoint, change: (ov: Record<string, unknown>) => void): BoardOperation {
  const responsive = structuredClone(isRecord(node.responsive) ? node.responsive : {}) as Record<string, unknown>;
  const ov: Record<string, unknown> = isRecord(responsive[bp]) ? (responsive[bp] as Record<string, unknown>) : {};
  change(ov);
  if (Object.keys(ov).length === 0) Reflect.deleteProperty(responsive, bp);
  else responsive[bp] = ov;
  return Object.keys(responsive).length === 0
    ? { op: "update", nodeId: node.id, unset: ["responsive"] }
    : { op: "update", nodeId: node.id, set: { responsive: responsive as Node["responsive"] } };
}

// ---- tokens in typed text ----

const SLASH = /(?<![\w.-])(color|space|radius|type)\/([\w-]+)(?![\w./])/g;
/** `color/accent` as `color.accent`, only for the four token groups, so `rgb(0 0 0 / 0.1)` stays as typed. */
export const fromSlashForm = (text: string): string => text.replace(SLASH, "$1.$2");

const TOKEN_REF = /^(color|space|radius|type)\.([\w-]+)$/;

/** Why a style value can't be saved, in plain words, or null when it can. Uses the schema's own resolver. */
export function styleProblem(property: string, value: string | number, tokens: Tokens): string | null {
  if (!ALLOWED_STYLE_PROPERTIES.has(property)) return "Atelier can't draw that style.";
  for (const theme of ["light", "dark"] as const) {
    const { issues } = resolveStyle({ [property]: value }, tokens, theme);
    const issue = issues[0];
    if (issue === undefined) continue;
    if (property === "font") return "Pick a type style from the list.";
    if (issue.reason === "unknown-token") return "That names a token this project doesn't have. Pick one from the list, or type a plain value.";
    return "That value isn't allowed. It can't contain url(), var(), semicolons, braces, backslashes or comments.";
  }
  return null;
}

// ---- styles ----

export type StyleKind = "color" | "radius" | "opacity" | "font" | "raw";

function parseStyleText(text: string, kind: StyleKind): { value: string | number | null } | { reason: string } {
  const typed = text.trim();
  if (typed === "") return { value: null };
  if (kind === "opacity") {
    const m = /^(-?\d+(?:\.\d+)?)\s*%?$/.exec(typed);
    if (!m) return { reason: "Type opacity as a percentage from 0 to 100, like 50%." };
    const percent = Number(m[1]);
    if (!(percent >= 0 && percent <= 100)) return { reason: "Opacity goes from 0% to 100%." };
    return { value: Math.round(percent * 100) / 10000 };
  }
  if (kind === "radius" || kind === "raw") {
    if (/^-?\d+(?:\.\d+)?$/.test(typed)) {
      const n = Number(typed);
      if (kind === "radius" && n < 0) return { reason: "A radius can't be negative." };
      return { value: n };
    }
  }
  return { value: fromSlashForm(typed) };
}

/**
 * A new value for one style property. `text` is what was typed ("" removes it). Opacity is a percentage. Plain numbers
 * become numbers (pixels), anything else stays text and is checked with the schema's resolver before it is sent.
 */
export function styleOps(board: Board, nodeId: string, property: string, text: string, kind: StyleKind, tokens: Tokens): FieldResult {
  const found = findInBoard(board, nodeId);
  if (found === null) return refuse(GONE);
  const parsed = parseStyleText(text, kind);
  if ("reason" in parsed) return refuse(parsed.reason);
  return styleValueOps(found, property, parsed.value, tokens);
}

/** Sets one style property to an exact value (null removes it): for pickers that already hold a stored value. */
export function styleValueOps(found: Found, property: string, value: string | number | null, tokens: Tokens): FieldResult {
  const { node, breakpoint } = found;
  const now = readStyle(node, breakpoint, property);
  if (value === null) {
    if (now.value === undefined) return nothing;
  } else {
    if (now.value === value) return nothing;
    const problem = styleProblem(property, value, tokens);
    if (problem !== null) return refuse(problem);
  }
  if (now.override) {
    return done(
      overrideUpdate(node, breakpoint!, (ov) => {
        const style: Record<string, unknown> = isRecord(ov["style"]) ? { ...ov["style"] } : {};
        if (value === null) Reflect.deleteProperty(style, property);
        else style[property] = value;
        if (Object.keys(style).length === 0) Reflect.deleteProperty(ov, "style");
        else ov["style"] = style;
      }),
    );
  }
  return done({ op: "update", nodeId: node.id, set: { style: { [property]: value } } });
}

// ---- size ----

/** "hug", "fill" or a whole number of pixels. */
export function parseSize(text: string): "hug" | "fill" | number | { reason: string } {
  const typed = text.trim().toLowerCase();
  if (typed === "hug" || typed === "fill") return typed;
  const m = /^(\d+)(?:\s*px)?$/.exec(typed);
  if (!m) return { reason: "Use a whole number of px, hug or fill." };
  const n = Number(m[1]);
  if (n > MAX_SIZE_PX) return { reason: `The most Atelier draws is ${MAX_SIZE_PX.toLocaleString("en-US")} px.` };
  return n;
}

/** Where the size of one side comes from: the artboard's override for its width, or the node itself. */
export function readSize(node: Node, bp: Breakpoint | undefined, axis: "w" | "h"): { value: "hug" | "fill" | number | undefined; override: boolean } {
  const s = ovField(node, bp, "size");
  if (isRecord(s) && Object.hasOwn(s, axis) && s[axis] !== undefined) return { value: s[axis] as "hug" | "fill" | number, override: true };
  const base: unknown = isRecord(node.size) ? node.size[axis] : undefined;
  return { value: base as "hug" | "fill" | number | undefined, override: false };
}

/**
 * Sets the width and the height in one go (a resize with the handles). Each axis follows the same rule as `sizeOps`: it
 * changes the override it comes from, else the base. The overrides go in ONE operation, because each sends the whole
 * `responsive` object and a second one would put the first one's value back. An axis left out, or already at that size,
 * is left alone (so a `hug` side stays `hug`).
 */
export function sizeBothOps(board: Board, nodeId: string, to: { w?: number; h?: number }): FieldResult {
  const found = findInBoard(board, nodeId);
  if (found === null) return refuse(GONE);
  const { node, breakpoint } = found;
  const base: { w?: number; h?: number } = {};
  const over: { w?: number; h?: number } = {};
  for (const axis of ["w", "h"] as const) {
    const value = to[axis];
    if (value === undefined) continue;
    if (!Number.isInteger(value) || value < 0 || value > MAX_SIZE_PX) return refuse("That size isn't one Atelier can draw.");
    const now = readSize(node, breakpoint, axis);
    if (now.value === value) continue;
    (now.override ? over : base)[axis] = value;
  }
  const ops: BoardOperation[] = [];
  if (base.w !== undefined || base.h !== undefined) ops.push({ op: "update", nodeId: node.id, set: { size: base } });
  if (over.w !== undefined || over.h !== undefined) {
    ops.push(
      overrideUpdate(node, breakpoint!, (ov) => {
        ov["size"] = { ...(isRecord(ov["size"]) ? ov["size"] : {}), ...over };
      }),
    );
  }
  return { ok: true, ops };
}

export function sizeOps(board: Board, nodeId: string, axis: "w" | "h", text: string): FieldResult {
  const found = findInBoard(board, nodeId);
  if (found === null) return refuse(GONE);
  const parsed = parseSize(text);
  if (typeof parsed === "object") return refuse(parsed.reason);
  const { node, breakpoint } = found;
  const now = readSize(node, breakpoint, axis);
  if (now.value === parsed) return nothing;
  if (now.override) {
    return done(
      overrideUpdate(node, breakpoint!, (ov) => {
        ov["size"] = { ...(isRecord(ov["size"]) ? ov["size"] : {}), [axis]: parsed };
      }),
    );
  }
  return done({ op: "update", nodeId: node.id, set: { size: { [axis]: parsed } } });
}

// ---- name and text ----

export function nameOps(board: Board, nodeId: string, text: string): FieldResult {
  const found = findInBoard(board, nodeId);
  if (found === null) return refuse(GONE);
  const name = text.trim();
  if (name.length > BOARD_LIMITS.nameLength) return refuse(`A name can be at most ${BOARD_LIMITS.nameLength} characters.`);
  if (name === found.node.name) return nothing;
  return done({ op: "update", nodeId, set: { name } });
}

export function readText(node: Node, bp: Breakpoint | undefined): { value: string; override: boolean } {
  const o = ovField(node, bp, "text");
  if (typeof o === "string") return { value: o, override: true };
  return { value: typeof node.text === "string" ? node.text : "", override: false };
}

/** The text's own words. Kept exactly as typed (no trimming): they are the person's text. */
export function textOps(board: Board, nodeId: string, text: string): FieldResult {
  const found = findInBoard(board, nodeId);
  if (found === null) return refuse(GONE);
  if (text.length > BOARD_LIMITS.textLength) return refuse(`Text can be at most ${BOARD_LIMITS.textLength.toLocaleString("en-US")} characters.`);
  const { node, breakpoint } = found;
  const now = readText(node, breakpoint);
  if (now.value === text) return nothing;
  if (now.override) return done(overrideUpdate(node, breakpoint!, (ov) => void (ov["text"] = text)));
  return done({ op: "update", nodeId, set: { text } });
}

// ---- auto layout ----

export type LayoutValue = NonNullable<Node["layout"]>;

export function readLayout(node: Node, bp: Breakpoint | undefined): { layout: Partial<LayoutValue> | null; override: boolean } {
  const o = ovField(node, bp, "layout");
  if (isRecord(o)) return { layout: o as Partial<LayoutValue>, override: true };
  return { layout: isRecord(node.layout) ? (node.layout as Partial<LayoutValue>) : null, override: false };
}

/** The names of the space tokens, smallest value first (ties by name). */
export function spaceTokens(tokens: Tokens): { name: string; value: number }[] {
  const group = isRecord(tokens) && isRecord(tokens.space) ? tokens.space : {};
  return Object.keys(group)
    .filter((k) => typeof group[k] === "number" && Number.isFinite(group[k]))
    .map((name) => ({ name, value: group[name] as number }))
    .sort((a, b) => a.value - b.value || a.name.localeCompare(b.name));
}

/** The space token a person typed (`space/2` or `space.2`), only when the project has it. */
export function parseSpaceRef(text: string, tokens: Tokens): string | null {
  const m = TOKEN_REF.exec(fromSlashForm(text.trim()));
  if (!m || m[1] !== "space") return null;
  return spaceTokens(tokens).some((t) => t.name === m[2]) ? `space.${m[2]}` : null;
}

export type LayoutPatch = Partial<{ mode: LayoutValue["mode"]; gap: string; padding: string; align: string; wrap: boolean }>;

/**
 * Changes the auto layout. `null` takes it off. The layout is one value, so the whole of it is sent. Turning it on
 * needs two space tokens (gap and padding are token names only), so a project with none can't.
 */
export function layoutOps(board: Board, nodeId: string, patchIn: LayoutPatch | null, tokens: Tokens): FieldResult {
  const found = findInBoard(board, nodeId);
  if (found === null) return refuse(GONE);
  let patch = patchIn;
  // Gap and padding are typed as space/2 or space.2; what is saved is always the dotted token name.
  if (patch !== null) {
    patch = { ...patch };
    const spacesNow = spaceTokens(tokens);
    for (const field of ["gap", "padding"] as const) {
      const typed = patch[field];
      if (typed === undefined) continue;
      const ref = parseSpaceRef(typed, tokens);
      if (ref === null) return refuse(`${field === "gap" ? "Gap" : "Padding"} is a spacing token from your project, like ${spacesNow[0] ? `space/${spacesNow[0].name}` : "space/2"}.`);
      patch[field] = ref;
    }
  }
  const { node, breakpoint } = found;
  const now = readLayout(node, breakpoint);
  if (patch === null) {
    if (now.layout === null) return nothing;
    if (now.override) return done(overrideUpdate(node, breakpoint!, (ov) => void Reflect.deleteProperty(ov, "layout")));
    return done({ op: "update", nodeId, unset: ["layout"] });
  }
  const spaces = spaceTokens(tokens);
  let next: LayoutValue;
  if (now.layout === null) {
    const smallest = spaces[0];
    if (smallest === undefined) return refuse("Add a spacing token to this project first: gap and padding use them.");
    next = { mode: "column", gap: `space.${smallest.name}`, padding: `space.${smallest.name}`, align: "stretch start", wrap: false, ...patch };
  } else {
    const l = now.layout;
    next = {
      mode: l.mode === "row" || l.mode === "grid" ? l.mode : "column",
      gap: typeof l.gap === "string" ? l.gap : "",
      padding: typeof l.padding === "string" ? l.padding : "",
      align: typeof l.align === "string" ? l.align : "stretch start",
      wrap: l.wrap === true,
      ...patch,
    };
    // A layout the file wrote with a missing gap or padding gets the smallest space token, so what is saved is valid.
    if (next.gap === "" && spaces[0]) next.gap = `space.${spaces[0].name}`;
    if (next.padding === "" && spaces[0]) next.padding = `space.${spaces[0].name}`;
  }
  if (next.gap === "" || next.padding === "") return refuse("Add a spacing token to this project first: gap and padding use them.");
  if (typeof next.align !== "string" || next.align.length > 60) return refuse("That alignment isn't one Atelier knows.");
  // Always the same shape, so key order never changes between saves.
  const layout: LayoutValue = { mode: next.mode, gap: next.gap, padding: next.padding, align: next.align, wrap: next.wrap };
  if (JSON.stringify(layout) === JSON.stringify(now.layout)) return nothing;
  if (now.override) return done(overrideUpdate(node, breakpoint!, (ov) => void (ov["layout"] = layout)));
  return done({ op: "update", nodeId, set: { layout } });
}

const ITEM_WORDS: Record<string, string> = { "flex-start": "start", center: "center", "flex-end": "end", stretch: "stretch", baseline: "baseline" };
const CONTENT_WORDS: Record<string, string> = {
  "flex-start": "start",
  center: "center",
  "flex-end": "end",
  "space-between": "between",
  "space-around": "around",
  "space-evenly": "evenly",
};
export const ALIGN_ITEMS = ["start", "center", "end", "stretch", "baseline"] as const;
export const ALIGN_CONTENT = ["start", "center", "end", "between", "around", "evenly"] as const;

/** `layout.align` ("<align-items> <justify-content>") as two plain words. */
export function alignWords(align: unknown): { items: string; content: string } {
  const { alignItems, justifyContent } = parseAlign(align);
  return { items: ITEM_WORDS[alignItems] ?? "stretch", content: CONTENT_WORDS[justifyContent] ?? "start" };
}

// ---- an artboard's place on the canvas ----

/** A whole number within the canvas, as typed. */
export function parseCoordinate(text: string): number | { reason: string } {
  const m = /^(-?\d+)(?:\s*px)?$/.exec(text.trim());
  if (!m) return { reason: "Use a whole number." };
  const n = Number(m[1]);
  if (Math.abs(n) > MAX_BOARD_COORDINATE) return { reason: `Keep it within ${MAX_BOARD_COORDINATE.toLocaleString("en-US")} of the middle.` };
  return n;
}

/** Where an artboard is now: its saved place, else what was drawn, else where the canvas would put it. */
export function artboardPlace(board: Board, found: Found, drawn: { x: number; y: number } | null): { x: number; y: number } {
  const saved: unknown = isRecord(board.layout) && Object.hasOwn(board.layout, found.node.id) ? board.layout[found.node.id] : undefined;
  if (isRecord(saved) && typeof saved["x"] === "number" && typeof saved["y"] === "number") return { x: saved["x"], y: saved["y"] };
  if (drawn !== null && Number.isFinite(drawn.x) && Number.isFinite(drawn.y)) return { x: Math.round(drawn.x), y: Math.round(drawn.y) };
  return placeArtboards(board)[found.artboardIndex] ?? { x: 0, y: 0 };
}

/** Moves an artboard. A position holds both axes, so the other one is taken from where the artboard is now. */
export function positionOps(board: Board, nodeId: string, to: { x?: number; y?: number }, drawn: { x: number; y: number } | null): FieldResult {
  const found = findInBoard(board, nodeId);
  if (found === null) return refuse(GONE);
  if (!found.isArtboard) return refuse("Only artboards have a place on the canvas.");
  const now = artboardPlace(board, found, drawn);
  const next = { x: to.x ?? now.x, y: to.y ?? now.y };
  for (const v of [next.x, next.y]) if (!Number.isFinite(v) || Math.abs(v) > MAX_BOARD_COORDINATE) return refuse("That place is off the canvas.");
  if (next.x === now.x && next.y === now.y) return nothing;
  return done({ op: "set_position", nodeId, position: next });
}

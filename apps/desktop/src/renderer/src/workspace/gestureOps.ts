import { artboardsOf, BOARD_LIMITS, findNode, MAX_BOARD_COORDINATE, walkNodes } from "@atelier/schema";
import type { Board, BoardOperation, Node, Tokens } from "@atelier/schema";
import { engineIndex } from "../canvas/geometry.ts";
import type { Intent, Placement } from "../canvas/intents.ts";
import { isEmptyRoot } from "../canvas/selection.ts";
import { artboardPlace, findInBoard, sizeBothOps, textOps } from "./fieldOps.ts";
import { parentOf } from "./nodeOps.ts";

// "Which operations does this gesture make": pure, from the board as it is when the save's turn comes. Nothing here
// reads the screen. A gesture that can't be done says why in plain words and sends nothing.

export type Planned = { ok: true; ops: BoardOperation[]; select?: string | null } | { ok: false; reason: string };
const done = (ops: BoardOperation[], select?: string | null): Planned => ({ ok: true, ops, ...(select !== undefined ? { select } : {}) });
const refuse = (reason: string): Planned => ({ ok: false, reason });

const GONE = "That part isn't on the board any more.";
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---- new ids and names ----

const SUFFIX = "abcdefghijklmnopqrstuvwxyz0123456789";

/** An id for a new part that no part of the board has: the base and a few random characters. Valid for the edit engine. */
export function freshNodeId(board: Board, base: string, random: () => number = Math.random): string {
  const taken = new Set<string>();
  for (const { node } of walkNodes(board.root)) taken.add(node.id);
  const stem = base.replace(/[^a-zA-Z0-9_-]/g, "-").replace(/^[^a-zA-Z0-9]+/, "").slice(0, BOARD_LIMITS.idLength - 8) || "part";
  for (let attempt = 0; attempt < 24; attempt++) {
    let tail = "";
    for (let i = 0; i < 5; i++) tail += SUFFIX[Math.floor(random() * SUFFIX.length)];
    const id = `${stem}-${tail}`;
    if (!taken.has(id)) return id;
  }
  // The random source keeps landing on taken ids (or is not random at all): count up instead of looping.
  for (let n = 1; ; n++) {
    const id = `${stem}-${n}`;
    if (!taken.has(id)) return id;
  }
}

/** "Frame 3" when the board already has "Frame 1" and "Frame 2": the next free number for a base name. */
export function nextName(board: Board, base: string): string {
  const pattern = new RegExp(`^${base} (\\d+)$`);
  let highest = 0;
  for (const { node } of walkNodes(board.root)) {
    const m = typeof node.name === "string" ? pattern.exec(node.name) : null;
    if (m) highest = Math.max(highest, Number(m[1]));
  }
  return `${base} ${highest + 1}`;
}

// ---- tokens for new parts ----

const own = (record: unknown, key: string): unknown => (isRecord(record) && Object.hasOwn(record, key) ? record[key] : undefined);
const tokenNames = (group: unknown): string[] => (isRecord(group) ? Object.keys(group) : []);

const NEAR_WHITE = /^(#fff(?:fff)?|white|#fefefe|#fdfdfd)$/i;
const PREFERRED_FILLS = ["accent", "brand", "primary", "highlight", "link"];

/** The colour token a new shape is filled with: a brand-like one if the project has it, else the first that isn't white. Null with no colours. */
export function shapeFillToken(tokens: Tokens): string | null {
  const colors: unknown = own(tokens, "color");
  const names = tokenNames(colors);
  if (names.length === 0) return null;
  for (const want of PREFERRED_FILLS) if (names.includes(want)) return `color.${want}`;
  const light = (name: string) => {
    const v = own(own(colors, name), "light");
    return typeof v === "string" ? v.trim() : "";
  };
  const visible = names.find((n) => light(n) !== "" && !NEAR_WHITE.test(light(n)));
  return `color.${visible ?? names[0]!}`;
}

/** The type token a new text part uses: `body` if there is one, else the first. Null when the project has none. */
export function textFontToken(tokens: Tokens): string | null {
  const names = tokenNames(own(tokens, "type"));
  if (names.length === 0) return null;
  return `type.${names.includes("body") ? "body" : names[0]!}`;
}

// ---- the rules about the board's top level ----

const hasFrameChild = (root: Node): boolean => root.children.some((c) => isRecord(c) && c.type === "frame");

/**
 * Whether a part of this type may sit straight on the board's root. When the root has frames, each of its children is
 * an artboard, so only frames belong there: a text or component put there would become a screen of its own.
 */
function topLevelProblem(board: Board, parentId: string, type: Node["type"]): string | null {
  if (parentId !== board.root.id) return null;
  if (hasFrameChild(board.root) && type !== "frame") return "Only frames can sit straight on a board. Put it inside a frame.";
  return null;
}

/** Pins every artboard that has no saved place where it is drawn now. Saving one place would otherwise move all the unplaced ones. */
export function pinUnplaced(board: Board, placements: readonly Placement[], skipId?: string): BoardOperation[] {
  const layout: unknown = board.layout;
  const ops: BoardOperation[] = [];
  const seen = new Set<string>();
  artboardsOf(board).forEach((artboard, index) => {
    const id = artboard.id;
    if (typeof id !== "string" || seen.has(id)) return;
    seen.add(id);
    if (id === skipId || id === "__proto__") return;
    const saved = own(layout, id);
    if (isRecord(saved) && Number.isFinite(saved["x"]) && Number.isFinite(saved["y"])) return;
    const place = placements[index];
    if (!place || !Number.isFinite(place.x) || !Number.isFinite(place.y)) return;
    if (Math.abs(place.x) > MAX_BOARD_COORDINATE || Math.abs(place.y) > MAX_BOARD_COORDINATE) return;
    ops.push({ op: "set_position", nodeId: id, position: { x: Math.round(place.x), y: Math.round(place.y) } });
  });
  return ops;
}

const inRange = (n: number) => Number.isFinite(n) && Math.abs(n) <= MAX_BOARD_COORDINATE;

// ---- the parts of a new node ----

function newNode(board: Board, tokens: Tokens, intent: Extract<Intent, { kind: "insert" }>): { node: Node } | { reason: string } {
  const { what, id, w, h } = intent;
  const base = { id, children: [] as Node[] };
  switch (what) {
    case "frame":
      return { node: { ...base, type: "frame", name: nextName(board, "Frame"), size: { w: w ?? 160, h: h ?? 120 }, style: {} } };
    case "shape": {
      const fill = shapeFillToken(tokens);
      if (fill === null) return { reason: "Add a colour to this project's brain first: a shape takes its fill from one." };
      return { node: { ...base, type: "frame", name: nextName(board, "Shape"), size: { w: w ?? 96, h: h ?? 96 }, style: { backgroundColor: fill } } };
    }
    case "text": {
      const font = textFontToken(tokens);
      return {
        node: {
          ...base,
          type: "text",
          name: nextName(board, "Text"),
          text: "Text",
          size: { w: w ?? "hug", h: h ?? "hug" },
          style: font === null ? {} : { font },
        },
      };
    }
    case "component": {
      const ref = (intent.component ?? "").trim();
      if (ref === "") return { reason: "That component has no name to refer to." };
      return { node: { ...base, type: "component", name: ref.slice(0, BOARD_LIMITS.nameLength), size: { w: "hug", h: "hug" }, style: {}, component: { ref } } };
    }
  }
}

// ---- the plan for each kind of gesture ----

/** The operations for a gesture, or why it can't be done. `tokens` are the project's, for the fill and font of new parts. */
export function planIntent(board: Board, intent: Intent, tokens: Tokens): Planned {
  switch (intent.kind) {
    case "move":
      return planMove(board, intent);
    case "move-artboard":
      return planArtboardMove(board, intent);
    case "resize":
      return planResize(board, intent);
    case "insert":
      return planInsert(board, intent, tokens);
    case "new-artboard":
      return planNewArtboard(board, intent);
    case "text": {
      const r = textOps(board, intent.nodeId, intent.text);
      return r.ok ? done(r.ops) : refuse(r.reason);
    }
  }
}

/** True when `id` is the node or inside it. */
export function isInside(ancestor: Node, id: string): boolean {
  return findNode(ancestor, id) !== null;
}

/** Why a part can't go into a frame, or null: not into itself or its own parts, only into frames, and the board's top level keeps to frames. */
export function moveProblem(board: Board, nodeId: string, parentId: string): string | null {
  if (nodeId === board.root.id) return "The root of a board can't be moved.";
  const hit = findNode(board.root, nodeId);
  if (hit === null) return GONE;
  if (isInside(hit.node, parentId)) return "A part can't go into itself or into one of its own parts.";
  const target = findNode(board.root, parentId)?.node;
  if (target === undefined) return "That frame isn't on the board any more.";
  if (target.type !== "frame") return "Only a frame can hold other parts.";
  // Reordering inside the frame it is already in changes no part's kind of place, so the top-level rules are for moves between frames.
  if (parentOf(board, nodeId)?.parent.id === parentId) return null;
  const top = topLevelProblem(board, parentId, hit.node.type);
  if (top !== null) return top;
  // The root with no frames is itself the one artboard: a frame put on it would turn its other parts into screens.
  if (parentId === board.root.id && !hasFrameChild(board.root) && hit.node.type === "frame") {
    return "This board's screen is its root. A frame put straight on it would turn its other parts into separate screens. Move it into another frame instead.";
  }
  return null;
}

/** Why a new part of this type can't go into this frame, or null: the frame must be there, and the board's top level keeps to frames. */
export function insertProblem(board: Board, parentId: string, type: Node["type"]): string | null {
  const parent = findNode(board.root, parentId)?.node;
  if (parent === undefined) return "That frame isn't on the board any more.";
  if (parent.type !== "frame") return "Only a frame can hold other parts.";
  return topLevelProblem(board, parentId, type);
}

function planMove(board: Board, intent: Extract<Intent, { kind: "move" }>): Planned {
  const problem = moveProblem(board, intent.nodeId, intent.parentId);
  if (problem !== null) return refuse(problem);
  const from = parentOf(board, intent.nodeId);
  const target = findNode(board.root, intent.parentId)!.node;
  if (from === null) return refuse(GONE);
  const shown = Math.min(Math.max(0, Math.round(intent.index)), target.children.length);
  const index = engineIndex({ parentId: from.parent.id, index: from.index }, { parentId: target.id, index: shown });
  if (index === null) return done([]);
  return done([{ op: "move", nodeId: intent.nodeId, parentId: intent.parentId, index }], intent.nodeId);
}

function planArtboardMove(board: Board, intent: Extract<Intent, { kind: "move-artboard" }>): Planned {
  const found = findInBoard(board, intent.nodeId);
  if (found === null) return refuse(GONE);
  if (!found.isArtboard) return refuse("Only artboards have a place on the canvas.");
  if (!inRange(intent.x) || !inRange(intent.y)) return refuse("That place is off the canvas.");
  const now = artboardPlace(board, found, intent.placements[found.artboardIndex] ?? null);
  const x = Math.round(intent.x);
  const y = Math.round(intent.y);
  if (x === now.x && y === now.y) return done([]);
  return done([{ op: "set_position", nodeId: intent.nodeId, position: { x, y } }, ...pinUnplaced(board, intent.placements, intent.nodeId)]);
}

function planResize(board: Board, intent: Extract<Intent, { kind: "resize" }>): Planned {
  const found = findInBoard(board, intent.nodeId);
  if (found === null) return refuse(GONE);
  const sized = sizeBothOps(board, intent.nodeId, { w: intent.w, h: intent.h });
  if (!sized.ok) return refuse(sized.reason);
  const ops = [...sized.ops];
  if (found.isArtboard && intent.x !== undefined && intent.y !== undefined && inRange(intent.x) && inRange(intent.y)) {
    const now = artboardPlace(board, found, intent.placements[found.artboardIndex] ?? null);
    const x = Math.round(intent.x);
    const y = Math.round(intent.y);
    if (x !== now.x || y !== now.y) {
      ops.push({ op: "set_position", nodeId: intent.nodeId, position: { x, y } }, ...pinUnplaced(board, intent.placements, intent.nodeId));
    }
  }
  return done(ops);
}

function planInsert(board: Board, intent: Extract<Intent, { kind: "insert" }>, tokens: Tokens): Planned {
  const parent = findNode(board.root, intent.parentId)?.node;
  if (parent === undefined) return refuse("That frame isn't on the board any more.");
  if (parent.type !== "frame") return refuse("Only a frame can hold other parts.");
  const made = newNode(board, tokens, intent);
  if ("reason" in made) return refuse(made.reason);
  const top = topLevelProblem(board, parent.id, made.node.type);
  if (top !== null) return refuse(top);
  const index = Math.min(Math.max(0, Math.round(intent.index)), parent.children.length);
  return done([{ op: "insert", parentId: parent.id, index, node: made.node }], made.node.id);
}

/** A new artboard: a frame at the board's top level with a place on the canvas. On an empty board it is just the first frame. */
function planNewArtboard(board: Board, intent: Extract<Intent, { kind: "new-artboard" }>): Planned {
  const empty = isEmptyRoot(board.root);
  if (!empty && !hasFrameChild(board.root)) {
    return refuse(
      "This board's screen is its root, so a new screen can't sit beside it without turning its other parts into screens. Draw inside the screen instead.",
    );
  }
  if (!empty && (!inRange(intent.x) || !inRange(intent.y))) return refuse("That place is off the canvas.");
  const node: Node = {
    id: intent.id,
    type: "frame",
    name: nextName(board, "Frame"),
    size: { w: intent.w ?? 390, h: intent.h ?? 844 },
    style: {},
    children: [],
  };
  const ops: BoardOperation[] = [{ op: "insert", parentId: board.root.id, index: board.root.children.length, node }];
  // The first frame is placed by the canvas. Later ones are put where the person drew them, and the others keep theirs.
  if (!empty) {
    ops.push({ op: "set_position", nodeId: intent.id, position: { x: Math.round(intent.x), y: Math.round(intent.y) } });
    ops.push(...pinUnplaced(board, intent.placements));
  }
  return done(ops, intent.id);
}

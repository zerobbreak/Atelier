import { artboardsOf, BOARD_LIMITS, walkNodes } from "@atelier/schema";
import type { Board, BoardOperation, Node, Tokens } from "@atelier/schema";
import { isEmptyRoot } from "../canvas/selection.ts";
import { spaceTokens } from "./fieldOps.ts";
import { nextName } from "./gestureOps.ts";
import { clusterOf } from "./researchView.ts";
import type { Cluster } from "./researchView.ts";

// Operations for the Research board: a new note (a copy of the shape of the cluster's last note, with nothing of its
// words) and a new cluster. Pure, from the board as it is when the save's turn comes. A token kind the project does
// not have is left out: nothing here writes a raw colour, size or font.

export type ResearchPlan = { ok: true; ops: BoardOperation[]; select: string; /** The text to open for typing. */ edit: string | null } | { ok: false; reason: string };
const refuse = (reason: string): ResearchPlan => ({ ok: false, reason });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const kids = (n: Node): Node[] => (Array.isArray(n.children) ? n.children.filter(isRecord) as unknown as Node[] : []);

/** Random characters for the ids of one new part, picked when the person asks so the ids are known before the save. */
export function newTail(random: () => number = Math.random): string {
  const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
  let tail = "";
  for (let i = 0; i < 6; i++) tail += letters[Math.floor(random() * letters.length)];
  return tail;
}

const taken = (board: Board): Set<string> => {
  const ids = new Set<string>();
  for (const { node } of walkNodes(board.root)) ids.add(node.id);
  return ids;
};

/** The cluster of an artboard of this board: by position first, then by id. */
export function findCluster(board: Board, artboardIndex: number, artboardId: string): Cluster | null {
  const artboards = artboardsOf(board);
  const at = artboards[artboardIndex];
  if (at !== undefined && String(at.id) === artboardId) return clusterOf(at, artboardIndex);
  const index = artboards.findIndex((a) => String(a.id) === artboardId);
  return index === -1 ? null : clusterOf(artboards[index]!, index);
}

// ---- a new note ----

/** Drops the words (and the names that were the words) from an override, and the override itself when nothing is left. */
const clearOverride = (group: Record<string, unknown>, key: string): void => {
  const override = group[key];
  if (!isRecord(override)) return;
  delete override["text"];
  delete override["name"];
  delete override["children"];
  if (isRecord(override["a11y"])) {
    delete (override["a11y"] as Record<string, unknown>)["label"];
    if (Object.keys(override["a11y"]).length === 0) delete override["a11y"];
  }
  if (Object.keys(override).length === 0) delete group[key];
};

/** A copy of a note with new ids (the same count, in the same order), no words anywhere, and its own name. */
function emptyCopy(note: Node, tail: string, name: string): Node {
  const copy = structuredClone(note);
  // Every word the note had: a layer's name is often one of them, and must not come along.
  const words = new Set<string>();
  for (const { node } of walkNodes(copy)) {
    for (const w of [node.text, isRecord(node.a11y) ? node.a11y["label"] : undefined]) if (typeof w === "string" && w.trim() !== "") words.add(w.trim());
  }
  let counter = 0;
  const walk = (node: Node, role: "quote" | "source" | null): void => {
    const own = counter++;
    const wasName = typeof node.name === "string" ? node.name.trim() : "";
    node.id = own === 0 ? `note-${tail}` : `note-${tail}-${own}`;
    if (typeof node.text === "string" || node.type === "text") node.text = "";
    if (isRecord(node.a11y)) {
      delete (node.a11y as Record<string, unknown>)["label"];
      if (Object.keys(node.a11y).length === 0) delete node.a11y;
    }
    for (const group of [node.responsive, node.states]) {
      if (isRecord(group)) for (const key of Object.keys(group)) clearOverride(group as Record<string, unknown>, key);
    }
    if (own === 0) node.name = name;
    else if (wasName === "" || words.has(wasName)) node.name = node.type === "text" ? (role === "source" ? "Source" : role === "quote" ? "Quote" : "Text") : "Part";
    const children = kids(node);
    const texts = children.filter((c) => c.type === "text");
    for (const child of children) walk(child, child === texts[0] ? "quote" : child === texts[texts.length - 1] ? "source" : null);
  };
  walk(copy, null);
  return copy;
}

/**
 * A new note at the end of the cluster's notes: a copy of the shape of the last one (own style, tokens, size and
 * layout), with every text empty. It goes in the same frame as the last note, after it. `tail` makes its ids; the same
 * `tail` gives the same ids, so a caller can select the note and open its quote before the save has come back.
 */
export function addNoteOps(board: Board, artboardIndex: number, artboardId: string, tail: string): ResearchPlan {
  const cluster = findCluster(board, artboardIndex, artboardId);
  if (cluster === null) return refuse("That cluster has no notes any more, so there is no note to copy the shape of.");
  const last = cluster.notes[cluster.notes.length - 1]!;
  const place = kids(last.parent).indexOf(last.frame);
  if (place === -1) return refuse("That note isn't on the board any more.");
  const copy = emptyCopy(last.frame, tail, nextName(board, "Note"));
  const ids = taken(board);
  for (const { node } of walkNodes(copy)) if (ids.has(node.id)) return refuse("That note could not be added just now. Try again.");
  const quote = kids(copy).find((c) => c.type === "text");
  return { ok: true, ops: [{ op: "insert", parentId: last.parent.id, index: place + 1, node: copy }], select: copy.id, edit: quote?.id ?? null };
}

// ---- a new cluster ----

const own = (table: unknown, key: string): unknown => (isRecord(table) && Object.hasOwn(table, key) ? table[key] : undefined);
const names = (table: unknown): string[] => (isRecord(table) ? Object.keys(table).filter((k) => /^[\w-]+$/.test(k)) : []);

/** The first of `wanted` that the project has in a token group, as a reference ("color.line"), else null. */
export function firstOf(tokens: Tokens, group: "color" | "radius" | "type", wanted: readonly string[]): string | null {
  const have = names(own(tokens, group));
  const hit = wanted.find((w) => have.includes(w));
  return hit === undefined ? null : `${group}.${hit}`;
}

/** The space token closest to a size in px, as a reference, or null when the project has none. */
export function spaceNear(tokens: Tokens, px: number): string | null {
  const list = spaceTokens(tokens).filter((t) => /^[\w-]+$/.test(t.name));
  if (list.length === 0) return null;
  const best = [...list].sort((a, b) => Math.abs(a.value - px) - Math.abs(b.value - px))[0]!;
  return `space.${best.name}`;
}

export const when = <T>(value: T | null, make: (v: T) => Record<string, string | number>): Record<string, string | number> => (value === null ? {} : make(value));

/** A new cluster for a board with nothing on it: a title, the frame that holds the notes, and one empty note. */
export function addClusterOps(board: Board, tokens: Tokens, tail: string): ResearchPlan {
  if (!isEmptyRoot(board.root)) return { ok: true, ops: [], select: "", edit: null }; // a second press finds it no longer empty
  const gap = spaceNear(tokens, 8);
  const pad = spaceNear(tokens, 12);
  const none = spaceNear(tokens, 0);
  const small = spaceNear(tokens, 8);
  const layout = (mode: "row" | "column", g: string | null, p: string | null, align: string, wrap: boolean): Pick<Node, "layout"> | Record<string, never> =>
    g !== null && p !== null ? { layout: { mode, gap: g, padding: p, align, wrap } } : {};
  const ink = firstOf(tokens, "color", ["ink"]);
  const muted = firstOf(tokens, "color", ["ink-muted", "muted"]);
  const line = firstOf(tokens, "color", ["line"]);
  const dash = firstOf(tokens, "color", ["dash", "line"]);
  const surface = firstOf(tokens, "color", ["surface"]);
  const soft = names(own(tokens, "color")).find((c) => c.endsWith("-soft"));
  const cardRadius = firstOf(tokens, "radius", ["card", "control"]);
  const controlRadius = firstOf(tokens, "radius", ["control", "card"]);
  const titleFont = firstOf(tokens, "type", ["strong", "body", "title"]);
  const quoteFont = firstOf(tokens, "type", ["note", "body", "small"]);
  const sourceFont = firstOf(tokens, "type", ["noteSource", "small", "body"]);

  const text = (id: string, name: string, font: string | null, color: string | null, words: string): Node => ({
    id,
    type: "text",
    name,
    text: words,
    size: { w: "fill", h: "hug" },
    style: { ...when(font, (f) => ({ font: f })), ...when(color, (c) => ({ color: c })) },
    children: [],
  });
  const id = (suffix: string) => `cluster-${tail}${suffix}`;
  const noteNode: Node = {
    id: id("-note"),
    type: "frame",
    name: "Note 1",
    size: { w: 148, h: 80 },
    ...layout("column", none, small, "stretch between", false),
    style: {
      ...when(soft !== undefined ? `color.${soft}` : surface, (c) => ({ backgroundColor: c })),
      ...when(line, (c) => ({ border: `1px solid ${c}` })),
      ...when(controlRadius, (r) => ({ borderRadius: r })),
    },
    children: [text(id("-quote"), "Quote", quoteFont, ink, ""), text(id("-source"), "Source", sourceFont, muted ?? ink, "")],
  };
  const holder: Node = {
    id: id("-notes"),
    type: "frame",
    name: "Notes",
    size: { w: "fill", h: "hug" },
    ...layout("row", gap, none, "start start", true),
    style: {},
    children: [noteNode],
  };
  const cluster: Node = {
    id: id(""),
    type: "frame",
    name: nextName(board, "Cluster"),
    size: { w: 330, h: "hug" },
    ...layout("column", gap, pad, "stretch start", false),
    style: {
      ...when(dash, (c) => ({ border: `1px dashed ${c}` })),
      ...when(cardRadius, (r) => ({ borderRadius: r })),
      ...when(surface, (c) => ({ backgroundColor: c })),
    },
    children: [text(id("-title"), "Title", titleFont, ink, "New cluster"), holder],
  };
  for (const { node } of walkNodes(cluster)) if (node.id.length > BOARD_LIMITS.idLength) return refuse("That cluster could not be added.");
  return { ok: true, ops: [{ op: "insert", parentId: board.root.id, index: board.root.children.length, node: cluster }], select: cluster.id, edit: null };
}

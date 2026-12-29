import type { BoardLink, Node, Project } from "@atelier/schema";
import { breakpointFor, effectiveNode } from "../canvas/render/index.ts";
import { domIdOf } from "../canvas/selection.ts";
import type { Located } from "../canvas/selection.ts";

// The Research board's one rule: which artboards are clusters, which frames in them are notes, and what a note's quote
// and source are. Pure and tolerant: the file is untrusted, so a tree with no texts, odd ids, hundreds of notes or very
// long text gives fewer notes, never an error. Nothing here uses an id as an object key (ids like "__proto__" are data).
//
// The rule, in the file's own shape (nothing is stored for it):
//  - A note is a frame with at least two texts of its own. The first is the quote, the last is the source.
//  - The source is short (at most SOURCE_MAX characters, one line). It may also be empty: a note that was just added has
//    an empty quote and an empty source and is still a note, because the rule looks at the shape (two texts), not at the words.
//  - A cluster is an artboard that has notes, directly or in one inner frame (the frame that holds the notes). An inner
//    frame that has notes of its own is a holder, not a note. An artboard with no notes is not a cluster.

/** The longest text that can be a source. A quote is as long as it likes. */
export const SOURCE_MAX = 40;
/** Most notes read from one artboard, so a huge file can't stall the app. */
export const MAX_NOTES = 5000;

export type Note = {
  /** The frame that is the note, and the frame it sits in (the holder, or the artboard). */
  frame: Node;
  parent: Node;
  /** The first text, and the last (the same node is never both: a note has two texts at least). */
  quote: Node;
  source: Node;
  /** The words as drawn (the artboard's breakpoint applied). The source is trimmed. */
  quoteText: string;
  sourceText: string;
  /** Position among the cluster's notes, in the order they are drawn. */
  order: number;
};

export type SourceGroup = { name: string; notes: Note[] };

export type Cluster = {
  artboard: Node;
  artboardIndex: number;
  notes: Note[];
  /** The named sources, in the order they first show up, each with its notes. Notes with an empty source are in `unsourced`. */
  sources: SourceGroup[];
  unsourced: Note[];
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nodesIn = (node: Node): Node[] => {
  const c = isRecord(node) ? node["children"] : undefined;
  return Array.isArray(c) ? c.filter(isRecord) as unknown as Node[] : [];
};
const isFrame = (n: Node): boolean => isRecord(n) && n["type"] === "frame";
const isText = (n: Node): boolean => isRecord(n) && n["type"] === "text";

/** The words a text part draws at this artboard's width: its own, or the responsive override's. */
export function wordsOf(node: Node, artboard: Node): string {
  const shown = effectiveNode(node, breakpointFor(artboard));
  const text = isRecord(shown) ? shown["text"] : undefined;
  return typeof text === "string" ? text : "";
}

/** A short line: empty is short. */
const isShort = (text: string): boolean => text.length <= SOURCE_MAX && !/[\r\n]/.test(text);

/** The quote and source texts of a frame if its shape is a note's, else null. */
function noteShape(frame: Node, artboard: Node): { quote: Node; source: Node } | null {
  if (!isFrame(frame)) return null;
  const texts = nodesIn(frame).filter(isText);
  if (texts.length < 2) return null;
  const source = texts[texts.length - 1]!;
  if (!isShort(wordsOf(source, artboard).trim())) return null;
  return { quote: texts[0]!, source };
}

/** The cluster an artboard is, or null when it has no notes. */
export function clusterOf(artboard: Node, artboardIndex: number): Cluster | null {
  if (!isRecord(artboard) || artboard["type"] !== "frame") return null;
  const found: { frame: Node; parent: Node; quote: Node; source: Node }[] = [];
  const add = (frame: Node, parent: Node): boolean => {
    const shape = noteShape(frame, artboard);
    if (shape === null || found.length >= MAX_NOTES) return false;
    found.push({ frame, parent, ...shape });
    return true;
  };
  for (const child of nodesIn(artboard)) {
    if (!isFrame(child)) continue;
    // A frame whose own frames are notes is the holder ("Notes"), even if it has two texts itself.
    const inner = nodesIn(child).filter((c) => noteShape(c, artboard) !== null);
    if (inner.length > 0) {
      for (const note of inner) if (!add(note, child)) break;
    } else add(child, artboard);
    if (found.length >= MAX_NOTES) break;
  }
  if (found.length === 0) return null;
  const notes: Note[] = found.map((f, order) => ({
    frame: f.frame,
    parent: f.parent,
    quote: f.quote,
    source: f.source,
    quoteText: wordsOf(f.quote, artboard),
    sourceText: wordsOf(f.source, artboard).trim(),
    order,
  }));
  const groups = new Map<string, SourceGroup>();
  const unsourced: Note[] = [];
  for (const note of notes) {
    if (note.sourceText === "") {
      unsourced.push(note);
      continue;
    }
    const group = groups.get(note.sourceText);
    if (group) group.notes.push(note);
    else groups.set(note.sourceText, { name: note.sourceText, notes: [note] });
  }
  return { artboard, artboardIndex, notes, sources: [...groups.values()], unsourced };
}

/** Every cluster of a board's artboards, in order. */
export function clustersOf(artboards: readonly Node[]): Cluster[] {
  const out: Cluster[] = [];
  artboards.forEach((artboard, index) => {
    const cluster = clusterOf(artboard, index);
    if (cluster !== null) out.push(cluster);
  });
  return out;
}

/** The cluster the selection is in (by artboard position), or null. */
export function clusterFor(clusters: readonly Cluster[], located: Located | null): Cluster | null {
  if (located === null) return null;
  return clusters.find((c) => c.artboardIndex === located.artboardIndex && c.artboard === located.artboard) ?? null;
}

/** The note the selection is, or is inside (a note's frame, or one of its texts), or null. */
export function noteFor(cluster: Cluster | null, located: Located | null): Note | null {
  if (cluster === null || located === null) return null;
  const chain: Node[] = [...located.ancestors, located.node];
  return cluster.notes.find((n) => chain.includes(n.frame)) ?? null;
}

/**
 * The next note from a source after the one that is selected, in the order the notes are drawn, coming round to the
 * first after the last. With nothing selected (or a part outside the cluster's notes) it is the first note.
 */
export function nextFromSource(cluster: Cluster, notes: readonly Note[], current: Note | null): Note | null {
  if (notes.length === 0) return null;
  const after = current === null ? -1 : current.order;
  return notes.find((n) => n.order > after) ?? notes[0]!;
}

export type BoardStats = { notes: number; sources: number };

/** The board's counts for the Layers footer: notes, and the distinct named sources across all clusters. */
export function boardStats(clusters: readonly Cluster[]): BoardStats {
  const names = new Set<string>();
  let notes = 0;
  for (const c of clusters) {
    notes += c.notes.length;
    for (const g of c.sources) names.add(g.name);
  }
  return { notes, sources: names.size };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "6 notes · 4 sources": the second line of the cluster's heading. */
export const clusterLine = (c: Cluster): string => `${count(c.notes.length, "note", "notes")} · ${count(c.sources.length, "source", "sources")}`;

/** "2 sources · 13 notes", the Layers footer. */
export const statsLine = (s: BoardStats): string => `${count(s.sources, "source", "sources")} · ${count(s.notes, "note", "notes")}`;

/** The text of a cluster's label on the canvas: the number of notes. */
export const labelCount = (c: Cluster): string => String(c.notes.length);

/** The ids of the quote texts, as a drawn element carries them: what "show quotes only" keeps in view. */
export function quoteIds(clusters: readonly Cluster[]): Set<string> {
  const ids = new Set<string>();
  for (const c of clusters) for (const n of c.notes) ids.add(domIdOf(n.quote));
  ids.delete("");
  return ids;
}

// ---- links ----

export type BoardLinkRow = {
  /** The other end. */
  boardId: string;
  /** The board's name, or null when the project no longer has that board. */
  boardName: string | null;
  /** Whether this board is where the link starts. */
  outgoing: boolean;
  kind: BoardLink["kind"];
  targetNode: string | null;
  key: string;
};

const KIND_WORDS: Record<BoardLink["kind"], { out: string; in: string }> = {
  references: { out: "References", in: "Referenced by" },
  uses: { out: "Uses", in: "Used by" },
  exports: { out: "Exports to", in: "Exported from" },
};

/** What a link says about the board it is shown on: "References", "Referenced by". */
export const linkWords = (row: Pick<BoardLinkRow, "kind" | "outgoing">): string => (KIND_WORDS[row.kind] ?? KIND_WORDS.references)[row.outgoing ? "out" : "in"];

/** The project's links that start or end at this board, with the board at the other end. Nothing is made up. */
export function linksOf(project: Pick<Project, "boards" | "links">, boardId: string): BoardLinkRow[] {
  const names = new Map<string, string>();
  for (const b of project.boards) if (!names.has(b.id)) names.set(b.id, b.name);
  const rows: BoardLinkRow[] = [];
  const links: unknown = project.links;
  if (!Array.isArray(links)) return rows;
  links.forEach((raw, i) => {
    if (!isRecord(raw) || typeof raw["from"] !== "string" || typeof raw["to"] !== "string") return;
    const outgoing = raw["from"] === boardId;
    if (!outgoing && raw["to"] !== boardId) return;
    const other = outgoing ? raw["to"] : raw["from"];
    const kind = raw["kind"] === "uses" || raw["kind"] === "exports" ? raw["kind"] : "references";
    const target = outgoing && typeof raw["targetNode"] === "string" && raw["targetNode"] !== "" ? raw["targetNode"] : null;
    rows.push({ boardId: other, boardName: names.get(other) ?? null, outgoing, kind, targetNode: target, key: `${i}` });
  });
  return rows;
}

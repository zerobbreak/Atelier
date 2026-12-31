import { artboardsOf, checkFlows, flowCountsLine, handoffRows, instancesByComponent } from "@atelier/schema";
import type { Board, BoardKind, BoardLink, ComponentIndex, Node, Project } from "@atelier/schema";
import { isEmptyRoot } from "../canvas/selection.ts";
import { countOf } from "../workspace/boardCount.ts";
import { boardTitle } from "../workspace/Pane.tsx";
import { boardStats, clustersOf, statsLine } from "../workspace/researchView.ts";
import { placeBoards } from "./placement.ts";
import type { Place } from "./placement.ts";

// What the graph shows, worked out from the project: one card per board, one link per entry of `project.links`. Pure and
// tolerant, because the file is untrusted: a board id that repeats, a link to itself, a link to a board that is gone or a
// link written twice give fewer lines, never an error. Nothing here uses a board id as an object key or as an element id:
// cards are named by their position in the file.

export type LinkKind = BoardLink["kind"];
export const LINK_KINDS: readonly LinkKind[] = ["references", "uses", "exports"];

export type Card = {
  /** Position in `project.boards`. The only name a card has on screen. */
  index: number;
  /** The board id and which board of that id this is (0 for the first). Selection follows it through changes of the file. */
  key: string;
  board: Board;
  id: string;
  title: string;
  kind: BoardKind;
  place: Place;
  /** The number the board's tab shows. */
  count: number;
  /** "8 screens". */
  line: string;
  /** Widths in px of the blocks drawn in the card, one per artboard (at most five), 80 px high. */
  thumb: number[];
  /** True for a board whose id an earlier board already has: links can't tell the two apart, so they join the first. */
  twin: boolean;
};

export type GraphLink = {
  /** Position in `project.links`. Changes when an earlier link is removed or added, so a selection holds `key` instead. */
  index: number;
  /** What the link is (its ends, kind and target part) and which of identical ones it is: stays put when others come and go. */
  key: string;
  /** The entry as the file has it: removing it sends exactly this. */
  link: BoardLink;
  /** The cards at the two ends (the first board with that id), or null when the project has no such board. */
  from: number | null;
  to: number | null;
  /** Why it can't be drawn: a link from a board to itself, or one whose board is gone. */
  problem: "self" | "missing" | null;
};

export type Graph = { cards: Card[]; links: GraphLink[] };

const NOUN: Record<BoardKind, [string, string]> = {
  screens: ["screen", "screens"],
  components: ["component", "components"],
  research: ["cluster", "clusters"],
  flow: ["flow", "flows"],
  handoff: ["frame", "frames"],
};

export const countLine = (kind: BoardKind, count: number): string => {
  const [one, many] = Object.hasOwn(NOUN, kind) ? NOUN[kind] : NOUN.screens;
  return `${count} ${count === 1 ? one : many}`;
};

const THUMB_H = 80;
const THUMB_ROOM = 200;
const THUMB_GAP = 8;
const THUMB_MAX = 5;
const THUMB_MIN_W = 12;

const sizeOf = (node: Node, axis: "w" | "h"): number | null => {
  const v = (node as { size?: { w?: unknown; h?: unknown } }).size?.[axis];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
};

/** The blocks of a card's picture: the proportions of the board's artboards (a plain 3:4 where a size is not a number). */
export function thumbBlocks(board: Board): number[] {
  if (isEmptyRoot(board.root)) return [];
  const artboards = artboardsOf(board).slice(0, THUMB_MAX);
  const widths = artboards.map((a) => {
    const w = sizeOf(a, "w");
    const h = sizeOf(a, "h");
    const ratio = w !== null && h !== null ? Math.min(3, Math.max(0.3, w / h)) : 0.75;
    return THUMB_H * ratio;
  });
  const gaps = THUMB_GAP * Math.max(0, widths.length - 1);
  const total = widths.reduce((a, b) => a + b, 0);
  const scale = total + gaps > THUMB_ROOM ? (THUMB_ROOM - gaps) / total : 1;
  return widths.map((w) => Math.max(THUMB_MIN_W, Math.round(w * scale)));
}

export function buildGraph(project: Project): Graph {
  const boards = Array.isArray(project.boards) ? project.boards : [];
  const places = placeBoards(boards.map((b) => b.kind));
  const first = new Map<string, number>();
  const seen = new Map<string, number>();
  const cards: Card[] = boards.map((board, index) => {
    const id = typeof board.id === "string" ? board.id : "";
    const occurrence = seen.get(id) ?? 0;
    seen.set(id, occurrence + 1);
    if (occurrence === 0) first.set(id, index);
    const count = countOf(board);
    return {
      index,
      key: `${id}\u0000${occurrence}`,
      board,
      id,
      title: boardTitle(board),
      kind: board.kind,
      place: places[index]!,
      count,
      line: countLine(board.kind, count),
      thumb: thumbBlocks(board),
      twin: occurrence > 0,
    };
  });
  const rawLinks: unknown = project.links;
  const links: GraphLink[] = [];
  const copies = new Map<string, number>();
  if (Array.isArray(rawLinks)) {
    rawLinks.forEach((raw: unknown, index) => {
      if (typeof raw !== "object" || raw === null) return;
      const link = raw as BoardLink;
      if (typeof link.from !== "string" || typeof link.to !== "string") return;
      const from = first.get(link.from) ?? null;
      const to = first.get(link.to) ?? null;
      const identity = JSON.stringify([link.from, link.to, link.kind, link.targetNode ?? null]);
      const copy = copies.get(identity) ?? 0;
      copies.set(identity, copy + 1);
      links.push({ index, key: `${identity}#${copy}`, link, from, to, problem: link.from === link.to ? "self" : from === null || to === null ? "missing" : null });
    });
  }
  return { cards, links };
}

/** The links that are drawn (both boards there, not the same one). */
export const drawn = (graph: Graph): GraphLink[] => graph.links.filter((l) => l.problem === null);

/** The links that have a problem: they are listed (and can be removed) but not drawn. */
export const broken = (graph: Graph): GraphLink[] => graph.links.filter((l) => l.problem !== null);

/** A link filter: all kinds, or one. */
export type KindFilter = "all" | LinkKind;

export const KIND_WORDS: Record<LinkKind, string> = { references: "references", uses: "uses", exports: "exports" };
export const isLinkKind = (v: unknown): v is LinkKind => v === "references" || v === "uses" || v === "exports";

/** A link as a sentence for a screen reader and a list: "Research uses Screens". */
export function linkSentence(graph: Graph, l: GraphLink): string {
  const name = (card: number | null, id: string) => (card === null ? `a board that isn't there (${id})` : graph.cards[card]!.title);
  const kind = isLinkKind(l.link.kind) ? l.link.kind : "references";
  return `${name(l.from, l.link.from)} ${KIND_WORDS[kind]} ${name(l.to, l.link.to)}`;
}

/** What is already linked between two boards (by the file's ids): the kinds that can't be added again. */
export function takenKinds(project: Project, from: string, to: string): Set<LinkKind> {
  const out = new Set<LinkKind>();
  const links: unknown = project.links;
  if (!Array.isArray(links)) return out;
  for (const l of links as BoardLink[]) {
    // A link with a target node is a different link: only a plain one is the same as the one being added.
    if (l && l.from === from && l.to === to && l.targetNode === undefined && isLinkKind(l.kind)) out.add(l.kind);
  }
  return out;
}

// ---- the side panel ----

/** The line under the board's name: what its tab already counts, with what the board's own screen says besides. */
export function boardFacts(project: Project, card: Card, components: ComponentIndex): string {
  const board = card.board;
  switch (board.kind) {
    case "research": {
      const clusters = clustersOf(artboardsOf(board));
      return clusters.length === 0 ? card.line : `${card.line} · ${statsLine(boardStats(clusters))}`;
    }
    case "flow": {
      const report = checkFlows(project, board);
      return report.flows.length === 0 ? card.line : `${card.line} · ${flowCountsLine(report)}`;
    }
    case "handoff": {
      const rows = handoffRows(project).length;
      return `${card.line} · ${rows} ${rows === 1 ? "screen" : "screens"} in the table`;
    }
    case "components": {
      const mine = components.components.filter((c) => c.boardId === card.id).length;
      return mine === card.count ? card.line : `${card.line} · ${mine} ${mine === 1 ? "component" : "components"}`;
    }
    default:
      return card.line;
  }
}

export type ComponentUse = { name: string; instances: number };

/** The components a screens board uses, with how many instances of each are on that board (nothing is counted again here). */
export function componentsUsed(project: Project, card: Card, components: ComponentIndex): ComponentUse[] {
  if (card.kind !== "screens") return [];
  const out: ComponentUse[] = [];
  for (const [component, list] of instancesByComponent(project, components)) {
    const here = list.filter((i) => i.boardId === card.id).length;
    if (here > 0) out.push({ name: component.name, instances: here });
  }
  return out.sort((a, b) => b.instances - a.instances || a.name.localeCompare(b.name));
}

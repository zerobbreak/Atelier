import { walkNodes } from "@atelier/schema";
import type { Project } from "@atelier/schema";
import type { AgentActivityInfo, AgentState, AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { labelFor } from "../canvas/selection.ts";
import { okState } from "./agentView.ts";

// What the "recent edits" parts show, worked out from the plain activity list main reports. Pure: no React, no
// window.atelier. Everything that comes from atelier.agent.json is untrusted text: nothing here makes it into HTML,
// and ids are only ever compared or used as keys of a record with no prototype.

const DAY_MS = 24 * 60 * 60 * 1000;

/** The newest this many edits of a part are listed before "Show all". */
export const RECENT_SHOWN = 5;

export const isAgentEntry = (a: AgentActivityInfo): boolean => a.by.kind === "agent";

/** "You", or the agent's name exactly as the file has it. */
export const whoIs = (by: AgentActivityInfo["by"]): string => (by.kind === "person" ? "You" : by.name);

export const activityOf = (state: AgentState | null): AgentActivityInfo[] => okState(state)?.activity ?? [];

// ---- Recent edits on one part ----

export type RecentItem =
  | { kind: "edit"; id: string; by: AgentActivityInfo["by"]; summary: string; at: string; entry: AgentActivityInfo }
  | { kind: "pending"; id: string; by: AgentActivityInfo["by"]; summary: string; at: string; suggestion: AgentSuggestionInfo };

const toMs = (iso: string): number => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NaN;
};

/**
 * What happened to one part, newest first: edits that touched it (the person's, an agent's direct edit, an accepted
 * suggestion) and suggestions still waiting for it. The file keeps lists oldest first and its times are untrusted, so
 * the order here is the file's, reversed; the times are only shown. Pending ones come first: they are the newest news.
 */
export function editsOnPart(state: AgentState | null, boardId: string, nodeId: string): RecentItem[] {
  const ok = okState(state);
  if (ok === null) return [];
  const pending: RecentItem[] = ok.suggestions
    .filter((s) => s.status === "pending" && s.boardId === boardId && s.nodeId === nodeId)
    .reverse()
    .map((s) => ({ kind: "pending", id: s.id, by: { kind: "agent", name: s.by }, summary: s.title, at: s.createdAt, suggestion: s }));
  const edits: RecentItem[] = ok.activity
    .filter((a) => a.boardId === boardId && a.nodeIds.includes(nodeId))
    .reverse()
    .map((a) => ({ kind: "edit", id: a.id, by: a.by, summary: a.summary, at: a.at, entry: a }));
  return [...pending, ...edits];
}

// ---- Revert ----

export type RevertState = { state: "ready" } | { state: "reverted"; at: string } | { state: "locked"; reason: string };

export const TOO_LARGE_TO_REVERT = "This edit was too large to keep, so it can't be undone from here.";

/**
 * Whether an activity line can be reverted. The store only knows two reasons it can't: it was reverted already, or its
 * steps were too large to keep. Whether the part changed since is only known when main tries, and then it says why.
 */
export function revertState(entry: AgentActivityInfo): RevertState {
  if (entry.revertedAt !== undefined) return { state: "reverted", at: entry.revertedAt };
  if (!entry.canRevert) return { state: "locked", reason: TOO_LARGE_TO_REVERT };
  return { state: "ready" };
}

// ---- The blue dot ----

/** When the person last selected each part, as `${boardId}\0${nodeId}` to milliseconds. No prototype: ids come from a file. */
export type SeenAt = Record<string, number>;

export const seenKey = (boardId: string, nodeId: string): string => `${boardId}\u0000${nodeId}`;
export const emptySeen = (): SeenAt => Object.create(null) as SeenAt;

/**
 * The parts of one board an agent changed that still wear the blue dot, with the name of the agent that changed them
 * last. An edit counts when an agent made it (directly or through a suggestion the person accepted) and it hasn't
 * been reverted. The dot goes when the person has selected the part since the edit AND the edit is over a day old:
 * selecting a fresh edit to look at it keeps the dot, and an old edit nobody has looked at keeps it too.
 */
export function appliedMarks(activity: readonly AgentActivityInfo[], boardId: string, now: number, seen: SeenAt): Map<string, string> {
  const marks = new Map<string, string>();
  for (const entry of activity) {
    if (!isAgentEntry(entry) || entry.revertedAt !== undefined || entry.boardId !== boardId) continue;
    const at = toMs(entry.at);
    const old = Number.isFinite(at) && now - at > DAY_MS;
    for (const nodeId of entry.nodeIds) {
      const looked = seen[seenKey(boardId, nodeId)];
      const gone = old && looked !== undefined && looked >= at;
      if (gone) marks.delete(nodeId);
      else marks.set(nodeId, whoIs(entry.by)); // later entries are newer: the last one names the part
    }
  }
  return marks;
}

/** Parts that have an agent edit, as seen-keys: the only parts whose "selected" time is worth remembering. */
export function agentPartKeys(activity: readonly AgentActivityInfo[]): Set<string> {
  const keys = new Set<string>();
  for (const entry of activity) if (isAgentEntry(entry) && entry.revertedAt === undefined) for (const id of entry.nodeIds) keys.add(seenKey(entry.boardId, id));
  return keys;
}

const SEEN_VERSION = 1;
const SEEN_MAX = 500;
const SEEN_ID_MAX = 300;
export const seenStorageKey = (projectId: string): string => `atelier.seen.${projectId.slice(0, SEEN_ID_MAX)}`;

/** What was remembered, checked by hand: anything odd is dropped. */
export function parseSeen(raw: unknown): SeenAt {
  const seen = emptySeen();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return seen;
  const record = raw as Record<string, unknown>;
  if (record["version"] !== SEEN_VERSION) return seen;
  const parts = record["parts"];
  if (typeof parts !== "object" || parts === null || Array.isArray(parts)) return seen;
  let count = 0;
  for (const [key, value] of Object.entries(parts)) {
    if (count >= SEEN_MAX) break;
    if (key.length <= 2 * SEEN_ID_MAX + 1 && key.includes("\u0000") && typeof value === "number" && Number.isFinite(value) && value > 0) {
      seen[key] = value;
      count++;
    }
  }
  return seen;
}

const storage = (): Storage | null => {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
};

export function loadSeen(projectId: string): SeenAt {
  try {
    const text = storage()?.getItem(seenStorageKey(projectId));
    return text === null || text === undefined ? emptySeen() : parseSeen(JSON.parse(text) as unknown);
  } catch {
    return emptySeen();
  }
}

/** Saves only the parts that still have an agent edit, newest looks first, at most SEEN_MAX. */
export function saveSeen(projectId: string, seen: SeenAt, keep: ReadonlySet<string>): void {
  const parts: Record<string, number> = {};
  const entries = Object.entries(seen)
    .filter(([key]) => keep.has(key))
    .sort((a, b) => b[1] - a[1])
    .slice(0, SEEN_MAX);
  for (const [key, value] of entries) parts[key] = value;
  try {
    storage()?.setItem(seenStorageKey(projectId), JSON.stringify({ version: SEEN_VERSION, parts }));
  } catch {
    // Nothing to do: the dots just come back after a restart.
  }
}

// ---- The "Applied by an agent" notice ----

/** An agent's direct edit (patch_board), as opposed to the person's own edits and suggestions they accepted. */
export const isDirectAgentEdit = (a: AgentActivityInfo): boolean => a.by.kind === "agent" && a.via === "patch";

/** Ids of the direct agent edits in a state that are not in `known`. */
export function newDirectEdits(activity: readonly AgentActivityInfo[], known: ReadonlySet<string>): AgentActivityInfo[] {
  return activity.filter((a) => isDirectAgentEdit(a) && !known.has(a.id));
}

/** "A", "A and B", "A, B and 2 more": the names as the file has them, once each, in the order they came. */
export function namesOf(entries: readonly AgentActivityInfo[]): string {
  const names = [...new Set(entries.map((e) => whoIs(e.by)))];
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

// ---- History ----

export type DayGroup = { key: string; label: string; items: AgentActivityInfo[] };

const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * The whole activity list, newest first (the file's order, reversed), grouped by the person's local day. A time that
 * can't be read goes in "Date unknown" at the end: nothing invents a date.
 */
export function groupByDay(activity: readonly AgentActivityInfo[], now: number): DayGroup[] {
  const today = new Date(now);
  const yesterday = new Date(now - DAY_MS);
  const groups: DayGroup[] = [];
  const unknown: AgentActivityInfo[] = [];
  const byKey = new Map<string, DayGroup>();
  for (const entry of [...activity].reverse()) {
    const ms = toMs(entry.at);
    if (!Number.isFinite(ms)) {
      unknown.push(entry);
      continue;
    }
    const day = new Date(ms);
    const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
    let group = byKey.get(key);
    if (group === undefined) {
      const label = sameDay(day, today)
        ? "Today"
        : sameDay(day, yesterday)
          ? "Yesterday"
          : day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: day.getFullYear() === today.getFullYear() ? undefined : "numeric" });
      group = { key, label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(entry);
  }
  if (unknown.length > 0) groups.push({ key: "unknown", label: "Date unknown", items: unknown });
  return groups;
}

/** Where an activity line happened, in words: the board's name and the parts' names, or why they can't be named. */
export type Place = {
  boardName: string | null; // null: the board is no longer in the project
  /** Names of parts still on the board (at most `max`), and how many more there were. */
  parts: string[];
  more: number;
  /** The first part that is still there, to go to. */
  goTo: string | null;
  /** Some of the parts changed are gone. */
  someGone: boolean;
  wholeBoard: boolean;
};

const MAX_NAMED = 3;

/** Builds a lookup of node names per board once, so a long history doesn't walk the board for every line. */
export function makePlaceFinder(project: Project, boardTitle: (b: Project["boards"][number]) => string): (entry: AgentActivityInfo) => Place {
  const cache = new Map<string, Map<string, string>>();
  const namesFor = (boardId: string): Map<string, string> | null => {
    const hit = cache.get(boardId);
    if (hit !== undefined) return hit;
    const board = project.boards.find((b) => b.id === boardId);
    if (board === undefined) return null;
    const names = new Map<string, string>();
    for (const { node } of walkNodes(board.root)) if (typeof node.id === "string" && !names.has(node.id)) names.set(node.id, labelFor(node));
    cache.set(boardId, names);
    return names;
  };
  return (entry) => {
    const board = project.boards.find((b) => b.id === entry.boardId);
    const names = namesFor(entry.boardId);
    if (board === undefined || names === null) return { boardName: null, parts: [], more: 0, goTo: null, someGone: entry.nodeIds.length > 0, wholeBoard: false };
    const rootId = board.root.id;
    const wholeBoard = entry.nodeIds.includes(rootId);
    const there = entry.nodeIds.filter((id) => id !== rootId && names.has(id));
    const gone = entry.nodeIds.filter((id) => id !== rootId && !names.has(id));
    return {
      boardName: boardTitle(board),
      parts: there.slice(0, MAX_NAMED).map((id) => names.get(id) ?? id),
      more: Math.max(0, there.length - MAX_NAMED),
      goTo: there[0] ?? null,
      someGone: gone.length > 0,
      wholeBoard,
    };
  };
}

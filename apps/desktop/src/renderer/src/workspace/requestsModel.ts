import { findNode } from "@atelier/schema";
import type { Board, Project } from "@atelier/schema";
import type { AgentActivityInfo, AgentRequestInfo, AgentState, AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { plain } from "../canvas/plain.ts";
import { labelFor } from "../canvas/selection.ts";
import { isDirectAgentEdit } from "./activityView.ts";
import { okState } from "./agentView.ts";

// What the Requests panel shows, worked out from the plain state main reports and the project. Pure: no React, no
// window.atelier. Everything from atelier.agent.json is untrusted text: nothing here makes it into HTML, and every
// name that comes out is cut to a length the panel can hold.

/** The panel lists at most this many requests (the newest) and says how many older ones are not shown. */
export const MAX_REQUESTS = 60;
/** At most this many suggestions are listed under one request. */
export const MAX_SUGGESTIONS = 30;
/** At most this many direct edits by an agent are listed (the newest). */
export const MAX_EDITS = 10;
/** The longest name of a board or part the panel shows. */
export const NAME_MAX = 60;

export type SuggestionState = "waiting" | "accepted" | "dismissed";

export type PanelSuggestion = {
  s: AgentSuggestionInfo;
  /** The part it is about, as the project names it now, or why it can't be named. */
  part: string;
  /** Whether the part is still on the board, so Show can go to it. */
  showable: boolean;
  state: SuggestionState;
  /** Why Accept is off for a waiting one (the board or part is gone). Null when it is not off for that reason. */
  gone: string | null;
};

export type PanelRequest = {
  request: AgentRequestInfo;
  suggestions: PanelSuggestion[];
  /** Suggestions of this request that are not shown (over the limit). */
  more: number;
  /** How many of the request's suggestions were decided (accepted or dismissed) and how many there are. */
  decided: number;
  total: number;
};

export type PanelItem = { kind: "request"; key: string; item: PanelRequest } | { kind: "edit"; key: string; entry: AgentActivityInfo };

export type Thread = {
  items: PanelItem[];
  /** Requests older than the ones listed. */
  older: number;
};

const toMs = (iso: string): number => Date.parse(iso);

/** The name of a part and whether it is still there. */
export function partOfSuggestion(project: Project, boardTitle: (b: Board) => string, s: Pick<AgentSuggestionInfo, "boardId" | "nodeId">): { name: string; showable: boolean; gone: string | null } {
  const board = project.boards.find((b) => b.id === s.boardId);
  if (board === undefined) return { name: "A board that is no longer in the project", showable: false, gone: "That board isn't in the project any more." };
  if (s.nodeId === board.root.id) return { name: `The whole ${plain(boardTitle(board), NAME_MAX)} board`, showable: false, gone: null };
  const found = findNode(board.root, s.nodeId);
  if (found === null) return { name: "A part that is no longer on the board", showable: false, gone: "That part isn't on the board any more." };
  return { name: plain(labelFor(found.node), NAME_MAX), showable: true, gone: null };
}

/**
 * The requests (oldest first, as the file keeps them) each with the suggestions that came from it, and the direct
 * edits of agents between them by time. A time that can't be read never moves an item: the file's order holds.
 */
export function buildThread(args: {
  requests: readonly AgentRequestInfo[];
  state: AgentState | null;
  project: Project;
  boardTitle: (b: Board) => string;
}): Thread {
  const { requests, project, boardTitle } = args;
  const ok = okState(args.state);
  const shown = requests.length > MAX_REQUESTS ? requests.slice(requests.length - MAX_REQUESTS) : requests;
  const bySuggestion = new Map<string, AgentSuggestionInfo[]>();
  for (const s of ok?.suggestions ?? []) {
    if (s.requestId === undefined) continue;
    const list = bySuggestion.get(s.requestId);
    if (list === undefined) bySuggestion.set(s.requestId, [s]);
    else list.push(s);
  }
  const requestItems: PanelItem[] = shown.map((request) => {
    const all = bySuggestion.get(request.id) ?? [];
    const listed = all.slice(0, MAX_SUGGESTIONS).map((s): PanelSuggestion => {
      const where = partOfSuggestion(project, boardTitle, s);
      return { s, part: where.name, showable: where.showable, state: s.status === "pending" ? "waiting" : s.status, gone: s.status === "pending" ? where.gone : null };
    });
    return {
      kind: "request",
      key: `r:${request.id}`,
      item: { request, suggestions: listed, more: all.length - listed.length, decided: all.filter((s) => s.status !== "pending").length, total: all.length },
    };
  });
  const edits = (ok?.activity ?? []).filter(isDirectAgentEdit).slice(-MAX_EDITS);
  // Merge two lists that are each in the file's order: an edit goes before the next request only when both times are known and it is earlier.
  const items: PanelItem[] = [];
  let r = 0;
  let e = 0;
  while (r < requestItems.length || e < edits.length) {
    const next = requestItems[r];
    const edit = edits[e];
    if (edit === undefined && next !== undefined) {
      items.push(next);
      r++;
    } else if (edit !== undefined && (next === undefined || (next.kind === "request" && toMs(edit.at) < toMs(next.item.request.createdAt)))) {
      items.push({ kind: "edit", key: `e:${edit.id}`, entry: edit });
      e++;
    } else if (next !== undefined) {
      items.push(next);
      r++;
    }
  }
  return { items, older: requests.length - shown.length };
}

/** "2 of 5 decided". Null when the request has no suggestions. */
export const decidedLine = (item: Pick<PanelRequest, "decided" | "total">): string | null => (item.total === 0 ? null : `${item.decided} of ${item.total} decided`);

export const suggestionStateWords: Record<SuggestionState, string> = { waiting: "Waiting for you", accepted: "Accepted", dismissed: "Dismissed" };

// ---- Scope ----

export type ScopeChip = { key: "board" | "part"; text: string };

/** The chips of the panel: the board a new request is about, and the part the person has chosen (the one that can be removed). */
export function scopeChips(scope: { kind: "selection" | "board" | "cluster" | "step" | "row"; name: string }, boardName: string, word: (kind: string) => string): ScopeChip[] {
  const board: ScopeChip = { key: "board", text: `Board: ${plain(boardName, NAME_MAX)}` };
  return scope.kind === "board" ? [board] : [board, { key: "part", text: `${word(scope.kind)}: ${plain(scope.name, NAME_MAX)}` }];
}

// ---- Reading the list ----

/** The list is "at the bottom" when less than this much is left to scroll. */
export const BOTTOM_SLACK_PX = 24;

export const isAtBottom = (box: Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">): boolean =>
  box.scrollHeight - box.scrollTop - box.clientHeight <= BOTTOM_SLACK_PX;

// ---- What a screen reader is told ----

/** What the list looked like: a request's state, a suggestion's state, an edit. Compared with the next one to find what is new. */
export type Snapshot = ReadonlyMap<string, string>;

export function snapshotOf(thread: Thread): Snapshot {
  const map = new Map<string, string>();
  for (const it of thread.items) {
    if (it.kind === "edit") {
      map.set(it.key, it.entry.revertedAt !== undefined ? "reverted" : "edit");
      continue;
    }
    const { request } = it.item;
    map.set(it.key, `${request.status}|${request.running === true}|${request.note !== undefined && request.note !== ""}`);
    for (const p of it.item.suggestions) map.set(`s:${p.s.id}`, p.state);
  }
  return map;
}

const brief = (text: string): string => plain(text.replace(/\s+/g, " ").trim(), 60);

/**
 * One short sentence about the newest change since `before`, or "" when nothing changed. `say` is the wording of a
 * request's state (the same words the list shows). Items that were already there at the start say nothing.
 */
export function announce(before: Snapshot | null, thread: Thread, say: (r: AgentRequestInfo) => string): string {
  if (before === null) return "";
  let message = "";
  for (const it of thread.items) {
    if (it.kind === "edit") {
      if (!before.has(it.key)) message = `An agent changed the board: ${brief(it.entry.summary)}`;
      continue;
    }
    const { request } = it.item;
    const was = before.get(it.key);
    const now = `${request.status}|${request.running === true}|${request.note !== undefined && request.note !== ""}`;
    if (was === undefined) message = `New request: ${brief(request.text)}`;
    else if (was !== now) message = `${say(request)}: ${brief(request.text)}`;
    for (const p of it.item.suggestions) if (!before.has(`s:${p.s.id}`)) message = `New suggestion: ${brief(p.s.title)}`;
  }
  return message;
}

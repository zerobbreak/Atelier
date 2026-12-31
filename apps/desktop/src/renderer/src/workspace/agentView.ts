import type { Node, Project } from "@atelier/schema";
import type { AgentRequestInfo, AgentState, AgentSuggestionInfo } from "../../../shared/ipc.ts";
import type { LayerMarks } from "./LayersPanel.tsx";

// What the agent parts of the workspace show, worked out from the plain state main reports. Pure: no React, no
// window.atelier. Everything that comes from atelier.agent.json is untrusted text; nothing here makes it into HTML.

export const isOpen = (r: AgentRequestInfo): boolean => r.status === "queued" || r.status === "working";

/** The state when it is usable, else null (not loaded yet, or the file is broken). */
export const okState = (state: AgentState | null): Extract<AgentState, { status: "ok" }> | null =>
  state !== null && state.status === "ok" ? state : null;

/** Pending suggestions on boards that are still in the project, in the order the file keeps them (oldest first). */
export function pendingSuggestions(state: AgentState | null, project: Project): AgentSuggestionInfo[] {
  const ok = okState(state);
  if (ok === null) return [];
  const boards = new Set(project.boards.map((b) => b.id));
  return ok.suggestions.filter((s) => s.status === "pending" && boards.has(s.boardId));
}

/** Pending suggestions of one board. */
export const onBoard = (list: readonly AgentSuggestionInfo[], boardId: string): AgentSuggestionInfo[] => list.filter((s) => s.boardId === boardId);

/** Pending suggestions that are shown on one part. */
export const onPart = (list: readonly AgentSuggestionInfo[], nodeId: string): AgentSuggestionInfo[] => list.filter((s) => s.nodeId === nodeId);

/**
 * Marks for the layers tree: a ring on every part with a suggestion waiting, and a blue dot on every part an agent
 * changed (`applied`: part id to the name of the agent). A record with no prototype: ids come from a file.
 */
export function layerMarks(list: readonly AgentSuggestionInfo[], applied: ReadonlyMap<string, string> = new Map()): LayerMarks {
  const marks: LayerMarks = Object.create(null) as LayerMarks;
  for (const s of list) marks[s.nodeId] = { ...marks[s.nodeId], pending: true };
  for (const [nodeId, by] of applied) marks[nodeId] = { ...marks[nodeId], applied: true, appliedBy: by };
  return marks;
}

export type PartGroup = { nodeId: string; suggestions: AgentSuggestionInfo[] };

/** Newest first, grouped by the part they are about. Groups are ordered by their newest suggestion. */
export function groupByPart(list: readonly AgentSuggestionInfo[]): PartGroup[] {
  const newestFirst = [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const groups = new Map<string, PartGroup>();
  for (const s of newestFirst) {
    const group = groups.get(s.nodeId);
    if (group) group.suggestions.push(s);
    else groups.set(s.nodeId, { nodeId: s.nodeId, suggestions: [s] });
  }
  return [...groups.values()];
}

/** The requests that stay in the list: open ones, and finished ones that were open while this workspace has been showing. */
export function visibleRequests(requests: readonly AgentRequestInfo[], seenOpen: ReadonlySet<string>, cleared: ReadonlySet<string>): AgentRequestInfo[] {
  return requests.filter((r) => !cleared.has(r.id) && (isOpen(r) || seenOpen.has(r.id)));
}

/** The "how to start it" hint shows until some request has been picked up (by anyone, ever: the file says so). */
export const anyPickedUp = (requests: readonly AgentRequestInfo[]): boolean =>
  requests.some((r) => r.status === "working" || r.status === "done" || r.by !== undefined);

export type HeaderCounts = { requests: number; waiting: number; suggestions: number };

export function headerCounts(state: AgentState | null, project: Project): HeaderCounts {
  const ok = okState(state);
  if (ok === null) return { requests: 0, waiting: 0, suggestions: 0 };
  const open = ok.requests.filter(isOpen);
  return {
    requests: open.length,
    waiting: open.filter((r) => r.status === "queued").length,
    suggestions: pendingSuggestions(state, project).length,
  };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "1 request waiting", "2 requests open", or null when there is nothing to say. */
export function requestsLabel(counts: HeaderCounts): string | null {
  if (counts.requests === 0) return null;
  return counts.waiting === counts.requests ? `${plural(counts.requests, "request", "requests")} waiting` : `${plural(counts.requests, "request", "requests")} open`;
}

/** "1 suggestion", "2 suggestions", or null. */
export const suggestionsLabel = (counts: HeaderCounts): string | null => (counts.suggestions === 0 ? null : plural(counts.suggestions, "suggestion", "suggestions"));

/** The first board (project order) with a suggestion waiting, the focused one first. */
export function boardWithSuggestions(project: Project, list: readonly AgentSuggestionInfo[], focusedId: string): string | null {
  if (list.some((s) => s.boardId === focusedId)) return focusedId;
  return project.boards.find((b) => list.some((s) => s.boardId === b.id))?.id ?? null;
}

/** Up to three starting points for the text field, by what is selected. They only fill the field in. */
export function starterChips(node: Pick<Node, "type"> | null, isArtboard: boolean, boardKind?: string, researchPart?: "cluster" | "note" | "step" | "arrow" | "row" | null, arrow?: string): string[] {
  if (boardKind === "handoff") {
    // A row of the status table is one screen of a Screens board; with nothing chosen the request is about the whole table.
    if (researchPart === "row") return ["Is it ready to build?", "List what is missing", "Suggest clearer names"];
    if (node === null) return ["Find empty screens", "Check screen names", "Look for missing states"];
  }
  if (boardKind === "flow") {
    if (researchPart === "step") return ["Suggest what comes next", "Check this step's screen", "Suggest a clearer name"];
    // A request can point at a part but not at an arrow, so its words say which one.
    if (researchPart === "arrow" && arrow !== undefined) return [`Label the arrow from ${arrow}`, `Check the arrow from ${arrow}`];
    if (node === null) return ["Look over the flows", "Find steps with no way on", "Suggest a missing step"];
    if (isArtboard) return ["Review this flow", "Find dead ends", "Suggest a missing step"];
  }
  if (boardKind === "research") {
    if (researchPart === "cluster") return ["Summarise this cluster", "Find the strongest quote", "Suggest a clearer name"];
    if (researchPart === "note") return ["Tighten this quote", "Check the source", "Suggest a better cluster"];
    if (node === null) return ["Group notes by theme", "Spot repeated points", "Name each cluster"];
  }
  if (boardKind === "components") {
    if (node === null) return ["Check every variant", "Review the states", "Use brand tokens"];
    if (isArtboard) return ["Check the sizes", "Review the states", "Use brand tokens"];
    if (node.type === "frame") return ["Check contrast", "Review the states", "Use brand tokens"];
  }
  if (node === null) return ["Review this board", "Even out spacing", "Check colours"];
  if (isArtboard) return ["Review spacing", "Check contrast", "Use brand tokens"];
  if (node.type === "text") return ["Make it shorter", "Make it friendlier", "Make it clearer"];
  if (node.type === "component") return ["Try a variant", "Make it stand out", "Check brand rules"];
  return ["Tighten spacing", "Align contents", "Use tokens"];
}

/** A short "5 min ago". Anything the clock can't make sense of says nothing wrong: it falls back to the date as written. */
export function timeAgo(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return days === 1 ? "yesterday" : `${days} days ago`;
  return new Date(then).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Text over this many characters is clamped, with a way to read the rest. */
export const CLAMP_AT = 140;

/** The longest request the bar sends (the same as AGENT_REQUEST_TEXT_MAX in shared/ipc.ts, which main enforces). */
export const REQUEST_TEXT_MAX = 2000;

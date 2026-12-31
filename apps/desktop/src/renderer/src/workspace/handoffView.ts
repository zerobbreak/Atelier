import { walkNodes } from "@atelier/schema";
import type { HandoffRow, Node } from "@atelier/schema";
import type { AgentState } from "../../../shared/ipc.ts";
import { okState } from "./agentView.ts";
import type { RecentItem } from "./activityView.ts";

// What the Handoff board's panel needs besides the rules in @atelier/schema (handoff.ts): sizes, the windowed table,
// the words for what is not tracked, copying, and the activity of one screen. Pure, so it is tested without a screen.

/** The panel is 712 wide at every zoom: the width of the artboard it follows. */
export const PANEL_W = 712;
export const CARDS_H = 44;
export const CARDS_GAP = 12;
export const HEAD_H = 40;
export const ROW_H = 44;
/** The table shows this many rows at once; more scroll. Only the rows in view are drawn. */
export const MAX_VISIBLE_ROWS = 6;
export const EMPTY_BODY_H = 72;
export const EXPORT_GAP = 20;
export const EXPORT_H = 168;
/** Between the panel and the board's own artboards. */
export const PANEL_GAP = 64;

/** Height of the table's rows (without the header): fixed by the row count, so the panel's height is known before it is drawn. */
export const tableBodyHeight = (rowCount: number): number => (rowCount <= 0 ? EMPTY_BODY_H : Math.min(rowCount, MAX_VISIBLE_ROWS) * ROW_H);

/** The panel's whole height: the cards, the table (two border lines, header, rows) and the export package. */
export const panelHeight = (rowCount: number): number => CARDS_H + CARDS_GAP + 2 + HEAD_H + tableBodyHeight(rowCount) + EXPORT_GAP + EXPORT_H;

/** Which rows to draw for a scroll position: those in view and a few more on each side. */
export function windowRange(scrollTop: number, viewHeight: number, rowHeight: number, count: number, overscan = 4): { start: number; end: number } {
  if (count <= 0 || !(rowHeight > 0)) return { start: 0, end: 0 };
  const top = Number.isFinite(scrollTop) && scrollTop > 0 ? scrollTop : 0;
  const height = Number.isFinite(viewHeight) && viewHeight > 0 ? viewHeight : rowHeight;
  const start = Math.max(0, Math.floor(top / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((top + height) / rowHeight) + overscan);
  return { start: Math.min(start, count), end: Math.max(Math.min(start, count), end) };
}

/** The scroll position that brings row `index` into view with the least movement (the same when it already is). */
export function keepVisible(scrollTop: number, viewHeight: number, rowHeight: number, index: number): number {
  const rowTop = index * rowHeight;
  if (rowTop < scrollTop) return rowTop;
  if (rowTop + rowHeight > scrollTop + viewHeight) return rowTop + rowHeight - viewHeight;
  return scrollTop;
}

/** The row an arrow key moves to: one step, held at the ends. */
export const stepIndex = (current: number, delta: number, count: number): number => (count <= 0 ? 0 : Math.max(0, Math.min(count - 1, current + delta)));

/** What a column with nothing behind it says, and why. Shown as muted text with this as its tooltip. */
export const NOT_TRACKED = "Not tracked";
export const NOT_TRACKED_WHY = {
  code: "Atelier doesn't record whether this screen has been built in code yet.",
  differences: "Atelier doesn't compare the design with built code yet, so there is no count of differences.",
  verified: "Atelier doesn't record when a screen was last checked against its code.",
} as const;

export const BUILDER_WHY = {
  agent: "Atelier doesn't start or track an agent. Your own Claude Code reads requests from the prompt bar.",
  branch: "Atelier doesn't create or track branches yet.",
  open: "Design to code isn't built yet, so there is nothing to open.",
} as const;

/** The second line of the "empty" card: the first names, then how many more. Plain text, clamped by the caller. */
export function emptyNames(rows: readonly HandoffRow[], limit = 2): string {
  const empty = rows.filter((r) => !r.hasContent);
  if (empty.length === 0) return "Nothing is empty";
  const names = empty.slice(0, limit).map((r) => r.name);
  const more = empty.length - names.length;
  return more > 0 ? `${names.join(", ")} and ${more} more` : names.join(", ");
}

// ---- copying ----

/**
 * Puts text on the clipboard with the page's own clipboard API, from the click that asked for it. True only when the
 * browser said it worked; a refusal (no permission, no clipboard, an error) is false and the caller says what to do.
 */
export async function copyText(text: string, nav: { clipboard?: { writeText?: (t: string) => Promise<void> } } | undefined = typeof navigator === "undefined" ? undefined : navigator): Promise<boolean> {
  try {
    const clipboard = nav?.clipboard;
    if (clipboard === undefined || clipboard === null || typeof clipboard.writeText !== "function") return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export const COPIED = "Copied";
export const COPY_REFUSED = "Atelier couldn't copy it for you. The text is selected in the window: press Ctrl+C.";

// ---- one screen's activity ----

const MAX_SCREEN_NODES = 50_000;

/** The ids of the screen and of every part inside it. */
export function idsInScreen(artboard: Node): Set<string> {
  const ids = new Set<string>();
  for (const { node } of walkNodes(artboard)) {
    if (typeof node.id === "string") ids.add(node.id);
    if (ids.size >= MAX_SCREEN_NODES) break;
  }
  return ids;
}

/**
 * What happened to one screen, newest first: edits that touched the screen or a part inside it, and the suggestions still
 * waiting for either. The same lines as "Recent edits on this element", for the screen as a whole.
 */
export function editsOnScreen(state: AgentState | null, boardId: string, ids: ReadonlySet<string>): RecentItem[] {
  const ok = okState(state);
  if (ok === null) return [];
  const pending: RecentItem[] = ok.suggestions
    .filter((s) => s.status === "pending" && s.boardId === boardId && ids.has(s.nodeId))
    .reverse()
    .map((s) => ({ kind: "pending", id: s.id, by: { kind: "agent", name: s.by }, summary: s.title, at: s.createdAt, suggestion: s }));
  const edits: RecentItem[] = ok.activity
    .filter((a) => a.boardId === boardId && a.nodeIds.some((id) => ids.has(id)))
    .reverse()
    .map((a) => ({ kind: "edit", id: a.id, by: a.by, summary: a.summary, at: a.at, entry: a }));
  return [...pending, ...edits];
}

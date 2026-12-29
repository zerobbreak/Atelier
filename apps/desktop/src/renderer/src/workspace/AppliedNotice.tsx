import type { AgentActivityInfo } from "../../../shared/ipc.ts";
import { CloseIcon } from "../components/icons.tsx";
import { namesOf, revertState, whoIs } from "./activityView.ts";
import { timeAgo } from "./agentView.ts";
import { APPLIED_BLUE, BOARD_GONE } from "./RecentEdits.tsx";

const linkBase = "h-8 shrink-0 rounded-control px-2 text-[13px] font-medium underline";
const link = `${linkBase} cursor-pointer hover:bg-ground`;
const linkOff = `${linkBase} cursor-not-allowed text-ink-muted opacity-60`;

/**
 * "Applied by an agent": said when an agent changed the board directly while it was open. One edit shows who and what,
 * with Show and Revert; several at once become one notice with a count, with Show (the history) and Dismiss. It is a
 * live-region overlay that never takes focus and never moves the canvas. The container stays mounted so a screen
 * reader hears what appears in it. Names and summaries are plain text from the file.
 */
export function AppliedNotice({
  entries,
  now,
  reverting,
  onShow,
  onRevert,
  onHistory,
  onDismiss,
  split,
  hasBoard,
}: {
  entries: readonly AgentActivityInfo[];
  now: number;
  reverting: ReadonlySet<string>;
  /** Selects the part the single edit changed. */
  onShow: (entry: AgentActivityInfo) => void;
  onRevert: (id: string) => void;
  /** Opens the history window (when there are several). */
  onHistory: () => void;
  onDismiss: () => void;
  /** Two panes: each has a 40px header with Swap and Close, which the notice must stay below. */
  split: boolean;
  /** Whether a board is still in the project (an edit on a board that is gone can't be put back). */
  hasBoard: (boardId: string) => boolean;
}) {
  const one = entries.length === 1 ? entries[0]! : null;
  const newest = entries[entries.length - 1];
  const state = one === null ? null : revertState(one);
  const boardGone = one !== null && !hasBoard(one.boardId);
  const revertOff = one !== null && (state?.state !== "ready" || reverting.has(one.id) || boardGone);
  const revertWhy = state?.state === "locked" ? state.reason : boardGone ? BOARD_GONE : "Working on it…";
  return (
    <div
      role="status"
      data-testid="applied-notice"
      // Below the focus-mode hint and the Preview pill (and, in split view, the panes' headers): it never covers a control.
      className={`pointer-events-none absolute right-3 z-20 flex w-[min(360px,calc(100%-24px))] justify-end ${split ? "top-[92px]" : "top-14"}`}
    >
      {newest !== undefined ? (
        <div className="pointer-events-auto relative flex w-full flex-col gap-1 rounded-card border border-line bg-surface p-3 shadow-float">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-muted">
            <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: APPLIED_BLUE }} />
            Applied by an agent
            <button
              type="button"
              aria-label="Dismiss this notice"
              title="Dismiss. The edit stays in History."
              onClick={onDismiss}
              className="ml-auto flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
            >
              <CloseIcon size={14} />
            </button>
          </div>
          {one !== null ? (
            <p className="text-[13px] leading-[18px] break-words">
              <b className="font-semibold break-words">{whoIs(one.by)}</b> {one.summary}
              {timeAgo(one.at, now) !== "" ? <span className="text-ink-muted"> · {timeAgo(one.at, now)}</span> : null}
            </p>
          ) : (
            <p className="text-[13px] leading-[18px] break-words">
              <b className="font-semibold">{entries.length} edits</b> by {namesOf(entries)}, the newest: {newest.summary}
            </p>
          )}
          <div className="-ml-2 flex flex-wrap items-center">
            {one !== null ? (
              <>
                <button type="button" onClick={() => onShow(one)} title="Select the part that was changed" className={link}>
                  Show
                </button>
                <button
                  type="button"
                  aria-disabled={revertOff ? "true" : undefined}
                  title={revertOff ? revertWhy : "Put the part back as it was before this edit"}
                  onClick={() => {
                    if (!revertOff) onRevert(one.id);
                  }}
                  className={revertOff ? linkOff : link}
                >
                  Revert
                </button>
              </>
            ) : (
              <button type="button" onClick={onHistory} title="See every edit, and revert any of them" className={link}>
                Show in History
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

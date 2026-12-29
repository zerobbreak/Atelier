import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "@atelier/schema";
import type { AgentActivityInfo, AgentState } from "../../../shared/ipc.ts";
import { CloseIcon } from "../components/icons.tsx";
import { groupByDay, makePlaceFinder, whoIs } from "./activityView.ts";
import type { Place } from "./activityView.ts";
import { CLAMP_AT, timeAgo } from "./agentView.ts";
import { boardTitle } from "./Pane.tsx";
import { APPLIED_BLUE, BOARD_GONE, RevertControl } from "./RecentEdits.tsx";

const linkBase = "h-8 shrink-0 rounded-control px-2 text-[13px] font-medium underline";
const link = `${linkBase} cursor-pointer hover:bg-ground`;
const linkOff = `${linkBase} cursor-not-allowed text-ink-muted opacity-60`;

/** "In Home: Title, Button and 2 more", or why the place can't be named. Only names the project has. */
function placeText(place: Place): string {
  if (place.boardName === null) return "A board that is no longer in the project";
  const names = place.parts.join(", ");
  const parts = place.parts.length > 0 ? `${names}${place.more > 0 ? ` and ${place.more} more` : ""}` : place.wholeBoard ? "The whole board" : "";
  const gone = place.someGone ? (parts === "" ? "A part that is no longer on the board" : " (and parts that are gone)") : "";
  return [place.boardName, parts === "" ? gone : `${parts}${gone}`].filter((x) => x !== "").join(" · ");
}

function Summary({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > CLAMP_AT;
  return (
    <>
      <span className={`break-words ${long && !open ? "line-clamp-2" : ""}`}>{text}</span>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="ml-1 cursor-pointer text-[12px] font-medium underline decoration-line-strong underline-offset-2"
        >
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </>
  );
}

/**
 * The whole project's activity in a window: who changed what, on which board and part, when, grouped by day, newest
 * first. Revert works on any line that still can; Go to takes you to the part (opening its board). A refused revert is
 * said inside the window, because a modal window hides the page's own message. Everything from the file is plain text.
 */
export function HistoryWindow({
  state,
  project,
  now,
  reverting,
  problem,
  onDismissProblem,
  onRevert,
  onGoTo,
  onClose,
}: {
  state: AgentState | null;
  project: Project;
  now: number;
  reverting: ReadonlySet<string>;
  /** The plain reason the last revert or save was refused, if there is one. */
  problem: string | null;
  onDismissProblem: () => void;
  /** Resolves when the revert has been tried (whatever came of it). */
  onRevert: (id: string) => Promise<unknown>;
  /** Goes to a part (or just the board when `nodeId` is null). */
  onGoTo: (entry: AgentActivityInfo, nodeId: string | null) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    closeButton.current?.focus();
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  const close = () => {
    // Close first: while the window is modal the page behind it can't take the focus back.
    if (dialog.current?.open) dialog.current.close();
    onClose();
    if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
  };

  const ok = state !== null && state.status === "ok" ? state : null;
  const activity = ok?.activity ?? [];
  const groups = useMemo(() => groupByDay(activity, now), [activity, now]);
  const placeOf = useMemo(() => makePlaceFinder(project, boardTitle), [project]);

  return (
    <dialog
      ref={dialog}
      aria-label="History"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-0 mx-auto mt-[8vh] w-[640px] max-w-[calc(100vw-32px)] rounded-card border border-line bg-surface p-0 text-ink shadow-menu backdrop:bg-ink/25"
    >
      <div className="flex max-h-[80vh] flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
          <h2 className="text-[16px] font-semibold">History</h2>
          <span className="min-w-0 flex-1 truncate text-[12px] text-ink-muted">Every edit in this project, newest first</span>
          <button
            ref={closeButton}
            type="button"
            aria-label="Close History"
            onClick={close}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
          >
            <CloseIcon size={14} />
          </button>
        </div>
        {problem !== null ? (
          <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-[#E9C4BF] bg-[#FBEDEB] px-5 py-2 text-[13px]">
            <span className="min-w-0 flex-1 break-words">{problem}</span>
            <button
              type="button"
              onClick={onDismissProblem}
              className="h-7 shrink-0 cursor-pointer rounded-control border border-line bg-surface px-2.5 text-[12px] font-medium hover:bg-ground"
            >
              Dismiss
            </button>
          </div>
        ) : null}
        <div className="atelier-thin-scrollbar relative min-h-0 flex-1 overflow-y-auto px-5 py-3">
          {state === null ? (
            <p className="py-6 text-[13px] text-ink-muted">The history hasn't loaded yet.</p>
          ) : ok === null ? (
            <p className="py-6 text-[13px] text-ink-muted">The notes file can't be used right now, so there is no history to show. Starting a new file in the bar at the bottom of the board brings it back.</p>
          ) : groups.length === 0 ? (
            <p className="py-6 text-[13px] text-ink-muted">Nothing has been edited yet. Your edits and the edits of agents will be listed here.</p>
          ) : (
            groups.map((group) => (
              <section key={group.key} aria-label={group.label} className="pb-3">
                <h3 className="sticky top-0 z-[1] bg-surface py-1 text-[12px] font-semibold text-ink-muted">{group.label}</h3>
                <ul className="flex flex-col divide-y divide-line">
                  {group.items.map((entry) => {
                    const place = placeOf(entry);
                    const node = place.goTo;
                    const canGoToBoard = node === null && place.boardName !== null;
                    const goReason = place.boardName === null ? "That board isn't in the project any more" : undefined;
                    const when = timeAgo(entry.at, now);
                    return (
                      <li
                        key={entry.id}
                        className="flex items-start gap-2 py-2 text-[13px] leading-[18px]"
                      >
                        <i aria-hidden="true" className="mt-[5px] size-2 shrink-0 rounded-full" style={{ background: entry.by.kind === "person" ? "var(--color-ink)" : APPLIED_BLUE }} />
                        <div className="min-w-0 flex-1">
                          <p className="break-words">
                            <b className="font-semibold">{whoIs(entry.by)}</b> <Summary text={entry.summary} />
                          </p>
                          <p className="text-[12px] leading-4 break-words text-ink-muted">
                            {placeText(place)}
                            {when !== "" ? ` · ${when}` : ""}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-disabled={goReason !== undefined ? "true" : undefined}
                          title={goReason ?? (node !== null ? "Select this part on its board" : "Open this board")}
                          onClick={() => {
                            if (goReason === undefined && (node !== null || canGoToBoard)) onGoTo(entry, node);
                          }}
                          className={goReason !== undefined ? linkOff : link}
                        >
                          {node !== null ? "Go to part" : "Go to board"}
                        </button>
                        <RevertControl entry={entry} summary={entry.summary} busy={reverting.has(entry.id)} lockedReason={place.boardName === null ? BOARD_GONE : undefined} onRevert={(id) => void onRevert(id)} />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </dialog>
  );
}

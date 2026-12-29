import { useEffect, useRef, useState } from "react";
import { CLAMP_AT, timeAgo } from "./agentView.ts";
import { RECENT_SHOWN, revertState, whoIs } from "./activityView.ts";
import type { RecentItem } from "./activityView.ts";
import { SUGGESTION_PURPLE } from "./SuggestionCard.tsx";

/** The blue of "an agent changed this" (layers, legend and here). The person's own edits get the ink dot. */
export const APPLIED_BLUE = "#3E6FB0";

export const BOARD_GONE = "That board isn't in the project any more, so this can't be put back.";

/** The dot's colour: the person, an agent's edit, or a suggestion still waiting. */
export const dotFor = (item: Pick<RecentItem, "kind" | "by">): string =>
  item.kind === "pending" ? SUGGESTION_PURPLE : item.by.kind === "person" ? "var(--color-ink)" : APPLIED_BLUE;

/** The Revert control of one activity line, or what stands in its place. Shared by the inspector, History and the notice. */
export function RevertControl({
  entry,
  summary,
  busy,
  lockedReason,
  onRevert,
}: {
  entry: Extract<RecentItem, { kind: "edit" }>["entry"];
  summary: string;
  busy: boolean;
  /** A reason it can't be done that the caller knows (the board is gone). */
  lockedReason?: string | undefined;
  onRevert: (id: string) => void;
}) {
  const state = revertState(entry);
  // The button turns into the word "Reverted": when it was pressed, the keyboard stays on the line.
  const pressed = useRef(false);
  const done = useRef<HTMLSpanElement>(null);
  const reverted = state.state === "reverted";
  useEffect(() => {
    if (reverted && pressed.current) {
      pressed.current = false;
      // Only when the keyboard was really lost with the button: it never takes focus from somewhere else.
      if (document.activeElement === null || document.activeElement === document.body) done.current?.focus();
    }
  }, [reverted]);
  if (state.state === "reverted") {
    return (
      <span ref={done} tabIndex={-1} className="shrink-0 px-2 text-[12px] text-ink-muted outline-none">
        Reverted
      </span>
    );
  }
  const locked = state.state === "locked";
  const off = locked || busy || lockedReason !== undefined;
  const reason = locked ? state.reason : (lockedReason ?? (busy ? "Working on it…" : "Put this part back as it was before this edit"));
  return (
    <button
      type="button"
      aria-label={`Revert: ${summary.length > 60 ? `${summary.slice(0, 60)}…` : summary}`}
      aria-disabled={off ? "true" : undefined}
      title={reason}
      onClick={() => {
        if (off) return;
        pressed.current = true;
        onRevert(entry.id);
      }}
      className={`h-8 shrink-0 rounded-control px-2 text-[13px] font-medium underline ${off ? "cursor-not-allowed text-ink-muted opacity-60" : "cursor-pointer text-ink hover:bg-ground"}`}
    >
      Revert
    </button>
  );
}

/** A summary as plain text, clamped when long, with a way to read all of it. */
function Said({ text }: { text: string }) {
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
 * "Recent edits on this element": the newest five edits of the selected part (who, what, when, and Revert) and the
 * suggestions waiting for it, with a "Pending" chip. Names and summaries are exactly what the file holds, as plain text.
 */
export function RecentEdits({
  items,
  now,
  reverting,
  onRevert,
}: {
  items: readonly RecentItem[];
  now: number;
  /** Activity lines being reverted right now. */
  reverting: ReadonlySet<string>;
  onRevert: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, RECENT_SHOWN);
  return (
    <div className="pb-2">
      <ul className="flex flex-col">
        {shown.map((item) => {
          const when = timeAgo(item.at, now);
          return (
            <li key={item.id} className="flex min-h-10 items-center gap-2 py-1 text-[12px] leading-4" data-kind={item.kind}>
              <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: dotFor(item) }} />
              <span className="min-w-0 flex-1 break-words">
                <b className="font-semibold break-words">{whoIs(item.by)}</b> <Said text={item.summary} />
                {when !== "" ? <span className="text-ink-muted"> · {when}</span> : null}
              </span>
              {item.kind === "pending" ? (
                <span
                  className="shrink-0 rounded-[10px] border border-warn-border bg-warn-bg px-2 py-px text-[12px] font-semibold whitespace-nowrap"
                  title="Waiting for you in the Suggested tab"
                >
                  Pending
                </span>
              ) : (
                <RevertControl entry={item.entry} summary={item.summary} busy={reverting.has(item.id)} onRevert={onRevert} />
              )}
            </li>
          );
        })}
      </ul>
      {items.length > RECENT_SHOWN ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="mt-1 h-8 cursor-pointer rounded-control px-1 text-[12px] font-medium underline decoration-line-strong underline-offset-2 hover:bg-ground"
        >
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      ) : null}
    </div>
  );
}

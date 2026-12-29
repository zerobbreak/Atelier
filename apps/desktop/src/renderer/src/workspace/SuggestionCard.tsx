import { useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { ChevronLeftIcon, ChevronRightIcon } from "../components/icons.tsx";
import { CLAMP_AT } from "./agentView.ts";

export const SUGGESTION_PURPLE = "#8A5A9E";

/** The words every control of a suggestion uses, so the card and the Suggested tab say the same things. */
export const suggestionWords = {
  accept: "Accept",
  dismiss: "Dismiss",
  compare: "Compare",
  stale: (reason: string) => `This no longer fits the board: ${reason}`,
} as const;

const button = "flex h-8 shrink-0 items-center gap-1.5 rounded-control px-3 text-[13px] whitespace-nowrap";

/** What accepting would do, as the plain lines main made. Closed until asked for, so the card stays small. */
export function ChangeList({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <details className="text-[12px] leading-4 text-ink-muted">
      <summary className="cursor-pointer select-none">What would change ({lines.length})</summary>
      <ul className="mt-1 list-disc pl-4">
        {lines.map((line, i) => (
          <li key={i} className="break-words">
            {line}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Title and reason as plain text. Long ones are clamped to a few lines, with a button to read the rest. */
export function ClampedText({ title, reason }: { title: string; reason: string }) {
  const [open, setOpen] = useState(false);
  const long = title.length + reason.length > CLAMP_AT;
  const clamp = long && !open ? "line-clamp-3" : "";
  return (
    <>
      <div className={`text-[13px] leading-[18px] font-medium break-words ${clamp}`}>{title}</div>
      {reason !== "" ? <div className={`text-[12px] leading-4 break-words text-ink-muted ${clamp}`}>{reason}</div> : null}
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="-mt-0.5 w-fit cursor-pointer text-[12px] font-medium text-ink underline decoration-line-strong underline-offset-2"
        >
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </>
  );
}

/**
 * The card for the suggestions on the selected part. Enter accepts and Escape dismisses only while the card itself
 * has the keyboard (Enter on one of its buttons does what that button says), and a held key counts once. While a
 * comparison is showing, Escape ends it first. It is never focused for the person: Tab reaches it.
 */
export function SuggestionCard({
  suggestions,
  index,
  onIndex,
  comparingId,
  deciding,
  onCompare,
  onAccept,
  onDismiss,
}: {
  /** The suggestions waiting on this part, in the order the file keeps them. */
  suggestions: readonly AgentSuggestionInfo[];
  index: number;
  onIndex: (index: number) => void;
  /** The suggestion being compared right now, if any. */
  comparingId: string | null;
  /** Suggestions that are being accepted or dismissed right now. */
  deciding: ReadonlySet<string>;
  onCompare: (suggestion: AgentSuggestionInfo) => void;
  onAccept: (suggestion: AgentSuggestionInfo) => void;
  onDismiss: (suggestion: AgentSuggestionInfo) => void;
}) {
  const at = Math.min(Math.max(index, 0), suggestions.length - 1);
  const s = suggestions[at];
  if (s === undefined) return null;
  const several = suggestions.length > 1;
  const stale = s.stale !== null;
  const comparing = comparingId === s.id;
  const busy = deciding.has(s.id);
  const acceptOff = stale || busy;

  const accept = () => {
    if (!acceptOff) onAccept(s);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (event.repeat) return;
      if (comparing) onCompare(s);
      else if (!busy) onDismiss(s);
    } else if (event.key === "Enter" && event.target === event.currentTarget) {
      event.preventDefault();
      if (!event.repeat) accept();
    }
  };

  return (
    <div
      role="group"
      aria-label="Agent suggestion"
      tabIndex={0}
      data-testid="suggestion-card"
      onKeyDown={onKeyDown}
      className="flex w-full flex-col gap-1.5 rounded-card border border-line bg-surface p-3 shadow-float"
    >
      <div className="flex items-center gap-1.5 text-[12px]">
        <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: SUGGESTION_PURPLE }} />
        <b className="min-w-0 truncate font-semibold" title={s.by}>
          {s.by}
        </b>
        {several ? (
          <span className="ml-auto flex shrink-0 items-center text-ink-muted">
            <button
              type="button"
              aria-label="Previous suggestion"
              disabled={at === 0}
              onClick={() => onIndex(at - 1)}
              className="flex size-8 cursor-pointer items-center justify-center rounded-control text-ink hover:bg-ground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeftIcon />
            </button>
            <span aria-live="polite">
              {at + 1} of {suggestions.length}
            </span>
            <button
              type="button"
              aria-label="Next suggestion"
              disabled={at === suggestions.length - 1}
              onClick={() => onIndex(at + 1)}
              className="flex size-8 cursor-pointer items-center justify-center rounded-control text-ink hover:bg-ground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRightIcon />
            </button>
          </span>
        ) : null}
      </div>
      <ClampedText key={s.id} title={s.title} reason={s.reason} />
      <ChangeList lines={s.changes} />
      {stale ? (
        <p role="note" className="rounded-md border border-warn-border bg-warn-bg px-2 py-1 text-[12px] leading-4 break-words">
          {suggestionWords.stale(s.stale ?? "")}
        </p>
      ) : null}
      <div className="mt-1 flex gap-2">
        <button
          type="button"
          aria-keyshortcuts="Enter"
          aria-disabled={acceptOff ? "true" : undefined}
          title={stale ? suggestionWords.stale(s.stale ?? "") : busy ? "Working on it…" : "Apply this change to the board"}
          onClick={accept}
          className={`${button} border border-transparent bg-accent font-semibold text-white ${acceptOff ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:brightness-95"}`}
        >
          {suggestionWords.accept}
          <kbd aria-hidden="true" className="font-sans text-[12px] opacity-85">
            ↵
          </kbd>
        </button>
        <button
          type="button"
          aria-keyshortcuts="Escape"
          aria-disabled={busy ? "true" : undefined}
          title="Drop this suggestion. The board stays as it is."
          onClick={() => {
            if (!busy) onDismiss(s);
          }}
          className={`${button} border border-line bg-surface font-medium ${busy ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-ground"}`}
        >
          {suggestionWords.dismiss}
          <kbd className="font-sans text-[12px] text-ink-muted">Esc</kbd>
        </button>
        <button
          type="button"
          aria-pressed={comparing}
          title="Show the board with this change, without saving it"
          onClick={() => onCompare(s)}
          className={`${button} cursor-pointer px-2 font-medium hover:bg-ground ${comparing ? "bg-ground" : ""}`}
        >
          {suggestionWords.compare}
        </button>
      </div>
    </div>
  );
}

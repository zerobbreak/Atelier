import { useEffect, useRef, useState } from "react";
import type { AgentRequestInfo } from "../../../shared/ipc.ts";
import { ChevronDownSmallIcon, CloseIcon } from "../components/icons.tsx";
import { CLAMP_AT, isOpen, timeAgo } from "./agentView.ts";

/** Under this pane height the open list would cover most of the canvas, so it starts folded to its one-line header. */
export const SHORT_PANE_PX = 620;

/** What each state of a request says. Only what the file knows: the app can't see whether Claude Code is running. */
export function requestStatus(r: AgentRequestInfo): string {
  switch (r.status) {
    case "queued":
      return "Waiting for Claude Code";
    case "working":
      return r.by ? `Being worked on by ${r.by}` : "Being worked on";
    case "done":
      return r.by ? `Done by ${r.by}` : "Done";
    case "cancelled":
      return "Cancelled";
  }
}

/** Where to find the command. Its name has the connection's name in it, so it is described, not spelled out. */
export const HOW_TO_START = "In Claude Code, type / and pick the entry ending in handle_requests.";

function RequestRow({ request, now, onCancel, onClear }: { request: AgentRequestInfo; now: number; onCancel: (id: string) => void; onClear: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const long = request.text.length > CLAMP_AT || request.text.includes("\n");
  const when = timeAgo(request.updatedAt, now);
  const active = isOpen(request);
  return (
    <li className="rounded-lg border border-line bg-surface px-3 py-2 text-[12px] leading-4 shadow-[0_1px_3px_rgb(29_28_25/0.08)]" data-status={request.status}>
      <div className="flex items-start gap-2">
        <p className={`min-w-0 flex-1 text-[13px] leading-[18px] break-words whitespace-pre-wrap ${long && !open ? "line-clamp-2" : ""}`}>{request.text}</p>
        {active ? (
          <button
            type="button"
            onClick={() => onCancel(request.id)}
            title="Take this request back. Nothing has changed on the board."
            className="h-7 shrink-0 cursor-pointer rounded-control border border-line px-2 text-[12px] font-medium hover:bg-ground"
          >
            Cancel
          </button>
        ) : (
          <button
            type="button"
            aria-label="Clear this request from the list"
            title="Clear from this list. It stays in the project's notes file."
            onClick={() => onClear(request.id)}
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
          >
            <CloseIcon size={14} />
          </button>
        )}
      </div>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="mt-0.5 w-fit cursor-pointer text-[12px] font-medium underline decoration-line-strong underline-offset-2"
        >
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
      <p className="mt-1 text-ink-muted">
        {requestStatus(request)}
        {request.selection ? ` · On ${request.selection.name}` : ""}
        {when !== "" ? ` · ${when}` : ""}
      </p>
      {request.note ? <p className="mt-1 break-words whitespace-pre-wrap">{request.note}</p> : null}
    </li>
  );
}

/**
 * The small list of this session's requests above the prompt bar: waiting, being worked on, done with the agent's
 * note, or cancelled. Finished ones can be cleared from view (they stay in the file). Until a first request has been
 * picked up it also says how to start the command in Claude Code.
 */
export function RequestList({
  requests,
  now,
  showHint,
  onCancel,
  onClear,
  focusToken,
  paneHeight = 0,
}: {
  requests: readonly AgentRequestInfo[];
  now: number;
  /** No request has ever been picked up: say how to start. */
  showHint: boolean;
  onCancel: (id: string) => void;
  /** Clears one finished request, or every finished one. */
  onClear: (id?: string) => void;
  /** Changes when something asks to see the list (the header's request count): it opens and takes focus. */
  focusToken: number;
  /** The pane's height in px, 0 when not known. In a short pane the list starts folded to its header. */
  paneHeight?: number;
}) {
  // What the person chose wins; until then the list is folded in a short pane (the pane may be measured after this
  // mounts, and no request may exist yet, so it can't be decided once at the start).
  const [choice, setChoice] = useState<boolean | null>(null);
  const collapsed = choice ?? (paneHeight > 0 && paneHeight < SHORT_PANE_PX);
  const head = useRef<HTMLButtonElement>(null);
  const seen = useRef(focusToken);
  useEffect(() => {
    if (seen.current === focusToken) return;
    seen.current = focusToken;
    setChoice(false);
    head.current?.focus();
  }, [focusToken]);

  if (requests.length === 0) return null;
  const finished = requests.filter((r) => !isOpen(r)).length;
  return (
    <section aria-label="Requests" className="relative w-full rounded-card border border-line bg-ground p-2 shadow-float" data-testid="request-list">
      <div className="flex items-center gap-1 px-1 pb-1">
        <button
          ref={head}
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setChoice(!collapsed)}
          className="flex h-6 cursor-pointer items-center gap-1 rounded-control text-[12px] font-semibold hover:bg-surface"
        >
          <ChevronDownSmallIcon className={collapsed ? "-rotate-90" : ""} />
          Requests ({requests.length})
        </button>
        {finished > 0 ? (
          <button
            type="button"
            onClick={() => onClear()}
            className="ml-auto h-6 cursor-pointer rounded-control px-2 text-[12px] font-medium text-ink-muted hover:bg-surface hover:text-ink"
          >
            Clear finished
          </button>
        ) : null}
      </div>
      {collapsed ? null : (
        <>
          <ul aria-live="polite" className="atelier-thin-scrollbar relative flex max-h-[184px] flex-col gap-1.5 overflow-y-auto">
            {requests.map((r) => (
              <RequestRow key={r.id} request={r} now={now} onCancel={onCancel} onClear={onClear} />
            ))}
          </ul>
          {showHint ? (
            <div className="px-1 pt-2 text-[12px] leading-4 text-ink-muted">
              <p>{HOW_TO_START}</p>
              <details className="mt-1">
                <summary className="w-fit cursor-pointer font-medium text-ink select-none">How this works</summary>
                <ol className="mt-1 list-decimal pl-4">
                  <li>Your request waits in a notes file inside the project folder.</li>
                  <li>In Claude Code, run the command that ends in handle_requests. Atelier can't start it for you.</li>
                  <li>Claude Code leaves suggestions here and in the Suggested tab. Nothing changes until you accept.</li>
                </ol>
              </details>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

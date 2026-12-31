import { useEffect, useRef, useState } from "react";
import type { AgentRequestInfo } from "../../../shared/ipc.ts";
import { modelInfo, type ModelId } from "../../../shared/models.ts";
import { ChevronDownSmallIcon, CloseIcon } from "../components/icons.tsx";
import { CLAMP_AT, isOpen, timeAgo } from "./agentView.ts";
import { elapsed } from "./runView.ts";
import type { RunInfo } from "./useFollowRun.ts";

/** Under this pane height the open list would cover most of the canvas, so it starts folded to its one-line header. */
export const SHORT_PANE_PX = 620;

/**
 * What each state of a request says. When Atelier runs the request itself (`running`, or a model on the request) it
 * says so; otherwise it is only what the file knows, because a Claude Code the person started themselves can't be seen.
 */
export function requestStatus(r: AgentRequestInfo): string {
  const label = r.model !== undefined ? modelInfo(r.model).label : null;
  switch (r.status) {
    case "queued":
      if (r.running) return label !== null ? `Starting with ${label}…` : "Starting…";
      return label !== null ? `Not running. Ready to run with ${label}` : "Waiting for Claude Code";
    case "working":
      if (r.running) return label !== null ? `Working with ${label}` : "Working";
      return r.by ? `Being worked on by ${r.by}` : "Being worked on";
    case "done":
      return r.by ? `Done by ${r.by}` : "Done";
    case "cancelled":
      return "Cancelled";
  }
}

/** Where to find the command. Its name has the connection's name in it, so it is described, not spelled out. */
export const HOW_TO_START = "In Claude Code, type / and pick the entry ending in handle_requests.";

/** What to do with a request that waits: press Run, or start it in your own Claude Code. The list and the Requests panel say it the same way. */
export function RequestHint({ className = "px-1 pt-2" }: { className?: string }) {
  return (
    <div className={`${className} text-[12px] leading-4 text-ink-muted`}>
      <p>Atelier runs a request in your Claude Code with the model you pick. Press Run on a waiting one. Prefer your own session? {HOW_TO_START}</p>
      <details className="mt-1">
        <summary className="w-fit cursor-pointer font-medium text-ink select-none">How this works</summary>
        <ol className="mt-1 list-decimal pl-4">
          <li>Your request waits in a notes file inside the project folder, and Atelier starts your Claude Code on it with the model chosen next to Send.</li>
          <li>Claude Code only reads the design and leaves suggestions here and in the Suggested tab. It can't edit the board. Nothing changes until you accept.</li>
          <li>Heavier models use your Claude limit faster. To use your own session instead, run the command that ends in handle_requests.</li>
        </ol>
      </details>
    </div>
  );
}

/** The words of the Run and Retry button and of Cancel, for the list and the panel. */
export const runWords = {
  label: (r: Pick<AgentRequestInfo, "note">, model: ModelId): string => `${r.note ? "Retry" : "Run"} · ${modelInfo(model).label}`,
  title: (model: ModelId): string => `Run this request with ${modelInfo(model).label}. ${modelInfo(model).hint}`,
  cancelTitle: "Take this request back. Nothing has changed on the board.",
} as const;

/** Only a request nobody is working on can be started here. One that is being worked on, by Atelier or by someone's own Claude Code, is left alone. */
export const canRunRequest = (r: AgentRequestInfo): boolean => r.status === "queued" && !r.running;

/** Re-renders once a second while `on`, so a running clock keeps counting between the state updates main sends. */
export function useSecond(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

function RequestRow({
  request,
  now,
  onCancel,
  onClear,
  runModel,
  onRun,
  info,
}: {
  request: AgentRequestInfo;
  now: number;
  onCancel: (id: string) => void;
  onClear: (id: string) => void;
  runModel: ModelId;
  onRun: (id: string) => void;
  /** What Claude is doing for this request now, when Atelier is running it. */
  info: RunInfo | null;
}) {
  const [open, setOpen] = useState(false);
  const clock = useSecond(info !== null);
  const long = request.text.length > CLAMP_AT || request.text.includes("\n");
  const when = timeAgo(request.updatedAt, now);
  const active = isOpen(request);
  // Only a request nobody is working on can be started here. One that is being worked on, by Atelier or by someone's
  // own Claude Code, is left alone.
  const canRun = request.status === "queued" && !request.running;
  return (
    <li className="rounded-lg border border-line bg-surface px-3 py-2 text-[12px] leading-4 shadow-[0_1px_3px_rgb(29_28_25/0.08)]" data-status={request.status}>
      <div className="flex items-start gap-2">
        <p className={`min-w-0 flex-1 text-[13px] leading-[18px] break-words whitespace-pre-wrap ${long && !open ? "line-clamp-2" : ""}`}>{request.text}</p>
        {canRun ? (
          <button
            type="button"
            onClick={() => onRun(request.id)}
            title={runWords.title(runModel)}
            className="h-7 shrink-0 cursor-pointer rounded-control border border-line-strong bg-surface px-2 text-[12px] font-medium hover:bg-ground"
          >
            {runWords.label(request, runModel)}
          </button>
        ) : null}
        {active ? (
          <button
            type="button"
            onClick={() => onCancel(request.id)}
            title={runWords.cancelTitle}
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
      {info !== null ? (
        <p className="mt-1 flex items-center gap-2 text-ink" aria-live="off" data-testid="run-step">
          <i aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-accent" />
          <span className="min-w-0 flex-1 truncate">
            {info.text}
            {elapsed(info.startedAt, clock) !== "" ? <span className="text-ink-muted"> · {elapsed(info.startedAt, clock)}</span> : null}
          </span>
          {info.show !== null ? (
            <button type="button" onClick={info.show} className="h-6 shrink-0 cursor-pointer rounded-control px-2 text-[12px] font-medium underline decoration-line-strong underline-offset-2 hover:bg-ground">
              Show
            </button>
          ) : null}
        </p>
      ) : null}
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
  runModel,
  onRun,
  runInfo,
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
  /** The model the bar has picked: what Run and Retry use. */
  runModel: ModelId;
  /** Runs a request that is waiting, with `runModel`. */
  onRun: (id: string) => void;
  /** What Claude is doing for a request Atelier is running. */
  runInfo?: (r: AgentRequestInfo) => RunInfo | null;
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

  const live = useSecond(requests.some((r) => r.running === true && r.progress !== undefined));
  if (requests.length === 0) return null;
  const finished = requests.filter((r) => !isOpen(r)).length;
  // While the list is folded the header still says what Claude is doing, so a run is never out of sight.
  const watching = collapsed ? requests.map((r) => runInfo?.(r) ?? null).find((i) => i !== null) ?? null : null;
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
          {watching !== null ? (
            <span className="ml-1 min-w-0 truncate font-normal text-ink-muted" aria-live="off" data-testid="run-step-folded">
              · {watching.text}
              {elapsed(watching.startedAt, live) !== "" ? ` · ${elapsed(watching.startedAt, live)}` : ""}
            </span>
          ) : null}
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
              <RequestRow key={r.id} request={r} now={now} onCancel={onCancel} onClear={onClear} runModel={runModel} onRun={onRun} info={runInfo?.(r) ?? null} />
            ))}
          </ul>
          {showHint && !requests.some((r) => r.running) ? <RequestHint /> : null}
        </>
      )}
    </section>
  );
}

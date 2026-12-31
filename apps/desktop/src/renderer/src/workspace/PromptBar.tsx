import { useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { AgentRequestInfo } from "../../../shared/ipc.ts";
import type { ModelId } from "../../../shared/models.ts";
import { CloseIcon, SendIcon, SparkleIcon, WarnIcon } from "../components/icons.tsx";
import { REQUEST_TEXT_MAX } from "./agentView.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { useModelChoice } from "./modelPref.ts";
import { useNarrow } from "./useNarrow.ts";
import { focusAtEnd, useSendDraft } from "./useSendDraft.ts";
import type { RunInfo } from "./useFollowRun.ts";
import { RequestList } from "./RequestList.tsx";

/** Below this pane height the starter chips go first: the bar must never cover the canvas's controls. */
export const CHIPS_MIN_PANE_HEIGHT = 520;

export type PromptScope = { kind: "selection"; name: string } | { kind: "board"; name: string } | { kind: "cluster"; name: string } | { kind: "step"; name: string } | { kind: "row"; name: string };

export const scopeWord = (scope: PromptScope): string => (scope.kind === "selection" ? "Selection" : scope.kind === "cluster" ? "Cluster" : scope.kind === "step" ? "Step" : scope.kind === "row" ? "Row" : "Board");

/** What the button that takes the selection out of a request's scope says. The bar and the Requests panel use the same words. */
export const removeScopeWords = (scope: PromptScope): { label: string; title: string } => ({
  label: scope.kind === "row" ? "Remove the row from this request" : "Remove the selection from this request",
  title: "Ask about the whole board instead",
});

const NOTE = "Agents suggest. You decide what is applied.";
const openPanelIcon = (
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="14" height="12" rx="2" />
    <path d="M12 4 V16" />
  </svg>
);
const chip =
  "h-8 max-w-[200px] shrink-0 cursor-pointer truncate rounded-full border border-line bg-surface px-3 text-[12px] font-medium shadow-[0_1px_3px_rgb(29_28_25/0.08)] hover:bg-ground";

/**
 * The bar at the bottom of the focused pane (64px high, up to 680 wide): sparkle, what the request is about, the
 * text, the model to run it with, send. The model is remembered on this computer and starts as Sonnet: Opus uses the
 * person's Claude limit fastest, so it is a choice and never the default. Above it, starter chips (they only fill the text in) and the list of requests. Enter sends and never
 * accepts a suggestion; Escape gives the keyboard back to the canvas. A send that fails keeps the text and says why.
 * The text and the scope live in the workspace, so they survive moving to the other pane.
 */
export function PromptBar({
  scope,
  onRemoveScope,
  draft,
  onDraft,
  chips,
  paneHeight,
  onSend,
  onRun,
  onLeave,
  focusToken,
  requests,
  now,
  showHint,
  onCancel,
  onClear,
  listToken,
  runInfo,
  onOpenPanel,
  focusOnMount = false,
}: {
  scope: PromptScope;
  /** Takes the selection out of the request's scope (the request is then about the whole board). Null when there is none to remove. */
  onRemoveScope: (() => void) | null;
  draft: string;
  onDraft: (text: string) => void;
  chips: string[];
  /** The pane's height in px; 0 when it isn't known (then the chips stay). */
  paneHeight: number;
  /** Sends a request to run with this model. Resolves to null when it was sent, else to why not. */
  onSend: (text: string, model: ModelId) => Promise<string | null>;
  /** Runs (or retries) a request that is waiting, with this model. */
  onRun: (id: string, model: ModelId) => void;
  /** Escape: the keyboard goes back to the canvas. */
  onLeave: () => void;
  /** Changes when something asks for the field (a sparkle, Shift+A): it takes focus. */
  focusToken: number;
  requests: readonly AgentRequestInfo[];
  now: number;
  showHint: boolean;
  onCancel: (id: string) => void;
  onClear: (id?: string) => void;
  listToken: number;
  /** What Claude is doing for a request Atelier is running, and where to see it. Null for any other request. */
  runInfo?: (r: AgentRequestInfo) => RunInfo | null;
  /** Moves the requests into the panel beside the board (the bar then gives way to it). */
  onOpenPanel?: () => void;
  /** The bar has just come back (the Requests panel closed) and the keyboard should be in its field. */
  focusOnMount?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  // In a narrow pane (split view) the bar has two lines and a small model menu, so the text field keeps its room.
  const narrow = useNarrow(bar);
  const [model, chooseModel] = useModelChoice();
  const { text, canSend, sending, send, problem, sent, typed } = useSendDraft({ draft, onDraft, onSend, model });
  const seen = useRef(focusToken);
  useEffect(() => {
    if (focusOnMount) focusAtEnd(input.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (seen.current === focusToken) return;
    seen.current = focusToken;
    focusAtEnd(input.current);
  }, [focusToken]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      if (!event.repeat) void send();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onLeave();
    }
  };

  const showChips = chips.length > 0 && (paneHeight === 0 || paneHeight >= CHIPS_MIN_PANE_HEIGHT);
  return (
    <div
      data-testid="prompt-area"
      onWheel={(event) => event.stopPropagation()}
      className="pointer-events-none absolute inset-x-0 bottom-[18px] z-30 flex flex-col items-center gap-2 px-4"
    >
      <div ref={bar} className="pointer-events-auto flex w-[min(680px,100%)] flex-col gap-2">
        <RequestList requests={requests} now={now} showHint={showHint} onCancel={onCancel} onClear={onClear} focusToken={listToken} paneHeight={paneHeight} runModel={model} onRun={(id) => onRun(id, model)} {...(runInfo !== undefined ? { runInfo } : {})} />
        {showChips ? (
          <div
            data-testid="prompt-chips"
            className={`flex min-w-0 items-center gap-2 ${narrow ? "overflow-x-auto [scrollbar-width:none] [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]" : "overflow-hidden"}`}
          >
            {chips.map((c) => (
              <button
                key={c}
                type="button"
                title="Fill in the text. It is not sent until you press Send."
                onClick={() => {
                  onDraft(c);
                  input.current?.focus();
                }}
                className={chip}
              >
                {c}
              </button>
            ))}
            {narrow ? null : (
              <span className="ml-1 min-w-0 truncate text-[12px] text-ink-muted" title={NOTE}>
                {NOTE}
              </span>
            )}
          </div>
        ) : null}
        {problem !== null ? (
          <p role="alert" className="rounded-control border border-[#E9C4BF] bg-[#FBEDEB] px-3 py-1.5 text-[12px] leading-4 break-words">
            {problem}
          </p>
        ) : null}
        <div
          role="group"
          aria-label="Ask an agent to edit"
          data-narrow={narrow ? "true" : undefined}
          className={`box-border flex rounded-card border border-line-strong bg-surface shadow-float ${narrow ? "min-h-16 flex-wrap items-center gap-x-1.5 gap-y-1 px-2 py-2" : "h-16 items-center gap-2 px-3"}`}
        >
          {narrow ? null : <SparkleIcon size={18} className="shrink-0 text-accent" />}
          <span className={`flex h-8 items-center gap-0.5 rounded-full border border-line bg-ground pl-2.5 text-[12px] font-medium whitespace-nowrap ${narrow ? "max-w-full min-w-0 basis-full" : "max-w-[220px] min-w-[72px] shrink"}`} title={`${scopeWord(scope)}: ${scope.name}`}>
            <span className="truncate">
              {scopeWord(scope)}: {scope.name}
            </span>
            {onRemoveScope ? (
              <button
                type="button"
                aria-label={removeScopeWords(scope).label}
                title={removeScopeWords(scope).title}
                onClick={onRemoveScope}
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:text-ink"
              >
                <CloseIcon size={14} />
              </button>
            ) : (
              <span className="w-2.5" />
            )}
          </span>
          <input
            ref={input}
            type="text"
            aria-label="Tell the agent what to change"
            placeholder="Describe the change you'd like"
            autoComplete="off"
            spellCheck
            maxLength={REQUEST_TEXT_MAX}
            value={draft}
            onChange={(event) => {
              onDraft(event.target.value);
              typed();
            }}
            onKeyDown={onKeyDown}
            className="atelier-bare-input h-8 min-w-[140px] flex-1 rounded-control bg-transparent text-[14px] text-ink placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
          <ModelPicker model={model} onChange={chooseModel} compact={narrow} />
          <button
            type="button"
            aria-label="Send (Enter)"
            aria-disabled={canSend ? undefined : "true"}
            title={text === "" ? "Write what you'd like changed first" : sending ? "Sending…" : "Send the request (Enter)"}
            onClick={() => void send()}
            className={`flex size-8 shrink-0 items-center justify-center rounded-control border border-line bg-surface ${canSend ? "cursor-pointer hover:bg-ground" : "cursor-not-allowed opacity-50"}`}
          >
            <SendIcon />
          </button>
          {onOpenPanel !== undefined ? (
            <button
              type="button"
              aria-label="Open as panel"
              title="Open the requests as a panel beside the board"
              data-opens-requests-panel=""
              onClick={onOpenPanel}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
            >
              {openPanelIcon}
            </button>
          ) : null}
        </div>
      </div>
      <p role="status" className="sr-only">
        {sent}
      </p>
    </div>
  );
}

/** Where the bar would be when the notes file can't be used: what is wrong, and a way to start a new one. Editing keeps working. */
export function BrokenAgentNotice({ message, onReset }: { message: string; onReset: () => void }) {
  return (
    <div
      data-testid="prompt-area"
      onWheel={(event) => event.stopPropagation()}
      className="pointer-events-none absolute inset-x-0 bottom-[18px] z-30 flex justify-center px-4"
    >
      <div
        role="group"
        aria-label="Agent notes file"
        className="pointer-events-auto box-border flex min-h-16 w-[min(680px,100%)] items-center gap-3 rounded-card border border-line-strong bg-surface px-4 py-2 shadow-float"
      >
        <WarnIcon className="shrink-0 text-warn-icon" />
        <p className="min-w-0 flex-1 text-[13px] leading-[18px] break-words">
          Requests and suggestions can't be used right now. {message} Editing the board works as usual.{" "}
          <span className="text-ink-muted">Starting a new file keeps the old one beside it.</span>
        </p>
        <button
          type="button"
          onClick={onReset}
          title="The damaged file is kept next to the new one"
          className="flex h-8 shrink-0 cursor-pointer items-center rounded-control border border-line bg-surface px-3 text-[13px] font-medium hover:bg-ground"
        >
          Start a new file
        </button>
      </div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { AgentRequestInfo, AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { modelInfo, type ModelId } from "../../../shared/models.ts";
import { plain } from "../canvas/plain.ts";
import { CloseIcon, SendIcon, SparkleIcon, WarnIcon } from "../components/icons.tsx";
import { whoIs } from "./activityView.ts";
import { CLAMP_AT, isOpen, REQUEST_TEXT_MAX, timeAgo } from "./agentView.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { useModelChoice } from "./modelPref.ts";
import { removeScopeWords, scopeWord } from "./PromptBar.tsx";
import type { PromptScope } from "./PromptBar.tsx";
import { dotFor, RevertControl } from "./RecentEdits.tsx";
import { canRunRequest, requestStatus, RequestHint, runWords, useSecond } from "./RequestList.tsx";
import { announce, decidedLine, isAtBottom, scopeChips, snapshotOf, suggestionStateWords } from "./requestsModel.ts";
import type { PanelRequest, PanelSuggestion, Snapshot, Thread } from "./requestsModel.ts";
import { ChangeList, ClampedText, SUGGESTION_PURPLE, suggestionWords } from "./SuggestionCard.tsx";
import { elapsed } from "./runView.ts";
import type { RunInfo } from "./useFollowRun.ts";
import { focusAtEnd, useSendDraft } from "./useSendDraft.ts";

/** The panel is as wide as the artboard's chat panel. */
export const REQUESTS_PANEL_WIDTH = 360;

/** Longest note or reason the panel puts on screen. Anything longer is cut with an ellipsis. */
const NOTE_MAX = 4000;
const REASON_MAX = 1000;
const TITLE_MAX = 300;

const smallButton = "h-8 shrink-0 cursor-pointer rounded-control border px-3 text-[13px] font-medium hover:bg-ground";

/** A piece of text from the file, cut to what can be shown, clamped when long, with a way to read the rest. */
function Said({ text, className, lines = "line-clamp-6" }: { text: string; className: string; lines?: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > CLAMP_AT * 2 || text.split("\n").length > 6;
  return (
    <>
      <div className={`${className} break-words whitespace-pre-wrap ${long && !open ? lines : ""}`}>{text}</div>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="w-fit cursor-pointer text-[12px] font-medium text-ink underline decoration-line-strong underline-offset-2"
        >
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </>
  );
}

function Avatar({ name }: { name: string | undefined }) {
  const initial = name === undefined ? undefined : Array.from(name.trim())[0]?.toUpperCase();
  return (
    <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink-muted text-[12px] font-semibold text-white">
      {initial !== undefined ? initial : <SparkleIcon size={12} />}
    </span>
  );
}

/** One suggestion of a request: its title and reason, the part it is about, where it stands, and what can be done with it. */
function SuggestionRow({
  p,
  busy,
  onAccept,
  onDismiss,
  onShow,
}: {
  p: PanelSuggestion;
  busy: boolean;
  onAccept: (s: AgentSuggestionInfo) => void;
  onDismiss: (s: AgentSuggestionInfo) => void;
  onShow: (s: AgentSuggestionInfo) => void;
}) {
  const { s } = p;
  const waiting = p.state === "waiting";
  const stale = waiting && s.stale !== null;
  const acceptOff = stale || busy || p.gone !== null;
  const small = "flex h-7 cursor-pointer items-center rounded-control px-2.5 text-[12px] whitespace-nowrap";
  return (
    <li className="flex flex-col gap-1 border-t border-line pt-2 first:border-t-0 first:pt-0" data-state={p.state}>
      <ClampedText key={s.id} title={plain(s.title, TITLE_MAX)} reason={plain(s.reason, REASON_MAX)} />
      <ChangeList lines={s.changes.map((c) => plain(c, TITLE_MAX))} />
      <p className="flex items-center gap-1.5 text-[12px] leading-4 text-ink-muted">
        <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: SUGGESTION_PURPLE }} />
        <span className="min-w-0 truncate" title={p.part}>
          {p.part}
        </span>
        <span className="shrink-0">· {suggestionStateWords[p.state]}</span>
      </p>
      {stale ? (
        <p role="note" className="rounded-md border border-warn-border bg-warn-bg px-2 py-1 text-[12px] leading-4 break-words">
          {suggestionWords.stale(plain(s.stale, REASON_MAX))}
        </p>
      ) : null}
      {waiting && p.gone !== null ? <p className="text-[12px] leading-4 text-ink-muted">{p.gone}</p> : null}
      {waiting ? (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            aria-disabled={acceptOff ? "true" : undefined}
            title={stale ? suggestionWords.stale(plain(s.stale, REASON_MAX)) : p.gone !== null ? p.gone : busy ? "Working on it…" : "Apply this change to the board"}
            onClick={() => {
              if (!acceptOff) onAccept(s);
            }}
            className={`${small} border border-transparent bg-accent font-semibold text-white ${acceptOff ? "cursor-not-allowed opacity-50" : "hover:brightness-95"}`}
          >
            {suggestionWords.accept}
          </button>
          <button
            type="button"
            aria-disabled={busy ? "true" : undefined}
            title="Drop this suggestion. The board stays as it is."
            onClick={() => {
              if (!busy) onDismiss(s);
            }}
            className={`${small} border border-line bg-surface font-medium ${busy ? "cursor-not-allowed opacity-50" : "hover:bg-ground"}`}
          >
            {suggestionWords.dismiss}
          </button>
          <button
            type="button"
            aria-disabled={p.showable ? undefined : "true"}
            title={p.showable ? "Select the part on the board" : "That part is not on the board any more, or the suggestion is about the whole board"}
            onClick={() => {
              if (p.showable) onShow(s);
            }}
            className={`${small} ml-auto font-medium ${p.showable ? "hover:bg-ground" : "cursor-not-allowed opacity-50"}`}
          >
            Show
          </button>
        </div>
      ) : null}
    </li>
  );
}

function SuggestionsCard({
  item,
  deciding,
  onAccept,
  onDismiss,
  onShow,
}: {
  item: PanelRequest;
  deciding: ReadonlySet<string>;
  onAccept: (s: AgentSuggestionInfo) => void;
  onDismiss: (s: AgentSuggestionInfo) => void;
  onShow: (s: AgentSuggestionInfo) => void;
}) {
  const line = decidedLine(item);
  if (line === null) return null;
  // The bar counts decisions only. Claude's own progress is not known, so it is never drawn here.
  const width = item.total === 0 ? 0 : Math.round((item.decided / item.total) * 100);
  return (
    <section aria-label="Suggestions for this request" className="box-border flex flex-col gap-2 rounded-card border border-line bg-surface p-3" data-testid="panel-suggestions">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[14px] font-semibold">Suggestions</h3>
        <span className="text-[12px] text-ink-muted">{line}</span>
      </div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={item.total} aria-valuenow={item.decided} aria-label={line} className="h-1.5 rounded-[3px] bg-line">
        <i className="block h-1.5 rounded-[3px] bg-accent" style={{ width: `${width}%` }} />
      </div>
      <ul className="flex flex-col gap-2">
        {item.suggestions.map((p) => (
          <SuggestionRow key={p.s.id} p={p} busy={deciding.has(p.s.id)} onAccept={onAccept} onDismiss={onDismiss} onShow={onShow} />
        ))}
      </ul>
      {item.more > 0 ? <p className="text-[12px] leading-4 text-ink-muted">and {item.more} more in the Suggested tab</p> : null}
    </section>
  );
}

/** What Claude is doing now, in words from the same functions the canvas follows (never a made-up percentage). */
function StepLine({ info }: { info: RunInfo }) {
  const clock = useSecond(true);
  return (
    <p className="flex items-center gap-2 text-[13px] leading-5" aria-live="off" data-testid="panel-run-step">
      <i aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-accent" />
      <span className="min-w-0 flex-1 break-words">
        {info.text}
        {elapsed(info.startedAt, clock) !== "" ? <span className="text-ink-muted"> · {elapsed(info.startedAt, clock)}</span> : null}
      </span>
      {info.show !== null ? (
        <button type="button" onClick={info.show} className="h-7 shrink-0 cursor-pointer rounded-control px-2 text-[12px] font-medium underline decoration-line-strong underline-offset-2 hover:bg-ground">
          Show
        </button>
      ) : null}
    </p>
  );
}

function RequestGroup({
  item,
  now,
  model,
  info,
  deciding,
  onRun,
  onCancel,
  onClear,
  onAccept,
  onDismiss,
  onShow,
}: {
  item: PanelRequest;
  now: number;
  model: ModelId;
  info: RunInfo | null;
  deciding: ReadonlySet<string>;
  onRun: (id: string, model: ModelId) => void;
  onCancel: (id: string) => void;
  onClear: (id: string) => void;
  onAccept: (s: AgentSuggestionInfo) => void;
  onDismiss: (s: AgentSuggestionInfo) => void;
  onShow: (s: AgentSuggestionInfo) => void;
}) {
  const r: AgentRequestInfo = item.request;
  const when = timeAgo(r.createdAt, now);
  const updated = timeAgo(r.updatedAt, now);
  const by = r.by !== undefined && r.by.trim() !== "" ? plain(r.by, 60) : undefined;
  const open = isOpen(r);
  const running = open && r.running === true;
  return (
    <li className="flex flex-col gap-2" data-status={r.status} data-testid="panel-request">
      <div className="flex flex-col items-end gap-1">
        <div className="max-w-[260px] rounded-[12px_12px_2px_12px] bg-ground px-3 py-2.5">
          <Said text={plain(r.text, REQUEST_TEXT_MAX)} className="text-[14px] leading-5" />
        </div>
        <p className="max-w-full text-right text-[12px] leading-4 break-words text-ink-muted">
          You{when !== "" ? ` · ${when}` : ""}
          {r.selection !== null ? ` · On ${plain(r.selection.name, 60)}` : ""}
        </p>
      </div>
      <div className="flex gap-2">
        <Avatar name={by} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-[13px] leading-5 text-ink-muted" data-testid="panel-status">
            {requestStatus(r)}
          </p>
          {info !== null ? <StepLine info={info} /> : null}
          {r.note !== undefined && r.note !== "" ? <Said text={plain(r.note, NOTE_MAX)} className="text-[14px] leading-5" /> : null}
          <SuggestionsCard item={item} deciding={deciding} onAccept={onAccept} onDismiss={onDismiss} onShow={onShow} />
          <div className="flex flex-wrap items-center gap-2 empty:hidden">
            {canRunRequest(r) ? (
              <button type="button" onClick={() => onRun(r.id, model)} title={runWords.title(model)} className={`${smallButton} border-line-strong bg-surface`}>
                {runWords.label(r, model)}
              </button>
            ) : null}
            {running ? (
              <button type="button" onClick={() => onCancel(r.id)} title="Stop Claude working on this request. Suggestions already left stay for you to decide." className={`${smallButton} border-line bg-surface`}>
                Stop
              </button>
            ) : open ? (
              <button type="button" onClick={() => onCancel(r.id)} title={runWords.cancelTitle} className={`${smallButton} border-line bg-surface`}>
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onClear(r.id)}
                title="Clear from this list. It stays in the project's notes file."
                className={`${smallButton} border-transparent text-ink-muted hover:text-ink`}
              >
                Clear
              </button>
            )}
          </div>
          {by !== undefined ? (
            <p className="text-[12px] leading-4 break-words text-ink-muted">
              {by}
              {updated !== "" ? ` · ${updated}` : ""}
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function EditLine({ entry, now, reverting, onRevert }: { entry: Extract<Thread["items"][number], { kind: "edit" }>["entry"]; now: number; reverting: ReadonlySet<string>; onRevert: (id: string) => void }) {
  const when = timeAgo(entry.at, now);
  const summary = plain(entry.summary, 300);
  return (
    <li className="flex min-h-8 items-center gap-2 text-[12px] leading-4" data-testid="panel-edit">
      <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: dotFor({ kind: "edit", by: entry.by }) }} />
      <span className="min-w-0 flex-1 break-words">
        <b className="font-semibold">{plain(whoIs(entry.by), 60)}</b> changed the board: {summary}
        {when !== "" ? <span className="text-ink-muted"> · {when}</span> : null}
      </span>
      <RevertControl entry={entry} summary={summary} busy={reverting.has(entry.id)} onRevert={onRevert} />
    </li>
  );
}

export type RequestsPanelProps = {
  thread: Thread;
  now: number;
  /** The notes file can't be used: what is wrong (safe to show). Null when it is fine. */
  broken: string | null;
  /** The notes file has been read once. Before that nothing is announced: what is already there is not news. */
  loaded: boolean;
  onReset: () => void;
  /** What a new request will be about, as the prompt bar says it, and the name of the board. */
  scope: PromptScope;
  boardName: string;
  onRemoveScope: (() => void) | null;
  draft: string;
  onDraft: (text: string) => void;
  onSend: (text: string, model: ModelId) => Promise<string | null>;
  onRun: (id: string, model: ModelId) => void;
  onCancel: (id: string) => void;
  onClear: (id?: string) => void;
  /** How many requests in the list are finished (they can be cleared). */
  finished: number;
  runInfo: (r: AgentRequestInfo) => RunInfo | null;
  /** The hint on starting a waiting request in Claude Code, as the prompt bar shows it. */
  showHint: boolean;
  deciding: ReadonlySet<string>;
  onAccept: (s: AgentSuggestionInfo) => void;
  onDismiss: (s: AgentSuggestionInfo) => void;
  onShow: (s: AgentSuggestionInfo) => void;
  reverting: ReadonlySet<string>;
  onRevert: (id: string) => void;
  onClose: () => void;
  /** Changes when something asks for the composer (opening the panel, a sparkle, Shift+A). 0: nothing has, so the panel leaves the keyboard alone. */
  focusToken: number;
};

/**
 * The Requests panel: the request queue in the shape of a chat, taking the inspector's place. It never answers by
 * itself and never shows a percentage it doesn't know. The text, the scope, the model and sending are the prompt bar's
 * own (the workspace holds them), so the two can't disagree. Everything from the notes file is shown as plain, bounded text.
 */
export function RequestsPanel(props: RequestsPanelProps) {
  const { thread, now, broken, scope, boardName, draft, onDraft, onClose, focusToken } = props;
  const [model, chooseModel] = useModelChoice();
  const { canSend, sending, send, problem, sent, typed } = useSendDraft({ draft, onDraft, onSend: props.onSend, model });
  const field = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // Something asked for the composer (opening, a sparkle, Shift+A). Not at 0: a panel that was open already leaves the keyboard alone.
  useEffect(() => {
    if (focusToken > 0 && broken === null) focusAtEnd(field.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusToken]);

  // The field grows with the text, up to a few lines, then scrolls.
  useLayoutEffect(() => {
    const el = field.current;
    if (el === null) return;
    el.style.height = "auto";
    if (el.scrollHeight > 0) el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [draft]);

  // The list stays at the bottom only if it was there: someone reading older requests is never pulled away.
  const atBottom = useRef(true);
  const itemKey = thread.items.map((i) => i.key).join("\u0000");
  useLayoutEffect(() => {
    const box = list.current;
    if (box !== null && atBottom.current) box.scrollTop = box.scrollHeight;
  }, [itemKey, thread.items.length]);

  // New items and changed states are said once, politely, in short.
  const before = useRef<Snapshot | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!props.loaded) return;
    const message = announce(before.current, thread, requestStatus);
    before.current = snapshotOf(thread);
    if (message !== "") setSaid(message);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread, props.loaded]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.key !== "Escape") return;
    // Text in the box is the person's: Escape never closes the panel over it.
    if (event.target === field.current && draft !== "") return;
    event.preventDefault();
    onClose();
  };
  const onFieldKey = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      if (!event.repeat) void send();
    }
  };

  const chips = scopeChips(scope, boardName, (kind) => scopeWord({ kind, name: "" } as PromptScope));
  const empty = thread.items.length === 0;
  const off = broken !== null;
  return (
    <aside aria-label="Requests" data-testid="requests-panel" onKeyDown={onKeyDown} style={{ width: REQUESTS_PANEL_WIDTH }} className="flex shrink-0 flex-col border-l border-line bg-surface">
      <div className="box-border flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <h2 className="text-[14px] font-semibold">Requests</h2>
        <div className="flex items-center gap-1">
          {props.finished > 0 ? (
            <button type="button" onClick={() => props.onClear()} className="h-8 cursor-pointer rounded-control px-2 text-[12px] font-medium text-ink-muted hover:bg-ground hover:text-ink">
              Clear finished
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Close the requests panel"
            title="Close (Esc)"
            onClick={onClose}
            className="flex size-8 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </div>
      <section aria-label="What a new request is about" className="flex shrink-0 flex-col gap-2 border-b border-line px-4 py-3">
        <div className="text-[12px] font-medium text-ink-muted">A new request will be about</div>
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <span key={chip.key} title={chip.text} className="flex h-7 max-w-full items-center gap-0.5 rounded-[14px] border border-line bg-surface pr-1 pl-2.5 text-[12px] font-medium">
              <span className="min-w-0 truncate">{chip.text}</span>
              {chip.key === "part" && props.onRemoveScope !== null ? (
                <button
                  type="button"
                  aria-label={removeScopeWords(scope).label}
                  title={removeScopeWords(scope).title}
                  onClick={props.onRemoveScope}
                  className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:text-ink"
                >
                  <CloseIcon size={12} />
                </button>
              ) : (
                <span className="w-1.5" />
              )}
            </span>
          ))}
        </div>
      </section>
      <div
        ref={list}
        role="region"
        aria-label="Requests and answers"
        tabIndex={0}
        onScroll={(event) => {
          atBottom.current = isAtBottom(event.currentTarget);
        }}
        className="atelier-thin-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
      >
        {off ? (
          <div className="flex flex-col items-start gap-2 text-[13px] leading-5" role="note">
            <p className="flex items-start gap-2">
              <WarnIcon className="mt-0.5 shrink-0 text-warn-icon" />
              <span className="min-w-0 break-words">
                Requests and suggestions can't be used right now. {broken} Editing the board works as usual. <span className="text-ink-muted">Starting a new file keeps the old one beside it.</span>
              </span>
            </p>
            <button type="button" onClick={props.onReset} title="The damaged file is kept next to the new one" className={`${smallButton} border-line bg-surface`}>
              Start a new file
            </button>
          </div>
        ) : empty ? (
          <p className="text-[13px] leading-5 text-ink-muted" data-testid="panel-empty">
            No requests yet. Write what you'd like changed below. Claude starts on it when you press Send, and leaves suggestions for you to accept or dismiss. Nothing changes on the board until you do.
          </p>
        ) : (
          <>
            {thread.older > 0 ? <p className="text-[12px] leading-4 text-ink-muted">{thread.older === 1 ? "1 older request is" : `${thread.older} older requests are`} not shown here. They stay in the project's notes file.</p> : null}
            <ul className="flex flex-col gap-4">
              {thread.items.map((it) =>
                it.kind === "edit" ? (
                  <EditLine key={it.key} entry={it.entry} now={now} reverting={props.reverting} onRevert={props.onRevert} />
                ) : (
                  <RequestGroup
                    key={it.key}
                    item={it.item}
                    now={now}
                    model={model}
                    info={props.runInfo(it.item.request)}
                    deciding={props.deciding}
                    onRun={props.onRun}
                    onCancel={props.onCancel}
                    onClear={props.onClear}
                    onAccept={props.onAccept}
                    onDismiss={props.onDismiss}
                    onShow={props.onShow}
                  />
                ),
              )}
            </ul>
            {props.showHint && !thread.items.some((i) => i.kind === "request" && i.item.request.running === true) ? <RequestHint className="px-0 pt-0" /> : null}
          </>
        )}
      </div>
      <div className="shrink-0 border-t border-line px-4 pt-3 pb-4">
        {problem !== null ? (
          <p role="alert" className="mb-2 rounded-control border border-[#E9C4BF] bg-[#FBEDEB] px-3 py-1.5 text-[12px] leading-4 break-words">
            {problem}
          </p>
        ) : null}
        <div className="box-border flex min-h-[112px] flex-col justify-between gap-2 rounded-card border border-line-strong bg-surface px-3 py-2.5">
          <textarea
            ref={field}
            rows={2}
            aria-label="Tell the agent what to change"
            aria-describedby="requests-composer-hint"
            aria-disabled={off ? "true" : undefined}
            disabled={off}
            title={off ? "The file that holds requests can't be used. Start a new one above." : undefined}
            placeholder="Describe the change you'd like"
            autoComplete="off"
            spellCheck
            maxLength={REQUEST_TEXT_MAX}
            value={draft}
            onChange={(event) => {
              onDraft(event.target.value);
              typed();
            }}
            onKeyDown={onFieldKey}
            className="atelier-bare-input block max-h-[120px] min-h-10 w-full resize-none bg-transparent text-[14px] leading-5 text-ink placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
          <div className="flex items-center justify-between gap-2">
            <ModelPicker model={model} onChange={chooseModel} />
            <button
              type="button"
              aria-label="Send (Enter)"
              aria-disabled={canSend && !off ? undefined : "true"}
              title={draft.trim() === "" ? "Write what you'd like changed first" : sending ? "Sending…" : `Send the request with ${modelInfo(model).label} (Enter)`}
              onClick={() => {
                if (!off) void send();
              }}
              className={`flex h-8 shrink-0 items-center gap-1.5 rounded-control bg-accent px-4 text-[13px] font-semibold text-white ${canSend && !off ? "cursor-pointer hover:brightness-95" : "cursor-not-allowed opacity-50"}`}
            >
              <SendIcon size={14} />
              Send
            </button>
          </div>
        </div>
        <p id="requests-composer-hint" className="mt-1.5 text-[12px] leading-4 text-ink-muted">
          Enter sends. Shift+Enter adds a line.
        </p>
      </div>
      <p role="status" className="sr-only">
        {sent !== "" ? sent : said}
      </p>
    </aside>
  );
}

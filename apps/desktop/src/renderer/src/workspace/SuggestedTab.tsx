import type { AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { timeAgo } from "./agentView.ts";
import type { PartGroup } from "./agentView.ts";
import { ChangeList, ClampedText, SUGGESTION_PURPLE, suggestionWords } from "./SuggestionCard.tsx";

/** What a group of suggestions is about, worked out by the workspace from the board as it is now. */
export type PartInfo = { kind: "part"; name: string } | { kind: "board" } | { kind: "gone" };

const small = "flex h-7 cursor-pointer items-center rounded-control px-2.5 text-[12px] whitespace-nowrap";

/** One waiting suggestion with its Accept, Dismiss, Compare and Show: the Suggested tab and a cluster's Summary both use it. */
export function SuggestionItem({
  s,
  part,
  now,
  comparing,
  deciding,
  onShow,
  onAccept,
  onDismiss,
  onCompare,
}: {
  s: AgentSuggestionInfo;
  part: PartInfo;
  now: number;
  comparing: boolean;
  deciding: boolean;
  onShow: (s: AgentSuggestionInfo) => void;
  onAccept: (s: AgentSuggestionInfo) => void;
  onDismiss: (s: AgentSuggestionInfo) => void;
  onCompare: (s: AgentSuggestionInfo) => void;
}) {
  const stale = s.stale !== null;
  const showable = part.kind === "part";
  const when = timeAgo(s.createdAt, now);
  return (
    <li
      className="flex flex-col gap-1.5 rounded-card border border-line bg-surface p-3"
      onClick={(event) => {
        // A press on the card shows the part; a press on one of its own controls does what that control says.
        if (showable && event.target instanceof Element && event.target.closest("button, summary, details") === null) onShow(s);
      }}
    >
      <div className="flex items-center gap-1.5 text-[12px] text-ink-muted">
        <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: SUGGESTION_PURPLE }} />
        <b className="min-w-0 truncate font-semibold text-ink" title={s.by}>
          {s.by}
        </b>
        {when !== "" ? <span className="shrink-0">· {when}</span> : null}
      </div>
      <ClampedText key={s.id} title={s.title} reason={s.reason} />
      <ChangeList lines={s.changes} />
      {stale ? (
        <p role="note" className="rounded-md border border-warn-border bg-warn-bg px-2 py-1 text-[12px] leading-4 break-words">
          {suggestionWords.stale(s.stale ?? "")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-disabled={stale || deciding ? "true" : undefined}
          title={stale ? suggestionWords.stale(s.stale ?? "") : "Apply this change to the board"}
          onClick={() => {
            if (!stale && !deciding) onAccept(s);
          }}
          className={`${small} border border-transparent bg-accent font-semibold text-white ${stale || deciding ? "cursor-not-allowed opacity-50" : "hover:brightness-95"}`}
        >
          {suggestionWords.accept}
        </button>
        <button
          type="button"
          aria-disabled={deciding ? "true" : undefined}
          title="Drop this suggestion. The board stays as it is."
          onClick={() => {
            if (!deciding) onDismiss(s);
          }}
          className={`${small} border border-line bg-surface font-medium hover:bg-ground`}
        >
          {suggestionWords.dismiss}
        </button>
        <button
          type="button"
          aria-pressed={comparing}
          title="Show the board with this change, without saving it"
          onClick={() => onCompare(s)}
          className={`${small} font-medium hover:bg-ground ${comparing ? "bg-ground" : ""}`}
        >
          {suggestionWords.compare}
        </button>
        <button
          type="button"
          aria-disabled={showable ? undefined : "true"}
          title={showable ? "Select the part on the board" : part.kind === "board" ? "This one is about the whole board" : "That part is no longer on the board"}
          onClick={() => {
            if (showable) onShow(s);
          }}
          className={`${small} ml-auto font-medium ${showable ? "hover:bg-ground" : "cursor-not-allowed opacity-50"}`}
        >
          Show
        </button>
      </div>
    </li>
  );
}

/**
 * The Suggested tab: every suggestion waiting on this board, newest first, grouped by the part they are about.
 * There is no "Accept all": each one is looked at on its own. Suggestions on other boards are listed by board.
 */
export function SuggestedTab({
  groups,
  partOf,
  others,
  now,
  comparingId,
  deciding,
  onShow,
  onAccept,
  onDismiss,
  onCompare,
  onOpenBoard,
}: {
  groups: readonly PartGroup[];
  partOf: (nodeId: string) => PartInfo;
  others: readonly { id: string; name: string; count: number }[];
  now: number;
  comparingId: string | null;
  deciding: ReadonlySet<string>;
  onShow: (s: AgentSuggestionInfo) => void;
  onAccept: (s: AgentSuggestionInfo) => void;
  onDismiss: (s: AgentSuggestionInfo) => void;
  onCompare: (s: AgentSuggestionInfo) => void;
  onOpenBoard: (boardId: string) => void;
}) {
  return (
    <div className="relative flex flex-col gap-4 p-3">
      {groups.length === 0 ? (
        <p className="p-1 text-[13px] leading-5 text-ink-muted">
          Nothing is waiting on this board. When your Claude Code leaves a suggestion, it shows up here for you to accept or dismiss.
        </p>
      ) : null}
      {groups.map((group) => {
        const part = partOf(group.nodeId);
        const name = part.kind === "part" ? part.name : part.kind === "board" ? "The whole board" : "A part that is no longer on the board";
        return (
          <section key={group.nodeId} aria-label={name} className="flex flex-col gap-2">
            <h3 className="flex items-center gap-1.5 px-1 text-[12px] font-semibold text-ink-muted">
              <span className="min-w-0 truncate" title={name}>
                {name}
              </span>
              <span className="shrink-0 font-medium">({group.suggestions.length})</span>
            </h3>
            <ul className="flex flex-col gap-2">
              {group.suggestions.map((s) => (
                <SuggestionItem
                  key={s.id}
                  s={s}
                  part={part}
                  now={now}
                  comparing={comparingId === s.id}
                  deciding={deciding.has(s.id)}
                  onShow={onShow}
                  onAccept={onAccept}
                  onDismiss={onDismiss}
                  onCompare={onCompare}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {others.length > 0 ? (
        <section aria-label="On other boards" className="flex flex-col gap-1 border-t border-line pt-3">
          <h3 className="px-1 text-[12px] font-semibold text-ink-muted">On other boards</h3>
          {others.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => onOpenBoard(o.id)}
              className="flex h-8 cursor-pointer items-center gap-2 rounded-control px-2 text-left text-[13px] hover:bg-ground"
            >
              <span className="min-w-0 flex-1 truncate">{o.name}</span>
              <span className="shrink-0 text-[12px] text-ink-muted">{o.count === 1 ? "1 suggestion" : `${o.count} suggestions`}</span>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  );
}

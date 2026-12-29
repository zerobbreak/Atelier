import type { ReactNode } from "react";
import { plain } from "../canvas/plain.ts";
import { TextContentField } from "./fields.tsx";
import type { CommitOutcome } from "./inputs.tsx";
import { clusterLine, linkWords, nextFromSource } from "./researchView.ts";
import type { BoardLinkRow, Cluster, Note } from "./researchView.ts";

// The inspector's parts for a Research board: a cluster's (or a note's) block, the Display switch, and the Links tab.
// All words from the file are shown as plain text, clamped.

export type SectionFn = (id: string, title: string, body: ReactNode) => ReactNode;

const btn =
  "h-8 cursor-pointer rounded-control border border-line bg-surface px-2.5 text-[13px] font-medium text-ink hover:bg-ground";
const btnOff = "h-8 cursor-not-allowed rounded-control border border-line bg-surface px-2.5 text-[13px] font-medium text-ink opacity-60";

/** The cluster's block: the note's own fields (when a note is selected), the Summary, Notes by source and Display. */
export function ResearchBlock({
  section,
  cluster,
  note,
  currentOrder,
  commitQuote,
  commitSource,
  summary,
  onSelectNote,
  onAddNote,
  addReason,
  quotesOnly,
  onQuotesOnly,
}: {
  section: SectionFn;
  cluster: Cluster;
  /** The note the selection is, or is inside; null when the cluster itself (or anything else in it) is selected. */
  note: Note | null;
  currentOrder: Note | null;
  commitQuote: (text: string) => Promise<CommitOutcome> | CommitOutcome;
  commitSource: (text: string) => Promise<CommitOutcome> | CommitOutcome;
  summary: ReactNode;
  onSelectNote: (note: Note) => void;
  onAddNote: () => void;
  /** Why a note can't be added now, or null. */
  addReason: string | null;
  quotesOnly: boolean;
  onQuotesOnly: (on: boolean) => void;
}) {
  const chip = "flex h-7 cursor-pointer items-center rounded-full border border-line bg-surface px-2.5 text-[12px] font-medium hover:bg-ground";
  const groups = [
    ...cluster.sources.map((g) => ({ name: g.name, label: g.name, notes: g.notes, empty: false })),
    ...(cluster.unsourced.length > 0 ? [{ name: "", label: "No source", notes: cluster.unsourced, empty: true }] : []),
  ];
  return (
    <div data-testid="research-block">
      {note !== null
        ? section(
            "research-note",
            "Note",
            <>
              <TextContentField content={note.quoteText} onCommit={commitQuote} label="Quote" placeholder="Empty. Type the quote here" />
              <TextContentField content={note.sourceText} onCommit={commitSource} label="Source" placeholder="Empty. Add who said it" />
              {note.sourceText === "" ? (
                <p data-testid="empty-source" className="pb-2 text-[12px] leading-4 text-ink-muted">
                  This note has no source yet. Add one above so it counts under a source.
                </p>
              ) : null}
            </>,
          )
        : null}
      {section("research-summary", "Summary", summary)}
      {section(
        "research-sources",
        "Notes by source",
        <div className="pb-2">
          {groups.length === 0 ? (
            <p className="pb-2 text-[12px] leading-4 text-ink-muted">No note has a source yet.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5 pb-2" role="group" aria-label="Notes by source">
              {groups.map((g) => (
                <button
                  key={g.empty ? "\u0000none" : `s:${g.name}`}
                  type="button"
                  data-source={g.empty ? "" : g.name}
                  aria-label={`${g.empty ? "No source" : plain(g.name, 40)}, ${g.notes.length} ${g.notes.length === 1 ? "note" : "notes"}. Select the next one`}
                  title={`Select the next note${g.empty ? " with no source" : ` from ${plain(g.name, 40)}`}`}
                  onClick={() => {
                    const next = nextFromSource(cluster, g.notes, currentOrder);
                    if (next !== null) onSelectNote(next);
                  }}
                  className={chip}
                >
                  {g.label} · {g.notes.length}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            aria-disabled={addReason === null ? undefined : "true"}
            title={addReason ?? "Add a note shaped like the last one, with nothing written in it"}
            onClick={() => {
              if (addReason === null) onAddNote();
            }}
            className={addReason === null ? btn : btnOff}
          >
            Add note
          </button>
        </div>,
      )}
      {section("research-display", "Display", <QuotesSwitch on={quotesOnly} onChange={onQuotesOnly} />)}
    </div>
  );
}

/** "Show quotes only": a view switch. Nothing is saved; it ends when the app is closed. */
export function QuotesSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="pb-2">
      <div className="flex h-9 items-center justify-between text-[13px]">
        <span id="quotes-only-label">Show quotes only</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="quotes-only-label"
          onClick={() => onChange(!on)}
          className={`relative h-6 w-10 shrink-0 cursor-pointer rounded-full ${on ? "bg-accent" : "bg-line"}`}
        >
          <i aria-hidden="true" className={`absolute top-0.5 size-5 rounded-full bg-white transition-[left] ${on ? "left-[18px]" : "left-0.5"}`} />
        </button>
      </div>
      <p className="text-[12px] leading-4 text-ink-muted">Hides everything but the quotes on this board, for reading. Nothing is saved.</p>
    </div>
  );
}

/** The second line of a cluster's heading, and of a note's. */
export const clusterSubtitle = (cluster: Cluster): string => `Cluster · ${clusterLine(cluster)}`;
export const noteSubtitle = (note: Note): string => (note.sourceText === "" ? "Note · no source" : `Note · ${plain(note.sourceText, 40)}`);

/** The Links tab: the project's links that start or end at this board. Open goes to the board at the other end. */
export function LinksPanel({ rows, onOpen }: { rows: readonly BoardLinkRow[]; onOpen: (row: BoardLinkRow) => void }) {
  if (rows.length === 0) {
    return <p className="p-4 text-[13px] leading-5 text-ink-muted">This board has no links to other boards.</p>;
  }
  return (
    <ul data-testid="links-list" className="flex flex-col gap-0.5 p-3">
      {rows.slice(0, 200).map((row) => {
        const gone = row.boardName === null;
        return (
          <li key={row.key} className="flex min-h-8 items-center gap-2 text-[13px]">
            <span className="min-w-0 flex-1">
              <span className="block truncate" title={gone ? row.boardId : (row.boardName ?? "")}>
                {gone ? "A board that is no longer in the project" : plain(row.boardName ?? "", 80)}
              </span>
              <span className="block text-[12px] text-ink-muted">{linkWords(row)}</span>
            </span>
            <button
              type="button"
              aria-disabled={gone ? "true" : undefined}
              aria-label={`Open ${gone ? "the linked board" : plain(row.boardName ?? "", 80)}`}
              title={gone ? "That board is no longer in the project" : "Open the board"}
              onClick={() => {
                if (!gone) onOpen(row);
              }}
              className={`h-7 shrink-0 rounded-control px-2 text-[12px] font-medium ${gone ? "cursor-not-allowed text-ink-muted opacity-60" : "cursor-pointer text-ink hover:bg-ground"}`}
            >
              Open
            </button>
          </li>
        );
      })}
      {rows.length > 200 ? <li className="px-1 pt-1 text-[12px] text-ink-muted">and {rows.length - 200} more</li> : null}
    </ul>
  );
}

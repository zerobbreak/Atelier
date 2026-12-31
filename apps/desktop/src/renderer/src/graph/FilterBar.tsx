import { ChevronDownIcon, RedoIcon, UndoIcon } from "../components/icons.tsx";
import type { EditHistory } from "../../../shared/ipc.ts";
import { GRAPH_KEYS } from "./keys.ts";
import type { KindFilter } from "./model.ts";

const KINDS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All kinds" },
  { value: "references", label: "References" },
  { value: "uses", label: "Uses" },
  { value: "exports", label: "Exports" },
];

const ALL_AGENTS_REASON = "Not available: a board doesn't record which agent changed it, so there is nothing to filter by.";
const STALE_REASON = "Not available: Atelier doesn't keep track of stale boards yet.";

const iconButton = "flex size-8 shrink-0 items-center justify-center rounded-control";

/**
 * The bar floating over the top of the picture: the link kinds to show, two filters that have nothing behind them yet (shown
 * off, with the reason), undo and redo, and the switch to the list. The hint and the shortcut give way when the bar is narrow.
 */
export function FilterBar({
  filter,
  onFilter,
  listView,
  onList,
  history,
  busy,
  onUndo,
  onRedo,
}: {
  filter: KindFilter;
  onFilter: (filter: KindFilter) => void;
  listView: boolean;
  onList: () => void;
  history: EditHistory;
  busy: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const can = (which: "undo" | "redo") => history[which] !== null || busy;
  const undoAble = can("undo");
  const redoAble = can("redo");
  return (
    <div className="@container absolute top-4 right-4 left-4 z-10">
      <div
        role="toolbar"
        aria-label="Graph filters"
        className="flex h-10 items-center gap-3 rounded-control border border-line bg-surface px-1"
      >
        <div role="group" aria-label="Link kinds to show" className="flex shrink-0 gap-0.5">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              aria-pressed={filter === k.value}
              onClick={() => onFilter(k.value)}
              className={`h-8 cursor-pointer rounded-[6px] px-3 text-[13px] font-medium ${filter === k.value ? "bg-ink text-white" : "bg-transparent text-ink hover:bg-ground"}`}
            >
              {k.label}
            </button>
          ))}
        </div>
        <span aria-hidden="true" className="h-5 w-px shrink-0 bg-line" />
        <button
          type="button"
          aria-disabled="true"
          aria-haspopup="listbox"
          title={ALL_AGENTS_REASON}
          onClick={(event) => event.preventDefault()}
          className="flex h-8 shrink-0 cursor-not-allowed items-center gap-2 rounded-control border border-line bg-surface px-3 text-[13px] text-ink opacity-60"
        >
          All agents
          <ChevronDownIcon className="text-ink-muted" />
        </button>
        <span className="flex shrink-0 items-center gap-2 text-[13px] opacity-60" title={STALE_REASON}>
          <button
            type="button"
            role="switch"
            aria-checked="false"
            aria-disabled="true"
            aria-label="Stale only"
            title={STALE_REASON}
            onClick={(event) => event.preventDefault()}
            className="relative block h-5 w-8 shrink-0 cursor-not-allowed rounded-full border-0 bg-line-strong p-0"
          >
            <i className="absolute top-0.5 left-0.5 block size-4 rounded-full bg-surface" />
          </button>
          Stale only
        </span>
        <div className="min-w-0 flex-1" />
        <span className="hidden truncate text-[12px] text-ink-muted @[1030px]:inline">Drag a port to link, or press {GRAPH_KEYS.link.keys}</span>
        {(
          [
            { which: "undo", able: undoAble, run: onUndo, Icon: UndoIcon, keys: GRAPH_KEYS.undo.keys },
            { which: "redo", able: redoAble, run: onRedo, Icon: RedoIcon, keys: GRAPH_KEYS.redo.keys },
          ] as const
        ).map(({ which, able, run, Icon, keys }) => {
          const label = history[which];
          const name = which === "undo" ? "Undo" : "Redo";
          return (
            <button
              key={which}
              type="button"
              aria-label={`${name} (${keys})`}
              aria-disabled={able ? undefined : "true"}
              title={able ? (label !== null ? `${name} "${label}" (${keys})` : `${name} (${keys})`) : `There's nothing to ${which}`}
              onClick={() => {
                if (able) run();
              }}
              className={`${iconButton} ${able ? "cursor-pointer text-ink hover:bg-ground" : "cursor-not-allowed text-ink opacity-40"}`}
            >
              <Icon />
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={listView}
          title={`${listView ? "Back to the picture" : "Show the boards and links as a list"} (${GRAPH_KEYS.list.keys})`}
          onClick={onList}
          className="flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-ground"
        >
          List view
          <span className="hidden text-[12px] font-normal text-ink-muted @[960px]:inline">{GRAPH_KEYS.list.keys}</span>
        </button>
      </div>
    </div>
  );
}

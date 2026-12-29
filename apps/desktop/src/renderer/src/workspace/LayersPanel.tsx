import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { Board, Node } from "@atelier/schema";
import {
  ArtboardIcon,
  BoardIcon,
  CollapseAllIcon,
  ComponentLayerIcon,
  EyeIcon,
  LockIcon,
  SearchIcon,
  SlotLayerIcon,
  TextLayerIcon,
  TwistyClosedIcon,
  TwistyOpenIcon,
} from "../components/icons.tsx";
import { selectionFor } from "../canvas/selection.ts";
import type { Located, Selection } from "../canvas/selection.ts";
import { buildRows, moveActive, pathKeys, selectedKey, typeAhead } from "./layersTree.ts";
import type { NodeKind, TreeMove, TreeRow } from "./layersTree.ts";

/** Which layers an agent edited (`applied`) or has a suggestion waiting for (`pending`), by node id. Empty until agents arrive. */
export type LayerMarks = Record<string, { applied?: boolean; pending?: boolean }>;

/**
 * What the Layers slot receives. `artboards` and `located` are for the focused pane's board; `onSelect(null)`
 * clears the selection.
 */
export type LayersPanelProps = {
  board: Board;
  artboards: Node[];
  located: Located | null;
  onSelect: (selection: Selection | null) => void;
  /** Called right after a row was chosen here, so the canvas can pan to a part that is off screen. */
  onReveal?: (selection: Selection) => void;
  /** Dots for agent edits and waiting suggestions. Nothing is marked until B9. */
  marks?: LayerMarks;
};

export const ROW_HEIGHT = 32;
const OVERSCAN = 6;
/** Used until the real height is known (and in a window with no layout), so some rows are always drawn. */
const FALLBACK_HEIGHT = 400;
const TYPE_AHEAD_MS = 700;

const APPLIED = "#3E6FB0";
const PENDING = "#8A5A9E";

function KindIcon({ kind, className }: { kind: NodeKind; className?: string }) {
  switch (kind) {
    case "artboard":
      return <ArtboardIcon className={className} />;
    case "text":
      return <TextLayerIcon className={className} />;
    case "component":
      return <ComponentLayerIcon className={className} />;
    case "slot":
      return <SlotLayerIcon className={className} />;
    default:
      return <BoardIcon className={className} />;
  }
}

const domId = (treeId: string, key: string) => `${treeId}-${key.replace(/[^\w-]/g, "_")}`;

/** The layers of the focused board as a real tree: filter, keys, type-ahead, and only the rows on screen are drawn. */
export function LayersPanel({ board, artboards, located, onSelect, onReveal, marks }: LayersPanelProps) {
  const treeId = useId();
  const boardName = board.name.trim() === "" ? "this board" : board.name;
  const [query, setQuery] = useState("");
  // What is open, by board: switching boards or tabs keeps each board's own.
  const [openByBoard, setOpenByBoard] = useState<Record<string, ReadonlySet<string>>>({});
  const open = (Object.hasOwn(openByBoard, board.id) ? openByBoard[board.id] : undefined) ?? EMPTY;
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const typed = useRef<{ text: string; at: number }>({ text: "", at: 0 });

  const setOpen = useCallback(
    (update: (before: ReadonlySet<string>) => ReadonlySet<string>) =>
      setOpenByBoard((all) => ({ ...all, [board.id]: update((Object.hasOwn(all, board.id) ? all[board.id] : undefined) ?? EMPTY) })),
    [board.id],
  );

  const built = useMemo(() => buildRows(artboards, open, query), [artboards, open, query]);
  const { rows, total } = built;
  const chosenKey = selectedKey(located);

  // Choosing something on the canvas opens the path to it, makes its row the active one, and scrolls to it.
  const lastChosen = useRef<string | null>(null);
  useEffect(() => {
    if (chosenKey === lastChosen.current) return;
    lastChosen.current = chosenKey;
    if (chosenKey === null || located === null) return;
    const keys = pathKeys(located);
    setOpen((before) => (keys.every((k) => before.has(k)) ? before : new Set([...before, ...keys])));
    setActiveKey(chosenKey);
  }, [chosenKey, located, setOpen]);

  const activeIndex = useMemo(() => {
    const byActive = activeKey === null ? -1 : rows.findIndex((r) => r.key === activeKey);
    if (byActive !== -1) return byActive;
    const bySelection = chosenKey === null ? -1 : rows.findIndex((r) => r.key === chosenKey);
    return bySelection !== -1 ? bySelection : 0;
  }, [rows, activeKey, chosenKey]);

  // The tree's own height, to know how many rows fit.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => setViewHeight(el.clientHeight);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the active row on screen after a key press, a choice on the canvas or a filter.
  const scrollKey = rows[activeIndex]?.key;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || scrollKey === undefined) return;
    const height = el.clientHeight || FALLBACK_HEIGHT;
    const top = activeIndex * ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + height) el.scrollTop = top + ROW_HEIGHT - height;
    setScrollTop(el.scrollTop);
  }, [scrollKey, activeIndex, query]);

  const choose = (row: TreeRow) => {
    const selection = selectionFor(artboards, row.artboardIndex, row.node);
    setActiveKey(row.key);
    onSelect(selection);
    if (selection) onReveal?.(selection);
  };
  const toggle = (key: string, openIt: boolean) =>
    setOpen((before) => {
      if (before.has(key) === openIt) return before;
      const next = new Set(before);
      if (openIt) next.add(key);
      else next.delete(key);
      return next;
    });

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation(); // the workspace's keys (V, H, Space...) are not for the tree
    };
    const go = (move: TreeMove) => {
      handled();
      const step = moveActive(rows, activeIndex, move);
      if (step.toggle) toggle(step.toggle.key, step.toggle.open);
      const row = rows[step.active];
      if (row) setActiveKey(row.key);
    };
    const row = rows[activeIndex];
    switch (event.key) {
      case "ArrowDown":
        return go({ type: "next" });
      case "ArrowUp":
        return go({ type: "prev" });
      case "ArrowRight":
        return go({ type: "right" });
      case "ArrowLeft":
        return go({ type: "left" });
      case "Home":
        return go({ type: "first" });
      case "End":
        return go({ type: "last" });
      case "Enter":
        handled();
        if (row) choose(row);
        return;
    }
    if (event.key.length !== 1) return;
    const now = Date.now();
    const buffer = now - typed.current.at > TYPE_AHEAD_MS ? "" : typed.current.text;
    if (event.key === " " && buffer === "") {
      handled();
      if (row) choose(row);
      return;
    }
    handled();
    const text = buffer + event.key;
    typed.current = { text, at: now };
    const found = typeAhead(rows, activeIndex, text, text.length > 1);
    if (found !== -1) setActiveKey(rows[found]!.key);
  };

  const height = viewHeight || FALLBACK_HEIGHT;
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);
  const drawn: number[] = [];
  for (let i = first; i < last; i++) drawn.push(i);
  // The active row stays drawn even when it has scrolled away, so the tree never loses it.
  if (activeIndex >= 0 && activeIndex < rows.length && (activeIndex < first || activeIndex >= last)) drawn.push(activeIndex);

  const anyApplied = marks !== undefined && Object.values(marks).some((m) => m.applied === true);
  const anyPending = marks !== undefined && Object.values(marks).some((m) => m.pending === true);
  const markOf = (node: Node) => {
    const id = typeof node.id === "string" ? node.id : "";
    return marks !== undefined && id !== "" && Object.hasOwn(marks, id) ? marks[id] : undefined;
  };

  const renderRow = (index: number): ReactNode => {
    const row = rows[index]!;
    const selected = row.key === chosenKey;
    const mark = markOf(row.node);
    return (
      <div
        key={row.key}
        id={domId(treeId, row.key)}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-setsize={row.setSize}
        aria-posinset={row.posInSet}
        aria-expanded={row.hasChildren ? row.expanded : undefined}
        aria-selected={selected}
        aria-label={row.label}
        onClick={() => choose(row)}
        style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT, paddingLeft: 8 + Math.min(row.depth, 24) * 16 }}
        className={`absolute right-0 left-0 box-border flex cursor-pointer items-center gap-1.5 pr-3 text-[13px] ${
          selected ? "bg-accent-soft font-semibold shadow-[inset_2px_0_0_var(--color-accent)]" : "font-normal hover:bg-ground"
        } ${index === activeIndex ? "atelier-tree-active" : ""}`}
      >
        {row.hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`${row.expanded ? "Collapse" : "Expand"} ${row.label}`}
            onClick={(event) => {
              event.stopPropagation();
              toggle(row.key, !row.expanded);
            }}
            className="-mx-1 flex h-8 w-6 shrink-0 cursor-pointer items-center justify-center text-ink-muted"
          >
            {row.expanded ? <TwistyOpenIcon /> : <TwistyClosedIcon />}
          </button>
        ) : (
          <span aria-hidden="true" className="w-4 shrink-0" />
        )}
        <KindIcon kind={row.kind} className={`shrink-0 ${row.kind === "component" ? "text-accent" : "text-ink-muted"}`} />
        <span className="min-w-0 truncate whitespace-nowrap">{row.label}</span>
        {mark?.applied ? <i role="img" aria-label="Edited by an agent" className="size-2 shrink-0 rounded-full" style={{ background: APPLIED }} /> : null}
        {mark?.pending ? (
          <i role="img" aria-label="Suggestion waiting" className="box-border size-2 shrink-0 rounded-full border-2" style={{ borderColor: PENDING }} />
        ) : null}
        {selected ? (
          <span className="ml-auto flex shrink-0">
            {/* Atelier has no hide or lock yet: shown as the design has them, but off, with the reason. */}
            <button
              type="button"
              tabIndex={-1}
              aria-disabled="true"
              aria-label="Hide layer"
              title="Atelier can't hide layers yet"
              onClick={(event) => event.stopPropagation()}
              className="flex size-8 cursor-not-allowed items-center justify-center text-ink-muted opacity-60"
            >
              <EyeIcon />
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-disabled="true"
              aria-label="Lock layer"
              title="Atelier can't lock layers yet"
              onClick={(event) => event.stopPropagation()}
              className="flex size-8 cursor-not-allowed items-center justify-center text-ink-muted opacity-60"
            >
              <LockIcon />
            </button>
          </span>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 py-2">
        <label className="atelier-field flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control border border-line bg-ground px-2 text-[13px] text-ink-muted">
          <SearchIcon className="shrink-0" />
          <input
            aria-label="Filter layers"
            placeholder="Filter layers"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="atelier-bare-input min-w-0 flex-1 border-0 bg-transparent text-ink"
          />
        </label>
        <button
          type="button"
          aria-label="Collapse all layers"
          title="Collapse all layers"
          onClick={() => setOpen(() => EMPTY)}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-control border border-line bg-surface text-ink-muted hover:bg-ground"
        >
          <CollapseAllIcon />
        </button>
      </div>
      <p role="status" className="sr-only">
        {query.trim() === "" ? "" : `${built.matches} ${built.matches === 1 ? "layer matches" : "layers match"}`}
      </p>
      <div
        ref={scroller}
        role="tree"
        tabIndex={0}
        aria-label={`Layers of ${boardName}`}
        aria-activedescendant={rows[activeIndex] ? domId(treeId, rows[activeIndex]!.key) : undefined}
        onKeyDown={onKeyDown}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        className="atelier-tree relative min-h-0 flex-1 overflow-y-auto"
      >
        <div style={{ height: rows.length * ROW_HEIGHT, position: "relative" }}>{drawn.map(renderRow)}</div>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-ink-muted">
          {artboards.length === 0 ? "This board has no layers yet." : "No layer has that name."}
        </p>
      ) : null}
      {built.truncated ? <p className="px-4 py-1 text-[12px] text-ink-muted">Only the first layers of a very large board are listed.</p> : null}
      <div className="flex shrink-0 flex-col gap-1.5 border-t border-line px-4 py-3 text-[12px] leading-4 text-ink-muted">
        {anyApplied ? (
          <span className="flex items-center gap-1.5">
            <i aria-hidden="true" className="size-2 rounded-full" style={{ background: APPLIED }} />
            Applied by an agent
          </span>
        ) : null}
        {anyPending ? (
          <span className="flex items-center gap-1.5">
            <i aria-hidden="true" className="box-border size-2 rounded-full border-2" style={{ borderColor: PENDING }} />
            Suggestion waiting
          </span>
        ) : null}
        <span>
          {total} {total === 1 ? "layer" : "layers"} · {located ? 1 : 0} selected
        </span>
      </div>
    </div>
  );
}

const EMPTY: ReadonlySet<string> = new Set();

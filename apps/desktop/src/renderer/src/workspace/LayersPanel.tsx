import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { BOARD_LIMITS } from "@atelier/schema";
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
import { CLICK_SLOP_PX } from "../canvas/view.ts";
import { moveProblem } from "./gestureOps.ts";
import { autoScrollDelta, remapOpen, ROW_HEIGHT, rowDrop, siblingMove } from "./layersDnd.ts";
import type { RowDrop } from "./layersDnd.ts";
import { buildRows, moveActive, pathKeys, rowKey, selectedKey, typeAhead } from "./layersTree.ts";
import type { NodeKind, TreeMove, TreeRow } from "./layersTree.ts";

/** Which layers an agent edited (`applied`) or has a suggestion waiting for (`pending`), by node id. Empty until agents arrive. */
export type LayerMarks = Record<
  string,
  {
    applied?: boolean;
    pending?: boolean;
    /** The agent that changed it last, named by its dot. */
    appliedBy?: string;
  }
>;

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
  /**
   * Saves a move: the part goes into that frame at that place (the place counts the part itself when it is already
   * there). Without it the panel is read-only: no dragging, no Alt+arrows.
   */
  onMove?: (nodeId: string, parentId: string, index: number) => Promise<boolean> | void;
  /** Saves a new name. Without it, layers can't be renamed here. */
  onRename?: (nodeId: string, name: string) => Promise<boolean> | void;
  /** Says why a move can't be done. */
  onRefuse?: (message: string) => void;
  /** A line above the layer count in the footer ("2 sources · 13 notes" on a Research board). */
  footerNote?: string | null;
  /** A Flows board in its flow view: the panel says steps and flows, and its last line is this ("8 steps · 2 flows"). */
  flowCounts?: string | null;
  /**
   * A Handoff board: a computed group above the board's own layers (one row per screen of the project). It is not made
   * of layers, so nothing in it can be renamed, moved or deleted.
   */
  statusGroup?: ReactNode;
  /** The line the status group adds to the footer ("12 screens"). */
  statusCount?: string | null;
};

export { ROW_HEIGHT };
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
type DragView = { key: string; nodeId: string; label: string; x: number; y: number; drop: RowDrop | null; problem: string | null };
type DragState = { row: TreeRow; startX: number; startY: number; started: boolean };

export function LayersPanel({ board, artboards, located, onSelect, onReveal, marks, onMove, onRename, onRefuse, footerNote, flowCounts = null, statusGroup = null, statusCount = null }: LayersPanelProps) {
  const treeId = useId();
  const boardName = board.name.trim() === "" ? "this board" : board.name;
  const [query, setQuery] = useState("");
  // What is open, by board: switching boards or tabs keeps each board's own.
  const [openByBoard, setOpenByBoard] = useState<Record<string, ReadonlySet<string>>>({});
  // On the flow view the flows start open, so the steps are in sight.
  const flowView = flowCounts !== null;
  const defaultOpen = useMemo<ReadonlySet<string>>(() => (flowView ? new Set(artboards.map((_a, i) => rowKey(i, []))) : EMPTY), [flowView, artboards]);
  const open = (Object.hasOwn(openByBoard, board.id) ? openByBoard[board.id] : undefined) ?? defaultOpen;
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const typed = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const [renaming, setRenaming] = useState<{ key: string; nodeId: string; value: string } | null>(null);
  const renameDone = useRef(false);
  const [drag, setDrag] = useState<DragView | null>(null);
  const dragState = useRef<DragState | null>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  const pointerAt = useRef({ x: 0, y: 0 });
  const suppressClick = useRef(false);

  const setOpen = useCallback(
    (update: (before: ReadonlySet<string>) => ReadonlySet<string>) =>
      setOpenByBoard((all) => ({ ...all, [board.id]: update((Object.hasOwn(all, board.id) ? all[board.id] : undefined) ?? defaultOpen) })),
    [board.id, defaultOpen],
  );

  // Row keys are made of child positions, so when parts move (a drag, Alt+arrows, an agent's edit) each open row is
  // carried to where its part is now. A different board's parts are not compared.
  const lastArtboards = useRef({ boardId: board.id, artboards });
  useLayoutEffect(() => {
    const before = lastArtboards.current;
    lastArtboards.current = { boardId: board.id, artboards };
    if (before.boardId !== board.id || before.artboards === artboards) return;
    setOpenByBoard((all) => {
      const now = Object.hasOwn(all, board.id) ? all[board.id] : undefined;
      if (now === undefined) return all;
      const next = remapOpen(before.artboards, artboards, now);
      return next === now ? all : { ...all, [board.id]: next };
    });
  }, [artboards, board.id]);

  const built = useMemo(() => buildRows(artboards, open, query), [artboards, open, query]);
  const { rows, total } = built;
  const filtering = query.trim() !== "";
  const editable = onMove !== undefined;
  const latest = useRef({ rows, board, onMove, onRefuse });
  latest.current = { rows, board, onMove, onRefuse };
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
    if (suppressClick.current) return;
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

  const startRename = (row: TreeRow) => {
    if (onRename === undefined) return;
    renameDone.current = false;
    setActiveKey(row.key);
    setRenaming({ key: row.key, nodeId: row.node.id, value: typeof row.node.name === "string" && row.node.name !== "" ? row.node.name : row.label });
  };
  const finishRename = (save: boolean, byBlur = false) => {
    if (renameDone.current) return;
    renameDone.current = true;
    const current = renaming;
    setRenaming(null);
    // Enter and Escape give the keyboard back to the tree; leaving by clicking elsewhere leaves it where the person put it.
    if (!byBlur) scroller.current?.focus({ preventScroll: true });
    if (!save || current === null) return;
    const name = current.value.trim();
    const row = rows.find((r) => r.key === current.key);
    if (name === "" || (row !== undefined && name === row.node.name)) return;
    void onRename?.(current.nodeId, name);
  };
  /** Moves a part, saying why not when it can't go there. */
  const requestMove = (nodeId: string, parentId: string, index: number) => {
    const problem = moveProblem(board, nodeId, parentId);
    if (problem !== null) {
      onRefuse?.(problem);
      return;
    }
    void onMove?.(nodeId, parentId, index);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) return;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation(); // the workspace's keys (V, H, Space...) are not for the tree
    };
    if (event.altKey) {
      // Alt+Up and Alt+Down move the active part one place among its siblings.
      if (event.shiftKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown") || !editable) return;
      handled();
      const row = rows[activeIndex];
      if (row === undefined) return;
      const target = siblingMove(rows, activeIndex, board.root, event.key === "ArrowUp" ? -1 : 1);
      if (target !== null) requestMove(row.node.id, target.parentId, target.index);
      return;
    }
    if (event.key === "F2") {
      handled();
      const row = rows[activeIndex];
      if (row !== undefined && onRename !== undefined) startRename(row);
      return;
    }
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
  // So does the row being renamed: its field must not unmount while it has the keyboard.
  const renamingIndex = renaming === null ? -1 : rows.findIndex((r) => r.key === renaming.key);
  if (renamingIndex !== -1 && !drawn.includes(renamingIndex)) drawn.push(renamingIndex);

  const markOf = (node: Node) => {
    const id = typeof node.id === "string" ? node.id : "";
    return marks !== undefined && id !== "" && Object.hasOwn(marks, id) ? marks[id] : undefined;
  };
  // A legend line shows only while its mark is in the list: parts that are gone, or folded away, don't count.
  // (Looked up in `rows`, not in what is drawn: the legend changes the tree's height, so that could flicker.)
  const anyApplied = marks !== undefined && rows.some((r) => markOf(r.node)?.applied === true);
  const anyPending = marks !== undefined && rows.some((r) => markOf(r.node)?.pending === true);

  // ---- dragging a layer ----
  /** What the pointer means over the tree right now: the place it would go, or why it can't. */
  const dropAt = (x: number, y: number, nodeId: string): { drop: RowDrop | null; problem: string | null } => {
    const el = scroller.current;
    const { rows: now, board: current } = latest.current;
    if (el === null) return { drop: null, problem: null };
    const rect = el.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return { drop: null, problem: null };
    const inTree = y - rect.top + el.scrollTop;
    const index = Math.floor(inTree / ROW_HEIGHT);
    if (index < 0 || index >= now.length) return { drop: null, problem: null };
    const drop = rowDrop(now, index, inTree - index * ROW_HEIGHT, current.root);
    return { drop, problem: drop === null ? null : moveProblem(current, nodeId, drop.parentId) };
  };
  const endDrag = () => {
    dragCleanup.current?.();
    dragCleanup.current = null;
    dragState.current = null;
    setDrag(null);
  };
  const beginPress = (event: ReactPointerEvent<HTMLDivElement>, row: TreeRow) => {
    if (!editable || filtering || renaming !== null || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (row.node === board.root || (event.target instanceof Element && event.target.closest("button, input") !== null)) return;
    dragCleanup.current?.();
    const state: DragState = { row, startX: event.clientX, startY: event.clientY, started: false };
    dragState.current = state;
    pointerAt.current = { x: event.clientX, y: event.clientY };
    let frame = 0;
    const view = (): DragView => {
      const at = pointerAt.current;
      return { key: row.key, nodeId: row.node.id, label: row.label, x: at.x, y: at.y, ...dropAt(at.x, at.y, row.node.id) };
    };
    const tick = () => {
      if (!state.started) return;
      const el = scroller.current;
      if (el !== null) {
        const rect = el.getBoundingClientRect();
        const delta = autoScrollDelta(pointerAt.current.y, rect.top, rect.bottom);
        if (delta !== 0) {
          el.scrollTop += delta;
          setScrollTop(el.scrollTop);
          setDrag(view());
        }
      }
      frame = requestAnimationFrame(tick);
    };
    const onMovePointer = (e: PointerEvent) => {
      pointerAt.current = { x: e.clientX, y: e.clientY };
      if (!state.started) {
        if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) <= CLICK_SLOP_PX) return;
        state.started = true;
        if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(tick);
      }
      setDrag(view());
    };
    const onUp = (e: PointerEvent) => {
      pointerAt.current = { x: e.clientX, y: e.clientY };
      const wasDrag = state.started;
      const end = wasDrag ? dropAt(e.clientX, e.clientY, row.node.id) : { drop: null, problem: null };
      endDrag();
      if (!wasDrag) return;
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      if (end.problem !== null) latest.current.onRefuse?.(end.problem);
      else if (end.drop !== null) void latest.current.onMove?.(row.node.id, end.drop.parentId, end.drop.index);
    };
    const cancel = () => endDrag();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      endDrag();
    };
    window.addEventListener("pointermove", onMovePointer);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey, true);
    dragCleanup.current = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMovePointer);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey, true);
    };
  };
  // Leaving the panel mid-drag lets go of the listeners.
  useEffect(() => () => dragCleanup.current?.(), []);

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
        onPointerDown={(event) => beginPress(event, row)}
        onDoubleClick={(event) => {
          if (onRename === undefined || (event.target instanceof Element && event.target.closest("button, input") !== null)) return;
          startRename(row);
        }}
        style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT, paddingLeft: 8 + Math.min(row.depth, 24) * 16 }}
        className={`absolute right-0 left-0 box-border flex cursor-pointer items-center gap-1.5 pr-3 text-[13px] ${
          selected ? "bg-accent-soft font-semibold shadow-[inset_2px_0_0_var(--color-accent)]" : "font-normal hover:bg-ground"
        } ${index === activeIndex ? "atelier-tree-active" : ""} ${drag !== null && drag.key === row.key ? "opacity-50" : ""}`}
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
        {renaming !== null && renaming.key === row.key ? (
          <input
            aria-label={`Rename ${row.label}`}
            autoFocus
            value={renaming.value}
            maxLength={BOARD_LIMITS.nameLength}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setRenaming({ ...renaming, value: event.target.value })}
            onBlur={() => finishRename(true, true)}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              // Typing here is not for the tree (type-ahead, arrows) nor for the workspace's keys.
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                finishRename(true);
              } else if (event.key === "Escape") {
                event.preventDefault();
                finishRename(false);
              }
            }}
            className="atelier-bare-input h-6 min-w-0 flex-1 rounded-control border border-line-control bg-surface px-1.5 text-[13px] font-normal text-ink"
          />
        ) : (
          <span className="min-w-0 truncate whitespace-nowrap">{row.label}</span>
        )}
        {mark?.applied ? <i
            role="img"
            aria-label={mark.appliedBy ? `Edited by ${mark.appliedBy}` : "Edited by an agent"}
            title={mark.appliedBy ? `Edited by ${mark.appliedBy}` : "Edited by an agent"}
            className="size-2 shrink-0 rounded-full"
            style={{ background: APPLIED }}
          /> : null}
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
      {statusGroup}
      <div className="flex shrink-0 items-center gap-2 px-3 py-2">
        <label className="atelier-field flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control border border-line bg-ground px-2 text-[13px] text-ink-muted">
          <SearchIcon className="shrink-0" />
          <input
            aria-label={flowCounts === null ? "Filter layers" : "Filter steps"}
            placeholder={flowCounts === null ? "Filter layers" : "Filter steps"}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="atelier-bare-input min-w-0 flex-1 border-0 bg-transparent text-ink"
          />
        </label>
        <button
          type="button"
          aria-label={flowCounts === null ? "Collapse all layers" : "Collapse all flows"}
          title={flowCounts === null ? "Collapse all layers" : "Collapse all flows"}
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
        aria-label={flowCounts === null ? `Layers of ${boardName}` : `Flows of ${boardName}`}
        aria-activedescendant={rows[activeIndex] ? domId(treeId, rows[activeIndex]!.key) : undefined}
        onKeyDown={onKeyDown}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        className="atelier-tree relative min-h-0 flex-1 overflow-y-auto"
      >
        <div style={{ height: rows.length * ROW_HEIGHT, position: "relative" }}>
          {drawn.map(renderRow)}
          {drag !== null && drag.drop !== null ? <DropMark drop={drag.drop} blocked={drag.problem !== null} /> : null}
        </div>
      </div>
      {drag !== null ? (
        <div
          aria-hidden="true"
          style={{ left: drag.x + 12, top: drag.y + 8 }}
          className="pointer-events-none fixed z-50 max-w-[220px] truncate rounded-control border border-line bg-surface px-2 py-1 text-[12px] font-medium text-ink shadow-md"
        >
          {drag.label}
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-ink-muted">
          {flowCounts !== null
            ? artboards.length === 0
              ? "This board has no flows yet."
              : "No step has that name."
            : artboards.length === 0
              ? "This board has no layers yet."
              : "No layer has that name."}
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
        {footerNote ? <span data-testid="layers-footer-note">{footerNote}</span> : null}
        {statusCount !== null ? <span data-testid="handoff-count">{statusCount}</span> : null}
        {flowCounts !== null ? (
          <span data-testid="flow-counts">{flowCounts}</span>
        ) : (
          <span>
            {total} {total === 1 ? "layer" : "layers"} · {located ? 1 : 0} selected
          </span>
        )}
      </div>
    </div>
  );
}

const EMPTY: ReadonlySet<string> = new Set();

const DROP_OK = "#b84a22";
const DROP_BLOCKED = "#B3362B";

/** Where a dragged layer would land: a line along a row's edge, or a box round the frame it would go into. Red when it can't. */
function DropMark({ drop, blocked }: { drop: RowDrop; blocked: boolean }) {
  const color = blocked ? DROP_BLOCKED : DROP_OK;
  const at = drop.indicator;
  if (at.type === "into") {
    return (
      <div
        data-layer-drop="into"
        aria-hidden="true"
        className="pointer-events-none absolute right-0 left-0 box-border rounded-control border-2"
        style={{ top: at.row * ROW_HEIGHT, height: ROW_HEIGHT, borderColor: color }}
      />
    );
  }
  return (
    <div
      data-layer-drop="line"
      aria-hidden="true"
      className="pointer-events-none absolute right-0 h-[3px] rounded-full"
      style={{ top: (at.row + (at.edge === "bottom" ? 1 : 0)) * ROW_HEIGHT - 1, left: 8 + Math.min(at.depth, 24) * 16, background: color }}
    />
  );
}

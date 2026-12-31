import { useCallback, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { artboardsOf } from "@atelier/schema";
import type { Board, BoardFlowReport, FlowArrow, Node } from "@atelier/schema";
import type { AgentCanvas } from "../canvas/AgentLayer.tsx";
import { useSize } from "../canvas/useSize.ts";
import { CanvasSurface } from "../canvas/CanvasSurface.tsx";
import type { CanvasController, CanvasViewport } from "../canvas/CanvasSurface.tsx";
import { changedArrows } from "../canvas/flowCanvas.ts";
import type { ArrowPick, FlowCanvas } from "../canvas/flowCanvas.ts";
import type { HandoffCanvas } from "../canvas/handoffCanvas.ts";
import type { InsertKind, Intent } from "../canvas/intents.ts";
import type { MeasuredSize } from "../canvas/Outline.tsx";
import type { RenderContext } from "../canvas/render/index.ts";
import { isEmptyRoot, locate } from "../canvas/selection.ts";
import type { Located, Selection } from "../canvas/selection.ts";
import { CloseIcon, FrameToolIcon, SwapIcon } from "../components/icons.tsx";
import { btnPrimary } from "../components/ui.ts";
import { clustersOf, labelCount, quoteIds } from "./researchView.ts";

/** What one pane shows: a board, worked out once by the workspace. */
export type PaneModel = {
  board: Board;
  artboards: Node[];
  /** The board's root has nothing on it. */
  empty: boolean;
  located: Located | null;
};

/** A pane that draws its Flows board as steps and arrows: the report it draws, and what the person can do on it. */
export type FlowPane = {
  report: BoardFlowReport;
  /** While a suggestion is compared: the report of the board as it would be. */
  previewReport: BoardFlowReport | null;
  selectedArrow: ArrowPick | null;
  onSelectArrow: (boardId: string, flowIndex: number, arrow: FlowArrow) => void;
  /** Drawn from one step to another by dragging: the first two are the flow's position and the step ids. */
  onConnect: (boardId: string, flowIndex: number, from: string, to: string) => void;
  /** The Frame tool was clicked on the flow view: add a step (to the flow at this artboard position, else the first). */
  onAddStep: (boardId: string, artboardIndex: number | null) => void;
};

export const boardTitle = (board: Board): string => (board.name.trim() === "" ? "Untitled board" : board.name);

/**
 * One pane: a canvas for one board, and in split view a 40px header with the board's name, its count, and
 * Swap and Close. Pressing anywhere in the pane focuses it. The canvas is keyed by the board, so each board keeps
 * its own view (the workspace hands back the one it remembers).
 */
export function Pane({
  index,
  model,
  split,
  focused,
  count,
  ctx,
  handMode,
  initialViewport,
  onViewport,
  onController,
  onActivate,
  onSelect,
  onMeasured,
  onSwap,
  onClose,
  focusMode,
  tool,
  onIntent,
  onRefuse,
  onInserted,
  onAddFrame,
  previewBoard = null,
  previewCtx,
  onPreviewSelect,
  onEndPreview,
  agent = null,
  onAsk,
  askReason,
  renderOver,
  quotesOnly = false,
  onShowAll,
  onAddCluster,
  flow = null,
  onTurnOnFlow,
  handoff = null,
}: {
  index: 0 | 1;
  model: PaneModel;
  split: boolean;
  focused: boolean;
  count: number;
  ctx: RenderContext;
  handMode: boolean;
  initialViewport: CanvasViewport | null;
  onViewport: (boardId: string, viewport: CanvasViewport) => void;
  onController: (index: 0 | 1, controller: CanvasController | null) => void;
  onActivate: (index: 0 | 1) => void;
  onSelect: (boardId: string, selection: Selection | null) => void;
  onMeasured: (index: 0 | 1, size: MeasuredSize | null) => void;
  onSwap: () => void;
  onClose: (index: 0 | 1) => void;
  /** Both panels are folded: the quick bar shows above the selection in this pane. */
  focusMode: { onOpenInspector: () => void } | null;
  /** The tool in use (`move`, `hand`, `frame`, `shape` or `text`). */
  tool: string;
  /** A gesture on this pane's board, to be saved. Resolves to whether it was saved. */
  onIntent: (boardId: string, intent: Intent) => Promise<boolean>;
  onRefuse: (message: string) => void;
  /** A part drawn with a tool was saved. */
  onInserted: (boardId: string, what: InsertKind, id: string) => void;
  /** The empty board's "Add a frame" button. */
  onAddFrame: (boardId: string) => void;
  /**
   * A suggestion being compared: the board as it would be, drawn read-only in place of this one, with a "Preview" label.
   * Only the canvas shows it; the panels and the keys still work on the real board.
   */
  previewBoard?: Board | null;
  /** The render context of the previewed board: its components are looked up in the project as it would be. */
  previewCtx?: RenderContext;
  /** Something was chosen on the preview: the workspace ends the preview and selects it if the real board has it. */
  onPreviewSelect?: (boardId: string, selection: Selection | null) => void;
  onEndPreview?: () => void;
  /** The agent's marks over this canvas. */
  agent?: AgentCanvas | null;
  onAsk?: () => void;
  askReason?: string;
  /** Things drawn over the pane's bottom edge (the prompt bar), given the pane's height. */
  renderOver?: (paneHeight: number) => ReactNode;
  /** Research board: "Show quotes only" is on. The canvas then only shows and selects, and a pill says how to turn it off. */
  quotesOnly?: boolean;
  onShowAll?: (boardId: string) => void;
  /** Research board with nothing on it: "Add a cluster". */
  onAddCluster?: (boardId: string) => void;
  /** A Flows board shown as steps and arrows. Without it the board is the ordinary canvas. */
  flow?: FlowPane | null;
  /** A Flows board shown as the ordinary canvas: the quiet line "Draw arrows between steps" turns the flow view on. */
  onTurnOnFlow?: (boardId: string) => void;
  /** A Handoff board: its status panel, drawn above the board's own artboards (which stay as editable as on any board). */
  handoff?: HandoffCanvas | null;
}) {
  const { board, artboards, empty, located } = model;
  const title = boardTitle(board);
  const boardId = board.id;
  const viewport = useCallback((v: CanvasViewport) => onViewport(boardId, v), [onViewport, boardId]);
  const controller = useCallback((c: CanvasController | null) => onController(index, c), [onController, index]);
  const select = useCallback((s: Selection | null) => onSelect(boardId, s), [onSelect, boardId]);
  const measured = useCallback((size: MeasuredSize | null) => onMeasured(index, size), [onMeasured, index]);
  const activate = useCallback(() => onActivate(index), [onActivate, index]);
  const intent = useCallback((i: Intent) => onIntent(boardId, i), [onIntent, boardId]);
  const inserted = useCallback((what: InsertKind, id: string) => onInserted(boardId, what, id), [onInserted, boardId]);
  const previewSelect = useCallback((s: Selection | null) => onPreviewSelect?.(boardId, s), [onPreviewSelect, boardId]);
  const noMeasure = useCallback(() => undefined, []);
  const box = useRef<HTMLDivElement>(null);
  const paneSize = useSize(box);

  // While a suggestion is compared, this canvas draws that board (the same canvas, so the view stays) and the selection
  // is found again in it. Nothing else changes: no edits come from it.
  const previewing = previewBoard !== null && !isEmptyRoot(previewBoard.root);
  const shownBoard = previewing ? previewBoard : board;
  const shownArtboards = useMemo(() => (previewing ? artboardsOf(previewBoard) : artboards), [previewing, previewBoard, artboards]);
  const shownLocated = useMemo(
    () => (previewing ? locate(shownArtboards, located === null ? null : { id: located.node.id, artboardId: String(located.artboard.id), artboardIndex: located.artboardIndex }) : located),
    [previewing, shownArtboards, located],
  );

  // A Research board's clusters, read from what is drawn (so a previewed board counts its own notes). They give the
  // artboard labels their "Name · 6", and say which texts "Show quotes only" keeps.
  const research = board.kind === "research";
  const clusters = useMemo(() => (research && !empty ? clustersOf(shownArtboards) : []), [research, empty, shownArtboards]);
  const counts = useMemo(() => {
    if (clusters.length === 0) return undefined;
    const out: (string | null)[] = shownArtboards.map(() => null);
    for (const c of clusters) out[c.artboardIndex] = labelCount(c);
    return out;
  }, [clusters, shownArtboards]);
  const quotesShown = research && quotesOnly && clusters.length > 0;
  const baseCtx = previewing && previewCtx !== undefined ? previewCtx : ctx;
  const drawCtx = useMemo<RenderContext>(() => (quotesShown ? { ...baseCtx, quotes: quoteIds(clusters) } : baseCtx), [quotesShown, baseCtx, clusters]);
  // While only the quotes are shown the canvas is a view: nothing is drawn, moved or typed into what can't be seen.
  const editable = !previewing && !quotesShown;

  // The flow view: the same canvas, drawing the report. While a suggestion is compared it draws the board as it would be,
  // with the arrows that changed marked, and nothing on it can be changed.
  const flowCanvas = useMemo<FlowCanvas | null>(() => {
    if (flow === null) return null;
    const shown = previewing && flow.previewReport !== null ? flow.previewReport : flow.report;
    return {
      report: shown,
      selectedArrow: flow.selectedArrow,
      onSelectArrow: (flowIndex, arrow) => flow.onSelectArrow(boardId, flowIndex, arrow),
      ...(editable ? { onConnect: (flowIndex: number, from: string, to: string) => flow.onConnect(boardId, flowIndex, from, to), onAddStep: (at: number | null) => flow.onAddStep(boardId, at) } : {}),
      ...(previewing && flow.previewReport !== null ? { changed: changedArrows(flow.report, flow.previewReport) } : {}),
    };
  }, [flow, previewing, editable, boardId]);

  return (
    <section
      aria-label={split ? `${title} board pane` : `${title} board`}
      data-pane={index}
      onPointerDownCapture={activate}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {split ? (
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line bg-surface pr-2 pl-3">
          <i
            aria-hidden="true"
            className={`box-border size-2 shrink-0 rounded-full ${focused ? "bg-accent" : "border-2 border-ink-muted"}`}
          />
          <h2 className="min-w-0 truncate text-[14px] font-semibold" title={title}>
            {title}
          </h2>
          <span className="shrink-0 text-[12px] text-ink-muted">
            {count}
            {focused ? " · Focused" : ""}
          </span>
          <div className="flex-1" />
          <button
            type="button"
            aria-label="Swap pane"
            title="Swap the two panes"
            onClick={onSwap}
            className="flex size-8 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
          >
            <SwapIcon />
          </button>
          <button
            type="button"
            aria-label={`Close ${title} pane`}
            title="Close this pane"
            onClick={() => onClose(index)}
            className="flex size-8 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
          >
            <CloseIcon />
          </button>
        </div>
      ) : null}
      <div ref={box} className="relative flex min-h-0 flex-1 flex-col">
      {empty && research && onAddCluster ? (
        <div className="flex flex-1 items-center justify-center bg-ground p-8">
          <div className="flex max-w-[44ch] flex-col items-center text-center">
            <p className="text-[16px] font-semibold">There are no clusters on this board yet</p>
            <p className="mt-1 text-[14px] leading-[22px] text-ink-muted">
              A cluster groups notes about one theme. Each note holds a quote and where it came from.
            </p>
            <button type="button" onClick={() => onAddCluster(boardId)} className={`${btnPrimary("lg")} mt-4`}>
              <FrameToolIcon />
              Add a cluster
            </button>
          </div>
        </div>
      ) : empty && board.kind === "flow" ? (
        <div className="flex flex-1 items-center justify-center bg-ground p-8">
          <div className="flex max-w-[44ch] flex-col items-center text-center">
            <p className="text-[16px] font-semibold">There are no flows on this board yet</p>
            <p className="mt-1 text-[14px] leading-[22px] text-ink-muted">A flow is a row of steps joined by arrows. Add one, then name the steps and join them.</p>
            <button type="button" onClick={() => onAddFrame(boardId)} className={`${btnPrimary("lg")} mt-4`}>
              <FrameToolIcon />
              Add a flow
            </button>
          </div>
        </div>
      ) : empty && handoff === null ? (
        <div className="flex flex-1 items-center justify-center bg-ground p-8">
          <div className="flex max-w-[44ch] flex-col items-center text-center">
            <p className="text-[16px] font-semibold">There's nothing on this board yet</p>
            <p className="mt-1 text-[14px] leading-[22px] text-ink-muted">
              Add a frame to start designing here. Screens added to this board in atelier.json will appear here too.
            </p>
            <button type="button" onClick={() => onAddFrame(boardId)} className={`${btnPrimary("lg")} mt-4`}>
              <FrameToolIcon />
              Add a frame
            </button>
          </div>
        </div>
      ) : (
        <CanvasSurface
          key={`${board.id}:${flowCanvas !== null ? "flow" : "canvas"}`}
          board={shownBoard}
          artboards={shownArtboards}
          ctx={drawCtx}
          located={shownLocated}
          onSelect={previewing ? previewSelect : select}
          onMeasured={previewing ? noMeasure : measured}
          handMode={handMode}
          initialViewport={initialViewport}
          onViewport={viewport}
          onController={controller}
          onActivate={activate}
          label={`Canvas: ${title}`}
          focusMode={focusMode}
          holdArrows={flowCanvas === null && !previewing && located !== null && located.ancestors.length === 0}
          flow={flowCanvas}
          panel={handoff}
          tool={editable ? tool : "move"}
          {...(editable ? { onIntent: intent, onRefuse, onInserted: inserted } : {})}
          {...(counts !== undefined ? { counts } : {})}
          agent={agent}
          {...(onAsk ? { onAsk } : {})}
          {...(askReason !== undefined ? { askReason } : {})}
        />
      )}
      {flow !== null && flowCanvas !== null && !previewing ? (
        <button
          type="button"
          data-testid="add-step"
          aria-disabled={editable ? undefined : "true"}
          title={editable ? "Add a step to the flow (the Frame tool does the same on a click)" : "A preview is only a picture. Stop it to add a step"}
          onClick={() => {
            if (editable) flow.onAddStep(boardId, null);
          }}
          className={`absolute top-3 right-3 z-30 flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[12px] font-medium shadow-float ${editable ? "cursor-pointer text-ink hover:bg-ground" : "cursor-not-allowed text-ink-muted opacity-60"}`}
        >
          <FrameToolIcon size={14} />
          Add step
        </button>
      ) : null}
      {empty && handoff !== null && !previewing ? (
        <button
          type="button"
          data-testid="handoff-add-frame"
          onClick={() => onAddFrame(boardId)}
          className="absolute bottom-24 left-3 z-30 flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[12px] font-medium text-ink-muted shadow-float hover:bg-ground hover:text-ink"
        >
          <FrameToolIcon size={14} />
          Add a frame
        </button>
      ) : null}
      {flowCanvas === null && !empty && board.kind === "flow" && onTurnOnFlow ? (
        <button
          type="button"
          data-testid="turn-on-flow"
          onClick={() => onTurnOnFlow(boardId)}
          className="absolute top-3 left-3 z-30 h-8 cursor-pointer rounded-full border border-line bg-surface px-3.5 text-[12px] font-medium text-ink-muted shadow-float hover:bg-ground hover:text-ink"
        >
          Draw arrows between steps
        </button>
      ) : null}
      {previewing ? (
        <div
          role="status"
          data-testid="preview-label"
          className="absolute top-3 left-1/2 z-30 flex h-8 max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-ink pr-1 pl-3.5 text-[12px] whitespace-nowrap text-white shadow-float"
        >
          <b className="font-semibold">Preview</b>
          <span className="truncate text-line">Nothing is saved</span>
          <button
            type="button"
            onClick={onEndPreview}
            className="h-6 shrink-0 cursor-pointer rounded-full px-2.5 text-[12px] font-medium text-white hover:bg-white/15"
          >
            Stop (Esc)
          </button>
        </div>
      ) : null}
      {quotesShown ? (
        <div
          role="status"
          data-testid="quotes-only-label"
          className="absolute top-3 left-3 z-30 flex h-8 max-w-[calc(100%-24px)] items-center gap-2 rounded-full border border-line bg-surface pr-1 pl-3.5 text-[12px] whitespace-nowrap shadow-float"
        >
          <b className="font-semibold">Showing quotes only</b>
          <span className="truncate text-ink-muted">Nothing is saved or hidden in the file</span>
          <button
            type="button"
            onClick={() => onShowAll?.(boardId)}
            className="h-6 shrink-0 cursor-pointer rounded-full bg-ground px-2.5 text-[12px] font-medium text-ink hover:bg-line"
          >
            Show everything
          </button>
        </div>
      ) : null}
      {renderOver ? renderOver(paneSize?.h ?? 0) : null}
      </div>
    </section>
  );
}

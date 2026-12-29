import { useCallback } from "react";
import type { Board, Node } from "@atelier/schema";
import { CanvasSurface } from "../canvas/CanvasSurface.tsx";
import type { CanvasController, CanvasViewport } from "../canvas/CanvasSurface.tsx";
import type { InsertKind, Intent } from "../canvas/intents.ts";
import type { MeasuredSize } from "../canvas/Outline.tsx";
import type { RenderContext } from "../canvas/render/index.ts";
import type { Located, Selection } from "../canvas/selection.ts";
import { CloseIcon, FrameToolIcon, SwapIcon } from "../components/icons.tsx";
import { btnPrimary } from "../components/ui.ts";

/** What one pane shows: a board, worked out once by the workspace. */
export type PaneModel = {
  board: Board;
  artboards: Node[];
  /** The board's root has nothing on it. */
  empty: boolean;
  located: Located | null;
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
      {empty ? (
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
          key={board.id}
          board={board}
          artboards={artboards}
          ctx={ctx}
          located={located}
          onSelect={select}
          onMeasured={measured}
          handMode={handMode}
          initialViewport={initialViewport}
          onViewport={viewport}
          onController={controller}
          onActivate={activate}
          label={`Canvas: ${title}`}
          focusMode={focusMode}
          holdArrows={located !== null && located.ancestors.length === 0}
          tool={tool}
          onIntent={intent}
          onRefuse={onRefuse}
          onInserted={inserted}
        />
      )}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { ReactFlow, ReactFlowProvider, useReactFlow, useViewportStore } from "@xyflow/react";
import type { Board, Node } from "@atelier/schema";
import { BODY_ATTR, LABEL_ATTR, nodeTypes } from "./ArtboardNode.tsx";
import type { ArtboardFlowNode } from "./ArtboardNode.tsx";
import { CanvasBus, CanvasBusContext, findRenderedElement } from "./bus.ts";
import { HoverOutline } from "./HoverOutline.tsx";
import { hitNode } from "./hit.ts";
import { quickFacts } from "./inspect.ts";
import { Outline } from "./Outline.tsx";
import type { Drawn, MeasuredSize, OutlineTarget } from "./Outline.tsx";
import { revealDelta } from "./overlay.ts";
import { flowNodeId, placeArtboards } from "./placement.ts";
import { SelectionOverlay } from "./SelectionOverlay.tsx";
import { domIdOf, selectionFor } from "./selection.ts";
import type { Located, Selection } from "./selection.ts";
import type { RenderContext } from "./render/index.ts";
import { CLICK_SLOP_PX, FIT_OPTIONS, KEY_PAN_PX, viewDuration } from "./view.ts";

/** `auto` is true while the view is still the automatic fit (the person hasn't panned or zoomed since); it is then fitted again when the pane changes size. */
export type CanvasViewport = { x: number; y: number; zoom: number; auto?: boolean };

/** What the toolbar and the keys can ask of one canvas. */
export type CanvasController = {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomTo: (zoom: number) => void;
  /** Fits every artboard, or just the artboard at that position. */
  fit: (artboardIndex?: number) => void;
  /** Moves keyboard focus onto the canvas itself. */
  focus: () => void;
  /** Pans, only when it is off screen, so a part comes into view. The zoom never changes. */
  reveal: (artboardIndex: number, domId: string) => void;
};

type SurfaceProps = {
  board: Board;
  artboards: Node[];
  ctx: RenderContext;
  located: Located | null;
  onSelect: (selection: Selection | null) => void;
  onMeasured: (size: MeasuredSize | null) => void;
  /** Hand tool (or Space held): a drag always pans and a click selects nothing. */
  handMode?: boolean;
  /** Where the view was left last time. With none, the artboards are fitted once they are measured. */
  initialViewport?: CanvasViewport | null;
  onViewport?: (viewport: CanvasViewport) => void;
  /** Called with the controller when the canvas is ready, and with null when it goes. */
  onController?: (controller: CanvasController | null) => void;
  /** The pointer went down inside this canvas (so a split view can move focus here). */
  onActivate?: () => void;
  /** Name for the canvas group; says which board it shows. */
  label?: string;
  /** Focus mode (both panels collapsed): the quick bar shows above the selection; its button opens the inspector. */
  focusMode?: { onOpenInspector: () => void } | null;
  /** An artboard is selected: the arrow keys move it (the workspace's key handler does that), so they don't pan the view. */
  holdArrows?: boolean;
};

const DOT = "#e4e0d5";
const GRID = 24;

/** The dot grid: dots keep their size at every zoom, and move with the pan. */
function Grid() {
  const x = useViewportStore((s) => s.transform[0]);
  const y = useViewportStore((s) => s.transform[1]);
  const mod = (n: number) => (Number.isFinite(n) ? ((n % GRID) + GRID) % GRID : 0);
  return (
    <div
      aria-hidden="true"
      data-testid="canvas-grid"
      style={{
        position: "absolute",
        inset: 0,
        zIndex: -1,
        pointerEvents: "none",
        backgroundImage: `radial-gradient(${DOT} 1px, transparent 1px)`,
        backgroundSize: `${GRID}px ${GRID}px`,
        backgroundPosition: `${mod(x)}px ${mod(y)}px`,
      }}
    />
  );
}

/** Tells the workspace where the view is, so it can show the zoom and remember it. */
function ViewportReporter({ onViewport, autoRef }: { onViewport: (viewport: CanvasViewport) => void; autoRef: React.RefObject<boolean> }) {
  const x = useViewportStore((s) => s.transform[0]);
  const y = useViewportStore((s) => s.transform[1]);
  const zoom = useViewportStore((s) => s.transform[2]);
  useEffect(() => {
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(zoom)) onViewport({ x, y, zoom, auto: autoRef.current });
  }, [x, y, zoom, onViewport, autoRef]);
  return null;
}

function Surface({
  board,
  artboards,
  ctx,
  located,
  onSelect,
  onMeasured,
  handMode = false,
  initialViewport = null,
  onViewport,
  onController,
  onActivate,
  label = "Board canvas",
  focusMode = null,
  holdArrows = false,
}: SurfaceProps) {
  const bus = useMemo(() => new CanvasBus(), []);
  const surface = useRef<HTMLDivElement>(null);
  const { zoomIn, zoomOut, zoomTo, getViewport, setViewport, fitView } = useReactFlow();
  // Read once: where the view starts. Later changes to the prop never move it.
  const [startAt] = useState(initialViewport);
  // True while the view is still the automatic fit. A view saved without the flag was set by the person.
  const autoRef = useRef(startAt === null || startAt.auto === true);
  const onViewportRef = useRef(onViewport);
  onViewportRef.current = onViewport;
  const setAuto = useCallback(
    (auto: boolean) => {
      if (autoRef.current === auto) return;
      autoRef.current = auto;
      onViewportRef.current?.({ ...getViewport(), auto });
    },
    [getViewport],
  );
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [measuredNow, setMeasuredNow] = useState<MeasuredSize | null>(null);
  const reportMeasured = useCallback(
    (size: MeasuredSize | null) => {
      setMeasuredNow(size);
      onMeasured(size);
    },
    [onMeasured],
  );
  const [widths, setWidths] = useState<Record<string, number>>({});
  // What React Flow measured for each artboard. New node objects carry it, or React Flow would hide them until measured again.
  const measuredBy = useRef(new Map<string, { width: number; height: number }>());
  const pressed = useRef<{ x: number; y: number } | null>(null);

  const positions = useMemo(() => placeArtboards(board, widths), [board, widths]);
  const nodes = useMemo<ArtboardFlowNode[]>(
    () =>
      artboards.map((node, index) => ({
        id: flowNodeId(index, String(node.id)),
        type: "artboard",
        position: positions[index] ?? { x: 0, y: 0 },
        measured: measuredBy.current.get(flowNodeId(index, String(node.id))),
        data: { node, ctx },
        // React Flow turns pointer events off on nodes that can't be dragged or selected.
        style: { pointerEvents: "all" },
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
      })),
    [artboards, positions, ctx],
  );

  // Hug-width artboards report their width once drawn; the row of unplaced artboards is spaced from it.
  const onNodesChange = useCallback((changes: { toArray(): { type: string; id?: string; dimensions?: { width: number; height: number } }[] }) => {
    const found: Record<string, number> = {};
    for (const change of changes.toArray()) {
      const d = change.type === "dimensions" ? change.dimensions : undefined;
      if (change.id === undefined || !d || !Number.isFinite(d.width) || !Number.isFinite(d.height) || d.width <= 0 || d.height <= 0) continue;
      measuredBy.current.set(change.id, { width: d.width, height: d.height });
      found[change.id] = Math.round(d.width * 100) / 100;
    }
    if (Object.keys(found).length === 0) return;
    setWidths((prev) => {
      let next = prev;
      for (const [id, w] of Object.entries(found)) {
        if (prev[id] !== w) {
          if (next === prev) next = { ...prev };
          next[id] = w;
        }
      }
      return next;
    });
  }, []);

  const moved = (event: { clientX: number; clientY: number }) => {
    const start = pressed.current;
    return start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP_PX;
  };

  const selectArtboardByKey = (key: string | null): Selection | null => {
    if (key === null) return null;
    const index = Number(key.slice(0, key.indexOf(":")));
    const artboard = artboards[index];
    if (!artboard || flowNodeId(index, String(artboard.id)) !== key) return null;
    return selectionFor(artboards, index, artboard);
  };

  const onClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const dragged = moved(event);
    pressed.current = null;
    if (handMode) return; // the hand only moves the view
    if (dragged || !(event.target instanceof Element)) return; // a pan is not a click
    const target = event.target;
    if (target.closest(".react-flow__attribution")) return;

    if (target.closest(`[${BODY_ATTR}]`)) {
      const hit = hitNode(target, artboards);
      const selection = hit ? selectionFor(artboards, hit.index, hit.node) : null;
      if (selection) onSelect(selection);
      return;
    }
    const label = target.closest(`[${LABEL_ATTR}]`);
    if (label) {
      const selection = selectArtboardByKey(label.getAttribute(LABEL_ATTR));
      if (selection) onSelect(selection);
      return;
    }
    onSelect(null); // the empty surface
  };

  // The attribution link is a real link; main refuses new windows, so open it in the person's browser.
  const onClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest(".react-flow__attribution a");
    if (!(link instanceof HTMLAnchorElement)) return;
    event.preventDefault();
    event.stopPropagation();
    void window.atelier.openExternal(link.href).catch(() => undefined);
  };

  const onPointerDownCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    pressed.current = { x: event.clientX, y: event.clientY };
    onActivate?.();
  };

  // The controller for the toolbar and the keys. It always acts on the latest view.
  const artboardsRef = useRef(artboards);
  artboardsRef.current = artboards;
  const duration = useRef(0);
  duration.current = viewDuration();
  useEffect(() => {
    if (!onController) return;
    onController({
      zoomIn: () => {
        setAuto(false);
        void zoomIn({ duration: duration.current });
      },
      zoomOut: () => {
        setAuto(false);
        void zoomOut({ duration: duration.current });
      },
      zoomTo: (zoom) => {
        setAuto(false);
        void zoomTo(zoom, { duration: duration.current });
      },
      fit: (artboardIndex) => {
        const artboard = artboardIndex === undefined ? undefined : artboardsRef.current[artboardIndex];
        const nodes = artboard && artboardIndex !== undefined ? [{ id: flowNodeId(artboardIndex, String(artboard.id)) }] : undefined;
        // Fitting everything is the automatic view; fitting one artboard is a choice.
        setAuto(nodes === undefined);
        void fitView({ ...FIT_OPTIONS, ...(nodes ? { nodes } : {}), duration: duration.current });
      },
      focus: () => surface.current?.focus({ preventScroll: true }),
      reveal: (artboardIndex, domId) => {
        const artboard = artboardsRef.current[artboardIndex];
        const box = surface.current?.getBoundingClientRect();
        const body = artboard ? bus.body(flowNodeId(artboardIndex, String(artboard.id))) : null;
        const element = findRenderedElement(body, domId);
        if (!box || !element) return;
        const rect = element.getBoundingClientRect();
        const delta = revealDelta({ x: rect.left - box.left, y: rect.top - box.top, w: rect.width, h: rect.height }, { w: box.width, h: box.height });
        if (delta.x === 0 && delta.y === 0) return;
        setAuto(false);
        const v = getViewport();
        void setViewport({ x: v.x + delta.x, y: v.y + delta.y, zoom: v.zoom }, { duration: duration.current });
      },
    });
    return () => onController(null);
  }, [onController, zoomIn, zoomOut, zoomTo, fitView, setAuto, bus, getViewport, setViewport]);

  // The pane changed size (Single or Split, a panel folded or opened, the window resized): while the view is still
  // the automatic fit it is fitted again. React Flow's own measure of its box is what is watched, so the fit uses
  // the new size. A view the person set is never moved.
  const paneW = useViewportStore((s) => s.width);
  const paneH = useViewportStore((s) => s.height);
  const sized = useRef(false);
  useEffect(() => {
    if (!(paneW > 0 && paneH > 0)) return;
    const first = !sized.current;
    sized.current = true;
    if (first && startAt === null) return; // React Flow makes the first fit itself
    if (autoRef.current) void fitView({ ...FIT_OPTIONS, duration: 0 });
  }, [paneW, paneH, fitView, startAt]);

  // With the canvas itself focused: arrows pan, + and - zoom, 0 fits everything.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    if (holdArrows && event.key.startsWith("Arrow")) return;
    const duration = viewDuration();
    const pan = (dx: number, dy: number) => {
      setAuto(false);
      const v = getViewport();
      void setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom }, { duration });
    };
    switch (event.key) {
      case "ArrowLeft":
        pan(KEY_PAN_PX, 0);
        break;
      case "ArrowRight":
        pan(-KEY_PAN_PX, 0);
        break;
      case "ArrowUp":
        pan(0, KEY_PAN_PX);
        break;
      case "ArrowDown":
        pan(0, -KEY_PAN_PX);
        break;
      case "+":
      case "=":
        setAuto(false);
        void zoomIn({ duration });
        break;
      case "-":
      case "_":
        setAuto(false);
        void zoomOut({ duration });
        break;
      case "0":
        setAuto(true);
        void fitView({ ...FIT_OPTIONS, duration });
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const target: OutlineTarget | null = located
    ? {
        bodyKey: flowNodeId(located.artboardIndex, String(located.artboard.id)),
        domId: domIdOf(located.node),
        isArtboard: located.ancestors.length === 0,
      }
    : null;
  const quick = focusMode && located ? quickFacts(located, ctx, drawn?.radius ?? null) : null;

  return (
    <CanvasBusContext.Provider value={bus}>
      <div className="relative h-full min-h-0 min-w-0 flex-1 bg-ground">
        <div
          ref={surface}
          role="group"
          aria-label={`${label}. Arrow keys move the view, plus and minus zoom, 0 fits every artboard.`}
          tabIndex={0}
          data-testid="canvas-surface"
          className={`atelier-canvas absolute inset-0 ${handMode ? "atelier-hand" : ""}`}
          onPointerDownCapture={onPointerDownCapture}
          onClickCapture={onClickCapture}
          onClick={onClick}
          onKeyDown={onKeyDown}
        >
          <ReactFlow<ArtboardFlowNode>
            nodes={nodes}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            panOnScroll
            // Only a move the person made (a drag, a wheel, a pinch) has an event; a fit or a zoom button has none.
            onMoveStart={(event) => {
              if (event) setAuto(false);
            }}
            zoomOnDoubleClick={false}
            minZoom={0.05}
            maxZoom={4}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            // React Flow fits once, when the artboards are first measured; a reload never moves the view again.
            // A view that was remembered is used as it was.
            fitView={startAt === null}
            fitViewOptions={FIT_OPTIONS}
            defaultViewport={startAt ?? { x: 40, y: 80, zoom: 1 }}
          >
            <Grid />
            <Outline target={target} revision={ctx} onMeasured={reportMeasured} onDrawn={setDrawn} />
            {onViewport ? <ViewportReporter onViewport={onViewport} autoRef={autoRef} /> : null}
          </ReactFlow>
        </div>
        <HoverOutline
          surface={surface}
          artboards={artboards}
          enabled={!handMode}
          selected={target ? { artboardIndex: located!.artboardIndex, domId: target.domId } : null}
        />
        <SelectionOverlay drawn={drawn} quick={quick} onOpenInspector={() => focusMode?.onOpenInspector()} />
      </div>
    </CanvasBusContext.Provider>
  );
}

/** The pan-and-zoom surface with one node per artboard and the selection outline. The toolbar is the workspace's. */
export function CanvasSurface(props: SurfaceProps) {
  return (
    <ReactFlowProvider>
      <Surface {...props} />
    </ReactFlowProvider>
  );
}

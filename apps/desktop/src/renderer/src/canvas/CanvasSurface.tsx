import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { ReactFlow, ReactFlowProvider, useReactFlow, useViewportStore } from "@xyflow/react";
import { findNode } from "@atelier/schema";
import type { Board, Node } from "@atelier/schema";
import { freshNodeId } from "../workspace/gestureOps.ts";
import { PANEL_W } from "../workspace/handoffView.ts";
import { readText } from "../workspace/fieldOps.ts";
import { BODY_ATTR, LABEL_ATTR, nodeTypes } from "./ArtboardNode.tsx";
import type { ArtboardFlowNode } from "./ArtboardNode.tsx";
import { ARROW_ATTR, FLOW_ATTR, flowNodeTypes } from "./FlowNode.tsx";
import type { FlowBoxNode, LegendNode } from "./FlowNode.tsx";
import { stackFlows } from "./flowCanvas.ts";
import type { FlowCanvas } from "./flowCanvas.ts";
import { PANEL_NODE_ID, panelPlace } from "./handoffCanvas.ts";
import type { HandoffCanvas } from "./handoffCanvas.ts";
import { PANEL_ATTR, handoffNodeTypes } from "./HandoffPanel.tsx";
import type { HandoffNode } from "./HandoffPanel.tsx";
import { CanvasBus, CanvasBusContext, findRenderedElement } from "./bus.ts";
import { AgentLayer } from "./AgentLayer.tsx";
import type { AgentCanvas } from "./AgentLayer.tsx";
import { GestureOverlay } from "./GestureOverlay.tsx";
import { HoverOutline } from "./HoverOutline.tsx";
import { hitNode } from "./hit.ts";
import type { DropSpec, InsertKind, IntentHandler, Placement, PointerSpot } from "./intents.ts";
import { quickFacts } from "./inspect.ts";
import { Outline } from "./Outline.tsx";
import type { Drawn, MeasuredSize, OutlineTarget } from "./Outline.tsx";
import { revealDelta } from "./overlay.ts";
import { flowNodeId, placeArtboards } from "./placement.ts";
import { SelectionOverlay } from "./SelectionOverlay.tsx";
import { TextEditor } from "./TextEditor.tsx";
import type { TextTarget } from "./TextEditor.tsx";
import { domIdOf, selectionFor } from "./selection.ts";
import type { Located, Selection } from "./selection.ts";
import { breakpointFor, isSheetArtboard } from "./render/index.ts";
import type { RenderContext } from "./render/index.ts";
import { useGestures } from "./useGestures.ts";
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
  /** Opens the in-place editor on a text part (by id). A part that is not drawn yet is opened as soon as it is. */
  editText: (nodeId: string, isNew?: boolean) => void;
  /** Where each artboard is drawn now, by artboard position (canvas units). */
  placements: () => Placement[];
  /** Pans, only when it is off screen, so the Handoff status panel comes into view. The zoom never changes. */
  revealPanel: () => void;
  /** A drag from the Assets panel is over the canvas: show where it would go (null hides it). */
  previewDrop: (spot: PointerSpot | null, spec: DropSpec) => void;
  /** The drag ended: add the part where the pointer is. False when the pointer is not over a frame. */
  commitDrop: (spot: PointerSpot, spec: DropSpec) => boolean;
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
  /** The tool in use: `move` (also the default), or `frame`, `shape` or `text` to draw. `hand` is `handMode`. */
  tool?: string;
  /** Saves what a gesture made. Without it the canvas only shows and selects. */
  onIntent?: IntentHandler;
  /** A gesture that can't be done says why. */
  onRefuse?: (message: string) => void;
  /** A part drawn with a tool was saved. */
  onInserted?: (what: InsertKind, id: string) => void;
  /** The agent's marks over this canvas (rings, the suggestion card). */
  agent?: AgentCanvas | null;
  /** The sparkle in the quick bar asks an agent about the selection; `askReason` says why it can't right now. */
  onAsk?: () => void;
  askReason?: string;
  /** A short count shown after an artboard's name in place of its size (a Research cluster's notes), by artboard position. */
  counts?: readonly (string | null)[];
  /**
   * The flow view: the board's flows drawn as steps and arrows in place of its artboards. It is the same surface (zoom, fit,
   * keys, hand tool, reveal, outline, agent marks), but nothing is drawn, moved or typed on it.
   */
  flow?: FlowCanvas | null;
  /**
   * The Handoff board's status panel: one more node above the board's own artboards, which keep their places and stay as
   * editable as on any board. Pressing, drawing or dragging on the panel never makes, moves or selects a part.
   */
  panel?: HandoffCanvas | null;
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
  tool = "move",
  onIntent,
  onRefuse,
  onInserted,
  agent = null,
  onAsk,
  askReason,
  counts,
  flow = null,
  panel = null,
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

  const stacked = useMemo(() => (flow ? stackFlows(flow.report, artboards.length) : null), [flow?.report, artboards.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const positions = useMemo(() => (stacked ? stacked.byArtboard : placeArtboards(board, widths)), [stacked, board, widths]);
  const positionsRef = useRef<Placement[]>(positions);
  positionsRef.current = positions;

  const gestures = useGestures({
    surface,
    bus,
    board,
    artboards,
    placements: positions,
    located,
    drawn,
    tool: flow ? "move" : tool,
    handMode,
    getView: getViewport,
    // The flow view is not drawn on: the steps are added and joined by its own buttons and drags.
    onIntent: flow ? undefined : onIntent,
    onRefuse,
    onInserted,
    makeId: (base) => freshNodeId(board, base),
  });
  const gesturesRef = useRef(gestures);
  gesturesRef.current = gestures;
  const preview = gestures.preview;
  const movingArtboard = preview !== null && preview.kind === "artboard" ? preview : null;
  const drawing = !flow && (tool === "frame" || tool === "shape" || tool === "text");

  const chooseStep = useCallback(
    (artboardIndex: number, node: Node) => {
      const selection = selectionFor(artboards, artboardIndex, node);
      if (selection) onSelect(selection);
    },
    [artboards, onSelect],
  );
  const flowNodes = useMemo<(FlowBoxNode | LegendNode)[]>(() => {
    if (!flow || !stacked) return [];
    const out: (FlowBoxNode | LegendNode)[] = [];
    if (flow.report.flows.length > 0) {
      out.push({ id: "legend", type: "legend", position: { x: stacked.legend.x, y: stacked.legend.y }, data: {}, width: stacked.legend.w, height: stacked.legend.h, style: { pointerEvents: "all" }, draggable: false, selectable: false, connectable: false, focusable: false });
    }
    flow.report.flows.forEach((report, i) => {
      const layout = stacked.layouts[i]!;
      out.push({
        id: flowNodeId(report.artboardIndex, String(report.artboard.id)),
        type: "flow",
        position: stacked.places[i]!,
        width: layout.width,
        height: layout.height,
        data: { flowIndex: i, report, layout, canvas: flow, label: report.name, choose: chooseStep, canConnect: !handMode && flow.onConnect !== undefined },
        style: { pointerEvents: "all" },
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
      });
    });
    return out;
  }, [flow, stacked, chooseStep, handMode]);

  const nodes = useMemo<(ArtboardFlowNode | HandoffNode)[]>(() => {
    const own: (ArtboardFlowNode | HandoffNode)[] = (flow ? [] : artboards).map((node, index): ArtboardFlowNode => ({
        id: flowNodeId(index, String(node.id)),
        type: "artboard",
        // An artboard being dragged shows at its new place; nothing is saved until the drop.
        position: movingArtboard !== null && movingArtboard.index === index ? { x: movingArtboard.x, y: movingArtboard.y } : (positions[index] ?? { x: 0, y: 0 }),
        measured: measuredBy.current.get(flowNodeId(index, String(node.id))),
        data: { node, ctx, ...(counts?.[index] != null ? { count: counts[index] } : {}) },
        // React Flow turns pointer events off on nodes that can't be dragged or selected.
        style: { pointerEvents: "all" },
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
      }));
    if (panel && !flow) {
      // Level with the artboards and above them, where they are saved: the artboards themselves are not moved.
      const place = panelPlace(positions, artboards.length, panel.rows.length);
      own.unshift({
        id: PANEL_NODE_ID,
        type: "handoff",
        position: { x: place.x, y: place.y },
        width: PANEL_W,
        height: place.height,
        data: { panel, interactive: !handMode },
        style: { pointerEvents: "all" },
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
      });
    }
    return own;
  }, [flow, artboards, positions, ctx, movingArtboard, counts, panel, handMode]);

  // ---- the text editor ----
  const [editTarget, setEditTarget] = useState<TextTarget | null>(null);
  // A text part that was asked for before it is drawn (it was just saved): it opens once it is.
  const [wantedEdit, setWantedEdit] = useState<{ nodeId: string; isNew: boolean } | null>(null);
  const textTarget = useCallback(
    (nodeId: string, isNew: boolean): TextTarget | null => {
      for (let index = 0; index < artboards.length; index++) {
        const artboard = artboards[index]!;
        const found = findNode(artboard, nodeId);
        if (found === null) continue;
        if (found.node.type !== "text") return null;
        return {
          bodyKey: flowNodeId(index, String(artboard.id)),
          node: found.node,
          text: readText(found.node, breakpointFor(artboard)).value,
          isNew,
        };
      }
      return null;
    },
    [artboards],
  );
  useEffect(() => {
    if (wantedEdit === null) return;
    const target = textTarget(wantedEdit.nodeId, wantedEdit.isNew);
    if (target === null) return;
    setWantedEdit(null);
    setEditTarget(target);
  }, [wantedEdit, textTarget]);
  // Enter and Escape give the keyboard back to the canvas. Leaving by clicking somewhere else (an inspector field, say)
  // does not: the keyboard is where the person put it.
  const closeEditor = (refocus = true) => {
    setEditTarget(null);
    if (refocus) surface.current?.focus({ preventScroll: true });
  };
  const commitText = (text: string, byBlur = false) => {
    const target = editTarget;
    closeEditor(!byBlur);
    // A new text part that was emptied keeps its first words: an empty one would be invisible.
    if (target === null || (target.isNew && text === "")) return;
    void onIntent?.({ kind: "text", nodeId: target.node.id, text });
  };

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
    // The Handoff panel has its own rows and buttons: a click there never selects, clears or draws on the board.
    if (event.target instanceof Element && event.target.closest(`[${PANEL_ATTR}]`)) return;
    if (flow && dragged) return; // a pan or a drawn arrow is not a click
    if (flow && tool === "frame" && flow.onAddStep) {
      // The Frame tool adds a step to the flow that was clicked (or, off every flow, lets the workspace choose).
      const key = event.target instanceof Element ? (event.target.closest(`[${BODY_ATTR}]`)?.getAttribute(BODY_ATTR) ?? null) : null;
      const at = key === null ? null : Number(key.slice(0, key.indexOf(":")));
      flow.onAddStep(at !== null && Number.isFinite(at) ? at : null);
      return;
    }
    if (drawing && onIntent) return; // a click with a drawing tool adds a part (the gesture), it does not select
    if (gestures.didDrag()) return; // the click a browser sends after a drag (a move, a resize, Escape) is not a choice
    if (dragged || !(event.target instanceof Element)) return; // a pan is not a click
    const target = event.target;
    if (target.closest(".react-flow__attribution")) return;

    // An arrow on the flow view: chosen here, after the hand, the drag and the Frame tool have had their say.
    const arrowEl = flow ? target.closest(`[${ARROW_ATTR}]`) : null;
    if (flow && arrowEl) {
      const at = Number(arrowEl.getAttribute(FLOW_ATTR));
      const index = Number(arrowEl.getAttribute(ARROW_ATTR));
      const picked = flow.report.flows[at]?.arrows.find((a) => a.index === index);
      if (picked) flow.onSelectArrow(at, picked);
      return;
    }

    if (target.closest(`[${BODY_ATTR}]`)) {
      const hit = hitNode(target, artboards);
      const selection = hit ? selectionFor(artboards, hit.index, hit.node, hit.state) : null;
      if (selection) onSelect(selection);
      else if (flow) onSelect(null); // the flow's empty ground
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
    gestures.onPointerDown(event);
  };

  // A double click on a text part edits it where it is.
  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!onIntent || handMode || tool !== "move" || !(event.target instanceof Element)) return;
    const hit = hitNode(event.target, artboards, true);
    // Parts inside an instance have no id of their own, so a double click on one lands on the instance (not text): the
    // component's words are changed in the inspector, never in place. A state's copy is not edited in place either.
    if (!hit || hit.node.type !== "text" || hit.state !== undefined) return;
    const target = textTarget(hit.node.id, false);
    if (target !== null) setEditTarget(target);
  };

  // The controller for the toolbar and the keys. It always acts on the latest view.
  const artboardsRef = useRef(artboards);
  artboardsRef.current = artboards;
  const reserveRef = useRef(0);
  reserveRef.current = agent?.reserveBottom ?? 0;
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
        // The prompt bar covers the bottom of this pane (when it is there): a part comes into view above it.
        const delta = revealDelta({ x: rect.left - box.left, y: rect.top - box.top, w: rect.width, h: rect.height }, { w: box.width, h: box.height }, 40, reserveRef.current);
        if (delta.x === 0 && delta.y === 0) return;
        setAuto(false);
        const v = getViewport();
        void setViewport({ x: v.x + delta.x, y: v.y + delta.y, zoom: v.zoom }, { duration: duration.current });
      },
      editText: (nodeId, isNew = false) => setWantedEdit({ nodeId, isNew }),
      placements: () => positionsRef.current,
      revealPanel: () => {
        const box = surface.current?.getBoundingClientRect();
        const el = surface.current?.querySelector(`[${PANEL_ATTR}]`);
        if (!box || !el) return;
        const rect = el.getBoundingClientRect();
        const delta = revealDelta({ x: rect.left - box.left, y: rect.top - box.top, w: rect.width, h: rect.height }, { w: box.width, h: box.height }, 40, 0);
        if (delta.x === 0 && delta.y === 0) return;
        setAuto(false);
        const v = getViewport();
        void setViewport({ x: v.x + delta.x, y: v.y + delta.y, zoom: v.zoom }, { duration: duration.current });
      },
      previewDrop: (spot, spec) => gesturesRef.current.previewDrop(spot, spec),
      commitDrop: (spot, spec) => gesturesRef.current.commitDrop(spot, spec),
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
        ...(located.state !== undefined ? { state: located.state } : {}),
      }
    : null;
  const quick = focusMode && located ? quickFacts(located, ctx, drawn?.radius ?? null) : null;

  return (
    <CanvasBusContext.Provider value={bus}>
      <div className="relative h-full min-h-0 min-w-0 flex-1 bg-ground">
        <div
          ref={surface}
          role="group"
          aria-label={`${label}. Arrow keys move the view, plus and minus zoom, 0 fits ${flow ? "every flow" : "every artboard"}.`}
          tabIndex={0}
          data-testid="canvas-surface"
          data-flow-view={flow ? "true" : undefined}
          className={`atelier-canvas absolute inset-0 ${handMode ? "atelier-hand" : ""} ${(drawing && !handMode && onIntent) || (flow && tool === "frame" && flow.onAddStep && !handMode) ? "atelier-draw" : ""}`}
          onPointerDownCapture={onPointerDownCapture}
          onMouseDownCapture={gestures.onMouseDownCapture}
          onClickCapture={onClickCapture}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          onKeyDown={onKeyDown}
        >
          <ReactFlow<ArtboardFlowNode | HandoffNode | FlowBoxNode | LegendNode>
            nodes={flow ? flowNodes : nodes}
            nodeTypes={flow ? flowNodeTypes : panel ? handoffNodeTypes : nodeTypes}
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
            <Outline
              target={target}
              revision={ctx}
              onMeasured={reportMeasured}
              onDrawn={setDrawn}
              quiet={preview !== null && (preview.kind === "resize" || preview.kind === "artboard")}
            />
            {onViewport ? <ViewportReporter onViewport={onViewport} autoRef={autoRef} /> : null}
          </ReactFlow>
        </div>
        <HoverOutline
          surface={surface}
          artboards={artboards}
          enabled={!handMode}
          selected={target ? { artboardIndex: located!.artboardIndex, domId: target.domId, ...(located!.state !== undefined ? { state: located!.state } : {}) } : null}
        />
        <GestureOverlay preview={preview} />
        <SelectionOverlay
          drawn={movingArtboard !== null ? null : drawn}
          quick={quick}
          onOpenInspector={() => focusMode?.onOpenInspector()}
          previewBox={preview !== null && preview.kind === "resize" ? preview.box : null}
          // On a variant sheet the cells are laid out by the view, so a distance to the edge would mean nothing.
          hideDistance={located !== null && isSheetArtboard(located.artboard, ctx)}
          outlineOnly={flow !== null}
          // A state's cell is a copy: its size is the variant's, changed on the Default cell, so it has no handles to drag.
          onHandleDown={!flow && onIntent && !handMode && located?.state === undefined ? gestures.startResize : undefined}
          {...(onAsk ? { onAsk } : {})}
          {...(askReason !== undefined ? { askReason } : {})}
        />
        {agent ? (
          <AgentLayer
            surface={surface}
            artboards={artboards}
            drawn={movingArtboard !== null ? null : drawn}
            selectedKey={located ? String(located.node.id) : null}
            agent={agent}
            quickBar={quick !== null}
            hidden={preview !== null}
            belowFirst={flow !== null}
          />
        ) : null}
        {editTarget !== null ? (
          <TextEditor surface={surface} target={editTarget} dark={ctx.theme === "dark"} onCommit={commitText} onCancel={() => closeEditor()} />
        ) : null}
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

import { useCallback, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import type { Board, Node, Theme } from "@atelier/schema";
import { BODY_ATTR, LABEL_ATTR, nodeTypes } from "./ArtboardNode.tsx";
import type { ArtboardFlowNode } from "./ArtboardNode.tsx";
import { CanvasBus, CanvasBusContext } from "./bus.ts";
import { Outline } from "./Outline.tsx";
import type { MeasuredSize, OutlineTarget } from "./Outline.tsx";
import { flowNodeId, placeArtboards } from "./placement.ts";
import { domIdOf, findByDomId, selectionFor } from "./selection.ts";
import type { Located, Selection } from "./selection.ts";
import type { RenderContext } from "./render/index.ts";
import { CLICK_SLOP_PX, FIT_OPTIONS, KEY_PAN_PX, viewDuration } from "./view.ts";
import { ZoomBar } from "./ZoomBar.tsx";

type SurfaceProps = {
  board: Board;
  artboards: Node[];
  ctx: RenderContext;
  onTheme: (theme: Theme) => void;
  located: Located | null;
  onSelect: (selection: Selection | null) => void;
  onMeasured: (size: MeasuredSize | null) => void;
};

function Surface({ board, artboards, ctx, onTheme, located, onSelect, onMeasured }: SurfaceProps) {
  const bus = useMemo(() => new CanvasBus(), []);
  const { zoomIn, zoomOut, getViewport, setViewport, fitView } = useReactFlow();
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
    if (dragged || !(event.target instanceof Element)) return; // a pan is not a click
    const target = event.target;
    if (target.closest(".react-flow__attribution")) return;

    const body = target.closest(`[${BODY_ATTR}]`);
    if (body) {
      const key = body.getAttribute(BODY_ATTR);
      const index = key === null ? -1 : Number(key.slice(0, key.indexOf(":")));
      const artboard = artboards[index];
      // The deepest element with a usable id that holds the click.
      let element: Element | null = target.closest("[data-node-id]");
      while (element && body.contains(element) && element.getAttribute("data-node-id") === "") {
        element = element.parentElement?.closest("[data-node-id]") ?? null;
      }
      if (artboard && element && body.contains(element)) {
        const hit = findByDomId(artboard, element.getAttribute("data-node-id") ?? "");
        const selection = hit ? selectionFor(artboards, index, hit) : null;
        if (selection) onSelect(selection);
      }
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
  };

  // With the canvas itself focused: arrows pan, + and - zoom, 0 fits everything.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const duration = viewDuration();
    const pan = (dx: number, dy: number) => {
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
        void zoomIn({ duration });
        break;
      case "-":
      case "_":
        void zoomOut({ duration });
        break;
      case "0":
        void fitView({ ...FIT_OPTIONS, duration });
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const target: OutlineTarget | null = located
    ? { bodyKey: flowNodeId(located.artboardIndex, String(located.artboard.id)), domId: domIdOf(located.node) }
    : null;

  return (
    <CanvasBusContext.Provider value={bus}>
      <div className="relative h-full min-h-0 flex-1 bg-canvas">
        <div
          role="group"
          aria-label="Board canvas. Arrow keys move the view, plus and minus zoom, 0 fits every artboard."
          tabIndex={0}
          data-testid="canvas-surface"
          className="atelier-canvas absolute inset-0"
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
            zoomOnDoubleClick={false}
            minZoom={0.05}
            maxZoom={4}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            // React Flow fits once, when the artboards are first measured; a reload never moves the view again.
            fitView
            fitViewOptions={FIT_OPTIONS}
            defaultViewport={{ x: 40, y: 80, zoom: 1 }}
          >
            <Outline target={target} revision={ctx} onMeasured={onMeasured} />
          </ReactFlow>
        </div>
        <ZoomBar theme={ctx.theme} onTheme={onTheme} />
      </div>
    </CanvasBusContext.Provider>
  );
}

/** The pan-and-zoom surface with one node per artboard, the selection outline and the view controls. */
export function CanvasSurface(props: SurfaceProps) {
  return (
    <ReactFlowProvider>
      <Surface {...props} />
    </ReactFlowProvider>
  );
}

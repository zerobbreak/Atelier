import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { ReactFlow, ReactFlowProvider, ViewportPortal, useReactFlow, useViewportStore } from "@xyflow/react";
import type { Node, NodeProps } from "@xyflow/react";
import { viewDuration } from "../canvas/view.ts";
import { BoardCardNode } from "./BoardCard.tsx";
import type { CardNode } from "./BoardCard.tsx";
import { cardAt } from "./hit.ts";
import { layoutLinks, portsFor } from "./linkLayout.ts";
import type { DrawnLink, Port } from "./linkLayout.ts";
import { KIND_WORDS, linkSentence } from "./model.ts";
import type { Graph, KindFilter, LinkKind } from "./model.ts";
import { boundsOf } from "./placement.ts";
import { portAt } from "./routes.ts";
import type { Pt, Side } from "./routes.ts";
import { MAX_ZOOM, MIN_ZOOM, fitAll, firstView, revealPlace } from "./view.ts";
import type { View } from "./view.ts";

/** What the filter bar, the zoom group and the keys can ask of the picture. */
export type GraphController = {
  zoomIn: () => void;
  zoomOut: () => void;
  /** 100 percent, around the middle of what is shown. */
  oneToOne: () => void;
  fit: () => void;
  /** Pans, only when the card is out of view, so it comes into sight. The zoom never changes. */
  reveal: (cardIndex: number) => void;
  /** Moves keyboard focus onto the picture itself. */
  focus: () => void;
  /** Where the card is, as a card button the person can focus (by position in the file). */
  focusCard: (cardIndex: number) => void;
};

const KIND_LOOK: Record<LinkKind, { stroke: string; dash: string | undefined; width: number; marker: string; text: string; pill: number }> = {
  references: { stroke: "#5F5B52", dash: "6 4", width: 1.6, marker: "graph-arrow-muted", text: "#1D1C19", pill: 72 },
  uses: { stroke: "#1D1C19", dash: undefined, width: 2, marker: "graph-arrow-ink", text: "#1D1C19", pill: 44 },
  exports: { stroke: "#B84A22", dash: undefined, width: 2, marker: "graph-arrow-accent", text: "#B84A22", pill: 64 },
};

const MARKERS: { id: string; fill: string }[] = [
  { id: "graph-arrow-ink", fill: "#1D1C19" },
  { id: "graph-arrow-accent", fill: "#B84A22" },
  { id: "graph-arrow-muted", fill: "#5F5B52" },
];

// ---- the links, drawn under the cards as one node of their own ----

type LinksData = { links: DrawnLink[]; originX: number; originY: number; selectedLink: number | null };
type LinksNode = Node<LinksData, "links">;

function LinksLayer({ data }: NodeProps<LinksNode>) {
  const { links, originX, originY, selectedLink } = data;
  return (
    <svg width={1} height={1} aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none" }}>
      <defs>
        {MARKERS.map((m) => (
          <marker key={m.id} id={m.id} viewBox="0 0 10 10" refX={8} refY={5} markerWidth={8} markerHeight={8} orient="auto">
            <path d="M1 1 L9 5 L1 9 Z" fill={m.fill} />
          </marker>
        ))}
      </defs>
      <g transform={`translate(${-originX} ${-originY})`}>
        {links.map((d) => {
          const look = KIND_LOOK[d.kind];
          const on = selectedLink === d.link.index;
          return (
            <path
              key={d.link.index}
              d={d.route.d}
              fill="none"
              stroke={look.stroke}
              strokeWidth={on ? look.width + 1 : look.width}
              {...(look.dash !== undefined ? { strokeDasharray: look.dash } : {})}
              markerEnd={`url(#${look.marker})`}
            />
          );
        })}
      </g>
    </svg>
  );
}

const nodeTypes = { board: BoardCardNode, links: LinksLayer };

// ---- the overview map ----

function OverviewMap({ graph, selectedCard }: { graph: Graph; selectedCard: number | null }) {
  const x = useViewportStore((s) => s.transform[0]);
  const y = useViewportStore((s) => s.transform[1]);
  const zoom = useViewportStore((s) => s.transform[2]);
  const w = useViewportStore((s) => s.width);
  const h = useViewportStore((s) => s.height);
  const W = 200;
  const H = 128;
  const PAD = 6;
  const cardBox = boundsOf(graph.cards.map((c) => c.place));
  // What is on show now, in graph coordinates.
  const seen = zoom > 0 && w > 0 && h > 0 ? { x: -x / zoom, y: -y / zoom, w: w / zoom, h: h / zoom } : null;
  const all = [cardBox, seen].filter((b): b is NonNullable<typeof b> => b !== null);
  const box = all.length === 0 ? null : boundsOf(all.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h })));
  const scale = box === null ? 1 : Math.min((W - PAD * 2) / Math.max(box.w, 1), (H - PAD * 2) / Math.max(box.h, 1));
  const at = (v: number, o: number) => PAD + (v - o) * scale;
  const offX = box === null ? 0 : (W - PAD * 2 - box.w * scale) / 2;
  const offY = box === null ? 0 : (H - PAD * 2 - box.h * scale) / 2;
  return (
    <div
      role="img"
      aria-label="Overview map"
      className="absolute right-4 bottom-4 z-10 h-32 w-[200px] overflow-hidden rounded-control border border-line bg-surface"
    >
      {box !== null
        ? graph.cards.map((c) => (
            <i
              key={c.index}
              className={`absolute block rounded-[2px] ${c.index === selectedCard ? "bg-ink" : "bg-line"}`}
              style={{ left: at(c.place.x, box.x) + offX, top: at(c.place.y, box.y) + offY, width: Math.max(2, c.place.w * scale), height: Math.max(2, c.place.h * scale) }}
            />
          ))
        : null}
      {box !== null && seen !== null ? (
        <i
          className="absolute block rounded-[4px] border-2 border-accent"
          style={{
            left: at(seen.x, box.x) + offX - 1,
            top: at(seen.y, box.y) + offY - 1,
            width: Math.max(8, seen.w * scale),
            height: Math.max(8, seen.h * scale),
          }}
        />
      ) : null}
    </div>
  );
}

// ---- the surface ----

type Props = {
  graph: Graph;
  filter: KindFilter;
  selectedKey: string | null;
  selectedLink: number | null;
  onSelectCard: (index: number | null) => void;
  onOpenCard: (index: number) => void;
  onSelectLink: (linkIndex: number) => void;
  /** A link was dragged from one card's port and dropped on another card. */
  onLinkDrawn: (from: number, to: number) => void;
  onController: (controller: GraphController | null) => void;
};

type Drag = { from: number; side: Side; at: Pt; over: number | null };

const portBox = "absolute block size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink bg-surface";

function Surface({ graph, filter, selectedKey, selectedLink, onSelectCard, onOpenCard, onSelectLink, onLinkDrawn, onController }: Props) {
  const surface = useRef<HTMLDivElement>(null);
  const { zoomIn, zoomOut, zoomTo, getViewport, setViewport, screenToFlowPosition } = useReactFlow();
  const paneW = useViewportStore((s) => s.width);
  const paneH = useViewportStore((s) => s.height);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<{ from: number; side: Side; start: Pt; moved: boolean; pointerId: number } | null>(null);
  const pressed = useRef<Pt | null>(null);

  const places = useMemo(() => graph.cards.map((c) => c.place), [graph.cards]);
  const placesRef = useRef(places);
  placesRef.current = places;
  const selectedCard = useMemo(() => (selectedKey === null ? null : (graph.cards.find((c) => c.key === selectedKey)?.index ?? null)), [graph.cards, selectedKey]);
  const drawn = useMemo(() => layoutLinks(graph, filter), [graph, filter]);
  const ports = useMemo(() => portsFor(graph, drawn, selectedCard), [graph, drawn, selectedCard]);

  const handlers = useRef({ onSelectCard, onOpenCard });
  handlers.current = { onSelectCard, onOpenCard };
  const select = useCallback((index: number) => handlers.current.onSelectCard(index), []);
  const open = useCallback((index: number) => handlers.current.onOpenCard(index), []);

  const box = useMemo(() => boundsOf(places), [places]);
  const nodes = useMemo<(CardNode | LinksNode)[]>(() => {
    const cards = graph.cards.map(
      (card): CardNode => ({
        id: `card-${card.index}`,
        type: "board",
        position: { x: card.place.x, y: card.place.y },
        width: card.place.w,
        height: card.place.h,
        zIndex: 1,
        data: { card, selected: card.key === selectedKey, dropTarget: drag !== null && drag.over === card.index && drag.over !== drag.from, onSelect: select, onOpen: open },
        style: { pointerEvents: "all" },
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
      }),
    );
    if (box === null) return cards;
    // The links are one node of their own, below the cards, so a link that passes behind a card is hidden by it.
    const links: LinksNode = {
      id: "links",
      type: "links",
      position: { x: box.x, y: box.y },
      width: 1,
      height: 1,
      zIndex: 0,
      data: { links: drawn, originX: box.x, originY: box.y, selectedLink },
      style: { pointerEvents: "none" },
      draggable: false,
      selectable: false,
      connectable: false,
      focusable: false,
    };
    return [links, ...cards];
  }, [graph.cards, selectedKey, drag, drawn, selectedLink, box, select, open]);

  // ---- the view ----
  const autoRef = useRef(true);
  const sizeRef = useRef({ w: 0, h: 0 });
  sizeRef.current = { w: paneW, h: paneH };
  const duration = useRef(0);
  duration.current = viewDuration();
  const show = useCallback(
    (view: View, animate = true) => {
      void setViewport(view, { duration: animate ? duration.current : 0 });
    },
    [setViewport],
  );
  const stopAuto = useCallback(() => {
    autoRef.current = false;
  }, []);

  // The first view is made once the size is known, and again if the window changes size while it is still the first view.
  const first = useRef(true);
  useEffect(() => {
    if (!(paneW > 0 && paneH > 0)) return;
    if (!first.current && !autoRef.current) return;
    first.current = false;
    show(firstView(placesRef.current, { w: paneW, h: paneH }), false);
  }, [paneW, paneH, show]);

  useEffect(() => {
    const controller: GraphController = {
      zoomIn: () => {
        stopAuto();
        void zoomIn({ duration: duration.current });
      },
      zoomOut: () => {
        stopAuto();
        void zoomOut({ duration: duration.current });
      },
      oneToOne: () => {
        stopAuto();
        void zoomTo(1, { duration: duration.current });
      },
      fit: () => {
        autoRef.current = true;
        show(fitAll(placesRef.current, sizeRef.current));
      },
      reveal: (index) => {
        const place = placesRef.current[index];
        if (place === undefined) return;
        const view = getViewport();
        const next = revealPlace(place, view, sizeRef.current);
        if (next !== view) {
          stopAuto();
          show(next);
        }
      },
      focus: () => surface.current?.focus({ preventScroll: true }),
      focusCard: (index) => surface.current?.querySelector<HTMLElement>(`[data-card-index="${index}"]`)?.focus({ preventScroll: true }),
    };
    onController(controller);
    return () => onController(null);
  }, [onController, zoomIn, zoomOut, zoomTo, getViewport, show, stopAuto]);

  // With the picture itself focused: arrows pan, + and - zoom, 0 fits every card.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const pan = (dx: number, dy: number) => {
      stopAuto();
      const v = getViewport();
      show({ x: v.x + dx, y: v.y + dy, zoom: v.zoom });
    };
    switch (event.key) {
      case "ArrowLeft":
        pan(80, 0);
        break;
      case "ArrowRight":
        pan(-80, 0);
        break;
      case "ArrowUp":
        pan(0, 80);
        break;
      case "ArrowDown":
        pan(0, -80);
        break;
      case "+":
      case "=":
        stopAuto();
        void zoomIn({ duration: duration.current });
        break;
      case "-":
      case "_":
        stopAuto();
        void zoomOut({ duration: duration.current });
        break;
      case "0":
        autoRef.current = true;
        show(fitAll(placesRef.current, sizeRef.current));
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // ---- dragging a link from a port ----
  const flowPoint = (event: { clientX: number; clientY: number }): Pt => screenToFlowPosition({ x: event.clientX, y: event.clientY });
  const onPortDown = (event: ReactPointerEvent<HTMLElement>, port: Port) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = flowPoint(event);
    dragRef.current = { from: port.card, side: port.side, start, moved: false, pointerId: event.pointerId };
    setDrag({ from: port.card, side: port.side, at: start, over: null });
  };
  const moveDrag = (event: PointerEvent) => {
    const d = dragRef.current;
    if (d === null || event.pointerId !== d.pointerId) return;
    const p = flowPoint(event);
    if (Math.hypot(p.x - d.start.x, p.y - d.start.y) > 4) d.moved = true;
    setDrag({ from: d.from, side: d.side, at: p, over: d.moved ? cardAt(placesRef.current, p) : null });
  };
  const endDrag = (event: PointerEvent, commit: boolean) => {
    const d = dragRef.current;
    if (d === null || event.pointerId !== d.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    if (!commit) return;
    if (!d.moved) {
      // A press on a port without a drag is a choice of its card.
      select(d.from);
      return;
    }
    const over = cardAt(placesRef.current, flowPoint(event));
    if (over !== null && over !== d.from) onLinkDrawn(d.from, over);
  };
  // The page is listened to, not the port: the pointer leaves the 12px port at once. Escape ends a drag without making a link.
  const dragHandlers = useRef({ moveDrag, endDrag });
  dragHandlers.current = { moveDrag, endDrag };
  useEffect(() => {
    if (drag === null) return;
    const onMove = (event: PointerEvent) => dragHandlers.current.moveDrag(event);
    const onUp = (event: PointerEvent) => dragHandlers.current.endDrag(event, true);
    const onCancel = (event: PointerEvent) => dragHandlers.current.endDrag(event, false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      dragRef.current = null;
      setDrag(null);
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [drag === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const dragLine = (() => {
    if (drag === null || !dragRef.current?.moved) return null;
    const from = graph.cards[drag.from];
    if (from === undefined) return null;
    const p0 = portAt(from.place, drag.side);
    return `M${p0.x} ${p0.y} L${drag.at.x} ${drag.at.y}`;
  })();

  return (
    <div className="absolute inset-0 bg-ground">
      <div
        ref={surface}
        role="group"
        aria-label="Board graph. Arrow keys move the view, plus and minus zoom, 0 fits every board."
        tabIndex={0}
        data-testid="graph-surface"
        className="atelier-canvas atelier-graph absolute inset-0"
        onKeyDown={onKeyDown}
        onPointerDownCapture={(event) => {
          pressed.current = { x: event.clientX, y: event.clientY };
        }}
        onClick={(event) => {
          // The empty ground clears the selection (a pan is not a click); a card, a pill or a port has already said what it is.
          const start = pressed.current;
          const panned = start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4;
          if (!panned && event.target instanceof Element && event.target.closest(".react-flow__pane") && !event.target.closest("button")) onSelectCard(null);
        }}
      >
        <ReactFlow<CardNode | LinksNode>
          nodes={nodes}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          disableKeyboardA11y
          panOnScroll
          onMoveStart={(event) => {
            if (event) stopAuto();
          }}
          zoomOnDoubleClick={false}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          defaultViewport={{ x: 0, y: 0, zoom: 1 }}
        >
          <GridDots />
          <ViewportPortal>
            <div data-testid="graph-overlay" style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, pointerEvents: "none" }}>
              {dragLine !== null ? (
                <svg width={1} height={1} aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }}>
                  <path d={dragLine} fill="none" stroke="#B84A22" strokeWidth={2} strokeDasharray="6 4" />
                </svg>
              ) : null}
              {drawn.map((d) => {
                const look = KIND_LOOK[d.kind];
                const on = selectedLink === d.link.index;
                return (
                  <button
                    key={d.link.index}
                    type="button"
                    aria-pressed={on}
                    aria-label={`Link: ${linkSentence(graph, d.link)}`}
                    title={linkSentence(graph, d.link)}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelectLink(d.link.index);
                    }}
                    className={`absolute flex h-[22px] -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border bg-surface p-0 text-[12px] leading-none font-medium ${on ? "border-ink" : "border-line"}`}
                    style={{ left: d.route.mid.x, top: d.route.mid.y, width: look.pill, color: look.text, pointerEvents: "all" }}
                  >
                    {KIND_WORDS[d.kind]}
                  </button>
                );
              })}
              {ports.map((p) => (
                <i
                  key={`${p.card}:${p.side}`}
                  aria-hidden="true"
                  data-port={`${p.card}:${p.side}`}
                  title="Drag to another board to link them"
                  className={`${portBox} cursor-crosshair touch-none`}
                  style={{ left: p.x, top: p.y, pointerEvents: "all", zIndex: 2 }}
                  onPointerDown={(event) => onPortDown(event, p)}
                />
              ))}
            </div>
          </ViewportPortal>
        </ReactFlow>
      </div>
      <OverviewMap graph={graph} selectedCard={selectedCard} />
    </div>
  );
}

const DOT = "#e4e0d5";
const GRID = 24;
function GridDots() {
  const x = useViewportStore((s) => s.transform[0]);
  const y = useViewportStore((s) => s.transform[1]);
  const mod = (n: number) => (Number.isFinite(n) ? ((n % GRID) + GRID) % GRID : 0);
  return (
    <div
      aria-hidden="true"
      data-testid="graph-grid"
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

/** The pan-and-zoom picture of the boards: a card each, the links between them, ports to link from, and the overview map. */
export function GraphCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Surface {...props} />
    </ReactFlowProvider>
  );
}

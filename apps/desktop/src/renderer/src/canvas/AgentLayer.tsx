import { useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useViewportStore } from "@xyflow/react";
import { findNode } from "@atelier/schema";
import type { Node } from "@atelier/schema";
import { CanvasBusContext, findRenderedElement } from "./bus.ts";
import type { Drawn, FlowBox } from "./Outline.tsx";
import { placeCard } from "./overlay.ts";
import type { Size } from "./overlay.ts";
import { flowNodeId } from "./placement.ts";
import { domIdOf } from "./selection.ts";
import { useSize } from "./useSize.ts";

/** What the workspace puts over one canvas for the agent: a ring on parts with a suggestion, and the card for the selection. */
export type AgentCanvas = {
  /** Parts with a suggestion waiting (other than the selected one). Each gets a small ring. */
  markers: { nodeId: string; label: string }[];
  onMarker: (nodeId: string) => void;
  /** The suggestion card for the selected part, or null. The canvas places it beside the selection. */
  card: ReactNode | null;
  /** Room at the bottom the card keeps clear of (the prompt bar). */
  reserveBottom: number;
  /** The part Claude is working on right now (while Atelier runs a request): it gets a ring and a small tag. */
  focus?: { nodeId: string; label: string } | null;
};

const PURPLE = "#8A5A9E";
const CARD_WIDTH = 304;
const MAX_MARKERS = 60;
const EDGE = 4;

type Spot = { nodeId: string; label: string; x: number; y: number };
type Ring = { nodeId: string; label: string; x: number; y: number; w: number; h: number };

function where(artboards: Node[], nodeId: string): { index: number; node: Node } | null {
  for (let index = 0; index < artboards.length; index++) {
    const found = findNode(artboards[index]!, nodeId);
    if (found !== null) return { index, node: found.node };
  }
  return null;
}

/**
 * The agent's marks over the canvas, in screen pixels so they keep their size at every zoom. It is a sibling of the
 * surface, so a press on a ring or on the card is never a click on the canvas. The card is placed by the pure
 * `placeCard`; while a comparison hides the selected part it stays where that part last was.
 */
export function AgentLayer({
  surface,
  artboards,
  drawn,
  selectedKey,
  agent,
  quickBar,
  hidden,
  belowFirst = false,
}: {
  surface: React.RefObject<HTMLElement | null>;
  artboards: Node[];
  drawn: Drawn | null;
  /** Names the selected part, so the last box is only reused for the same part. */
  selectedKey: string | null;
  agent: AgentCanvas;
  /** The quick bar is above the selection: the card keeps off it. */
  quickBar: boolean;
  /** A gesture is under way: the card steps aside. */
  hidden: boolean;
  /** The card goes under the selection when it can (the flow view, where the arrows are above a step). */
  belowFirst?: boolean;
}) {
  const bus = useContext(CanvasBusContext);
  const [x, y, zoom] = useViewportStore((s) => s.transform);
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const cardRef = useRef<HTMLDivElement>(null);
  const cardSize = useSize(cardRef);
  const [spots, setSpots] = useState<Spot[]>([]);
  const [ring, setRing] = useState<Ring | null>(null);
  const last = useRef<{ key: string | null; box: FlowBox | null }>({ key: null, box: null });
  if (last.current.key !== selectedKey) last.current = { key: selectedKey, box: null };
  if (drawn !== null) last.current.box = drawn.box;

  const { markers } = agent;
  const focus = agent.focus ?? null;
  const latest = useRef({ artboards, markers, bus, surface, focus });
  latest.current = { artboards, markers, bus, surface, focus };
  const measure = useCallback(() => {
    const { artboards: boards, markers: wanted, bus: channel, surface: el, focus: following } = latest.current;
    const base = el.current?.getBoundingClientRect();
    if (!base || !channel) {
      setRing((prev) => (prev === null ? prev : null));
      return setSpots((prev) => (prev.length === 0 ? prev : []));
    }
    let nextRing: Ring | null = null;
    if (following !== null) {
      const at = where(boards, following.nodeId);
      const element = at === null ? null : findRenderedElement(channel.body(flowNodeId(at.index, String(boards[at.index]!.id))), domIdOf(at.node));
      if (element !== null) {
        const rect = element.getBoundingClientRect();
        nextRing = { nodeId: following.nodeId, label: following.label, x: Math.round(rect.left - base.left), y: Math.round(rect.top - base.top), w: Math.round(rect.width), h: Math.round(rect.height) };
      }
    }
    setRing((prev) => (prev === nextRing || (prev !== null && nextRing !== null && prev.nodeId === nextRing.nodeId && prev.label === nextRing.label && prev.x === nextRing.x && prev.y === nextRing.y && prev.w === nextRing.w && prev.h === nextRing.h) ? prev : nextRing));
    const next: Spot[] = [];
    for (const m of wanted) {
      if (next.length >= MAX_MARKERS) break;
      const at = where(boards, m.nodeId);
      if (at === null) continue;
      const element = findRenderedElement(channel.body(flowNodeId(at.index, String(boards[at.index]!.id))), domIdOf(at.node));
      if (element === null) continue;
      const rect = element.getBoundingClientRect();
      next.push({ nodeId: m.nodeId, label: m.label, x: Math.round(rect.right - base.left), y: Math.round(rect.top - base.top) });
    }
    setSpots((prev) => (prev.length === next.length && prev.every((p, i) => p.nodeId === next[i]!.nodeId && p.x === next[i]!.x && p.y === next[i]!.y && p.label === next[i]!.label) ? prev : next));
  }, []);
  // Anything that moves a part: a pan or zoom, other markers, new artboards. An artboard that redraws tells the bus.
  useLayoutEffect(() => {
    measure();
  }, [measure, x, y, zoom, markers, artboards, width, height, focus]);
  useLayoutEffect(() => {
    if (!bus) return;
    let frame = 0;
    const unsubscribe = bus.subscribe(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [bus, measure]);

  const pane: Size = width > 0 && height > 0 ? { w: width, h: height } : { w: 100_000, h: 100_000 };
  const inPane = (s: Spot) => width <= 0 || height <= 0 || (s.x > -EDGE && s.y > -EDGE && s.x < width + EDGE && s.y < height + EDGE);

  let card: ReactNode = null;
  const box = last.current.box;
  if (agent.card !== null && !hidden && box !== null && Number.isFinite(zoom) && zoom > 0) {
    const screen = { x: box.x * zoom + x, y: box.y * zoom + y, w: box.w * zoom, h: box.h * zoom };
    const w = Math.min(CARD_WIDTH, Math.max(160, pane.w - 2 * EDGE));
    const size: Size = { w, h: cardSize?.h ?? 150 };
    const place = placeCard(screen, size, pane, {
      reserveBottom: agent.reserveBottom,
      aboveGap: quickBar ? 60 : 12,
      belowGap: 35,
      belowFirst,
    });
    const arrow =
      place.side === "inside" ? null : (
        <i
          aria-hidden="true"
          className="absolute size-3 rotate-45 border-line bg-surface"
          style={
            place.side === "above"
              ? { left: place.arrowX - 6, bottom: -6, borderRightWidth: 1, borderBottomWidth: 1 }
              : place.side === "below"
                ? { left: place.arrowX - 6, top: -6, borderLeftWidth: 1, borderTopWidth: 1 }
                : place.side === "right"
                  ? { left: -6, top: 20, borderLeftWidth: 1, borderBottomWidth: 1 }
                  : { right: -6, top: 20, borderRightWidth: 1, borderTopWidth: 1 }
          }
        />
      );
    card = (
      <div ref={cardRef} className="pointer-events-auto absolute z-20" style={{ left: place.x, top: place.y, width: w }} data-side={place.side}>
        {agent.card}
        {arrow}
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" data-testid="agent-layer">
      {spots.filter(inPane).map((s) => (
        <button
          key={s.nodeId}
          type="button"
          data-testid="suggestion-marker"
          aria-label={`A suggestion is waiting on ${s.label}. Show it.`}
          title={`A suggestion is waiting on ${s.label}`}
          onClick={() => agent.onMarker(s.nodeId)}
          className="pointer-events-auto absolute flex size-6 cursor-pointer items-center justify-center"
          style={{ left: s.x - 12, top: s.y - 12 }}
        >
          <i aria-hidden="true" className="box-border size-3 rounded-full border-2 bg-surface" style={{ borderColor: PURPLE }} />
        </button>
      ))}
      {ring !== null ? (
        <div data-testid="claude-focus" aria-hidden="true" className="absolute" style={{ left: ring.x - 3, top: ring.y - 3, width: ring.w + 6, height: ring.h + 6 }}>
          <i className="absolute inset-0 animate-pulse rounded-[4px] border-2" style={{ borderColor: PURPLE, boxShadow: `0 0 0 3px ${PURPLE}22` }} />
          <span className="absolute bottom-full left-0 mb-1 max-w-[220px] truncate rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium text-white" style={{ backgroundColor: PURPLE }}>
            Claude · {ring.label}
          </span>
        </div>
      ) : null}
      {card}
    </div>
  );
}

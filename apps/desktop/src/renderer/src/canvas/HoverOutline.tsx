import { useContext, useEffect, useRef, useState } from "react";
import { useViewportStore } from "@xyflow/react";
import type { Node } from "@atelier/schema";
import { CanvasBusContext, findRenderedElement } from "./bus.ts";
import { hitNode } from "./hit.ts";
import { flowNodeId } from "./placement.ts";
import { domIdOf } from "./selection.ts";

type Box = { x: number; y: number; w: number; h: number };

/**
 * A light 1px outline around the element under the pointer (Move tool only). It listens to the surface itself,
 * so a moving pointer re-renders this and nothing else. It goes away on a pan or zoom, while a button is held, and
 * for the element that is already selected.
 */
export function HoverOutline({
  surface,
  artboards,
  enabled,
  selected,
}: {
  surface: React.RefObject<HTMLElement | null>;
  artboards: Node[];
  enabled: boolean;
  /** The selected element's artboard index and `data-node-id`, so it is not outlined twice. */
  selected: { artboardIndex: number; domId: string } | null;
}) {
  const bus = useContext(CanvasBusContext);
  const [box, setBox] = useState<Box | null>(null);
  const transform = useViewportStore((s) => s.transform);
  const latest = useRef({ artboards, selected, bus });
  latest.current = { artboards, selected, bus };

  // A pan or zoom moves everything under the pointer.
  useEffect(() => setBox(null), [transform]);

  useEffect(() => {
    const el = surface.current;
    if (!el || !enabled) {
      setBox(null);
      return;
    }
    let frame = 0;
    let down = false;
    const move = (event: PointerEvent) => {
      if (down || !(event.target instanceof Element)) return;
      const target = event.target;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { artboards: boards, selected: chosen, bus: channel } = latest.current;
        const hit = hitNode(target, boards);
        if (!hit || !channel) return setBox(null);
        const domId = domIdOf(hit.node);
        if (chosen !== null && chosen.artboardIndex === hit.index && chosen.domId === domId) return setBox(null);
        const body = channel.body(flowNodeId(hit.index, String(boards[hit.index]!.id)));
        const found = findRenderedElement(body, domId);
        if (!found) return setBox(null);
        const rect = found.getBoundingClientRect();
        const base = el.getBoundingClientRect();
        setBox({ x: rect.left - base.left, y: rect.top - base.top, w: rect.width, h: rect.height });
      });
    };
    const leave = () => {
      cancelAnimationFrame(frame);
      setBox(null);
    };
    const press = () => {
      down = true;
      leave();
    };
    const release = () => {
      down = false;
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release);
    };
  }, [surface, enabled]);

  if (!box || !enabled) return null;
  return (
    <i
      data-testid="hover-outline"
      aria-hidden="true"
      className="pointer-events-none absolute z-[9] box-border"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, border: "1px solid rgba(184, 74, 34, 0.6)" }}
    />
  );
}

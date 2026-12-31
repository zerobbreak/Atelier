import { memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useViewportStore } from "@xyflow/react";
import type { Node as FlowNode, NodeProps } from "@xyflow/react";
import type { Node } from "@atelier/schema";
import { renderArtboard } from "./render/index.ts";
import type { RenderContext } from "./render/index.ts";
import { CanvasBusContext } from "./bus.ts";
import { labelFor } from "./selection.ts";

/** `count` is a Research cluster's number of notes: the label then reads "Name · 6" in place of the size. */
export type ArtboardData = { node: Node; ctx: RenderContext; count?: string };
export type ArtboardFlowNode = FlowNode<ArtboardData, "artboard">;

/** Attribute on the artboard's name; a click on it selects the artboard. The value is the React Flow id. */
export const LABEL_ATTR = "data-artboard-label";
/** Attribute on the element that holds the rendered artboard. The value is the React Flow id. */
export const BODY_ATTR = "data-artboard-key";

/** A size to show: the number in the file when there is one, else what was measured, else nothing. */
function dimension(stored: unknown, measured: number | null): number | null {
  if (typeof stored === "number" && Number.isFinite(stored) && stored > 0) return Math.round(stored);
  return measured !== null && measured > 0 ? Math.round(measured) : null;
}

/**
 * The name above an artboard, then its size in muted text, kept the same size on screen at every zoom: the box
 * is scaled by 1/zoom and made zoom times as wide, so it still lines up with the artboard's edge. It is its own
 * component so that a zoom re-renders this label and nothing else.
 */
export function ArtboardLabel({ id, name, size, count }: { id: string; name: string; size: string | null; count?: string | undefined }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return (
    <div
      aria-hidden="true"
      {...{ [LABEL_ATTR]: id }}
      className="absolute bottom-full left-0 cursor-default truncate pb-1.5 text-[12px] leading-4"
      style={{ width: `${z * 100}%`, transform: `scale(${1 / z})`, transformOrigin: "left bottom" }}
    >
      <span className="font-medium text-ink">{name}</span>
      {count !== undefined ? <span className="text-ink-muted"> · {count}</span> : size !== null ? <span className="text-ink-muted"> · {size}</span> : null}
    </div>
  );
}

/** The frame's corners: the artboard's own, `edge` wider. `radius` is a computed border-radius, so its lengths are in px. */
export const frameRadius = (radius: string, edge: number): string =>
  radius.replace(/(\d*\.?\d+)px/g, (_, n: string) => (Number(n) > 0 ? `${Number(n) + edge}px` : "0px"));

/**
 * A thin edge and a soft shadow just outside the artboard, so each screen reads as its own sheet on the canvas
 * whatever its colours are (a white screen on a pale canvas has no edge of its own). Kept about the same thickness
 * on screen at every zoom, like the label. It sits outside the artboard and takes no clicks, so it changes no size.
 */
function ArtboardFrame({ radius }: { radius: string }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const edge = 1.5 / z;
  return (
    <div
      aria-hidden="true"
      data-artboard-frame=""
      className="pointer-events-none absolute text-ink"
      style={{
        inset: -edge,
        borderRadius: frameRadius(radius, edge),
        border: `${edge}px solid color-mix(in srgb, currentColor 32%, transparent)`,
        boxShadow: `0 ${3 / z}px ${14 / z}px color-mix(in srgb, currentColor 16%, transparent)`,
      }}
    />
  );
}

/**
 * One artboard on the canvas. The rendered output is the only child of its wrapper (renderArtboard may change
 * the root's key), and it is computed only when the node or the tokens/theme change, not when the view moves.
 */
function ArtboardNodeView({ id, data }: NodeProps<ArtboardFlowNode>) {
  const bus = useContext(CanvasBusContext);
  const { node, ctx, count } = data;
  const element = useMemo(() => renderArtboard(node, ctx), [node, ctx]);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [drawn, setDrawn] = useState<{ w: number; h: number } | null>(null);
  const [radius, setRadius] = useState("0px");
  const body = useCallback(
    (el: HTMLDivElement | null) => {
      bodyRef.current = el;
      bus?.setBody(id, el);
    },
    [bus, id],
  );
  // After the DOM has been written: whatever is outlined may have moved or changed size.
  useLayoutEffect(() => {
    bus?.notify();
  }, [bus, element]);
  // Fits to content, so the size shown beside the name comes from the drawn artboard.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    setRadius(el.firstElementChild ? getComputedStyle(el.firstElementChild).borderRadius || "0px" : "0px");
    const read = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setDrawn((prev) => (prev !== null && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [element]);
  const stored = typeof node.size === "object" && node.size !== null ? (node.size as { w?: unknown; h?: unknown }) : {};
  const w = dimension(stored.w, drawn?.w ?? null);
  const h = dimension(stored.h, drawn?.h ?? null);
  return (
    <>
      <ArtboardFrame radius={radius} />
      <ArtboardLabel id={id} name={labelFor(node)} size={w !== null && h !== null ? `${w} × ${h}` : null} count={count} />
      <div ref={body} {...{ [BODY_ATTR]: id }} {...(ctx.quotes !== undefined ? { "data-quotes-only": "true" } : {})}>
        {element}
      </div>
    </>
  );
}

export const ArtboardNode = memo(ArtboardNodeView);

/** Module-level, so React Flow never sees a new `nodeTypes` object. */
export const nodeTypes = { artboard: ArtboardNode };

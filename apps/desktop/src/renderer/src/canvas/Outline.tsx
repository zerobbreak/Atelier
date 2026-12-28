import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ViewportPortal, useReactFlow, useViewportStore } from "@xyflow/react";
import { CanvasBusContext, findRenderedElement } from "./bus.ts";

/** What to outline: the artboard body (React Flow id) and the `data-node-id` of the element inside it. */
export type OutlineTarget = { bodyKey: string; domId: string };
/** Size of the outlined element in design px (what it measures at zoom 100%). */
export type MeasuredSize = { w: number; h: number };

type Box = { x: number; y: number; w: number; h: number };

const OUTLINE_COLOR = "#b84a22";
const same = (a: Box | null, b: Box | null) =>
  a === b || (a !== null && b !== null && [a.x - b.x, a.y - b.y, a.w - b.w, a.h - b.h].every((d) => Math.abs(d) < 0.01));
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The selection outline. It lives in the viewport, so it is in flow coordinates and moves with a pan for free.
 * The box is measured from the real element (`getBoundingClientRect`, so fonts, wrapping and theme are all
 * included) and divided by the zoom; the line is 2 / zoom wide so it is 2 screen pixels at any zoom.
 * It is measured again when: the zoom changes, an artboard re-renders (a reload or a theme change), the
 * outlined element or its artboard changes size, and when web fonts finish loading.
 */
export function Outline({
  target,
  revision,
  onMeasured,
}: {
  target: OutlineTarget | null;
  /** Changes whenever the artboards' content may have changed. */
  revision: unknown;
  onMeasured: (size: MeasuredSize | null) => void;
}) {
  const bus = useContext(CanvasBusContext);
  const { screenToFlowPosition } = useReactFlow();
  const zoom = useViewportStore((s) => s.transform[2]);
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const [box, setBox] = useState<Box | null>(null);

  const latest = useRef({ target, z, onMeasured, screenToFlowPosition });
  latest.current = { target, z, onMeasured, screenToFlowPosition };
  const observer = useRef<ResizeObserver | null>(null);
  const observed = useRef<Element[]>([]);

  const watch = useCallback((elements: Element[]) => {
    const ro = observer.current;
    if (!ro) return;
    const before = observed.current;
    if (before.length === elements.length && before.every((e, i) => e === elements[i])) return;
    observed.current = elements;
    for (const e of before) ro.unobserve(e);
    for (const e of elements) ro.observe(e);
  }, []);

  const measure = useCallback(() => {
    const { target: t, z: zoomNow, onMeasured: report, screenToFlowPosition: toFlow } = latest.current;
    const body = t && bus ? bus.body(t.bodyKey) : null;
    const element = t ? findRenderedElement(body, t.domId) : null;
    if (!element || !body) {
      watch(body ? [body] : []);
      setBox((prev) => (prev === null ? prev : null));
      report(null);
      return;
    }
    watch([body, element]);
    const rect = element.getBoundingClientRect();
    const origin = toFlow({ x: rect.left, y: rect.top });
    const next: Box = { x: round2(origin.x), y: round2(origin.y), w: round2(rect.width / zoomNow), h: round2(rect.height / zoomNow) };
    setBox((prev) => (same(prev, next) ? prev : next));
    report({ w: next.w, h: next.h });
  }, [bus, watch]);

  // A layout effect, declared before the one that measures, so the observer exists when the first measure runs.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    observer.current = ro;
    return () => {
      ro.disconnect();
      observer.current = null;
      observed.current = [];
    };
  }, [measure]);

  // Anything that can move or resize what is outlined.
  useLayoutEffect(() => {
    measure();
  }, [measure, target?.bodyKey, target?.domId, z, revision]);

  // An artboard wrote to the DOM (a reload, a theme change): measure now, and once more after layout settles.
  useEffect(() => {
    if (!bus) return;
    let frame = 0;
    const unsubscribe = bus.subscribe(() => {
      measure();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [bus, measure]);

  // Web fonts change text widths after the first paint.
  useEffect(() => {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts) return;
    let live = true;
    void fonts.ready.then(() => {
      if (live) measure();
    });
    const onDone = () => measure();
    fonts.addEventListener?.("loadingdone", onDone);
    return () => {
      live = false;
      fonts.removeEventListener?.("loadingdone", onDone);
    };
  }, [measure]);

  if (!box) return null;
  const line = 2 / z;
  return (
    <ViewportPortal>
      <div
        data-testid="selection-outline"
        aria-hidden="true"
        style={{
          position: "absolute",
          left: box.x,
          top: box.y,
          width: box.w,
          height: box.h,
          outline: `${line}px solid ${OUTLINE_COLOR}`,
          // A pale halo just outside the line, so it still shows against a dark design.
          boxShadow: `0 0 0 ${2 * line}px rgba(255, 255, 255, 0.7)`,
          pointerEvents: "none",
          zIndex: 1000,
        }}
      />
    </ViewportPortal>
  );
}

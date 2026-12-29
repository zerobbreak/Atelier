import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ViewportPortal, useReactFlow, useViewportStore } from "@xyflow/react";
import { CanvasBusContext, findRenderedCell, findRenderedElement } from "./bus.ts";
import type { Measured } from "./inspect.ts";

/** What to outline: the artboard body (React Flow id) and the `data-node-id` of the element inside it. */
export type OutlineTarget = { bodyKey: string; domId: string; isArtboard: boolean; /** A state's cell on a variant sheet: outline that copy, not the node. */ state?: string };
/** What was measured for the outlined element, in design px (what it measures at zoom 100%). */
export type MeasuredSize = Measured;

/** A box in flow coordinates, which are the same at every zoom. */
export type FlowBox = { x: number; y: number; w: number; h: number };
export type Drawn = { box: FlowBox; artboard: FlowBox; radius: number | null; isArtboard: boolean };

const OUTLINE_COLOR = "#b84a22";
const same = (a: FlowBox | null, b: FlowBox | null) =>
  a === b || (a !== null && b !== null && [a.x - b.x, a.y - b.y, a.w - b.w, a.h - b.h].every((d) => Math.abs(d) < 0.01));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The corner radius in px the browser drew, or null when it isn't a plain px value. */
function radiusOf(element: Element): number | null {
  try {
    const value = getComputedStyle(element).borderTopLeftRadius;
    const m = /^(\d+\.?\d*|\.\d+)px$/.exec(value.trim());
    return m ? Number.parseFloat(m[1]!) : null;
  } catch {
    return null;
  }
}

const MAX_TEXT_NODES = 20;

/** How many lines the element's own text takes (the most of any text it holds), or null when it can't be measured. */
export function countLines(element: Element): number | null {
  try {
    if (typeof document.createRange !== "function") return null;
    const texts: ChildNode[] = [];
    const take = (el: Element) => {
      for (const child of el.childNodes) if (child.nodeType === 3 && (child.textContent ?? "").trim() !== "") texts.push(child);
    };
    take(element);
    for (const el of element.querySelectorAll('[data-node-type="text"],[data-instance-part="text"]')) {
      if (texts.length >= MAX_TEXT_NODES) break;
      take(el);
    }
    if (texts.length === 0) return null;
    let most = 0;
    for (const text of texts.slice(0, MAX_TEXT_NODES)) {
      const range = document.createRange();
      range.selectNodeContents(text);
      if (typeof range.getClientRects !== "function") return null;
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).sort((a, b) => a.top - b.top);
      if (rects.length === 0) return null;
      let lines = 1;
      let lineTop = rects[0]!.top;
      let lineHeight = rects[0]!.height;
      for (const r of rects) {
        if (r.top - lineTop > lineHeight / 2) {
          lines++;
          lineTop = r.top;
          lineHeight = r.height;
        }
      }
      most = Math.max(most, lines);
    }
    return most;
  } catch {
    return null;
  }
}

/**
 * The selection outline. It lives in the viewport, so it is in flow coordinates and moves with a pan for free.
 * The box is measured from the real element (`getBoundingClientRect`, so fonts, wrapping and theme are all
 * included) and divided by the zoom; the line is 2 / zoom wide so it is 2 screen pixels at any zoom, and it
 * follows the element's own corner radius. It reports what it measured (size, place, radius, lines of text) and
 * the box itself, which the overlay (chips, handles, quick bar) draws from in screen space.
 * It is measured again when: the zoom changes, an artboard re-renders (a reload or a theme change), the
 * outlined element or its artboard changes size, and when web fonts finish loading.
 */
export function Outline({
  target,
  revision,
  onMeasured,
  onDrawn,
  quiet = false,
}: {
  target: OutlineTarget | null;
  /** Changes whenever the artboards' content may have changed. */
  revision: unknown;
  onMeasured: (size: Measured | null) => void;
  onDrawn?: (drawn: Drawn | null) => void;
  /** Keep measuring but draw nothing (a gesture shows its own preview). */
  quiet?: boolean;
}) {
  const bus = useContext(CanvasBusContext);
  const { screenToFlowPosition } = useReactFlow();
  const zoom = useViewportStore((s) => s.transform[2]);
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const [shown, setShown] = useState<{ box: FlowBox; radius: number | null } | null>(null);

  const latest = useRef({ target, z, onMeasured, onDrawn, screenToFlowPosition });
  latest.current = { target, z, onMeasured, onDrawn, screenToFlowPosition };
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
    const { target: t, z: zoomNow, onMeasured: report, onDrawn: drawn, screenToFlowPosition: toFlow } = latest.current;
    const body = t && bus ? bus.body(t.bodyKey) : null;
    const element = t ? (t.state !== undefined ? findRenderedCell(body, t.domId, t.state) : findRenderedElement(body, t.domId)) : null;
    if (!element || !body || !t) {
      watch(body ? [body] : []);
      setShown((prev) => (prev === null ? prev : null));
      report(null);
      drawn?.(null);
      return;
    }
    watch([body, element]);
    const boxOf = (el: Element): FlowBox => {
      const rect = el.getBoundingClientRect();
      const origin = toFlow({ x: rect.left, y: rect.top });
      return { x: round2(origin.x), y: round2(origin.y), w: round2(rect.width / zoomNow), h: round2(rect.height / zoomNow) };
    };
    const box = boxOf(element);
    const artboard = boxOf(body);
    const radius = radiusOf(element);
    setShown((prev) => (prev !== null && same(prev.box, box) && prev.radius === radius ? prev : { box, radius }));
    report({
      w: box.w,
      h: box.h,
      x: t.isArtboard ? box.x : round2(box.x - artboard.x),
      y: t.isArtboard ? box.y : round2(box.y - artboard.y),
      radius,
      lines: countLines(element),
    });
    drawn?.({ box, artboard, radius, isArtboard: t.isArtboard });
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
  }, [measure, target?.bodyKey, target?.domId, target?.isArtboard, target?.state, z, revision]);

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

  if (!shown || quiet) return null;
  const { box, radius } = shown;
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
          // The box follows the element's own corners (the outline does too).
          borderRadius: radius ?? undefined,
          // A pale halo just outside the line, so it still shows against a dark design.
          boxShadow: `0 0 0 ${2 * line}px rgba(255, 255, 255, 0.7)`,
          pointerEvents: "none",
          zIndex: 1000,
        }}
      />
    </ViewportPortal>
  );
}

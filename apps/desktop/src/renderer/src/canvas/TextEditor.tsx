import { useContext, useLayoutEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useViewportStore } from "@xyflow/react";
import type { Node } from "@atelier/schema";
import { CanvasBusContext, findRenderedElement } from "./bus.ts";
import { domIdOf } from "./selection.ts";

/** What is being edited: a text part, the artboard body it is drawn in (React Flow id), and the words it has now. */
export type TextTarget = { bodyKey: string; node: Node; text: string; isNew: boolean };

const scaled = (value: string, zoom: number): string => {
  const m = /^(-?\d+(?:\.\d+)?)px$/.exec(value.trim());
  return m ? `${Number.parseFloat(m[1]!) * zoom}px` : "0px";
};

/** The first background behind an element that is not see-through (walking up inside the artboard), else the fallback. */
function backgroundBehind(element: Element, stop: Element | null, fallback: string): string {
  let el: Element | null = element;
  while (el !== null) {
    const color = getComputedStyle(el).backgroundColor.replace(/\s+/g, "");
    if (color !== "" && color !== "transparent" && !/^rgba\(.*,0(\.0+)?\)$/.test(color)) return getComputedStyle(el).backgroundColor;
    if (el === stop) break;
    el = el.parentElement;
  }
  return fallback;
}

/**
 * Edits a text part where it is: a plain `textarea` laid over it with the same type, scaled with the zoom. Plain text
 * only (a textarea can't hold anything else, and a paste is text). Enter saves, Shift+Enter adds a line, Escape puts
 * the old words back, and leaving the field saves. It lives beside the canvas surface, never inside it, so a press in
 * it is not a click on the canvas. It saves once however it is left (Enter then blur, or Escape then blur).
 */
export function TextEditor({
  surface,
  target,
  dark,
  onCommit,
  onCancel,
}: {
  surface: React.RefObject<HTMLElement | null>;
  target: TextTarget;
  dark: boolean;
  /** The words as typed. */
  /** `byBlur`: the keyboard moved somewhere else on its own, so it must not be taken back. */
  onCommit: (text: string, byBlur: boolean) => void;
  onCancel: () => void;
}) {
  const bus = useContext(CanvasBusContext);
  // Re-read the place on every pan and zoom.
  const transform = useViewportStore((s) => s.transform);
  const area = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);

  const body = bus ? bus.body(target.bodyKey) : null;
  const element = findRenderedElement(body, domIdOf(target.node));
  const base = surface.current?.getBoundingClientRect();
  const shown = element !== null && base !== undefined;

  // Focus once it is on screen, with the words selected so typing replaces them.
  useLayoutEffect(() => {
    if (!shown) return;
    const el = area.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, [shown]);

  if (!shown || element === null || base === undefined) return null;
  const zoom = Number.isFinite(transform[2]) && transform[2] > 0 ? transform[2] : 1;
  const rect = element.getBoundingClientRect();
  const cs = getComputedStyle(element);
  const widthIsFixed = typeof (target.node.size as { w?: unknown } | undefined)?.w === "number";
  const fontSize = Number.parseFloat(cs.fontSize) * zoom;
  const lineHeight = cs.lineHeight.endsWith("px") ? `${Number.parseFloat(cs.lineHeight) * zoom}px` : "normal";
  const fallback = dark ? "#1d1c19" : "#ffffff";
  const style: React.CSSProperties = {
    position: "absolute",
    left: rect.left - base.left,
    top: rect.top - base.top,
    minWidth: Math.max(rect.width, 8),
    minHeight: Math.max(rect.height, fontSize || 8),
    ...(widthIsFixed ? { width: rect.width } : {}),
    maxWidth: Math.max(base.width - (rect.left - base.left) - 4, rect.width),
    boxSizing: "border-box",
    margin: 0,
    paddingTop: scaled(cs.paddingTop, zoom),
    paddingRight: scaled(cs.paddingRight, zoom),
    paddingBottom: scaled(cs.paddingBottom, zoom),
    paddingLeft: scaled(cs.paddingLeft, zoom),
    border: "0",
    outline: "2px solid #b84a22",
    outlineOffset: 0,
    resize: "none",
    overflow: "hidden",
    zIndex: 15,
    fontFamily: cs.fontFamily,
    fontSize: Number.isFinite(fontSize) && fontSize > 0 ? fontSize : undefined,
    fontWeight: cs.fontWeight,
    fontStyle: cs.fontStyle,
    lineHeight,
    letterSpacing: scaled(cs.letterSpacing, zoom),
    textAlign: cs.textAlign as React.CSSProperties["textAlign"],
    color: cs.color,
    background: backgroundBehind(element, body, fallback),
    whiteSpace: "pre-wrap",
    // The box grows with what is typed, where the browser can do that.
    ...({ fieldSizing: "content" } as React.CSSProperties),
  };

  const finish = (save: boolean, value: string, byBlur = false) => {
    if (finished.current) return;
    finished.current = true;
    if (save) onCommit(value, byBlur);
    else onCancel();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // A key that picks a letter in an input method (composition) is not Enter or Escape yet.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      finish(true, event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(false, "");
    }
  };

  return (
    <textarea
      ref={area}
      aria-label={`Edit text of ${typeof target.node.name === "string" && target.node.name !== "" ? target.node.name : "text"}`}
      data-testid="text-editor"
      defaultValue={target.text}
      rows={1}
      spellCheck={false}
      onKeyDown={onKeyDown}
      onBlur={(event) => finish(true, event.currentTarget.value, true)}
      onInput={(event) => {
        // Where the browser can't size the box to its content, do it by hand.
        const el = event.currentTarget;
        if (typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content")) return;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
      }}
      style={style}
    />
  );
}

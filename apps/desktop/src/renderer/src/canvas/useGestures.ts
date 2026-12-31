import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type { Board, Node } from "@atelier/schema";
import { insertProblem, moveProblem } from "../workspace/gestureOps.ts";
import { BODY_ATTR, LABEL_ATTR } from "./ArtboardNode.tsx";
import { findRenderedElement } from "./bus.ts";
import type { CanvasBus } from "./bus.ts";
import { boxBetween, movedPastSlop, resizeBox, screenToCanvas } from "./geometry.ts";
import type { Box, Handle, Line, Point, View } from "./geometry.ts";
import { resolveDrop } from "./dropTarget.ts";
import type { Resolved } from "./dropTarget.ts";
import { hitNode } from "./hit.ts";
import type { DropSpec, InsertKind, Intent, IntentHandler, Placement, PointerSpot } from "./intents.ts";
import { flowNodeId } from "./placement.ts";
import { domIdOf } from "./selection.ts";
import type { Located } from "./selection.ts";
import type { Drawn } from "./Outline.tsx";

// The mouse gestures of the canvas: dragging a part to move or reorder it, dragging an artboard, resizing with the
// handles, and drawing with the Frame, Shape and Text tools. A gesture is: press, move past 4 px, release. Escape (or
// losing the window) cancels it and nothing is saved. What it makes is an `Intent`; saving is the workspace's job, so one
// gesture is one save and one undo step. While it runs the canvas shows a local preview only.

export type DrawTool = "frame" | "shape" | "text";

/** What is drawn over the canvas for a gesture that is not saved yet. Boxes are in px relative to the pane unless said. */
export type Preview =
  | { id: number; kind: "place"; ghost: Box | null; rubber: Box | null; container: Box | null; line: Line | null; blocked: boolean }
  /** An artboard at its new canvas place (canvas units). Drawn by moving the artboard itself. */
  | { id: number; kind: "artboard"; index: number; x: number; y: number }
  /** The selection at its new size (canvas units). */
  | { id: number; kind: "resize"; box: Box };

export type GestureArgs = {
  surface: React.RefObject<HTMLElement | null>;
  bus: CanvasBus;
  board: Board;
  artboards: Node[];
  /** Where each artboard is drawn now (canvas units), by artboard position. */
  placements: Placement[];
  located: Located | null;
  drawn: Drawn | null;
  tool: string;
  handMode: boolean;
  getView: () => View;
  onIntent?: IntentHandler;
  onRefuse?: (message: string) => void;
  /** A new part was saved from a drawing gesture (the workspace puts the tool back and opens new text for editing). */
  onInserted?: (what: InsertKind, id: string) => void;
  makeId: (base: string) => string;
};

type Common = { id: number; start: Point; startCanvas: Point; dragging: boolean };
type Active =
  | (Common & { kind: "part"; nodeId: string; el: Element })
  | (Common & { kind: "artboard"; nodeId: string; index: number; startPlace: Point })
  | (Common & { kind: "resize"; nodeId: string; handle: Handle; box: Box; isArtboard: boolean })
  | (Common & { kind: "draw"; what: DrawTool; startTarget: EventTarget | null; at: Resolved | null });

let nextGesture = 1;

const asPointer = (e: { clientX: number; clientY: number }): Point => ({ x: e.clientX, y: e.clientY });

export type Gestures = {
  preview: Preview | null;
  /** A gesture is running (a press that has not been released or cancelled). */
  busy: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  /** Stops React Flow from starting a pan on a press the gestures own. */
  onMouseDownCapture: (event: ReactMouseEvent<HTMLElement>) => void;
  /** True when a gesture dragged since the last press: the click the browser sends after the release is not a click. */
  didDrag: () => boolean;
  startResize: (handle: Handle, event: ReactPointerEvent<HTMLElement>) => void;
  /** A drag from outside the canvas (the Assets panel) is over it: show where it would go. `null` hides that. */
  previewDrop: (spot: PointerSpot | null, spec: DropSpec) => void;
  /** The drag ended over the canvas: add the part. False when the pointer was not over a frame. */
  commitDrop: (spot: PointerSpot, spec: DropSpec) => boolean;
};

const DROP_PREVIEW = -1;

export function useGestures(args: GestureArgs): Gestures {
  const latest = useRef(args);
  latest.current = args;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<Active | null>(null);
  // Set on a press the gestures own, so the mouse event that follows it does not start a pan.
  const owned = useRef(false);
  const dragged = useRef(false);
  const detach = useRef<(() => void) | null>(null);

  const paneOrigin = (): Point => {
    const r = latest.current.surface.current?.getBoundingClientRect();
    return { x: r?.left ?? 0, y: r?.top ?? 0 };
  };
  const toCanvas = (client: Point): Point => screenToCanvas(client, paneOrigin(), latest.current.getView());
  const relative = (b: Box): Box => {
    const o = paneOrigin();
    return { x: b.x - o.x, y: b.y - o.y, w: b.w, h: b.h };
  };
  const relativeLine = (l: Line | null): Line | null => {
    if (l === null) return null;
    const o = paneOrigin();
    return { x1: l.x1 - o.x, y1: l.y1 - o.y, x2: l.x2 - o.x, y2: l.y2 - o.y };
  };

  const clear = useCallback((id: number) => {
    setPreview((prev) => (prev !== null && prev.id === id ? null : prev));
  }, []);

  const stop = useCallback(() => {
    detach.current?.();
    detach.current = null;
    active.current = null;
    setBusy(false);
  }, []);

  /** Sends what a gesture made. The preview stays until the save has finished, so there is no flash of the old state. */
  const commit = (intent: Intent, id: number, then?: () => void) => {
    const handler = latest.current.onIntent;
    if (!handler) return clear(id);
    void handler(intent)
      .then((saved) => {
        if (saved) then?.();
      })
      .catch(() => undefined)
      .finally(() => clear(id));
  };

  const placeFrom = (r: Resolved | null, blockedBy: string | null) => ({
    kind: "place" as const,
    container: r ? relative(r.container) : null,
    line: r && blockedBy === null ? relativeLine(r.line) : null,
    blocked: r === null || blockedBy !== null,
  });

  // ---- moving while a gesture runs ----
  const onMove = useCallback(
    (event: PointerEvent) => {
      const act = active.current;
      if (act === null) return;
      const client = asPointer(event);
      if (!act.dragging) {
        if (!movedPastSlop(act.start, client)) return;
        act.dragging = true;
        dragged.current = true;
      }
      const a = latest.current;
      const here = toCanvas(client);
      switch (act.kind) {
        case "part": {
          const r = resolveDrop(event.target, client, a.artboards, act.el);
          const problem = r === null ? null : moveProblem(a.board, act.nodeId, r.parentId);
          const box = act.el.getBoundingClientRect();
          const ghost = relative({ x: box.left + client.x - act.start.x, y: box.top + client.y - act.start.y, w: box.width, h: box.height });
          setPreview({ id: act.id, ghost, rubber: null, ...placeFrom(r, problem) });
          break;
        }
        case "artboard":
          setPreview({ id: act.id, kind: "artboard", index: act.index, x: act.startPlace.x + here.x - act.startCanvas.x, y: act.startPlace.y + here.y - act.startCanvas.y });
          break;
        case "resize": {
          const box = resizeBox(act.box, act.handle, here.x - act.startCanvas.x, here.y - act.startCanvas.y, {
            keepRatio: event.shiftKey,
            anchor: act.isArtboard ? "opposite" : "origin",
          });
          setPreview({ id: act.id, kind: "resize", box });
          break;
        }
        case "draw": {
          const o = paneOrigin();
          const rubber = boxBetween({ x: act.start.x - o.x, y: act.start.y - o.y }, { x: client.x - o.x, y: client.y - o.y });
          setPreview({ id: act.id, ghost: null, rubber, ...placeFrom(act.at, null), line: null });
          break;
        }
      }
    },
    // The handlers read everything else through `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const onUp = useCallback(
    (event: PointerEvent) => {
      const act = active.current;
      if (act === null) return;
      stop();
      const a = latest.current;
      const client = asPointer(event);
      const here = toCanvas(client);
      const id = act.id;
      switch (act.kind) {
        case "part": {
          if (!act.dragging) return clear(id);
          const r = resolveDrop(event.target, client, a.artboards, act.el);
          clear(id);
          if (r === null) return;
          const problem = moveProblem(a.board, act.nodeId, r.parentId);
          if (problem !== null) return a.onRefuse?.(problem);
          commit({ kind: "move", nodeId: act.nodeId, parentId: r.parentId, index: r.index }, id);
          return;
        }
        case "artboard": {
          if (!act.dragging) return clear(id);
          const x = act.startPlace.x + here.x - act.startCanvas.x;
          const y = act.startPlace.y + here.y - act.startCanvas.y;
          commit({ kind: "move-artboard", nodeId: act.nodeId, x, y, placements: a.placements }, id);
          return;
        }
        case "resize": {
          if (!act.dragging) return clear(id);
          const box = resizeBox(act.box, act.handle, here.x - act.startCanvas.x, here.y - act.startCanvas.y, {
            keepRatio: event.shiftKey,
            anchor: act.isArtboard ? "opposite" : "origin",
          });
          const intent: Intent = { kind: "resize", nodeId: act.nodeId, placements: a.placements };
          // A side that did not change is left out, so a hug side stays hug.
          if (box.w !== Math.round(act.box.w)) intent.w = box.w;
          if (box.h !== Math.round(act.box.h)) intent.h = box.h;
          if (act.isArtboard) {
            intent.x = box.x;
            intent.y = box.y;
          }
          commit(intent, id);
          return;
        }
        case "draw":
          clear(id);
          drawn(act, here);
          return;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** A drawing gesture finished: a click makes the default size, a drag the size that was drawn. */
  const drawn = (act: Extract<Active, { kind: "draw" }>, end: Point) => {
    const a = latest.current;
    const rect = act.dragging ? boxBetween(act.startCanvas, end) : null;
    const size = rect ? { w: rect.w, h: rect.h } : {};
    if (act.at === null) {
      // Empty canvas: a frame is a new artboard, the others need a frame to go in.
      if (act.what !== "frame") {
        a.onRefuse?.(act.what === "text" ? "Text goes inside a frame. Click a frame, or draw one first with Frame (F)." : "Shapes go inside a frame. Click a frame, or draw one first with Frame (F).");
        return;
      }
      const id = a.makeId("frame");
      const spot = rect ?? { x: Math.round(act.startCanvas.x), y: Math.round(act.startCanvas.y) };
      commit({ kind: "new-artboard", id, x: spot.x, y: spot.y, ...size, placements: a.placements }, act.id, () => a.onInserted?.("frame", id));
      return;
    }
    const problem = insertProblem(a.board, act.at.parentId, act.what === "shape" ? "frame" : act.what);
    if (problem !== null) return a.onRefuse?.(problem);
    const id = a.makeId(act.what);
    commit({ kind: "insert", what: act.what, id, parentId: act.at.parentId, index: act.at.index, ...size }, act.id, () => a.onInserted?.(act.what, id));
  };

  // Escape, a lost pointer or a lost window cancels what is being done: nothing is saved.
  const cancel = useCallback(() => {
    const act = active.current;
    stop();
    if (act) clear(act.id);
  }, [stop, clear]);

  const begin = (act: Active) => {
    stop();
    active.current = act;
    setBusy(true);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    detach.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
    };
  };
  useEffect(() => () => detach.current?.(), []);

  const common = (event: { clientX: number; clientY: number }): Common => {
    const start = asPointer(event);
    return { id: nextGesture++, start, startCanvas: toCanvas(start), dragging: false };
  };

  // ---- the press ----
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    owned.current = false;
    dragged.current = false;
    const a = latest.current;
    if (!a.onIntent || a.handMode || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (!(event.target instanceof Element) || event.target.closest(".react-flow__attribution")) return;
    // The Handoff panel is not a part of the board: nothing is drawn, moved or chosen by a press on it.
    if (event.target.closest("[data-handoff-panel]")) return;
    const target = event.target;

    if (a.tool === "frame" || a.tool === "shape" || a.tool === "text") {
      owned.current = true;
      const at = resolveDrop(target, asPointer(event), a.artboards, null);
      begin({ ...common(event), kind: "draw", what: a.tool, startTarget: target, at });
      return;
    }
    if (a.tool !== "move") return;

    const label = target.closest(`[${LABEL_ATTR}]`);
    if (label) {
      const key = label.getAttribute(LABEL_ATTR) ?? "";
      const index = Number(key.slice(0, key.indexOf(":")));
      const artboard = a.artboards[index];
      if (artboard && flowNodeId(index, String(artboard.id)) === key && typeof artboard.id === "string") {
        owned.current = true;
        begin({ ...common(event), kind: "artboard", nodeId: artboard.id, index, startPlace: a.placements[index] ?? { x: 0, y: 0 } });
      }
      return;
    }
    if (!target.closest(`[${BODY_ATTR}]`)) return;
    const hit = hitNode(target, a.artboards);
    if (!hit || typeof hit.node.id !== "string") return;
    // A state's cell on a variant sheet is a copy: it can be chosen, not dragged.
    if (hit.state !== undefined) return;
    owned.current = true;
    if (hit.node === a.artboards[hit.index]) {
      begin({ ...common(event), kind: "artboard", nodeId: hit.node.id, index: hit.index, startPlace: a.placements[hit.index] ?? { x: 0, y: 0 } });
      return;
    }
    const body = a.bus.body(flowNodeId(hit.index, String(a.artboards[hit.index]!.id)));
    // A press anywhere inside the selected part drags that part, not the innermost thing under the pointer. (A selected
    // artboard doesn't count, or nothing in it could be dragged. A click without a drag still selects what was clicked.)
    const chosen = a.located !== null && a.located.artboardIndex === hit.index && a.located.ancestors.length > 0 ? a.located.node : null;
    const chosenEl = chosen !== null && typeof chosen.id === "string" ? findRenderedElement(body, domIdOf(chosen)) : null;
    const dragsChosen = chosen !== null && chosenEl !== null && chosenEl.contains(target);
    const node = dragsChosen ? chosen : hit.node;
    const el = dragsChosen ? chosenEl : findRenderedElement(body, domIdOf(hit.node));
    if (el === null) {
      owned.current = false;
      return;
    }
    begin({ ...common(event), kind: "part", nodeId: node.id, el });
  };

  const onMouseDownCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (!owned.current) return;
    owned.current = false;
    // The press belongs to a gesture: React Flow must not also start a pan.
    event.stopPropagation();
  };

  const startResize = (handle: Handle, event: ReactPointerEvent<HTMLElement>) => {
    dragged.current = false;
    const a = latest.current;
    if (!a.onIntent || a.located === null || a.drawn === null || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    begin({
      ...common(event),
      kind: "resize",
      nodeId: a.located.node.id,
      handle,
      box: { ...a.drawn.box },
      isArtboard: a.drawn.isArtboard,
    });
  };

  // ---- a drag from the Assets panel ----
  const previewDrop = (spot: PointerSpot | null, spec: DropSpec) => {
    if (spot === null) return setPreview((prev) => (prev !== null && prev.id === DROP_PREVIEW ? null : prev));
    const a = latest.current;
    const r = resolveDrop(spot.target, spot, a.artboards, null);
    const problem = r === null ? null : insertProblem(a.board, r.parentId, spec.what === "component" ? "component" : "frame");
    setPreview({ id: DROP_PREVIEW, ghost: null, rubber: null, ...placeFrom(r, problem) });
  };

  const commitDrop = (spot: PointerSpot, spec: DropSpec): boolean => {
    const a = latest.current;
    setPreview((prev) => (prev !== null && prev.id === DROP_PREVIEW ? null : prev));
    const r = resolveDrop(spot.target, spot, a.artboards, null);
    if (r === null) return false;
    const problem = insertProblem(a.board, r.parentId, "component");
    if (problem !== null) {
      a.onRefuse?.(problem);
      return true;
    }
    const id = a.makeId("component");
    commit({ kind: "insert", what: "component", id, parentId: r.parentId, index: r.index, component: spec.component }, DROP_PREVIEW);
    return true;
  };

  const didDrag = () => dragged.current;

  return { preview, busy, onPointerDown, onMouseDownCapture, didDrag, startResize, previewDrop, commitDrop };
}

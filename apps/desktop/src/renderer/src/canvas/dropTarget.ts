import type { Node } from "@atelier/schema";
import { BODY_ATTR } from "./ArtboardNode.tsx";
import { chooseContainer, flowOf, insertionIndex, insertionLine, storedIndex } from "./geometry.ts";
import type { Box, Line, Point } from "./geometry.ts";
import { effectiveNode, breakpointFor } from "./render/index.ts";
import { childNodes, domIdOf, findByDomId } from "./selection.ts";

// Where a dragged, drawn or dropped part would go, read from what is drawn. This is the only place that looks at the
// rendered artboards for gestures: it turns "the pointer is over this element" into a frame, a place among its
// children and the boxes to draw. The numbers are worked out by the pure functions in geometry.ts.

/** How close (screen px) to a frame's own border the pointer must be to count as beside the frame, not inside it. */
export const BORDER_EDGE_PX = 8;

export type Resolved = {
  /** The frame the part would go into, and the place among its stored children. */
  parentId: string;
  index: number;
  /** The frame's box and the insertion line, in client px (the caller makes them relative to the pane). */
  container: Box;
  line: Line | null;
};

type FrameAt = { el: Element; node: Node; artboard: Node };

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** The frames around an element, deepest first, within its artboard. Anything inside `skip` (the part being dragged) is left out. */
export function frameChain(target: Element, artboards: readonly Node[], skip: Element | null): FrameAt[] {
  const body = target.closest(`[${BODY_ATTR}]`);
  if (!body) return [];
  const key = body.getAttribute(BODY_ATTR);
  const artboard = key === null ? undefined : artboards[Number(key.slice(0, key.indexOf(":")))];
  if (!artboard) return [];
  const chain: FrameAt[] = [];
  let el: Element | null = target.closest("[data-node-id]");
  while (el !== null && body.contains(el)) {
    const id = el.getAttribute("data-node-id") ?? "";
    const inside = skip !== null && (skip === el || skip.contains(el));
    if (id !== "" && !inside) {
      const node = findByDomId(artboard, id);
      if (node !== null && node.type === "frame") chain.push({ el, node, artboard });
    }
    el = el.parentElement?.closest("[data-node-id]") ?? null;
  }
  return chain;
}

/** The drawn boxes of a frame's children, in order, and which stored child each one is (children that weren't drawn are skipped). */
export function childBoxes(el: Element, node: Node): { boxes: Box[]; stored: number[] } {
  const kids = childNodes(node);
  const boxes: Box[] = [];
  const stored: number[] = [];
  let cursor = 0;
  for (const child of el.children) {
    const id = child.getAttribute("data-node-id");
    if (id === null) continue; // a placeholder's label, not a part
    while (cursor < kids.length && domIdOf(kids[cursor]) !== id) cursor++;
    if (cursor >= kids.length) break;
    boxes.push(boxOf(child));
    stored.push(cursor);
    cursor++;
  }
  return { boxes, stored };
}

/**
 * The place a part at the pointer (`point`, client px) would go: the frame under `target`, or the frame around it when
 * the pointer is on a frame's border, and where among that frame's children. Null when the pointer is not over an artboard.
 */
export function resolveDrop(target: EventTarget | null, point: Point, artboards: readonly Node[], skip: Element | null): Resolved | null {
  if (!(target instanceof Element)) return null;
  const chain = frameChain(target, artboards, skip);
  if (chain.length === 0) return null;
  const at = chooseContainer(
    chain.map((c) => boxOf(c.el)),
    point,
    BORDER_EDGE_PX,
  );
  const frame = chain[at]!;
  // A variant sheet is a view: the drawn cells are not its children in order, so nothing is placed in it by pointer.
  if (frame.el.hasAttribute("data-sheet")) return null;
  const { boxes, stored } = childBoxes(frame.el, frame.node);
  // The layout that is drawn: a responsive override for the artboard's width counts.
  const shown = effectiveNode(frame.node, breakpointFor(frame.artboard));
  const flow = flowOf(shown.layout);
  const position = insertionIndex(boxes, flow, point);
  return {
    parentId: frame.node.id,
    index: storedIndex(position, stored, childNodes(frame.node).length),
    container: boxOf(frame.el),
    line: insertionLine(boxes, flow, position),
  };
}

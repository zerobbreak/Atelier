import type { Node, NodeStateName } from "@atelier/schema";
import { isStateName } from "@atelier/schema";
import { BODY_ATTR } from "./ArtboardNode.tsx";
import { findByDomId } from "./selection.ts";

/** Attributes on a state's cell on a variant sheet: the variant's id and the state. */
export const CELL_ATTR = "data-sheet-cell";
export const STATE_ATTR = "data-sheet-state";

export type Hit = {
  index: number;
  node: Node;
  /** The state's cell that was hit on a variant sheet, else absent (the node itself, which is the Default cell). */
  state?: NodeStateName;
  /** The drawn element that was hit: the node's own, or the state's cell. */
  element: HTMLElement;
};

/** Marks the drawn root of a variant sheet (see render/render.ts). */
const SHEET_SELECTOR = '[data-sheet="true"]';

/** On a variant sheet, the Default cell around an element: the part whose nearest drawn part is the sheet itself. */
function cellAround(element: Element): Element {
  let at = element;
  for (let i = 0; i < 200; i++) {
    const up = at.parentElement?.closest("[data-node-id]") ?? null;
    if (up === null) return element; // not in a sheet
    if (up.matches(SHEET_SELECTOR)) return at;
    at = up;
  }
  return element;
}

/**
 * The node under an event target: the deepest element with a usable id inside an artboard's body. Parts drawn inside
 * an instance have no id, so a hit on one is a hit on the instance. A state's cell on a variant sheet has no id either
 * but says which variant and state it is, so a hit inside one is that variant in that state. On a sheet the cells are
 * what people pick, so a hit inside a Default cell is its variant too, unless `deep` asks for the part itself.
 */
export function hitNode(target: Element, artboards: Node[], deep = false): Hit | null {
  const body = target.closest(`[${BODY_ATTR}]`);
  if (!body) return null;
  const key = body.getAttribute(BODY_ATTR);
  const index = key === null ? -1 : Number(key.slice(0, key.indexOf(":")));
  const artboard = artboards[index];
  let element: Element | null = target.closest("[data-node-id]");
  while (element && body.contains(element) && element.getAttribute("data-node-id") === "") {
    element = element.parentElement?.closest("[data-node-id]") ?? null;
  }
  if (!artboard) return null;
  // A cell nearer than the nearest node (the cell sits inside the sheet, which has an id).
  const cell = target.closest(`[${STATE_ATTR}]`);
  if (cell instanceof HTMLElement && body.contains(cell) && (element === null || element.contains(cell))) {
    const state = cell.getAttribute(STATE_ATTR);
    const variant = findByDomId(artboard, cell.getAttribute(CELL_ATTR) ?? "");
    if (variant && isStateName(state)) return { index, node: variant, state, element: cell };
  }
  if (element && !deep) element = cellAround(element);
  if (!element || !body.contains(element) || !(element instanceof HTMLElement)) return null;
  const node = findByDomId(artboard, element.getAttribute("data-node-id") ?? "");
  return node ? { index, node, element } : null;
}

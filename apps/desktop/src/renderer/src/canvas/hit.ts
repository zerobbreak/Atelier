import type { Node } from "@atelier/schema";
import { BODY_ATTR } from "./ArtboardNode.tsx";
import { findByDomId } from "./selection.ts";

/** The node under an event target: the deepest element with a usable id inside an artboard's body. */
export function hitNode(target: Element, artboards: Node[]): { index: number; node: Node } | null {
  const body = target.closest(`[${BODY_ATTR}]`);
  if (!body) return null;
  const key = body.getAttribute(BODY_ATTR);
  const index = key === null ? -1 : Number(key.slice(0, key.indexOf(":")));
  const artboard = artboards[index];
  let element: Element | null = target.closest("[data-node-id]");
  while (element && body.contains(element) && element.getAttribute("data-node-id") === "") {
    element = element.parentElement?.closest("[data-node-id]") ?? null;
  }
  if (!artboard || !element || !body.contains(element)) return null;
  const node = findByDomId(artboard, element.getAttribute("data-node-id") ?? "");
  return node ? { index, node } : null;
}

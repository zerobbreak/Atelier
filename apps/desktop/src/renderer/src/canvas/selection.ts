import { ancestorsOf, findNode, isStateName, statesOf, walkNodes } from "@atelier/schema";
import type { Node, NodeStateName } from "@atelier/schema";

/**
 * What is selected: a node, and the artboard it sits in (by id and index, because a file may repeat ids). On a variant
 * sheet it may also say which state's cell: the node is then the variant, and `state` is what is shown and edited.
 * No `state` is the node itself (the Default cell).
 */
export type Selection = { id: string; artboardId: string; artboardIndex: number; state?: NodeStateName };

export type Located = {
  node: Node;
  artboard: Node;
  artboardIndex: number;
  /** The state's cell that is selected on a variant sheet; absent for the node itself. */
  state?: NodeStateName;
  /** Artboard first, the node's parent last; empty when the node is the artboard. */
  ancestors: Node[];
  parent: Node | null;
};

/** `data-node-id` carries at most this many characters of an id (see renderArtboard). */
export const DOM_ID_LENGTH = 200;

/** The id string a rendered element for this node carries; "" (not selectable) for anything but a non-empty string id. */
export function domIdOf(node: unknown): string {
  const id = (node as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id.slice(0, DOM_ID_LENGTH) : "";
}

/** The first node in the artboard whose rendered id matches, or null. Matches `data-node-id` the way the renderer wrote it. */
export function findByDomId(artboard: Node, domId: string): Node | null {
  if (domId === "") return null;
  for (const { node } of walkNodes(artboard)) {
    if (domIdOf(node) === domId) return node;
  }
  return null;
}

export function selectionFor(artboards: Node[], artboardIndex: number, node: Node, state?: NodeStateName | null): Selection | null {
  const artboard = artboards[artboardIndex];
  if (!artboard || typeof node.id !== "string") return null;
  const base: Selection = { id: node.id, artboardId: String(artboard.id), artboardIndex };
  return state !== undefined && state !== null && isStateName(state) ? { ...base, state } : base;
}

/**
 * Finds the selection in the current artboards. The saved index is tried first, then any artboard with the
 * same id, so a reload that inserts an artboard before it keeps the selection.
 */
export function locate(artboards: Node[], selection: Selection | null): Located | null {
  if (selection === null) return null;
  const order: number[] = [];
  if (artboards[selection.artboardIndex] && String(artboards[selection.artboardIndex]!.id) === selection.artboardId) {
    order.push(selection.artboardIndex);
  }
  artboards.forEach((a, i) => {
    if (String(a.id) === selection.artboardId && !order.includes(i)) order.push(i);
  });
  for (const index of order) {
    const artboard = artboards[index]!;
    const found = findNode(artboard, selection.id);
    if (!found) continue;
    const ancestors = ancestorsOf(artboard, selection.id);
    return {
      node: found.node,
      artboard,
      artboardIndex: index,
      // A state the part no longer has is dropped: the part itself stays selected.
      ...(selection.state !== undefined && isStateName(selection.state) && statesOf(found.node).includes(selection.state) ? { state: selection.state } : {}),
      ancestors,
      parent: ancestors.length > 0 ? ancestors[ancestors.length - 1]! : null,
    };
  }
  return null;
}

/** Children that are real nodes (the file may hold anything). */
export function childNodes(node: Node): Node[] {
  const c = (node as { children?: unknown }).children;
  return Array.isArray(c) ? c.filter((k): k is Node => typeof k === "object" && k !== null) : [];
}

/** A button label for a node: its name, else its type, so a nameless node still has an accessible name. */
export function labelFor(node: Node): string {
  const name = typeof node.name === "string" ? node.name.trim() : "";
  if (name !== "") return name;
  const kind: unknown = node.type;
  const type = typeof kind === "string" && kind !== "" ? kind : "node";
  return `Unnamed ${type}`;
}

/** A board whose root has nothing in it: no children, no text, and not a component placeholder. */
export function isEmptyRoot(root: unknown): boolean {
  if (typeof root !== "object" || root === null) return true;
  const node = root as Node;
  return childNodes(node).length === 0 && !(typeof node.text === "string" && node.text !== "") && node.type !== "component";
}

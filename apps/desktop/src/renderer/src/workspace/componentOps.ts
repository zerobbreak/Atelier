import { artboardsOf, BOARD_LIMITS, detachInstance, walkNodes } from "@atelier/schema";
import type { Board, BoardOperation, ComponentIndex, Node } from "@atelier/schema";
import { isRecord } from "../canvas/plain.ts";
import { findInBoard } from "./fieldOps.ts";
import type { FieldResult } from "./fieldOps.ts";
import { parentOf } from "./nodeOps.ts";
import type { PartResult } from "./nodeOps.ts";

// Operations for component instances: Detach and changing the variant. Pure, from the board as it is now.

/** Every id in the board, also those inside state and responsive overrides (a new id must not match any of them). */
export function allIds(board: Board): Set<string> {
  const taken = new Set<string>();
  for (const { node } of walkNodes(board.root)) {
    const stack: unknown[] = [node];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!isRecord(cur)) continue;
      if (typeof cur["id"] === "string") taken.add(cur["id"]);
      for (const group of [cur["states"], cur["responsive"]]) {
        if (!isRecord(group)) continue;
        for (const part of Object.values(group)) if (isRecord(part) && Array.isArray(part["children"])) stack.push(...part["children"]);
      }
    }
  }
  return taken;
}

function idMaker(taken: Set<string>, base: string): () => string {
  const stem = base.replace(/[^a-zA-Z0-9_-]/g, "-").replace(/^[^a-zA-Z0-9]+/, "").slice(0, BOARD_LIMITS.idLength - 10) || "part";
  let n = 0;
  return () => {
    let id: string;
    do id = `${stem}-${++n}`;
    while (taken.has(id));
    taken.add(id);
    return id;
  };
}

/**
 * Replaces an instance by a plain copy of what it draws, with new ids: one insert and one remove (and the artboard's
 * place when the instance is itself an artboard), so it is one edit and one undo step. The copy is selected afterwards.
 */
export function detachOps(board: Board, index: ComponentIndex, nodeId: string): PartResult {
  if (nodeId === board.root.id) return { ok: false, reason: "The root of a board can't be detached." };
  const found = findInBoard(board, nodeId);
  const place = parentOf(board, nodeId);
  if (found === null || place === null) return { ok: false, reason: "That part isn't on the board any more." };
  if (found.node.type !== "component") return { ok: false, reason: "Only a component instance can be detached." };
  const taken = allIds(board);
  const make = idMaker(taken, nodeId);
  const result = detachInstance(index, found.node, make);
  if (!result.ok) return result;
  const copy = result.node;
  const ops: BoardOperation[] = [{ op: "insert", parentId: place.parent.id, index: place.index + 1, node: copy }];
  const saved: unknown = isRecord(board.layout) && Object.hasOwn(board.layout, nodeId) ? board.layout[nodeId] : undefined;
  if (isRecord(saved) && typeof saved["x"] === "number" && typeof saved["y"] === "number" && artboardsOf(board).includes(found.node)) {
    ops.push({ op: "set_position", nodeId: copy.id, position: { x: saved["x"], y: saved["y"] } });
  }
  ops.push({ op: "remove", nodeId });
  return { ok: true, ops, select: copy.id, newId: copy.id };
}

/** Points an instance at another variant: the whole `component` object is sent, so its props stay. */
export function variantOps(board: Board, nodeId: string, variant: string): FieldResult {
  const found = findInBoard(board, nodeId);
  if (found === null) return { ok: false, reason: "That part isn't on the board any more." };
  const held = isRecord(found.node.component) ? found.node.component : null;
  if (held === null || typeof held.ref !== "string") return { ok: false, reason: "This part isn't a component instance." };
  if (held.variant === variant) return { ok: true, ops: [] };
  const component: Node["component"] = { ...held, ref: held.ref, variant };
  return { ok: true, ops: [{ op: "update", nodeId, set: { component } }] };
}

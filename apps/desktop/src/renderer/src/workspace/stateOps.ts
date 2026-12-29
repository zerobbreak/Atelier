import { applyState, findNode } from "@atelier/schema";
import type { Board, BoardOperation, Node, NodeStateName } from "@atelier/schema";
import { effectiveNode } from "../canvas/render/index.ts";
import type { Breakpoint } from "../canvas/render/index.ts";
import { isRecord } from "../canvas/plain.ts";
import type { FieldResult } from "./fieldOps.ts";

// Editing one state of a variant on a variant sheet. The inspector shows the variant as that state draws it (the state
// put on the node), and its fields build their operations against that picture. Here those operations are turned into
// ONE update of the node's whole `states` object with just that change, so one edit is one undo step and nothing else
// the node says (the other states, the base values, the responsive settings) is touched.

/** The variant as the state's cell shows it: responsive settings folded in first, then the state on top. */
export function stateView(node: Node, breakpoint: Breakpoint | undefined, state: NodeStateName): Node {
  return applyState(effectiveNode(node, breakpoint), state);
}

/** A copy of the board in which the node is replaced by its state view, for the field functions to read. */
export function boardWithStateView(board: Board, nodeId: string, breakpoint: Breakpoint | undefined, state: NodeStateName): Board {
  const copy = structuredClone(board);
  const found = findNode(copy.root, nodeId);
  if (found === null) return copy;
  const view = stateView(found.node, breakpoint, state);
  if (found.parent === null) copy.root = view;
  else found.parent.children[found.index] = view;
  return copy;
}

const WORDS: Record<NodeStateName, string> = { hover: "Hover", focus: "Focus", disabled: "Disabled", loading: "Loading", empty: "Empty", error: "Error" };
export const stateWord = (state: NodeStateName): string => WORDS[state];

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The operations a field made against the state view, as one update of `states`. Only a change to style, size or layout
 * can be made in a state here; anything else is refused with a plain reason. Clearing a value in a state removes it from
 * the state (the cell then shows what Default says), and a state left with nothing in it is kept, so its cell stays.
 */
export function stateOps(board: Board, nodeId: string, state: NodeStateName, made: BoardOperation[], breakpoint?: Breakpoint): FieldResult {
  const found = findNode(board.root, nodeId);
  if (found === null) return { ok: false, reason: "That part isn't on the board any more." };
  const node = found.node;
  const states: Record<string, unknown> = isRecord(node.states) ? structuredClone(node.states as Record<string, unknown>) : {};
  if (!Object.hasOwn(states, state) || !isRecord(states[state])) return { ok: false, reason: `This part has no ${WORDS[state].toLowerCase()} state any more.` };
  const override = states[state] as Record<string, unknown>;
  for (const op of made) {
    if (op.op !== "update" || op.nodeId !== nodeId) return { ok: false, reason: "That can't be changed for a single state. Change it on Default." };
    const set = op.set ?? {};
    for (const key of Object.keys(set)) {
      if (key !== "style" && key !== "size" && key !== "layout") return { ok: false, reason: `A state can't change this. Change it on Default: it is the same in every state.` };
    }
    if ((op.unset ?? []).length > 0) return { ok: false, reason: "A state can't take the auto layout off. Change it on Default." };
    if (set.style !== undefined) {
      const style: Record<string, unknown> = isRecord(override["style"]) ? { ...override["style"] } : {};
      for (const [k, v] of Object.entries(set.style)) {
        if (v === null) {
          if (!Object.hasOwn(style, k)) return { ok: false, reason: "This value comes from Default, so this state has nothing of its own to clear. Clear it on Default." };
          Reflect.deleteProperty(style, k);
        } else style[k] = v;
      }
      if (Object.keys(style).length === 0) Reflect.deleteProperty(override, "style");
      else override["style"] = style;
    }
    // A state's size is a whole width and height (the file format has no half a size), so the other side is the one the
    // cell draws now, and it is kept from then on.
    if (set.size !== undefined) {
      const drawn = effectiveNode(node, breakpoint).size;
      override["size"] = { ...(isRecord(drawn) ? drawn : {}), ...(isRecord(override["size"]) ? override["size"] : {}), ...set.size };
    }
    if (set.layout !== undefined) override["layout"] = set.layout;
  }
  if (sameJson(states, node.states)) return { ok: true, ops: [] };
  return { ok: true, ops: [{ op: "update", nodeId, set: { states: states as Node["states"] } }] };
}

import { BOARD_LIMITS, readFlows, walkNodes } from "@atelier/schema";
import type { Board, BoardOperation, Node, ScreenRef, Tokens } from "@atelier/schema";
import { isEmptyRoot } from "../canvas/selection.ts";
import { nextName } from "./gestureOps.ts";
import { firstOf, spaceNear, when } from "./researchOps.ts";

// Operations for the Flows board: a new step (a copy of the shape of the flow's last step, else one made from the
// project's tokens), and the arrows between steps. Pure, from the board as it is when the save's turn comes. Arrows and
// screens are saved with the engine's own operations, so removing or moving a step removes its arrows there, in the same
// save, and one undo brings them all back.

export type FlowPlan = { ok: true; ops: BoardOperation[]; select: string | null } | { ok: false; reason: string };
const refuse = (reason: string): FlowPlan => ({ ok: false, reason });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const taken = (board: Board): Set<string> => {
  const ids = new Set<string>();
  for (const { node } of walkNodes(board.root)) ids.add(node.id);
  return ids;
};

/** The size of a new step, the same as the steps drawn on the canvas. */
export const STEP_W = 112;
export const STEP_H = 76;

/** A step made from the project's tokens: a small frame with its name as one line of text. A token the project lacks is left out. */
function freshStep(tokens: Tokens, id: string, name: string): Node {
  const surface = firstOf(tokens, "color", ["surface"]);
  const ink = firstOf(tokens, "color", ["ink"]);
  const line = firstOf(tokens, "color", ["line"]);
  const radius = firstOf(tokens, "radius", ["card", "control"]);
  const font = firstOf(tokens, "type", ["strong", "body", "title"]);
  const pad = spaceNear(tokens, 12);
  const gap = spaceNear(tokens, 4);
  const label: Node = {
    id: `${id}-label`,
    type: "text",
    name: "Label",
    text: name,
    size: { w: "fill", h: "hug" },
    style: { ...when(font, (f) => ({ font: f })), ...when(ink, (c) => ({ color: c })) },
    children: [],
  };
  return {
    id,
    type: "frame",
    name,
    size: { w: STEP_W, h: STEP_H },
    ...(gap !== null && pad !== null ? { layout: { mode: "column", gap, padding: pad, align: "stretch start", wrap: false } } : {}),
    style: {
      ...when(surface, (c) => ({ backgroundColor: c })),
      ...when(line, (c) => ({ border: `1px solid ${c}` })),
      ...when(radius, (r) => ({ borderRadius: r })),
    },
    children: [label],
  };
}

/** A copy of a step with new ids, its own name, and that name as its first text (every other text empty). */
function copyStep(like: Node, tail: string, name: string): Node {
  const copy = structuredClone(like);
  let counter = 0;
  let named = false;
  for (const { node } of walkNodes(copy)) {
    const own = counter++;
    node.id = own === 0 ? `step-${tail}` : `step-${tail}-${own}`;
    if (own === 0) node.name = name;
    if (node.type === "text") {
      node.text = named ? "" : name;
      named = true;
      if (isRecord(node.a11y)) delete (node.a11y as Record<string, unknown>)["label"];
    }
  }
  return copy;
}

/**
 * A new step at the end of a flow: the one at `artboardIndex`, else the first. On a board with nothing on it, a new flow
 * holding one step. `tail` makes its ids; the same `tail` gives the same ids, so the caller can select the step before the save returns.
 */
export function addStepOps(board: Board, tokens: Tokens, artboardIndex: number | null, tail: string): FlowPlan {
  const ids = taken(board);
  if (isEmptyRoot(board.root)) {
    const step = freshStep(tokens, `step-${tail}`, "Step 1");
    const gap = spaceNear(tokens, 8);
    const flow: Node = {
      id: `flow-${tail}`,
      type: "frame",
      name: nextName(board, "Flow"),
      size: { w: "hug", h: "hug" },
      ...(gap !== null ? { layout: { mode: "row", gap, padding: gap, align: "start start", wrap: false } } : {}),
      style: {},
      children: [step],
    };
    for (const { node } of walkNodes(flow)) if (ids.has(node.id) || node.id.length > BOARD_LIMITS.idLength) return refuse("That flow could not be added just now. Try again.");
    return { ok: true, ops: [{ op: "insert", parentId: board.root.id, index: board.root.children.length, node: flow }], select: step.id };
  }
  const flows = readFlows(board);
  const flow = flows.find((f) => f.artboardIndex === artboardIndex) ?? flows[0];
  if (flow === undefined) return refuse("There is no flow on this board to add a step to.");
  const name = nextName(board, "Step");
  const like = [...flow.steps].reverse().find((s) => !s.duplicate && s.node.type === "frame")?.node ?? null;
  const step = like !== null ? copyStep(like, tail, name) : freshStep(tokens, `step-${tail}`, name);
  for (const { node } of walkNodes(step)) if (ids.has(node.id) || node.id.length > BOARD_LIMITS.idLength) return refuse("That step could not be added just now. Try again.");
  const children = Array.isArray(flow.artboard.children) ? flow.artboard.children.length : 0;
  return { ok: true, ops: [{ op: "insert", parentId: flow.artboard.id, index: children, node: step }], select: step.id };
}

// ---- arrows and screens ----

/** The first `edge-N` the board does not use, the same one the engine would make. */
function freeEdgeId(board: Board): string {
  const used = new Set((board.flow?.edges ?? []).map((e) => e.id));
  let n = 1;
  while (used.has(`edge-${n}`)) n++;
  return `edge-${n}`;
}

/** An arrow from one step to another of the same flow. The engine refuses the same pair twice; this says so in plain words first. */
export function addArrowOps(board: Board, from: string, to: string): FlowPlan & { edge?: string } {
  if (from === to) return refuse("An arrow needs two different steps.");
  const flows = readFlows(board);
  const home = flows.find((f) => f.steps.some((s) => !s.duplicate && s.id === from));
  if (home === undefined || !home.steps.some((s) => !s.duplicate && s.id === to)) return refuse("Both steps have to be in the same flow.");
  if ((board.flow?.edges ?? []).some((e) => e.from === from && e.to === to)) return refuse("There is already an arrow between those two steps.");
  const id = freeEdgeId(board);
  return { ok: true, ops: [{ op: "add_edge", id, from, to }], select: null, edge: id };
}

const hasEdge = (board: Board, id: string): boolean => (board.flow?.edges ?? []).some((e) => e.id === id);
const GONE = "That arrow isn't on the board any more.";

/** The words on an arrow. Empty removes them. One edit, so one undo step. */
export function labelOps(board: Board, id: string, text: string): FlowPlan {
  if (!hasEdge(board, id)) return refuse(GONE);
  const label = text.trim();
  if ([...label].length > 80) return refuse("A label can have at most 80 characters.");
  const before = (board.flow?.edges ?? []).find((e) => e.id === id)?.label ?? "";
  if (before === label) return { ok: true, ops: [], select: null };
  return { ok: true, ops: [{ op: "update_edge", id, label: label === "" ? null : label }], select: null };
}

export function kindOps(board: Board, id: string, kind: "next" | "return"): FlowPlan {
  if (!hasEdge(board, id)) return refuse(GONE);
  const before = (board.flow?.edges ?? []).find((e) => e.id === id)?.kind ?? "next";
  return before === kind ? { ok: true, ops: [], select: null } : { ok: true, ops: [{ op: "update_edge", id, kind }], select: null };
}

export function removeArrowOps(board: Board, id: string): FlowPlan {
  return hasEdge(board, id) ? { ok: true, ops: [{ op: "remove_edge", id }], select: null } : refuse(GONE);
}

/** The screen a step shows: an artboard of a screens board, or none. */
export function screenOps(_board: Board, stepId: string, screen: ScreenRef | null): FlowPlan {
  return { ok: true, ops: [{ op: "set_step_screen", nodeId: stepId, screen }], select: null };
}

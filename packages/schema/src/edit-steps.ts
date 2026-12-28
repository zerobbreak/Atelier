import { z } from "zod";
import {
  Board,
  BoardPosition,
  FlowEdge,
  MAX_NODE_DEPTH,
  Node,
  nodeDepthExceeds,
  ScreenRef,
  type Project,
} from "./project.ts";
import {
  BOARD_LIMITS,
  clip,
  clone,
  countNodes,
  getOwn,
  jsonDepthExceeds,
  nodesById,
  ownNodeLikes,
  readScreens,
  sameJson,
  writeFlow,
  writeLayout,
  type Json,
} from "./board-util.ts";
import { resolveStyle, type Theme } from "./style.ts";
import { walkNodes, type NodeLocation } from "./tree.ts";

// Edit steps: what an edit changed, with the exact value before and after. Undo, redo, revert and accept
// all work by applying steps (or their inverse) to the file as it is now. Every step is checked against the
// current value of the one thing it targets, so a change somewhere else never blocks it and a change to the
// same thing is a plain, explainable conflict. Pure: nothing here reads or writes a file.

export type Place = { parentId: string; index: number };

export type EditStep =
  | { t: "set"; nodeId: string; field: string; before?: Json; after?: Json; order?: string[] }
  | { t: "insert"; parentId: string; index: number; node: Node }
  | { t: "remove"; parentId: string; index: number; node: Node }
  | { t: "move"; nodeId: string; from: Place; to: Place }
  | { t: "position"; nodeId: string; before: BoardPosition | null; after: BoardPosition | null }
  | { t: "board-name"; before: string; after: string }
  | { t: "edge"; id: string; index: number; before: FlowEdge | null; after: FlowEdge | null }
  | { t: "step-screen"; nodeId: string; before: ScreenRef | null; after: ScreenRef | null };

// --- Schema (steps are stored in a file, so they are untrusted when they come back) -------------

const SETTABLE_FIELDS = new Set(["name", "type", "text", "layout", "component", "states", "responsive", "a11y", "size.w", "size.h"]);
const STYLE_PREFIX = "style.";
/** Fields a `set` step may name. Never the id or the children: those change through insert, remove and move. */
export const isSettableField = (field: string) => SETTABLE_FIELDS.has(field) || field.startsWith(STYLE_PREFIX);

const Place = z.strictObject({ parentId: z.string(), index: z.number().int().min(0) });
const MaybeEdge = FlowEdge.nullable();

export const EditStep: z.ZodType<EditStep> = z.discriminatedUnion("t", [
  z.strictObject({
    t: z.literal("set"),
    nodeId: z.string(),
    field: z.string().refine(isSettableField, { message: "not a field a step can change" }),
    before: z.json().optional(),
    after: z.json().optional(),
    order: z.array(z.string()).optional(),
  }),
  z.strictObject({ t: z.literal("insert"), parentId: z.string(), index: z.number().int().min(0), node: Node }),
  z.strictObject({ t: z.literal("remove"), parentId: z.string(), index: z.number().int().min(0), node: Node }),
  z.strictObject({ t: z.literal("move"), nodeId: z.string(), from: Place, to: Place }),
  z.strictObject({ t: z.literal("position"), nodeId: z.string(), before: BoardPosition.nullable(), after: BoardPosition.nullable() }),
  z.strictObject({ t: z.literal("board-name"), before: z.string(), after: z.string() }),
  z
    .strictObject({ t: z.literal("edge"), id: z.string(), index: z.number().int().min(0), before: MaybeEdge, after: MaybeEdge })
    .refine((s) => (s.before === null || s.before.id === s.id) && (s.after === null || s.after.id === s.id), {
      message: "an edge step must keep the edge's id",
    }),
  z.strictObject({ t: z.literal("step-screen"), nodeId: z.string(), before: ScreenRef.nullable(), after: ScreenRef.nullable() }),
]) as unknown as z.ZodType<EditStep>;

// --- Errors ------------------------------------------------------------------------------------

/**
 * The steps no longer fit the file. The message is written for the person and says which part and what changed.
 * It says "applied" rather than "undone", so undo, redo, accept and revert can all show it.
 */
export class StepConflictError extends Error {
  readonly nodeId: string | null;
  readonly field: string | null;
  constructor(message: string, nodeId: string | null = null, field: string | null = null) {
    super(message);
    this.name = "StepConflictError";
    this.nodeId = nodeId;
    this.field = field;
  }
}

// --- Inverse -----------------------------------------------------------------------------------

function invertStep(step: EditStep): EditStep {
  switch (step.t) {
    case "set": {
      const inverse: EditStep = { t: "set", nodeId: step.nodeId, field: step.field };
      if (step.after !== undefined) inverse.before = step.after;
      if (step.before !== undefined) inverse.after = step.before;
      // `order` always describes the keys with the changed key present, so it is the same going either way.
      if (step.order !== undefined) inverse.order = step.order;
      return inverse;
    }
    case "insert":
      return { ...step, t: "remove" };
    case "remove":
      return { ...step, t: "insert" };
    case "move":
      return { ...step, from: step.to, to: step.from };
    case "position":
    case "board-name":
    case "edge":
    case "step-screen":
      return { ...step, before: step.after, after: step.before } as EditStep;
  }
}

/** The steps that undo these: last first, with before and after swapped. */
export function invertSteps(steps: EditStep[]): EditStep[] {
  return clone(steps).reverse().map(invertStep);
}

// --- Applying ----------------------------------------------------------------------------------

const FIELD_LABELS: Record<string, string> = {
  name: "name",
  type: "kind",
  text: "text",
  layout: "layout",
  component: "component",
  states: "state styles",
  responsive: "responsive settings",
  a11y: "accessibility settings",
  "size.w": "width",
  "size.h": "height",
};

const tidyName = (s: string) => clip(s.replace(/\s+/g, " ").trim(), 40);

function findBoard(project: Project, boardId: string): Board {
  const matches = project.boards.filter((b) => b.id === boardId);
  if (matches.length === 0) throw new StepConflictError("This board no longer exists, so this can't be applied.");
  if (matches.length > 1) throw new StepConflictError("Two boards share the same id, so this can't be applied.");
  return matches[0]!;
}

/** The one node with this id, or null. Two nodes with the same id is a conflict: we can't tell which one is meant. */
function findUnique(board: Board, id: string): NodeLocation | null {
  let found: NodeLocation | null = null;
  for (const loc of walkNodes(board.root)) {
    if (loc.node.id !== id) continue;
    if (found) throw new StepConflictError(`Two parts of this board share the id "${clip(id)}", so this can't be applied.`, id);
    found = loc;
  }
  return found;
}

/** Where a node sits, or null when it isn't in the board (or is the root). */
function placeOf(board: Board, id: string): Place | null {
  const loc = findUnique(board, id);
  return loc?.parent ? { parentId: loc.parent.id, index: loc.index } : null;
}

function nameOf(board: Board, id: string): string {
  const found = nodesById(board.root).get(id);
  return tidyName(found?.name ?? id);
}

const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), max);

function readField(node: Node, field: string): Json | undefined {
  if (field.startsWith(STYLE_PREFIX)) return getOwn(node.style, field.slice(STYLE_PREFIX.length)) as Json | undefined;
  if (field === "size.w") return node.size?.w;
  if (field === "size.h") return node.size?.h;
  return Object.hasOwn(node, field) ? ((node as unknown as Record<string, Json>)[field] as Json) : undefined;
}

function sameKeySet(a: string[], b: string[]) {
  return a.length === b.length && new Set(a).size === a.length && b.every((k) => a.includes(k));
}

function writeField(node: Node, field: string, value: Json | undefined, order: string[] | undefined) {
  if (field.startsWith(STYLE_PREFIX)) {
    const key = field.slice(STYLE_PREFIX.length);
    // Built from entries so a key like `__proto__` stays an ordinary key.
    let entries = Object.entries(node.style);
    const at = entries.findIndex(([k]) => k === key);
    if (value === undefined) {
      if (at >= 0) entries.splice(at, 1);
    } else if (at >= 0) {
      entries[at] = [key, value as string | number];
    } else {
      entries.push([key, value as string | number]);
      // The old order is only restored when the result has exactly the keys it was recorded with.
      if (order && sameKeySet(entries.map(([k]) => k), order)) {
        const byKey = new Map(entries);
        entries = order.map((k) => [k, byKey.get(k)!]);
      }
    }
    node.style = Object.fromEntries(entries);
    return;
  }
  if (field === "size.w" || field === "size.h") {
    const size: Record<string, unknown> = { ...node.size };
    if (value === undefined) delete size[field.slice(5)];
    else size[field.slice(5)] = value;
    node.size = size as Node["size"];
    return;
  }
  const target = node as unknown as Record<string, unknown>;
  if (value === undefined) delete target[field];
  else target[field] = clone(value);
}

type Touched = { nodeIds: Set<string>; addsNodes: boolean };

function conflictSet(board: Board, step: Extract<EditStep, { t: "set" }>): never {
  const label = step.field.startsWith(STYLE_PREFIX)
    ? `"${clip(step.field.slice(STYLE_PREFIX.length), 30)}" style`
    : (FIELD_LABELS[step.field] ?? step.field);
  throw new StepConflictError(`The ${label} of "${nameOf(board, step.nodeId)}" changed since then, so this can't be applied.`, step.nodeId, step.field);
}

/** Applies the steps in order to `board` (a copy the caller owns). Throws a StepConflictError at the first one that doesn't fit. */
function runSteps(board: Board, steps: EditStep[]): Touched {
  const touched: Touched = { nodeIds: new Set(), addsNodes: false };

  for (const step of steps) {
    switch (step.t) {
      case "set": {
        const loc = findUnique(board, step.nodeId);
        if (!loc) {
          throw new StepConflictError(`The part "${tidyName(step.nodeId)}" is gone, so this can't be applied.`, step.nodeId, step.field);
        }
        if (!sameJson(readField(loc.node, step.field), step.before)) conflictSet(board, step);
        writeField(loc.node, step.field, step.after, step.order);
        touched.nodeIds.add(step.nodeId);
        if (step.field === "states" || step.field === "responsive") touched.addsNodes = true;
        break;
      }

      case "insert": {
        const parent = findUnique(board, step.parentId);
        if (!parent) {
          throw new StepConflictError(
            `"${tidyName(step.node.name)}" has nowhere to go: the part that held it no longer exists, so this can't be applied.`,
            step.node.id,
          );
        }
        const used = new Set<string>();
        for (const { node } of walkNodes(board.root)) used.add(node.id);
        for (const { node } of walkNodes(step.node)) {
          if (used.has(node.id)) {
            throw new StepConflictError(
              `"${tidyName(node.name)}" can't be put in because this board already has a part with the same id, so this can't be applied.`,
              node.id,
            );
          }
        }
        parent.node.children.splice(clamp(step.index, parent.node.children.length), 0, clone(step.node));
        for (const { node } of walkNodes(step.node)) touched.nodeIds.add(node.id);
        touched.addsNodes = true;
        break;
      }

      case "remove": {
        const loc = findUnique(board, step.node.id);
        if (!loc || loc.parent === null) {
          throw new StepConflictError(`"${tidyName(step.node.name)}" is already gone, so this can't be applied.`, step.node.id);
        }
        if (!sameJson(loc.node, step.node)) {
          throw new StepConflictError(`"${nameOf(board, step.node.id)}" has changed since then, so this can't be applied.`, step.node.id);
        }
        loc.parent.children.splice(loc.index, 1);
        break;
      }

      case "move": {
        const loc = findUnique(board, step.nodeId);
        if (!loc || loc.parent === null || loc.parent.id !== step.from.parentId) {
          throw new StepConflictError(
            `"${nameOf(board, step.nodeId)}" is no longer where it was, so this can't be applied.`,
            step.nodeId,
          );
        }
        const to = findUnique(board, step.to.parentId);
        if (!to) {
          throw new StepConflictError(
            `"${nameOf(board, step.nodeId)}" has nowhere to go: the part it was moving into no longer exists, so this can't be applied.`,
            step.nodeId,
          );
        }
        if (loc.path.every((p, i) => to.path[i] === p)) {
          throw new StepConflictError(`"${nameOf(board, step.nodeId)}" can't be moved into itself, so this can't be applied.`, step.nodeId);
        }
        loc.parent.children.splice(loc.index, 1);
        to.node.children.splice(clamp(step.to.index, to.node.children.length), 0, loc.node);
        break;
      }

      case "position": {
        // A record key called __proto__ is never stored, so there is nothing a step could check or write.
        if (step.nodeId === "__proto__") throw new StepConflictError("This position can't be stored, so this can't be applied.", step.nodeId);
        if (!sameJson(getOwn(board.layout, step.nodeId) ?? null, step.before)) {
          throw new StepConflictError(
            `The canvas position of "${nameOf(board, step.nodeId)}" changed since then, so this can't be applied.`,
            step.nodeId,
            "position",
          );
        }
        const positions = new Map(Object.entries(board.layout ?? {}));
        if (step.after === null) positions.delete(step.nodeId);
        else positions.set(step.nodeId, clone(step.after));
        writeLayout(board, positions);
        break;
      }

      case "board-name": {
        if (board.name !== step.before) {
          throw new StepConflictError("The board was renamed since then, so this can't be applied.", null, "board-name");
        }
        board.name = step.after;
        break;
      }

      case "edge": {
        const edges = [...(board.flow?.edges ?? [])];
        const matches = edges.flatMap((e, i) => (e.id === step.id ? [i] : []));
        const at = matches[0];
        if (matches.length > 1) throw new StepConflictError("Two arrows share the same id, so this can't be applied.", null, "edge");
        const current = at === undefined ? null : edges[at]!;
        if (!sameJson(current, step.before)) {
          const edge = step.before ?? step.after ?? current;
          const ends = edge ? ` from "${nameOf(board, edge.from)}" to "${nameOf(board, edge.to)}"` : "";
          throw new StepConflictError(`The arrow${ends} changed since then, so this can't be applied.`, null, "edge");
        }
        if (step.after === null) {
          if (at !== undefined) edges.splice(at, 1);
        } else if (at !== undefined) {
          edges[at] = clone(step.after);
        } else {
          edges.splice(clamp(step.index, edges.length), 0, clone(step.after));
        }
        writeFlow(board, edges, readScreens(board));
        break;
      }

      case "step-screen": {
        if (step.nodeId === "__proto__") throw new StepConflictError("This screen can't be stored, so this can't be applied.", step.nodeId);
        const screens = readScreens(board);
        if (!sameJson(screens.get(step.nodeId) ?? null, step.before)) {
          throw new StepConflictError(
            `The screen shown by "${nameOf(board, step.nodeId)}" changed since then, so this can't be applied.`,
            step.nodeId,
            "screen",
          );
        }
        if (step.after === null) screens.delete(step.nodeId);
        else screens.set(step.nodeId, clone(step.after));
        writeFlow(board, [...(board.flow?.edges ?? [])], screens);
        break;
      }
    }
  }
  return touched;
}

const TOO_DEEP = "This change is nested too deeply to apply.";

/** The name and text limits for what the steps supply, so undo and accept can't write what an operation would refuse. */
function checkSuppliedLimits(steps: EditStep[]) {
  const tooLong = (what: string, nodeId: string | null, length: number, max: number) => {
    if (length > max) throw new StepConflictError(`${what} is ${length} characters; the limit is ${max}, so this can't be applied.`, nodeId);
  };
  const nodeLike = (nodeId: string, owner: Partial<Node>) => {
    for (const { node, path } of ownNodeLikes(owner)) {
      const where = path === "" ? "" : `${path}.`;
      if (node.name !== undefined) tooLong(`The ${where}name of "${tidyName(nodeId)}"`, nodeId, node.name.length, BOARD_LIMITS.nameLength);
      if (node.text !== undefined) tooLong(`The ${where}text of "${tidyName(nodeId)}"`, nodeId, node.text.length, BOARD_LIMITS.textLength);
    }
  };
  for (const step of steps) {
    if (step.t === "board-name") tooLong("The board name", null, step.after.length, BOARD_LIMITS.nameLength);
    if (step.t === "insert") for (const { node } of walkNodes(step.node)) nodeLike(node.id, node);
    if (step.t !== "set" || step.after === undefined) continue;
    if (step.field === "name" && typeof step.after === "string") tooLong(`The name of "${tidyName(step.nodeId)}"`, step.nodeId, step.after.length, BOARD_LIMITS.nameLength);
    if (step.field === "text" && typeof step.after === "string") tooLong(`The text of "${tidyName(step.nodeId)}"`, step.nodeId, step.after.length, BOARD_LIMITS.textLength);
    if ((step.field === "states" || step.field === "responsive") && typeof step.after === "object" && step.after !== null) {
      nodeLike(step.nodeId, { [step.field]: step.after } as Partial<Node>);
    }
  }
}

/** Steps come from a file and may have been edited by hand, so check their shape (and depth first, so Zod never recurses far). */
function parseSteps(steps: EditStep[]): EditStep[] {
  const parsed: EditStep[] = [];
  for (const raw of steps) {
    if (jsonDepthExceeds(raw, MAX_NODE_DEPTH * 4 + 16)) throw new StepConflictError(TOO_DEEP);
    const parts: unknown[] = typeof raw === "object" && raw !== null ? [(raw as { node?: unknown }).node, (raw as { before?: unknown }).before, (raw as { after?: unknown }).after] : [];
    if (parts.some((p) => nodeDepthExceeds({ boards: [{ root: p }] }, MAX_NODE_DEPTH))) throw new StepConflictError(TOO_DEEP);
    const result = EditStep.safeParse(raw);
    if (!result.success) throw new StepConflictError("This change is stored in a form Atelier can't read, so this can't be applied.");
    parsed.push(result.data);
  }
  return parsed;
}

function checkStyles(board: Board, tokens: Project["brain"]["tokens"], touched: Touched) {
  const byId = nodesById(board.root);
  for (const id of touched.nodeIds) {
    const tree = byId.get(id);
    if (!tree) continue;
    for (const { node, path } of ownNodeLikes(tree)) {
      if (!node.style) continue;
      for (const theme of ["light", "dark"] as const satisfies Theme[]) {
        const bad = resolveStyle(node.style, tokens, theme).issues.find((i) => i.reason === "unsafe-value");
        if (bad) {
          throw new StepConflictError(
            `"${nameOf(board, id)}" would get a style value ("${clip(bad.property, 30)}") that Atelier can't show safely, so this can't be applied.`,
            id,
            `${path === "" ? "" : `${path}.`}style.${bad.property}`,
          );
        }
      }
    }
  }
}

/**
 * Applies the steps in order to a copy of one board: all of them or none. Each step must find its target as the
 * step recorded it (`before`); a change anywhere else doesn't matter. Throws a StepConflictError otherwise.
 * It may put back ids that `applyBoardEdit` would refuse for a new node, because they were already in the file.
 * The board it returns parses, stays within the depth and node limits, and has no unsafe style value in what it touched.
 *
 * `restoring` is for undo and redo of steps this process recorded itself: everything they put back was in the file
 * before, so an old value that a new edit couldn't write (an over-long text, a style that is never drawn) may come
 * back. Without it, deleting such a part could not be undone. Never pass it for steps read from a file.
 */
export function applySteps(project: Project, boardId: string, steps: EditStep[], options: { restoring?: boolean } = {}): { project: Project } {
  const original = findBoard(project, boardId);
  const parsedSteps = parseSteps(steps);
  if (!options.restoring) checkSuppliedLimits(parsedSteps);
  const board = clone(original);
  const touched = runSteps(board, parsedSteps);

  if (nodeDepthExceeds({ boards: [board] }, MAX_NODE_DEPTH)) {
    throw new StepConflictError(`This would nest parts more than ${MAX_NODE_DEPTH} levels deep, so this can't be applied.`);
  }
  if (touched.addsNodes) {
    const total = countNodes(board.root);
    // Only growing past the limit is refused, so a board that is already over it can still be edited.
    if (total > BOARD_LIMITS.nodesPerBoard && total > countNodes(original.root)) {
      throw new StepConflictError(`This board would have ${total} parts; the limit is ${BOARD_LIMITS.nodesPerBoard}, so this can't be applied.`);
    }
  }
  if (!options.restoring) checkStyles(board, project.brain.tokens, touched);

  const result = Board.safeParse(board);
  if (!result.success) throw new StepConflictError("The board would no longer be valid, so this can't be applied.");
  return { project: { ...project, boards: project.boards.map((b) => (b === original ? result.data : b)) } };
}

/**
 * True when every target of these steps already holds its "after" (for example the same edit was made by hand).
 * Steps can't be judged one by one, because one node may be inserted, changed and moved in the same batch.
 * Instead the inverse is tried on a copy: it only fits when each target holds what the steps left there.
 * Moves are also checked by place, because a reorder inside one parent fits the inverse either way.
 */
export function stepsAlreadyApplied(project: Project, boardId: string, steps: EditStep[]): boolean {
  try {
    const original = findBoard(project, boardId);
    const parsed = parseSteps(steps);
    const moved = [...new Set(parsed.flatMap((s) => (s.t === "move" ? [s.nodeId] : [])))];
    const board = clone(original);
    const now = moved.map((id) => placeOf(board, id));
    runSteps(board, invertSteps(parsed));
    const undone = moved.map((id) => placeOf(board, id));
    runSteps(board, parsed);
    const replayed = moved.map((id) => placeOf(board, id));
    // A part moved to another parent is there when the inverse fits. A part that stayed in its parent (a reorder)
    // can't be told apart by the parent, so its place has to be the one the steps leave it in.
    return moved.every((_, i) => {
      const [was, back, again] = [now[i], undone[i], replayed[i]];
      if (!was || !back || !again || was.parentId !== back.parentId) return true;
      return again.parentId === was.parentId && again.index === was.index;
    });
  } catch (e) {
    if (e instanceof StepConflictError) return false;
    throw e;
  }
}

// --- Describing --------------------------------------------------------------------------------

/** Ids of the nodes these steps changed, once each, in the order they first appear. */
export function touchedNodeIds(steps: EditStep[]): string[] {
  const ids = new Set<string>();
  for (const step of steps) {
    switch (step.t) {
      case "set":
      case "move":
      case "position":
      case "step-screen":
        ids.add(step.nodeId);
        break;
      case "insert":
      case "remove":
        ids.add(step.node.id);
        break;
      case "edge":
        for (const edge of [step.before, step.after]) {
          if (edge) {
            ids.add(edge.from);
            ids.add(edge.to);
          }
        }
        break;
      case "board-name":
        break;
    }
  }
  return [...ids];
}

const parts = (n: number) => `${n} ${n === 1 ? "part" : "parts"}`;

function fieldWord(field: string): string {
  if (field.startsWith(STYLE_PREFIX)) return "style";
  if (field === "size.w" || field === "size.h") return "size";
  return FIELD_LABELS[field] ?? "details";
}

function joinWords(words: string[]): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * One plain sentence for what the steps did, such as "Changed text of Buy button", "Added Header" or "Moved 3 parts".
 * `board` is only used to find names. At most 120 characters.
 */
export function describeSteps(steps: EditStep[], board: Board): string {
  const inserts = steps.filter((s) => s.t === "insert");
  const removes = steps.filter((s) => s.t === "remove");
  const moves = steps.filter((s) => s.t === "move");
  const sets = steps.filter((s): s is Extract<EditStep, { t: "set" }> => s.t === "set");
  const positions = steps.filter((s): s is Extract<EditStep, { t: "position" }> => s.t === "position");
  const edges = steps.filter((s): s is Extract<EditStep, { t: "edge" }> => s.t === "edge");
  const screens = steps.filter((s): s is Extract<EditStep, { t: "step-screen" }> => s.t === "step-screen");
  const rename = steps.find((s): s is Extract<EditStep, { t: "board-name" }> => s.t === "board-name");

  // Arrows and screens that were only dropped because a part went away are a side effect, not the headline.
  const causedByStructure = inserts.length + removes.length + moves.length + sets.length > 0;
  const headline = <T extends { after: unknown }>(list: T[]) => (causedByStructure ? list.filter((s) => s.after !== null) : list);

  const out: string[] = [];
  if (inserts.length === 1) out.push(`Added ${tidyName((inserts[0] as { node: Node }).node.name)}`);
  else if (inserts.length > 1) out.push(`Added ${parts(inserts.length)}`);
  if (removes.length === 1) out.push(`Removed ${tidyName((removes[0] as { node: Node }).node.name)}`);
  else if (removes.length > 1) out.push(`Removed ${parts(removes.length)}`);
  if (moves.length === 1) out.push(`Moved ${nameOf(board, (moves[0] as { nodeId: string }).nodeId)}`);
  else if (moves.length > 1) out.push(`Moved ${parts(new Set(moves.map((m) => (m as { nodeId: string }).nodeId)).size)}`);

  const setNodes = [...new Set(sets.map((s) => s.nodeId))];
  if (setNodes.length === 1) {
    const words = [...new Set(sets.map((s) => fieldWord(s.field)))];
    out.push(`Changed ${joinWords(words)} of ${nameOf(board, setNodes[0]!)}`);
  } else if (setNodes.length > 1) {
    out.push(`Changed ${parts(setNodes.length)}`);
  }

  const placed = positions.filter((s) => s.after !== null);
  if (placed.length === 1) out.push(`Placed ${nameOf(board, placed[0]!.nodeId)} on the canvas`);
  else if (placed.length > 1) out.push(`Placed ${parts(placed.length)} on the canvas`);
  // A cleared position is only worth saying when it was the whole edit: next to anything else it is clean-up.
  const cleared = positions.filter((s) => s.after === null);
  if (cleared.length > 0 && steps.every((s) => s.t === "position")) {
    out.push(`Cleared the canvas position of ${cleared.length === 1 ? nameOf(board, cleared[0]!.nodeId) : parts(cleared.length)}`);
  }

  const arrows = headline(edges);
  if (arrows.length > 0) {
    const count = (n: number) => (n === 1 ? "an arrow" : `${n} arrows`);
    const added = arrows.filter((e) => e.before === null).length;
    const removed = arrows.filter((e) => e.after === null).length;
    const changed = arrows.length - added - removed;
    if (added > 0) out.push(`Added ${count(added)}`);
    if (removed > 0) out.push(`Removed ${count(removed)}`);
    if (changed > 0) out.push(`Changed ${count(changed)}`);
  }

  const shown = headline(screens);
  const chosen = shown.filter((s) => s.after !== null);
  const emptied = shown.filter((s) => s.after === null);
  const screenOf = (list: typeof screens) => (list.length === 1 ? nameOf(board, list[0]!.nodeId) : parts(list.length));
  if (chosen.length > 0) out.push(`Chose a screen for ${screenOf(chosen)}`);
  if (emptied.length > 0) out.push(`Cleared the screen of ${screenOf(emptied)}`);

  if (rename) out.push(`Renamed the board to ${tidyName(rename.after)}`);

  const text = out.join(", ") || "Changed the board";
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

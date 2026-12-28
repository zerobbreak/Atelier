import { z } from "zod";
import {
  Board,
  BoardKind,
  BoardPosition,
  MAX_FLOW_EDGES,
  MAX_FLOW_LABEL_LENGTH,
  MAX_NODE_DEPTH,
  Node,
  nodeDepthExceeds,
  slugifyProjectName,
  type FlowEdge,
  type Project,
  type ScreenRef,
  type Tokens,
} from "./project.ts";
import {
  BOARD_LIMITS,
  clip,
  clone,
  countNodes,
  ownNodeLikes,
  q,
  readScreens,
  sameJson,
  stepMembership,
  writeFlow,
  writeLayout,
  type Json,
} from "./board-util.ts";
import type { EditStep } from "./edit-steps.ts";
import { isSafeStyleValue, resolveStyle, resolveToken, type StyleIssue, type Theme } from "./style.ts";
import { artboardsOf, walkNodes, type NodeLocation } from "./tree.ts";

// Pure, all-or-nothing edits to one board. Nothing here reads or writes a file:
// the MCP server calls these inside a locked write, and the app may use them later.
// Inputs are never changed. The target board is copied once and edited in place;
// if any step fails an error is thrown and the copy is simply dropped.
// Every change is also recorded as an EditStep (see edit-steps.ts) as it is made, so it can be undone.

export { BOARD_LIMITS };

// Ids of nodes and boards we create. Ids already in a file may be anything.
const NEW_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
// Existing ids can be anything, so an op may name one; the cap only keeps messages and memory small.
const MAX_TARGET_ID_LENGTH = 1000;

const OP_NAMES = ["insert", "update", "move", "remove", "set_position", "rename_board", "add_edge", "update_edge", "remove_edge", "set_step_screen"];

/** Thrown when a batch can't be applied. The message is written for an agent: it names the operation, the id and what to do. */
export class BoardOpError extends Error {
  readonly opIndex: number | null;
  constructor(message: string, opIndex: number | null = null) {
    super(message);
    this.name = "BoardOpError";
    this.opIndex = opIndex;
  }
}

export type OpWarning = { nodeId: string; message: string };

// --- Operation schemas -------------------------------------------------------------------------

// The node schemas live in project.ts and are not exported field by field. Reusing the real ones
// (instead of copying them here) means a patch can never drift from what a node is allowed to hold.
function shapeOf(schema: z.ZodType): Record<string, z.ZodType> {
  if (!(schema instanceof z.ZodObject)) throw new Error("board-ops expects the Node schema to be a Zod object");
  return schema.shape as Record<string, z.ZodType>;
}
const nodeFields = shapeOf(Node);

/** A node field as an optional property of a patch. */
function patchField(key: string, description: string): z.ZodType {
  const field = nodeFields[key];
  if (!field) throw new Error(`The Node schema has no field "${key}"`);
  return (field instanceof z.ZodOptional ? field : field.optional()).describe(description);
}

export type UnsettableField = "layout" | "text" | "component" | "states" | "responsive" | "a11y";

export type NodePatch = {
  name?: string;
  type?: Node["type"];
  layout?: Node["layout"];
  size?: Partial<Node["size"]>;
  style?: Record<string, string | number | null>;
  text?: string;
  component?: Node["component"];
  states?: Node["states"];
  responsive?: Node["responsive"];
  a11y?: Node["a11y"];
};

const NodePatch = z
  .strictObject({
    name: patchField("name", "New display name."),
    type: patchField("type", "New node type: frame, text, component or slot."),
    layout: patchField("layout", "Replaces the whole layout object (mode, gap, padding, align, wrap). Use unset to remove it."),
    size: (nodeFields["size"] as z.ZodObject)
      .partial()
      .optional()
      .describe("Merged by key: send only w or h to change just that one. Each is a number of pixels, 'hug' or 'fill'."),
    style: z
      .record(z.string(), z.union([z.string(), z.number(), z.null()]))
      .optional()
      .describe("Merged by key into the existing style. A null value deletes that key. Values may be token names such as color.ink."),
    text: patchField("text", "Replaces the text. Use unset to remove it."),
    component: patchField("component", "Replaces the component reference. Use unset to remove it."),
    states: patchField("states", "Replaces all state overrides (hover, focus, disabled, loading, empty, error). Use unset to remove them."),
    responsive: patchField("responsive", "Replaces all responsive overrides (sm, md, lg). Use unset to remove them."),
    a11y: patchField("a11y", "Replaces the accessibility info (role, label). Use unset to remove it."),
  }) as unknown as z.ZodType<NodePatch>;

const targetId = (what: string) => z.string().min(1).max(MAX_TARGET_ID_LENGTH).describe(what);
const optionalIndex = (what: string) => z.number().int().min(0).optional().describe(what);

export const BoardOperation = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("insert").describe("Add a new node (with all of its children) to the board."),
    parentId: targetId("Id of the node that will contain the new one."),
    index: optionalIndex("Position among the parent's children, counted from 0. Leave out to add at the end."),
    node: Node.describe(
      "The complete new node: id, type (frame, text, component or slot), name, size {w, h}, style {}, children []. " +
        "Every id in it must be new in this board, start with a letter or digit and use only letters, digits, '-' and '_'.",
    ) as z.ZodType<Node>,
  }),
  z.strictObject({
    op: z.literal("update").describe("Change fields of an existing node."),
    nodeId: targetId("Id of the node to change."),
    set: NodePatch.optional().describe("Fields to set. The id and children can't be patched: use insert, move and remove for those."),
    unset: z
      .array(z.enum(["layout", "text", "component", "states", "responsive", "a11y"]))
      .optional()
      .describe("Optional fields to remove from the node."),
  }),
  z.strictObject({
    op: z.literal("move").describe("Move a node, with its children, to another parent or another place in the same parent."),
    nodeId: targetId("Id of the node to move. The root can't be moved."),
    parentId: targetId("Id of the new parent. It can't be the node itself or inside it."),
    index: optionalIndex("Position among the new parent's children, counted from 0 after the node has been taken out. Leave out to add at the end."),
  }),
  z.strictObject({
    op: z.literal("remove").describe("Delete a node and everything inside it."),
    nodeId: targetId("Id of the node to delete. The root can't be removed."),
  }),
  z.strictObject({
    op: z.literal("set_position").describe("Place an artboard on the canvas."),
    nodeId: targetId("Id of an artboard: a direct child of the root when the root has any frame child, otherwise the root itself."),
    position: BoardPosition.nullable().describe("Canvas coordinates {x, y}, or null for automatic placement."),
  }),
  z.strictObject({
    op: z.literal("rename_board").describe("Change the board's name."),
    name: z.string().min(1).max(BOARD_LIMITS.nameLength).describe("The new name."),
  }),
  z.strictObject({
    op: z
      .literal("add_edge")
      .describe("Draw an arrow between two steps of a flow. Only boards of kind flow have arrows. A step is a direct child of a flow's artboard."),
    id: z.string().min(1).max(MAX_TARGET_ID_LENGTH).optional().describe("Id for the arrow. Leave out to get one made (edge-1, edge-2, ...). Otherwise start with a letter or digit and use only letters, digits, '-' and '_'."),
    from: targetId("Id of the step the arrow starts at."),
    to: targetId("Id of the step the arrow points to. It must be another step of the same flow, and there can be only one arrow from the same step to the same step."),
    label: z.string().max(MAX_FLOW_LABEL_LENGTH).optional().describe(`Short text on the arrow, such as the button that was pressed. At most ${MAX_FLOW_LABEL_LENGTH} characters.`),
    kind: z.enum(["next", "return"]).optional().describe("next (the default) goes forward; return goes back to an earlier step."),
  }),
  z.strictObject({
    op: z.literal("update_edge").describe("Change an arrow of a flow board: its label, its kind or the steps it joins."),
    id: targetId("Id of the arrow to change."),
    label: z.string().max(MAX_FLOW_LABEL_LENGTH).nullable().optional().describe("New label. null removes the label."),
    kind: z.enum(["next", "return"]).optional().describe("New kind: next or return."),
    from: targetId("Id of the step the arrow should start at instead.").optional(),
    to: targetId("Id of the step the arrow should point to instead.").optional(),
  }),
  z.strictObject({
    op: z.literal("remove_edge").describe("Delete an arrow of a flow board."),
    id: targetId("Id of the arrow to delete."),
  }),
  z.strictObject({
    op: z.literal("set_step_screen").describe("Choose which screen a step of a flow shows, or clear it."),
    nodeId: targetId("Id of the step: a direct child of a flow's artboard."),
    screen: z
      .strictObject({
        boardId: z.string().min(1).max(MAX_TARGET_ID_LENGTH).describe("Id of a board of kind screens."),
        nodeId: z.string().min(1).max(MAX_TARGET_ID_LENGTH).describe("Id of an artboard of that board."),
      })
      .nullable()
      .describe("The screen to show, or null for none."),
  }),
]);
export type BoardOperation = z.infer<typeof BoardOperation>;

// --- Helpers -----------------------------------------------------------------------------------

/** Where an error or warning comes from: one operation of a batch, or createBoard. */
type Origin = { index: number | null; label: string };

type Ctx = {
  board: Board;
  project: Project;
  tokens: Tokens;
  /** Nodes this call inserted or updated, and which operation did it last. Only these get warnings. */
  touched: Map<Node, Origin>;
  /** What has changed so far, in order. */
  steps: EditStep[];
  /** Step id -> flow (artboard) id as of the last finished operation. Empty unless the board is a flow board. */
  members: Map<string, string>;
};

const refuse = (at: Origin, text: string) => new BoardOpError(`${at.label}: ${text}`, at.index);

function describeIssues(error: z.ZodError): string {
  const lines = error.issues.slice(0, 3).map((i) => `${i.path.length > 0 ? i.path.map(String).join(".") : "(value)"}: ${i.message}`);
  const more = error.issues.length - lines.length;
  if (more > 0) lines.push(`and ${more} more`);
  return lines.join("; ");
}

/** The one node with this id. Refuses a missing id, and a duplicated id because we can't tell which one is meant. */
function locate(ctx: Ctx, id: string, at: Origin): NodeLocation {
  let found: NodeLocation | null = null;
  let count = 0;
  for (const loc of walkNodes(ctx.board.root)) {
    if (loc.node.id !== id) continue;
    found ??= loc;
    count++;
  }
  if (!found) {
    throw refuse(at, `node ${q(id)} isn't in board ${q(ctx.board.id)}. Read the board again to see the current node ids.`);
  }
  if (count > 1) {
    throw refuse(at, `${count} nodes in this board share the id ${q(id)}, so it isn't clear which one is meant. Ask the person to give them different ids in atelier.json.`);
  }
  return found;
}

function checkIndex(at: Origin, index: number, length: number, parentId: string) {
  if (index > length) {
    throw refuse(at, `index ${index} is past the end: node ${q(parentId)} can take positions 0 to ${length}. Leave index out to add at the end.`);
  }
}

/**
 * Depth, and (when the operation can add nodes) the node count, for the board as it is now.
 * Operations that add nothing skip the count, so a board that is already over the limit can still be edited.
 */
function checkShape(ctx: Ctx, at: Origin, addsNodes: boolean) {
  if (nodeDepthExceeds({ boards: [ctx.board] }, MAX_NODE_DEPTH)) {
    throw refuse(at, `this would nest nodes more than ${MAX_NODE_DEPTH} levels deep (states and responsive overrides count as a level). Flatten the structure.`);
  }
  if (!addsNodes) return;
  const total = countNodes(ctx.board.root);
  if (total > BOARD_LIMITS.nodesPerBoard) {
    throw refuse(at, `this would make ${total} nodes in the board; the limit is ${BOARD_LIMITS.nodesPerBoard}. Use a new board for the rest.`);
  }
}

/** Name and text limits for what a node (or a patch for it) carries, overrides included. Only call it with what the operation supplies. */
function checkLimits(ownerId: string, supplied: Partial<Node>, at: Origin) {
  for (const { node, path } of ownNodeLikes(supplied)) {
    const where = path === "" ? "" : `${path}.`;
    if (node.name !== undefined && node.name.length > BOARD_LIMITS.nameLength) {
      throw refuse(at, `node ${q(ownerId)}: ${where}name is ${node.name.length} characters; the limit is ${BOARD_LIMITS.nameLength}.`);
    }
    if (node.text !== undefined && node.text.length > BOARD_LIMITS.textLength) {
      throw refuse(at, `node ${q(ownerId)}: ${where}text is ${node.text.length} characters; the limit is ${BOARD_LIMITS.textLength}.`);
    }
  }
}

/** New nodes need new, well-formed ids that are unique in the board once added. */
function checkNewSubtree(subtree: Node, existing: Set<string>, at: Origin) {
  const fresh = new Set<string>();
  for (const { node } of walkNodes(subtree)) {
    const id = node.id;
    if (!NEW_ID.test(id) || id.length > BOARD_LIMITS.idLength) {
      throw refuse(
        at,
        `new node id ${q(id)} must start with a letter or digit, use only letters, digits, "-" and "_", and be at most ${BOARD_LIMITS.idLength} characters.`,
      );
    }
    if (existing.has(id) || fresh.has(id)) {
      throw refuse(at, `node id ${q(id)} is already used in this board. Every node needs its own id, so pick another one.`);
    }
    fresh.add(id);
    checkLimits(id, node, at);
  }
}

function markTouched(ctx: Ctx, tree: Node, at: Origin) {
  for (const { node } of walkNodes(tree)) ctx.touched.set(node, at);
}

// --- Operations --------------------------------------------------------------------------------

function applyInsert(ctx: Ctx, op: Extract<BoardOperation, { op: "insert" }>, at: Origin) {
  const parent = locate(ctx, op.parentId, at).node;
  const node = clone(op.node);
  const existing = new Set<string>();
  for (const loc of walkNodes(ctx.board.root)) existing.add(loc.node.id);
  checkNewSubtree(node, existing, at);

  const index = op.index ?? parent.children.length;
  checkIndex(at, index, parent.children.length, parent.id);
  parent.children.splice(index, 0, node);
  ctx.steps.push({ t: "insert", parentId: parent.id, index, node: clone(node) });
  markTouched(ctx, node, at);
  checkShape(ctx, at, true);
}

// The fields a `set` step can name, in the order their steps are recorded. Style comes after these, one step per key.
const SET_FIELDS = ["name", "type", "size.w", "size.h", "layout", "component", "text", "states", "responsive", "a11y"] as const;

type Snapshot = { fields: Map<string, Json | undefined>; style: Array<[string, string | number]> };

function snapshot(node: Node): Snapshot {
  const fields = new Map<string, Json | undefined>();
  for (const field of SET_FIELDS) {
    const raw: unknown =
      field === "size.w" ? node.size.w : field === "size.h" ? node.size.h : (node as unknown as Record<string, unknown>)[field];
    fields.set(field, raw === undefined ? undefined : (clone(raw) as Json));
  }
  return { fields, style: Object.entries(node.style) };
}

/**
 * One step per field that really changed, and one per style key. Key order is kept: the steps are written so that
 * applying them in order gives the same key order, and each added or deleted key carries the key order it was seen with.
 */
function diffNode(nodeId: string, before: Snapshot, after: Snapshot): EditStep[] {
  const steps: EditStep[] = [];
  for (const field of SET_FIELDS) {
    const b = before.fields.get(field);
    const a = after.fields.get(field);
    // Ordered: a changed key order inside states or responsive is a change, and undo has to be able to put it back.
    if (sameJson(b, a, true)) continue;
    const step: EditStep = { t: "set", nodeId, field };
    if (b !== undefined) step.before = b;
    if (a !== undefined) step.after = a;
    steps.push(step);
  }

  const beforeMap = new Map(before.style);
  const afterMap = new Map(after.style);
  const keys = before.style.map(([k]) => k);
  const styleStep = (key: string, b: string | number | undefined, a: string | number | undefined, order?: string[]) => {
    const step: EditStep = { t: "set", nodeId, field: `style.${key}` };
    if (b !== undefined) step.before = b;
    if (a !== undefined) step.after = a;
    if (order) step.order = order;
    steps.push(step);
  };
  for (const [key, value] of before.style) {
    if (afterMap.has(key)) continue;
    styleStep(key, value, undefined, [...keys]);
    keys.splice(keys.indexOf(key), 1);
  }
  for (const [key, value] of before.style) {
    const next = afterMap.get(key);
    if (afterMap.has(key) && next !== value) styleStep(key, value, next);
  }
  for (const [key, value] of after.style) {
    if (beforeMap.has(key)) continue;
    keys.push(key);
    styleStep(key, undefined, value, [...keys]);
  }
  return steps;
}

/** Merge by key; null deletes. Built from entries so a key like `__proto__` stays an ordinary key. */
function mergeStyle(current: Node["style"], patch: Record<string, string | number | null>): Node["style"] {
  const merged = new Map(Object.entries(current));
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) merged.delete(key);
    else merged.set(key, value);
  }
  return Object.fromEntries(merged);
}

function applyUpdate(ctx: Ctx, op: Extract<BoardOperation, { op: "update" }>, at: Origin) {
  const { node } = locate(ctx, op.nodeId, at);
  const set = op.set ?? {};
  const unset = op.unset ?? [];
  if (Object.keys(set).length === 0 && unset.length === 0) {
    throw refuse(at, `nothing to change on node ${q(op.nodeId)}. Send "set" with fields to change or "unset" with fields to remove.`);
  }
  for (const field of unset) {
    if ((set as Record<string, unknown>)[field] !== undefined) {
      throw refuse(at, `"${field}" is both set and unset on node ${q(op.nodeId)}. Use one or the other.`);
    }
  }

  const before = snapshot(node);
  if (set.name !== undefined) node.name = set.name;
  if (set.type !== undefined) node.type = set.type;
  if (set.layout !== undefined) node.layout = set.layout;
  if (set.size !== undefined) node.size = { w: set.size.w ?? node.size.w, h: set.size.h ?? node.size.h };
  if (set.style !== undefined) node.style = mergeStyle(node.style, set.style);
  if (set.text !== undefined) node.text = set.text;
  if (set.component !== undefined) node.component = set.component;
  if (set.states !== undefined) node.states = set.states;
  if (set.responsive !== undefined) node.responsive = set.responsive;
  if (set.a11y !== undefined) node.a11y = set.a11y;
  for (const field of unset) delete node[field];
  ctx.steps.push(...diffNode(node.id, before, snapshot(node)));

  checkLimits(node.id, { name: set.name, text: set.text, states: set.states, responsive: set.responsive }, at);
  ctx.touched.set(node, at);
  // Only overrides can nest deeper or hold more nodes
  if (set.states !== undefined || set.responsive !== undefined) checkShape(ctx, at, true);
}

function applyMove(ctx: Ctx, op: Extract<BoardOperation, { op: "move" }>, at: Origin) {
  const from = locate(ctx, op.nodeId, at);
  if (from.parent === null) throw refuse(at, `node ${q(op.nodeId)} is the root of the board and can't be moved.`);
  const to = locate(ctx, op.parentId, at);

  // The new parent's path starting with the node's path means it is the node itself or inside it.
  if (from.path.every((step, i) => to.path[i] === step)) {
    throw refuse(at, `node ${q(op.nodeId)} can't be moved into itself or into one of its own children. Pick a parent outside it.`);
  }

  const sameParent = to.node === from.parent;
  const room = sameParent ? to.node.children.length - 1 : to.node.children.length;
  const index = op.index ?? room;
  checkIndex(at, index, room, to.node.id);

  from.parent.children.splice(from.index, 1);
  to.node.children.splice(index, 0, from.node);
  if (!(to.node === from.parent && index === from.index)) {
    ctx.steps.push({
      t: "move",
      nodeId: from.node.id,
      from: { parentId: from.parent.id, index: from.index },
      to: { parentId: to.node.id, index },
    });
  }
  checkShape(ctx, at, false);
}

function applyRemove(ctx: Ctx, op: Extract<BoardOperation, { op: "remove" }>, at: Origin) {
  const found = locate(ctx, op.nodeId, at);
  if (found.parent === null) throw refuse(at, `node ${q(op.nodeId)} is the root of the board and can't be removed.`);
  found.parent.children.splice(found.index, 1);
  ctx.steps.push({ t: "remove", parentId: found.parent.id, index: found.index, node: clone(found.node) });
}

function applySetPosition(ctx: Ctx, op: Extract<BoardOperation, { op: "set_position" }>, at: Origin) {
  const { node } = locate(ctx, op.nodeId, at);
  const artboards = artboardsOf(ctx.board);
  if (!artboards.includes(node)) {
    const names = artboards.slice(0, 10).map((a) => q(a.id));
    throw refuse(
      at,
      `node ${q(op.nodeId)} isn't an artboard, so it has no canvas position. Artboards in this board: ${names.join(", ")}${artboards.length > 10 ? ", …" : ""}.`,
    );
  }
  // Zod never stores a record key called __proto__, so the position would be lost without a word.
  if (node.id === "__proto__") throw refuse(at, `node ${q(op.nodeId)} has an id that can't be used as a canvas position key. Ask the person to rename it in atelier.json.`);
  const layout = new Map(Object.entries(ctx.board.layout ?? {}));
  const before = layout.get(node.id) ?? null;
  if (op.position === null) layout.delete(node.id);
  else layout.set(node.id, op.position);
  writeLayout(ctx.board, layout);
  if (!sameJson(before, op.position)) ctx.steps.push({ t: "position", nodeId: node.id, before: clone(before), after: clone(op.position) });
}

function applyRename(ctx: Ctx, op: Extract<BoardOperation, { op: "rename_board" }>, at: Origin) {
  const name = op.name.trim();
  if (name === "") throw refuse(at, "the board name can't be blank.");
  if (name !== ctx.board.name) ctx.steps.push({ t: "board-name", before: ctx.board.name, after: name });
  ctx.board.name = name;
}

// --- Flow arrows and screens -------------------------------------------------------------------

function requireFlowBoard(ctx: Ctx, at: Origin) {
  if (ctx.board.kind !== "flow") {
    throw refuse(at, `board ${q(ctx.board.id)} is a ${ctx.board.kind} board. Arrows and screens only exist on boards of kind "flow".`);
  }
}

function stepList(ctx: Ctx): string {
  const ids = [...ctx.members.keys()];
  if (ids.length === 0) return "This board has no steps yet: put nodes inside a flow's artboard first.";
  return `Steps in this board: ${ids.slice(0, 10).map(q).join(", ")}${ids.length > 10 ? ", …" : ""}.`;
}

/** The node has to exist exactly once and be a step: a direct child of a flow's artboard. */
function requireStep(ctx: Ctx, id: string, at: Origin) {
  locate(ctx, id, at);
  if (!ctx.members.has(id)) {
    throw refuse(at, `node ${q(id)} isn't a step. A step is a direct child of a flow's artboard. ${stepList(ctx)}`);
  }
}

/** Both ends are steps of the same flow, differ, and no other arrow already joins them. Checked only for what the operation touches. */
function checkEdgeEnds(ctx: Ctx, from: string, to: string, edges: FlowEdge[], ignoreId: string | null, at: Origin) {
  if (from === to) throw refuse(at, `an arrow can't start and end at the same step (${q(from)}).`);
  requireStep(ctx, from, at);
  requireStep(ctx, to, at);
  if (ctx.members.get(from) !== ctx.members.get(to)) {
    throw refuse(at, `steps ${q(from)} and ${q(to)} are in different flows (${q(ctx.members.get(from)!)} and ${q(ctx.members.get(to)!)}). Arrows stay inside one flow.`);
  }
  const same = edges.find((e) => e.id !== ignoreId && e.from === from && e.to === to);
  if (same) {
    throw refuse(at, `there is already an arrow from ${q(from)} to ${q(to)} (id ${q(same.id)}). Use update_edge to change it.`);
  }
}

/** The screen a step shows has to be an artboard of a board of kind screens that exists. */
function checkScreenTarget(ctx: Ctx, screen: ScreenRef, at: Origin) {
  const boards = ctx.project.boards.filter((b) => b.id === screen.boardId);
  if (boards.length === 0) throw refuse(at, `board ${q(screen.boardId)} doesn't exist in this project, so a step can't show one of its screens. List the boards to see their ids.`);
  if (boards.length > 1) throw refuse(at, `${boards.length} boards share the id ${q(screen.boardId)}, so it isn't clear which one is meant.`);
  const target = boards[0]!;
  if (target.kind !== "screens") throw refuse(at, `board ${q(screen.boardId)} is a ${target.kind} board. A step can only show a screen from a board of kind "screens".`);
  const artboards = artboardsOf(target);
  if (!artboards.some((a) => a.id === screen.nodeId)) {
    const names = artboards.slice(0, 10).map((a) => q(a.id));
    throw refuse(at, `node ${q(screen.nodeId)} isn't an artboard of board ${q(screen.boardId)}. Its artboards: ${names.join(", ")}${artboards.length > 10 ? ", …" : ""}.`);
  }
}

function checkNewEdgeId(id: string, edges: FlowEdge[], at: Origin) {
  if (!NEW_ID.test(id) || id.length > BOARD_LIMITS.idLength) {
    throw refuse(at, `arrow id ${q(id)} must start with a letter or digit, use only letters, digits, "-" and "_", and be at most ${BOARD_LIMITS.idLength} characters. Leave id out to get one made.`);
  }
  if (edges.some((e) => e.id === id)) throw refuse(at, `arrow id ${q(id)} is already used in this board. Pick another one, or leave id out.`);
}

/** A readable id: edge-1, edge-2, ... the first that is free. */
function freeEdgeId(edges: FlowEdge[]): string {
  const taken = new Set(edges.map((e) => e.id));
  let n = 1;
  while (taken.has(`edge-${n}`)) n++;
  return `edge-${n}`;
}

function findEdge(ctx: Ctx, id: string, at: Origin): { edges: FlowEdge[]; index: number } {
  const edges = [...(ctx.board.flow?.edges ?? [])];
  const matches = edges.flatMap((e, i) => (e.id === id ? [i] : []));
  if (matches.length === 0) {
    const ids = edges.slice(0, 10).map((e) => q(e.id));
    throw refuse(at, `arrow ${q(id)} isn't in board ${q(ctx.board.id)}. ${ids.length > 0 ? `Its arrows: ${ids.join(", ")}${edges.length > 10 ? ", …" : ""}.` : "It has no arrows."}`);
  }
  if (matches.length > 1) throw refuse(at, `${matches.length} arrows in this board share the id ${q(id)}, so it isn't clear which one is meant. Ask the person to give them different ids in atelier.json.`);
  return { edges, index: matches[0]! };
}

function applyAddEdge(ctx: Ctx, op: Extract<BoardOperation, { op: "add_edge" }>, at: Origin) {
  requireFlowBoard(ctx, at);
  const edges = [...(ctx.board.flow?.edges ?? [])];
  if (edges.length >= MAX_FLOW_EDGES) throw refuse(at, `this board already has ${edges.length} arrows; the limit is ${MAX_FLOW_EDGES}.`);
  if (op.id !== undefined) checkNewEdgeId(op.id, edges, at);
  checkEdgeEnds(ctx, op.from, op.to, edges, null, at);
  const edge: FlowEdge = { id: op.id ?? freeEdgeId(edges), from: op.from, to: op.to };
  if (op.label !== undefined) edge.label = op.label;
  if (op.kind !== undefined) edge.kind = op.kind;
  writeFlow(ctx.board, [...edges, edge], readScreens(ctx.board));
  ctx.steps.push({ t: "edge", id: edge.id, index: edges.length, before: null, after: clone(edge) });
}

function applyUpdateEdge(ctx: Ctx, op: Extract<BoardOperation, { op: "update_edge" }>, at: Origin) {
  requireFlowBoard(ctx, at);
  if (op.label === undefined && op.kind === undefined && op.from === undefined && op.to === undefined) {
    throw refuse(at, `nothing to change on arrow ${q(op.id)}. Send label, kind, from or to.`);
  }
  const { edges, index } = findEdge(ctx, op.id, at);
  const before = edges[index]!;
  const next: FlowEdge = { ...before };
  if (op.label === null) delete next.label;
  else if (op.label !== undefined) next.label = op.label;
  if (op.kind !== undefined) next.kind = op.kind;
  if (op.from !== undefined) next.from = op.from;
  if (op.to !== undefined) next.to = op.to;
  // Only what the operation touches is judged: a label change on an arrow that already dangles still works.
  if (op.from !== undefined || op.to !== undefined) checkEdgeEnds(ctx, next.from, next.to, edges, before.id, at);
  if (sameJson(before, next, true)) return;
  edges[index] = next;
  writeFlow(ctx.board, edges, readScreens(ctx.board));
  ctx.steps.push({ t: "edge", id: before.id, index, before: clone(before), after: clone(next) });
}

function applyRemoveEdge(ctx: Ctx, op: Extract<BoardOperation, { op: "remove_edge" }>, at: Origin) {
  requireFlowBoard(ctx, at);
  const { edges, index } = findEdge(ctx, op.id, at);
  const [removed] = edges.splice(index, 1);
  writeFlow(ctx.board, edges, readScreens(ctx.board));
  ctx.steps.push({ t: "edge", id: removed!.id, index, before: clone(removed!), after: null });
}

function applySetStepScreen(ctx: Ctx, op: Extract<BoardOperation, { op: "set_step_screen" }>, at: Origin) {
  requireFlowBoard(ctx, at);
  requireStep(ctx, op.nodeId, at);
  // Zod never stores a record key called __proto__, so the screen would be lost without a word.
  if (op.nodeId === "__proto__") throw refuse(at, `node ${q(op.nodeId)} has an id that can't be used as a screen key. Ask the person to rename it in atelier.json.`);
  if (op.screen !== null) checkScreenTarget(ctx, op.screen, at);
  const screens = readScreens(ctx.board);
  const before = screens.get(op.nodeId) ?? null;
  const after: ScreenRef | null = op.screen === null ? null : { boardId: op.screen.boardId, nodeId: op.screen.nodeId };
  if (sameJson(before, after)) return;
  if (after === null) screens.delete(op.nodeId);
  else screens.set(op.nodeId, after);
  writeFlow(ctx.board, [...(ctx.board.flow?.edges ?? [])], screens);
  ctx.steps.push({ t: "step-screen", nodeId: op.nodeId, before: clone(before), after: clone(after) });
}

/** The flow a new board is created with gets the same rules as the operations above. */
function checkNewFlow(ctx: Ctx, at: Origin) {
  const flow = ctx.board.flow;
  if (!flow) return;
  const seen: FlowEdge[] = [];
  for (const edge of flow.edges) {
    checkNewEdgeId(edge.id, seen, at);
    checkEdgeEnds(ctx, edge.from, edge.to, seen, null, at);
    seen.push(edge);
  }
  for (const [stepId, screen] of Object.entries(flow.screens ?? {})) {
    requireStep(ctx, stepId, at);
    checkScreenTarget(ctx, screen, at);
  }
}

// --- Finishing ---------------------------------------------------------------------------------

/** Positions only make sense for current artboards; drop the rest (removed nodes, nodes that stopped being artboards). Each drop is a step. */
function tidyLayout(ctx: Ctx) {
  const { board } = ctx;
  if (!board.layout) return;
  const artboardIds = new Set(artboardsOf(board).map((a) => a.id));
  const entries = Object.entries(board.layout);
  const kept = entries.filter(([id]) => artboardIds.has(id));
  for (const [id, position] of entries) {
    if (!artboardIds.has(id)) ctx.steps.push({ t: "position", nodeId: id, before: clone(position), after: null });
  }
  writeLayout(board, new Map(kept));
}

/**
 * Arrows and screens belong to steps. When a step is removed, moved to another flow or stops being a step, what was
 * attached to it goes too (each as a step). Only things that were attached before are judged: a file that already
 * holds a dangling arrow keeps it, and the arrow can still be edited.
 */
function tidyFlow(ctx: Ctx) {
  const before = ctx.members;
  const after = stepMembership(ctx.board);
  ctx.members = after;
  const flow = ctx.board.flow;
  if (!flow) return;
  const left = (id: string) => before.has(id) && after.get(id) !== before.get(id);

  const kept: FlowEdge[] = [];
  let dropped = 0;
  flow.edges.forEach((edge, i) => {
    if (left(edge.from) || left(edge.to)) {
      ctx.steps.push({ t: "edge", id: edge.id, index: i - dropped, before: clone(edge), after: null });
      dropped++;
    } else {
      kept.push(edge);
    }
  });

  const screens = readScreens(ctx.board);
  for (const [stepId, ref] of [...screens]) {
    if (!left(stepId)) continue;
    ctx.steps.push({ t: "step-screen", nodeId: stepId, before: clone(ref), after: null });
    screens.delete(stepId);
  }
  if (dropped > 0 || screens.size !== Object.keys(flow.screens ?? {}).length) writeFlow(ctx.board, kept, screens);
}

/** Run after every operation: later operations (and the recorded steps) see a board with nothing stale in it. */
function tidy(ctx: Ctx) {
  tidyLayout(ctx);
  tidyFlow(ctx);
}

function tokenNames(value: string, tokens: Tokens): string[] {
  const refs = value.match(/(?:color|space|radius|type)\.[\w-]+/g) ?? [];
  return [...new Set(refs)].filter((ref) => resolveToken(ref, tokens, "light") === null);
}

function explainUnsafe(issue: StyleIssue): string {
  if (issue.property === "font") {
    return `must be a type token from the project brain, such as "type.body" (got ${q(issue.value)}). For plain values use fontFamily, fontSize and fontWeight.`;
  }
  if (isSafeStyleValue(issue.value)) {
    return `uses a token whose value in the project brain is unsafe (${q(issue.value)}). Ask the person to fix the token.`;
  }
  return `has an unsafe value ${q(issue.value)}. Style values can't contain url(), var(), env(), attr(), ";", "{", "}", "<", "@", "\\" or comments. Use plain CSS values or token names.`;
}

/** Style and token problems of every touched node still in the board. Unsafe values are errors; the rest are warnings. */
function checkTouched(ctx: Ctx): OpWarning[] {
  const warnings: OpWarning[] = [];
  for (const { node: tree } of walkNodes(ctx.board.root)) {
    const at = ctx.touched.get(tree);
    if (!at) continue;
    const seen = new Set<string>();
    const warn = (message: string) => {
      if (seen.has(message)) return;
      seen.add(message);
      warnings.push({ nodeId: tree.id, message });
    };

    for (const { node, path } of ownNodeLikes(tree)) {
      const where = path === "" ? "" : `${path}.`;
      if (node.style) {
        // Colour tokens differ by theme, so a bad value can hide in just one of them.
        for (const theme of ["light", "dark"] as const satisfies Theme[]) {
          for (const issue of resolveStyle(node.style, ctx.tokens, theme).issues) {
            const field = `${where}style.${clip(issue.property)}`;
            if (issue.reason === "unsafe-value") throw refuse(at, `node ${q(tree.id)}: ${field} ${explainUnsafe(issue)}`);
            if (issue.reason === "unknown-property") {
              warn(`${field} isn't a style property Atelier can show, so it is ignored.`);
            } else {
              const names = tokenNames(issue.value, ctx.tokens);
              const used = names.length > 0 ? names.map(q).join(", ") : q(issue.value);
              warn(`${field} uses ${used}, which isn't in the project brain.`);
            }
          }
        }
      }
      for (const key of ["gap", "padding"] as const) {
        const ref = node.layout?.[key];
        if (ref !== undefined && typeof resolveToken(ref, ctx.tokens, "light") !== "number") {
          warn(`${where}layout.${key} uses ${q(ref)}, which isn't a space token in the project brain.`);
        }
      }
    }
  }
  return warnings;
}

/** Last steps shared by applyBoardOperations and createBoard. Returns a fresh, validated board. */
function finish(ctx: Ctx): { board: Board; warnings: OpWarning[] } {
  tidy(ctx);
  const warnings = checkTouched(ctx);
  const parsed = Board.safeParse(ctx.board);
  if (!parsed.success) {
    throw new BoardOpError(`The board would no longer be valid, so nothing was changed: ${describeIssues(parsed.error)}`);
  }
  return { board: parsed.data, warnings };
}

function parseOperation(raw: unknown, index: number): BoardOperation {
  // Zod recurses, so refuse absurdly deep nodes before handing them over.
  const parts = typeof raw === "object" && raw !== null ? [(raw as { node?: unknown }).node, (raw as { set?: unknown }).set] : [];
  for (const part of parts) {
    if (nodeDepthExceeds({ boards: [{ root: part }] }, MAX_NODE_DEPTH)) {
      throw new BoardOpError(`Operation ${index}: nodes are nested more than ${MAX_NODE_DEPTH} levels deep. Flatten the structure.`, index);
    }
  }
  const result = BoardOperation.safeParse(raw);
  if (result.success) return result.data;
  const fields = typeof raw === "object" && raw !== null ? (raw as { op?: unknown; nodeId?: unknown }) : {};
  const known = typeof fields.op === "string" && OP_NAMES.includes(fields.op);
  const label = known ? `Operation ${index} (${String(fields.op)})` : `Operation ${index}`;
  const target = known && typeof fields.nodeId === "string" ? ` for node ${q(fields.nodeId)}` : "";
  const hint = known ? " Check the field names and values against the tool schema." : ` Valid operations: ${OP_NAMES.join(", ")}.`;
  throw new BoardOpError(`${label}: invalid${target}: ${describeIssues(result.error)}.${hint}`, index);
}

function applyOne(ctx: Ctx, op: BoardOperation, at: Origin) {
  switch (op.op) {
    case "insert":
      return applyInsert(ctx, op, at);
    case "update":
      return applyUpdate(ctx, op, at);
    case "move":
      return applyMove(ctx, op, at);
    case "remove":
      return applyRemove(ctx, op, at);
    case "set_position":
      return applySetPosition(ctx, op, at);
    case "rename_board":
      return applyRename(ctx, op, at);
    case "add_edge":
      return applyAddEdge(ctx, op, at);
    case "update_edge":
      return applyUpdateEdge(ctx, op, at);
    case "remove_edge":
      return applyRemoveEdge(ctx, op, at);
    case "set_step_screen":
      return applySetStepScreen(ctx, op, at);
  }
}

/**
 * Applies the operations in order to a copy of one board. Either every operation works and the new project
 * comes back, or a `BoardOpError` is thrown and nothing has changed. Other boards are shared with the input, not copied.
 * `steps` says exactly what changed (value before and after), so the edit can be undone: see applySteps.
 */
export function applyBoardEdit(
  project: Project,
  boardId: string,
  ops: BoardOperation[],
): { project: Project; steps: EditStep[]; warnings: OpWarning[] } {
  const matches = project.boards.filter((b) => b.id === boardId);
  if (matches.length === 0) throw new BoardOpError(`Board ${q(boardId)} doesn't exist in this project. List the boards to see their ids.`);
  if (matches.length > 1) {
    throw new BoardOpError(`${matches.length} boards share the id ${q(boardId)}, so it isn't clear which one is meant. Ask the person to give them different ids in atelier.json.`);
  }
  const original = matches[0]!;

  if (ops.length === 0) throw new BoardOpError("No operations were given. Send at least one.");
  if (ops.length > BOARD_LIMITS.opsPerPatch) {
    throw new BoardOpError(`${ops.length} operations is too many; send at most ${BOARD_LIMITS.opsPerPatch} per patch and split the rest into another patch.`);
  }
  const parsed = ops.map(parseOperation);

  const board = clone(original);
  const ctx: Ctx = { board, project, tokens: project.brain.tokens, touched: new Map(), steps: [], members: stepMembership(board) };
  parsed.forEach((op, index) => {
    applyOne(ctx, op, { index, label: `Operation ${index} (${op.op})` });
    // After every step, not just at the end: a node that was removed (or stopped being an artboard)
    // must not hand its old position to a new node that reuses its id later in the same batch.
    tidy(ctx);
  });

  const result = finish(ctx);
  return {
    project: { ...project, boards: project.boards.map((b) => (b === original ? result.board : b)) },
    steps: ctx.steps,
    warnings: result.warnings,
  };
}

/** The same edit as applyBoardEdit, without the record of what changed. */
export function applyBoardOperations(
  project: Project,
  boardId: string,
  ops: BoardOperation[],
): { project: Project; warnings: OpWarning[] } {
  const { project: next, warnings } = applyBoardEdit(project, boardId, ops);
  return { project: next, warnings };
}

/** A readable id from the name, with -2, -3… added until it is free. */
function freeBoardId(name: string, taken: Set<string>): string {
  const base = slugifyProjectName(name) || "board";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

export function createBoard(
  project: Project,
  input: { id?: string; kind: BoardKind; name: string; root?: Node; layout?: Board["layout"]; flow?: Board["flow"] },
): { project: Project; board: Board; warnings: OpWarning[] } {
  const at: Origin = { index: null, label: "create_board" };
  if (project.boards.length >= BOARD_LIMITS.boards) {
    throw refuse(at, `the project already has ${project.boards.length} boards; the limit is ${BOARD_LIMITS.boards}.`);
  }
  const name = input.name.trim();
  if (name === "" || name.length > BOARD_LIMITS.nameLength) {
    throw refuse(at, `the board name must be 1 to ${BOARD_LIMITS.nameLength} characters.`);
  }

  const taken = new Set(project.boards.map((b) => b.id));
  let id = input.id;
  if (id === undefined) {
    id = freeBoardId(name, taken);
  } else if (!NEW_ID.test(id) || id.length > BOARD_LIMITS.idLength) {
    throw refuse(
      at,
      `board id ${q(id)} must start with a letter or digit, use only letters, digits, "-" and "_", and be at most ${BOARD_LIMITS.idLength} characters.`,
    );
  } else if (taken.has(id)) {
    throw refuse(at, `board id ${q(id)} is already used. Pick another id, or leave it out to get one from the name.`);
  }

  if (input.root !== undefined && nodeDepthExceeds({ boards: [{ root: input.root }] }, MAX_NODE_DEPTH)) {
    throw refuse(at, `root is nested more than ${MAX_NODE_DEPTH} levels deep. Flatten the structure.`);
  }
  const root: Node = input.root
    ? clone(input.root)
    : { id: "root", type: "frame", name: "Root", size: { w: 1280, h: 800 }, style: {}, children: [] };
  const board: Board = { id, kind: input.kind, name, root, chatIds: [] };
  if (input.layout !== undefined) board.layout = clone(input.layout);
  if (input.flow !== undefined) {
    if (input.kind !== "flow") throw refuse(at, `only boards of kind "flow" have arrows and screens; this board is ${input.kind}.`);
    board.flow = clone(input.flow);
  }

  // Check the shape first: the helpers below assume valid nodes.
  const shape = Board.safeParse(board);
  if (!shape.success) throw refuse(at, `the board isn't valid: ${describeIssues(shape.error)}`);

  const ctx: Ctx = { board, project, tokens: project.brain.tokens, touched: new Map(), steps: [], members: stepMembership(board) };
  checkNewSubtree(root, new Set(), at);
  markTouched(ctx, root, at);
  checkShape(ctx, at, true);
  checkNewFlow(ctx, at);

  const result = finish(ctx);
  return { project: { ...project, boards: [...project.boards, result.board] }, board: result.board, warnings: result.warnings };
}

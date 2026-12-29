import { BOARD_LIMITS, Board, BoardKind, BoardOperation, BoardPosition, Node } from "@atelier/schema";
import { z } from "zod";
import { FIELD_DESCRIPTIONS as D } from "./guide.ts";

// The SDK checks arguments against the same schema it advertises. For the two tools that take whole
// nodes we want two different jobs: advertise the real, recursive schema so the agent can see what a
// node is, but check loosely, because applyBoardOperations and createBoard validate everything again
// with better messages (and refuse nodes nested too deeply before Zod ever recurses into them).

/** A schema that shows `shown` in tools/list but checks arguments with `checked`. */
function advertising<S extends z.ZodType>(shown: z.ZodType, checked: S): S {
  return { "~standard": { ...shown["~standard"], validate: checked["~standard"].validate } } as unknown as S;
}


export const getBoardInput = z.strictObject({
  boardId: z.string().describe(D.boardId),
  nodeId: z.string().optional().describe(D.nodeId),
  detail: z.enum(["outline", "full"]).optional().describe(D.detail),
});

const createShown = z.strictObject({
  kind: BoardKind.describe(D.kind),
  name: z.string().min(1).max(BOARD_LIMITS.nameLength).describe(D.name),
  id: z.string().max(BOARD_LIMITS.idLength).optional().describe(D.newId),
  root: Node.optional().describe(D.root),
  layout: z.record(z.string(), BoardPosition).optional().describe(D.layout),
  flow: Board.shape.flow.describe(D.flow),
});
const createChecked = z.strictObject({
  kind: BoardKind,
  name: z.string(),
  id: z.string().optional(),
  // Shallow on purpose: createBoard does the real, depth-safe check. A record still refuses null and lists.
  root: z.record(z.string(), z.unknown()).optional(),
  layout: z.record(z.string(), z.unknown()).optional(),
  // Shallow as well: createBoard checks the arrows and screens against the board.
  flow: z.record(z.string(), z.unknown()).optional(),
});
export const createBoardInput = advertising(createShown, createChecked);

const patchShown = z.strictObject({
  boardId: z.string().describe(D.boardId),
  revision: z.string().describe(D.revision),
  operations: z.array(BoardOperation).min(1).max(BOARD_LIMITS.opsPerPatch).describe(D.operations),
});
const patchChecked = z.strictObject({
  boardId: z.string(),
  revision: z.string(),
  operations: z.array(z.unknown()),
});
export const patchBoardInput = advertising(patchShown, patchChecked);

export const listRequestsInput = z.strictObject({
  includeFinished: z.boolean().optional().describe(D.includeFinished),
});

export const updateRequestInput = z.strictObject({
  id: z.string().min(1).max(200).describe(D.requestId),
  status: z.enum(["working", "done"]).describe(D.requestStatus),
  note: z.string().max(500).optional().describe(D.requestNote),
});

// Like patch_board: show the real operations, check loosely, and let applyBoardEdit give the real messages.
// The limits on title and reason are checked in the tool, with plain messages.
const suggestShown = z.strictObject({
  boardId: z.string().describe(D.boardId),
  nodeId: z.string().describe(D.suggestNodeId),
  title: z.string().min(1).max(200).describe(D.suggestTitle),
  reason: z.string().min(1).max(2000).describe(D.suggestReason),
  operations: z.array(BoardOperation).min(1).max(BOARD_LIMITS.opsPerPatch).describe(D.suggestOperations),
  requestId: z.string().max(200).optional().describe(D.suggestRequestId),
});
const suggestChecked = z.strictObject({
  boardId: z.string(),
  nodeId: z.string(),
  title: z.string(),
  reason: z.string(),
  operations: z.array(z.unknown()),
  requestId: z.string().optional(),
});
export const suggestChangeInput = advertising(suggestShown, suggestChecked);

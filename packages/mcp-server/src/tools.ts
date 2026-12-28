import { UserFacingError, readProjectSnapshot, updateProjectFile } from "@atelier/project-store";
import {
  ancestorsOf,
  applyBoardOperations,
  artboardsOf,
  createBoard,
  duplicateNodeIds,
  walkNodes,
  type Board,
  type BoardKind,
  type BoardOperation,
  type Node,
  type OpWarning,
  type Project,
} from "@atelier/schema";
import { artboardPositions, countNodes, fitOutline } from "./board-view.ts";
import { BRAIN_GUIDE } from "./guide.ts";
import { MAX_RESULT_CHARS, MAX_WARNINGS, TOO_BIG_MESSAGE, clip, compact, ok, type ToolResult } from "./results.ts";

// The five tools, as plain functions of (project folder, arguments). `server.ts` wires them to MCP and
// adds the error handling. None of them takes a path from the agent: the folder is fixed at start.

const NAME_CHARS = 80;
const MAX_LISTED_IDS = 20;
const q = (text: string) => JSON.stringify(clip(text, 80));

/**
 * The first text that fits the limit. Only for reads: if even the smallest is over, say so plainly
 * (a write has already saved by the time its answer is built, so it never comes through here).
 */
function firstFitting(attempts: Array<() => string>, limit = MAX_RESULT_CHARS): string {
  let text = "";
  for (const build of attempts) {
    text = build();
    if (text.length <= limit) return text;
  }
  throw new UserFacingError(TOO_BIG_MESSAGE);
}

function boardOf(project: Project, boardId: string): Board {
  const matches = project.boards.filter((b) => b.id === boardId);
  if (matches.length === 0) throw new UserFacingError(`Board ${q(boardId)} doesn't exist in this project. Call list_boards to see the board ids.`);
  if (matches.length > 1) {
    throw new UserFacingError(`${matches.length} boards share the id ${q(boardId)}, so it isn't clear which one is meant. Ask the person to give them different ids in atelier.json.`);
  }
  return matches[0]!;
}

function warningsView(warnings: OpWarning[]): { warnings: OpWarning[]; moreWarnings?: number } {
  const shown = warnings.slice(0, MAX_WARNINGS).map((w) => ({ nodeId: w.nodeId, message: clip(w.message, 400) }));
  return warnings.length > MAX_WARNINGS ? { warnings: shown, moreWarnings: warnings.length - MAX_WARNINGS } : { warnings: shown };
}

// --- list_boards -------------------------------------------------------------------------------

export async function listBoards(folder: string): Promise<ToolResult> {
  const { project, revision } = await readProjectSnapshot(folder);
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const b of project.boards) (seen.has(b.id) ? shared : seen).add(b.id);

  const build = (maxBoards: number, maxArtboards: number) => () => {
    const boards = project.boards.slice(0, maxBoards).map((board) => {
      const artboards = artboardsOf(board);
      const entry: Record<string, unknown> = {
        id: board.id,
        kind: board.kind,
        name: clip(board.name, NAME_CHARS),
        nodes: countNodes(board.root),
        artboards: artboards.slice(0, maxArtboards).map((a) => ({ id: a.id, name: clip(a.name, NAME_CHARS), size: a.size })),
      };
      if (artboards.length > maxArtboards) entry["moreArtboards"] = artboards.length - maxArtboards;
      return entry;
    });
    const out: Record<string, unknown> = { project: clip(project.name, NAME_CHARS), revision, boards };
    if (project.boards.length > maxBoards) out["moreBoards"] = project.boards.length - maxBoards;
    if (shared.size > 0) {
      out["note"] = `Some boards share an id (${[...shared].slice(0, 5).map(q).join(", ")}). They can't be read or patched until the person gives them different ids in atelier.json.`;
    }
    return compact(out);
  };
  return ok(firstFitting([build(200, 50), build(100, 10), build(40, 3), build(10, 0)]));
}

// --- get_brain ---------------------------------------------------------------------------------

export async function getBrain(folder: string): Promise<ToolResult> {
  const { project, revision } = await readProjectSnapshot(folder);
  const { brain } = project;

  const build = (maxEntries: number, maxChars: number) => () => {
    let omitted = 0;
    const text = (s: string) => {
      const shown = clip(s, maxChars);
      if (shown !== s) omitted++;
      return shown;
    };
    const entries = <V, W>(record: Record<string, V>, map: (v: V) => W): Record<string, W> => {
      const all = Object.entries(record);
      omitted += Math.max(0, all.length - maxEntries);
      return Object.fromEntries(all.slice(0, maxEntries).map(([k, v]) => [k, map(v)]));
    };
    const list = <T>(items: T[]): T[] => {
      omitted += Math.max(0, items.length - maxEntries);
      return items.slice(0, maxEntries);
    };
    const out: Record<string, unknown> = {
      revision,
      brand: text(brain.brand),
      audience: text(brain.audience),
      rules: list(brain.rules).map(text),
      tokens: {
        color: entries(brain.tokens.color, (c) => c),
        space: entries(brain.tokens.space, (n) => n),
        radius: entries(brain.tokens.radius, (n) => n),
        type: entries(brain.tokens.type, (t) => t),
      },
      componentMap: list(brain.componentMap).map((m) => ({
        designComponent: text(m.designComponent),
        codePath: text(m.codePath),
        exportName: text(m.exportName),
        propMap: entries(m.propMap, text),
      })),
    };
    if (omitted > 0) out["omitted"] = `${omitted} entries or long texts were cut short to keep this result small.`;
    return compact(out);
  };
  // The guide is a second block, so the data gets whatever room it leaves.
  const limit = MAX_RESULT_CHARS - BRAIN_GUIDE.length;
  return ok(firstFitting([build(Infinity, Infinity), build(300, 2000), build(60, 500), build(15, 200)], limit), BRAIN_GUIDE);
}

// --- get_board ---------------------------------------------------------------------------------

export type GetBoardArgs = { boardId: string; nodeId?: string | undefined; detail?: "outline" | "full" | undefined };

export async function getBoard(folder: string, args: GetBoardArgs): Promise<ToolResult> {
  const { project, revision } = await readProjectSnapshot(folder);
  const board = boardOf(project, args.boardId);

  let start: Node = board.root;
  let path: string[] | undefined;
  if (args.nodeId !== undefined) {
    const found = [...walkNodes(board.root)].filter((loc) => loc.node.id === args.nodeId);
    if (found.length === 0) {
      throw new UserFacingError(`Node ${q(args.nodeId)} isn't in board ${q(board.id)}. Call get_board without nodeId to see the node ids.`);
    }
    if (found.length > 1) {
      throw new UserFacingError(`${found.length} nodes in this board share the id ${q(args.nodeId)}, so it isn't clear which one is meant. Ask the person to give them different ids in atelier.json.`);
    }
    start = found[0]!.node;
    path = ancestorsOf(board.root, args.nodeId).map((n) => n.id);
  }

  const head: Record<string, unknown> = { revision, board: { id: board.id, kind: board.kind, name: clip(board.name, NAME_CHARS) } };
  if (args.nodeId !== undefined) Object.assign(head, { nodeId: args.nodeId, path });
  const dupes = duplicateNodeIds(board.root);
  if (dupes.length > 0) {
    head["duplicateIds"] = dupes.slice(0, MAX_LISTED_IDS);
    head["note"] = "Some nodes share an id. They can't be changed until the person gives them different ids in atelier.json.";
  }
  const positions = artboardPositions(board);
  const payload = (detail: "full" | "outline", tree: unknown, extra: Record<string, unknown> = {}) =>
    compact({ ...head, detail, ...extra, tree, ...positions });

  const fullText = payload("full", start);
  const wantsOutline = args.detail === "outline";
  if (!wantsOutline && fullText.length <= MAX_RESULT_CHARS) return ok(fullText);

  if (args.detail === "full") {
    const kids = start.children.map((kid) => ({ id: kid.id, chars: compact(kid).length }));
    const listed = kids.slice(0, MAX_LISTED_IDS).map((k) => `${q(k.id)} (${k.chars} characters)`).join(", ");
    const more = kids.length > MAX_LISTED_IDS ? `, and ${kids.length - MAX_LISTED_IDS} more` : "";
    const advice =
      kids.length > 0
        ? `Ask for its children one at a time with nodeId: ${listed}${more}.`
        : `It has no children to ask for. Use detail "outline" to see it in the tree; its own text or props are what make it big.`;
    throw new UserFacingError(`The full detail of ${q(start.id)} is ${fullText.length} characters, over the ${MAX_RESULT_CHARS} limit. ${advice}`);
  }

  const note =
    `Outline only (id, type, name, children; "more" counts nodes left out). ` +
    (wantsOutline ? "" : `The full detail is ${fullText.length} characters, too big to return at once. `) +
    `Pass nodeId to get_board for the full detail of one part.`;
  const tree = fitOutline(start, (t) => payload("outline", t, { note }).length <= MAX_RESULT_CHARS);
  const outline = payload("outline", tree, { note });
  if (outline.length > MAX_RESULT_CHARS) throw new UserFacingError(TOO_BIG_MESSAGE);
  return ok(outline);
}

// --- create_board ------------------------------------------------------------------------------

export type CreateBoardArgs = { kind: BoardKind; name: string; id?: string | undefined; root?: unknown; layout?: unknown };

export async function createBoardTool(folder: string, args: CreateBoardArgs): Promise<ToolResult> {
  let created: { board: Board; warnings: OpWarning[] } | undefined;
  const saved = await updateProjectFile(folder, (project) => {
    // This may run more than once; only the last run's result is kept, and it is the one that gets written.
    const result = createBoard(project, {
      kind: args.kind,
      name: args.name,
      ...(args.id !== undefined ? { id: args.id } : {}),
      ...(args.root !== undefined ? { root: args.root as Node } : {}),
      ...(args.layout !== undefined ? { layout: args.layout as Board["layout"] } : {}),
    });
    created = { board: result.board, warnings: result.warnings };
    return result.project;
  });
  if (!created) throw new Error("create_board saved without creating a board");
  return ok(compact({ revision: saved.revision, boardId: created.board.id, ...warningsView(created.warnings) }));
}

// --- patch_board -------------------------------------------------------------------------------

export type PatchBoardArgs = { boardId: string; revision: string; operations: unknown[] };

export async function patchBoard(folder: string, args: PatchBoardArgs): Promise<ToolResult> {
  let warnings: OpWarning[] = [];
  const saved = await updateProjectFile(
    folder,
    (project) => {
      const board = boardOf(project, args.boardId);
      // Ids are how an operation says which node it means; with a repeated id it can't be sure.
      const dupes = duplicateNodeIds(board.root);
      if (dupes.length > 0) {
        throw new UserFacingError(
          `Board ${q(board.id)} has nodes that share an id (${dupes.slice(0, 5).map(q).join(", ")}), so it can't be changed safely. Ask the person to give them different ids in atelier.json.`,
        );
      }
      // The operations are validated in full inside; the cast only passes them through.
      const result = applyBoardOperations(project, args.boardId, args.operations as BoardOperation[]);
      warnings = result.warnings; // only the last run's warnings are kept, and that run is the one that is written
      return result.project;
    },
    { expectedRevision: args.revision },
  );
  return ok(compact({ revision: saved.revision, applied: args.operations.length, ...warningsView(warnings) }));
}


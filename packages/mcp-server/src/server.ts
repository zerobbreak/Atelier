import { McpServer } from "@modelcontextprotocol/server";
import { SERVER_INSTRUCTIONS, TOOL_DESCRIPTIONS } from "./guide.ts";
import { guarded } from "./results.ts";
import { createBoardInput, getBoardInput, patchBoardInput } from "./schemas.ts";
import { createBoardTool, getBoard, getBrain, listBoards, patchBoard } from "./tools.ts";

export const SERVER_NAME = "atelier";
export const SERVER_VERSION = "0.0.0";

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

/** One server for one project folder. No tool takes a path, so an agent can only reach this project. */
export function createAtelierServer(folder: string): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: SERVER_INSTRUCTIONS });

  server.registerTool(
    "list_boards",
    { title: "List boards", description: TOOL_DESCRIPTIONS.list_boards, annotations: READ_ONLY },
    () => guarded("list_boards", () => listBoards(folder)),
  );

  server.registerTool(
    "get_brain",
    { title: "Read the project brain", description: TOOL_DESCRIPTIONS.get_brain, annotations: READ_ONLY },
    () => guarded("get_brain", () => getBrain(folder)),
  );

  server.registerTool(
    "get_board",
    { title: "Read a board", description: TOOL_DESCRIPTIONS.get_board, inputSchema: getBoardInput, annotations: READ_ONLY },
    (args) => guarded("get_board", () => getBoard(folder, args)),
  );

  server.registerTool(
    "create_board",
    {
      title: "Create a board",
      description: TOOL_DESCRIPTIONS.create_board,
      inputSchema: createBoardInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) => guarded("create_board", () => createBoardTool(folder, args)),
  );

  server.registerTool(
    "patch_board",
    {
      title: "Change a board",
      description: TOOL_DESCRIPTIONS.patch_board,
      inputSchema: patchBoardInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    (args) => guarded("patch_board", () => patchBoard(folder, args)),
  );

  return server;
}


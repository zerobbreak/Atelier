import { McpServer } from "@modelcontextprotocol/server";
import { getSelection, listRequests, suggestChange, updateRequest } from "./agent-tools.ts";
import { clientNameOf } from "./client-name.ts";
import { HANDLE_REQUESTS_PROMPT, SERVER_INSTRUCTIONS, TOOL_DESCRIPTIONS } from "./guide.ts";
import { guarded } from "./results.ts";
import { createBoardInput, getBoardInput, listRequestsInput, patchBoardInput, suggestChangeInput, updateRequestInput } from "./schemas.ts";
import { createBoardTool, getBoard, getBrain, listBoards, patchBoard } from "./tools.ts";

export const SERVER_NAME = "atelier";
export const SERVER_VERSION = "0.0.0";

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
/** Writes only to Atelier's notes about requests and suggestions, never to the design. */
const NOTES_ONLY = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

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
    "get_selection",
    { title: "Read what is selected", description: TOOL_DESCRIPTIONS.get_selection, annotations: READ_ONLY },
    () => guarded("get_selection", () => getSelection(folder)),
  );

  server.registerTool(
    "list_requests",
    { title: "List requests", description: TOOL_DESCRIPTIONS.list_requests, inputSchema: listRequestsInput, annotations: READ_ONLY },
    (args) => guarded("list_requests", () => listRequests(folder, args)),
  );

  server.registerTool(
    "update_request",
    { title: "Update a request", description: TOOL_DESCRIPTIONS.update_request, inputSchema: updateRequestInput, annotations: { ...NOTES_ONLY, idempotentHint: true } },
    (args, ctx) => guarded("update_request", () => updateRequest(folder, args, clientNameOf(server, ctx))),
  );

  server.registerTool(
    "suggest_change",
    { title: "Suggest a change", description: TOOL_DESCRIPTIONS.suggest_change, inputSchema: suggestChangeInput, annotations: NOTES_ONLY },
    (args, ctx) => guarded("suggest_change", () => suggestChange(folder, args, clientNameOf(server, ctx))),
  );

  server.registerTool(
    "create_board",
    {
      title: "Create a board",
      description: TOOL_DESCRIPTIONS.create_board,
      inputSchema: createBoardInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args, ctx) => guarded("create_board", () => createBoardTool(folder, args, clientNameOf(server, ctx))),
  );

  server.registerTool(
    "patch_board",
    {
      title: "Change a board",
      description: TOOL_DESCRIPTIONS.patch_board,
      inputSchema: patchBoardInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    (args, ctx) => guarded("patch_board", () => patchBoard(folder, args, clientNameOf(server, ctx))),
  );

  // Static text: nothing from the project goes into it. In Claude Code it is listed as /<connection name>:handle_requests.
  server.registerPrompt(
    "handle_requests",
    { title: "Handle requests from Atelier", description: "Work through the design requests queued in Atelier and post them as suggestions to accept." },
    () => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text: HANDLE_REQUESTS_PROMPT } }] }),
  );

  return server;
}

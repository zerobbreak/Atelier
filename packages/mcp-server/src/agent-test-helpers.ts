import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AGENT_FILE,
  readAgentFile,
  updateAgentFile,
  writeSelection,
  type AgentFile,
  type AgentRequest,
  type AgentSuggestion,
  type Selection,
} from "@atelier/project-store";

/** A request as the app writes it, with any field overridden. */
export function request(over: Partial<AgentRequest> = {}): AgentRequest {
  return {
    id: "r1",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    boardId: "main",
    selection: null,
    text: "Make the title bigger",
    status: "queued",
    ...over,
  };
}

/** A pending suggestion whose one step renames a board (valid steps, and cheap to make 50 of). */
export function suggestion(over: Partial<AgentSuggestion> = {}): AgentSuggestion {
  return {
    id: "s1",
    boardId: "main",
    nodeId: "a",
    title: "Rename",
    reason: "Because",
    steps: [{ t: "board-name", before: "MAIN", after: "Main" }],
    status: "pending",
    by: "Someone",
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

/** Puts requests and suggestions in the sidecar the way the app would have. */
export async function plant(folder: string, parts: { requests?: AgentRequest[]; suggestions?: AgentSuggestion[] }): Promise<void> {
  await updateAgentFile(folder, (data) => ({
    ...data,
    requests: [...data.requests, ...(parts.requests ?? [])],
    suggestions: [...data.suggestions, ...(parts.suggestions ?? [])],
  }));
}

export async function agentData(folder: string): Promise<AgentFile> {
  const read = await readAgentFile(folder);
  if (read.status !== "ok") throw new Error(`the agent file is ${read.status}`);
  return read.data;
}

export function breakAgentFile(folder: string): void {
  writeFileSync(join(folder, AGENT_FILE), "{ this is not json");
}

export async function select(folder: string, over: Partial<Selection> & { boardId: string }): Promise<void> {
  await writeSelection(folder, { artboardId: null, nodeId: null, name: null, updatedAt: "2026-12-01T10:00:00.000Z", ...over });
}

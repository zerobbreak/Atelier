import { RUN_STEPS, type RunProgress, type RunStep } from "../shared/progress.ts";

// Reads one line of claude's stream (`--output-format stream-json`) and says what Claude is doing, from the Atelier
// tools it calls. Everything in a line is model output: only a fixed step and short, well-formed ids come out.

const TOOL_PREFIX = "mcp__atelier__";
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,200}$/;

export type ProgressUpdate = Pick<RunProgress, "step" | "boardId" | "nodeId" | "title">;

const id = (v: unknown): string | undefined => (typeof v === "string" && SAFE_ID.test(v) ? v : undefined);

function fromCall(name: string, input: Record<string, unknown>): ProgressUpdate | null {
  switch (name) {
    case "get_brain":
      return { step: "brand" };
    case "list_boards":
      return { step: "boards" };
    case "get_selection":
      return { step: "selection" };
    case "get_board": {
      const update: ProgressUpdate = { step: "reading" };
      const boardId = id(input["boardId"]);
      const nodeId = id(input["nodeId"]);
      if (boardId !== undefined) update.boardId = boardId;
      if (nodeId !== undefined) update.nodeId = nodeId;
      return update;
    }
    case "suggest_change": {
      const update: ProgressUpdate = { step: "suggesting" };
      const boardId = id(input["boardId"]);
      const nodeId = id(input["nodeId"]);
      if (boardId !== undefined) update.boardId = boardId;
      if (nodeId !== undefined) update.nodeId = nodeId;
      if (typeof input["title"] === "string") update.title = input["title"].slice(0, 200);
      return update;
    }
    case "update_request":
      return input["status"] === "done" ? { step: "finishing" } : null;
    default:
      return null;
  }
}

/** The step the line moves Claude to, or null when it says nothing about that (most lines). Never throws. */
export function readProgressLine(line: string): ProgressUpdate | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const v = parsed as { type?: unknown; message?: { content?: unknown } };
  if (v.type !== "assistant" || !Array.isArray(v.message?.content)) return null;
  let found: ProgressUpdate | null = null;
  for (const block of v.message.content as unknown[]) {
    if (typeof block !== "object" || block === null) continue;
    const b = block as { type?: unknown; name?: unknown; input?: unknown };
    if (b.type !== "tool_use" || typeof b.name !== "string" || !b.name.startsWith(TOOL_PREFIX)) continue;
    const input = typeof b.input === "object" && b.input !== null ? (b.input as Record<string, unknown>) : {};
    const update = fromCall(b.name.slice(TOOL_PREFIX.length), input);
    if (update !== null) found = update; // the last call in a message is where Claude is now
  }
  return found;
}

export const sameProgress = (a: RunProgress | null, b: RunProgress | null): boolean =>
  a === b || (a !== null && b !== null && a.step === b.step && a.boardId === b.boardId && a.nodeId === b.nodeId && a.title === b.title && a.startedAt === b.startedAt);

export const isRunStep = (v: unknown): v is RunStep => typeof v === "string" && (RUN_STEPS as readonly string[]).includes(v);

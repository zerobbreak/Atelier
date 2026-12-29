import { StaleRevisionError, UserFacingError } from "@atelier/project-store";
import { BoardOpError } from "@atelier/schema";

/** Claude Code cuts a tool result over 25,000 tokens by default (and moves a very long one into a file), so stay well under it. */
export const MAX_RESULT_CHARS = 40_000;
export const MAX_ERROR_CHARS = 10_000;
export const MAX_WARNINGS = 50;

export type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: true;
};

export const ok = (...texts: string[]): ToolResult => ({ content: texts.map((text) => ({ type: "text", text })) });

export const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export const fail = (message: string): ToolResult => ({
  content: [{ type: "text", text: clip(message, MAX_ERROR_CHARS) }],
  isError: true,
});

/** One short line on stderr (stdout carries the protocol and nothing else). Never pass board content. */
export function log(line: string): void {
  process.stderr.write(`atelier-mcp: ${line}\n`);
}

/**
 * What can safely be logged about an error: its name and where it came from. The message is left out
 * because a parse error may quote the person's file.
 */
export function describeFault(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  const frames = (e.stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 5)
    .map((line) => line.trim());
  return [e.name, ...frames].join(" | ");
}

export const TOO_BIG_MESSAGE = `Even cut down, this result would be over ${MAX_RESULT_CHARS} characters, so it can't be returned. The project file has unusually long ids, names or texts. Ask the person to shorten them.`;

export const STALE_MESSAGE =
  "The project changed since you read it, so nothing was written. Call get_board again to get the current revision and board, then redo only what is still needed.";

export const UNEXPECTED_MESSAGE =
  "Something went wrong inside the Atelier server and nothing was changed. Try once more; if it happens again, tell the person.";

/** Turns anything a tool threw into a tool result. Only errors written for people pass their message through. */
export function toFailure(tool: string, e: unknown): ToolResult {
  if (e instanceof StaleRevisionError) return fail(STALE_MESSAGE); // the current revision is left out on purpose: read again, don't retry blind
  if (e instanceof UserFacingError || e instanceof BoardOpError) return fail(e.message);
  log(`${tool} failed: ${describeFault(e)}`);
  return fail(UNEXPECTED_MESSAGE);
}

/** Runs a tool body. Nothing escapes it, so a bug never reaches the agent as a raw stack or message. */
export async function guarded(tool: string, body: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await body();
  } catch (e) {
    return toFailure(tool, e);
  }
}

/** Compact JSON (never pretty-printed). */
export const compact = (value: unknown): string => JSON.stringify(value);

import { cleanAgentName, cleanText } from "@atelier/project-store";
import type { McpServer } from "@modelcontextprotocol/server";

// Who is calling: the name the MCP client gave itself in the handshake (its title, otherwise its name).
// It is never taken from a tool argument, so an agent can't sign its edits with someone else's name.

const CLIENT_INFO_KEY = "io.modelcontextprotocol/clientInfo";

/** The first of title and name that still has something visible after cleaning. A blank title must not hide the name. */
function pick(info: unknown): string | null {
  if (typeof info !== "object" || info === null) return null;
  for (const candidate of [(info as { title?: unknown }).title, (info as { name?: unknown }).name]) {
    if (typeof candidate === "string" && cleanText(candidate).trim() !== "") return candidate;
  }
  return null;
}

/**
 * Looked up on every call and never kept: one server can in principle be asked by clients that differ.
 * Newer clients send their identity with each request; older ones send it once, when they connect.
 */
export function clientNameOf(server: McpServer, ctx?: unknown): string {
  const envelope = (ctx as { mcpReq?: { envelope?: Record<string, unknown> } } | undefined)?.mcpReq?.envelope;
  let info: unknown = null;
  try {
    info = envelope?.[CLIENT_INFO_KEY] ?? server.server.getClientVersion();
  } catch {
    // No client yet: fall through to the generic name.
  }
  return cleanAgentName(pick(info));
}

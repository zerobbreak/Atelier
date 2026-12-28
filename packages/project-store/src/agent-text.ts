import { AGENT_NAME_MAX } from "./agent-types.ts";

// C0 and C1 controls, line and paragraph separators, bidirectional marks, overrides and isolates, zero-width characters.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
// The same, but a line break and a tab survive (for text that may have paragraphs).
const UNSAFE_KEEPING_LINES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;

/** At most `max` UTF-16 units, never ending in half of a surrogate pair, with an ellipsis when something was cut. */
export function clipText(s: string, max: number): string {
  if (s.length <= max) return s;
  let end = max - 1;
  const last = s.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${s.slice(0, Math.max(0, end))}…`;
}

/**
 * A name an MCP client reported for itself. Control and bidirectional characters are removed, runs of spaces
 * collapse, it is cut to 60 characters, and an empty result becomes "Agent". Never throws, whatever it is given.
 */
export function cleanAgentName(raw: unknown): string {
  const text = typeof raw === "string" ? raw.replace(UNSAFE, " ").replace(/\s+/g, " ").trim() : "";
  if (text === "") return "Agent";
  return Array.from(text).slice(0, AGENT_NAME_MAX).join("").trim() || "Agent";
}

/** Text from a file that is about to be shown: no control or bidirectional characters. Line breaks stay only if asked. */
export function cleanText(raw: unknown, options: { keepLines?: boolean } = {}): string {
  if (typeof raw !== "string") return "";
  return raw.replace(options.keepLines ? UNSAFE_KEEPING_LINES : UNSAFE, " ");
}

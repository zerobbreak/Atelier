/**
 * The only link shape Atelier stores: https://claude.ai/artifact/<id>. Matched on the raw string so URL
 * parser normalisation (default ports, backslashes, host case, userinfo) can never widen the rule.
 * Query and hash are ignored; the stored URL is rebuilt from the id.
 */
const LINK = /^https:\/\/claude\.ai\/artifact\/([A-Za-z0-9-]{8,64})(?:[?#].*)?$/;
const MAX_LINK_CHARS = 2048;

export function parseClaudeArtifactUrl(input: unknown): { claudeId: string; url: string } | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (raw.length === 0 || raw.length > MAX_LINK_CHARS) return null;
  const claudeId = LINK.exec(raw)?.[1];
  return claudeId ? { claudeId, url: `https://claude.ai/artifact/${claudeId}` } : null;
}

// C0/C1 controls, bidi overrides and isolates, line/paragraph separators. Same rule as apps/desktop shared/ipc.ts.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/** Trimmed 1-200 characters, or null for empty/missing. Returns undefined when the value is invalid. */
export function normalizeTitle(input: unknown): string | null | undefined {
  if (input === undefined || input === null) return null;
  if (typeof input !== "string") return undefined;
  const title = input.trim();
  if (title.length === 0) return null;
  if (title.length > 200 || CONTROL.test(title)) return undefined;
  return title;
}

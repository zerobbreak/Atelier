import type { StyleIssue } from "@atelier/schema";

// Plain-text helpers for showing values from an untrusted file.

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
export { clip };

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Any value from the file as plain text. Never throws (deep or cyclic data) and never returns something huge. */
export function plain(value: unknown, max = 300): string {
  if (typeof value === "string") return clip(value, max);
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) return String(value);
  try {
    return clip(JSON.stringify(value) ?? String(value), max);
  } catch {
    return "(too complex to show)";
  }
}

/** A colour is only drawn as a swatch when it is one plain colour value. */
const COLOUR = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%/-]+\))$/i;
export const isColour = (value: unknown): value is string => typeof value === "string" && COLOUR.test(value.trim());

/** A style issue in plain words. */
export function describeIssue(issue: StyleIssue): string {
  const property = plain(issue.property, 60);
  const value = plain(issue.value, 80);
  switch (issue.reason) {
    case "unknown-property":
      return `"${property}" isn't a style Atelier draws, so it was left out.`;
    case "unknown-token":
      return `"${value}" (for ${property}) names a token this project doesn't have, so it was left out.`;
    case "unsafe-value":
      return `The value for ${property} isn't allowed, because it could load something or break out of the style, so it was left out.`;
    default:
      return `${property} was left out.`;
  }
}

import type { Project } from "@atelier/schema";

/** Every token entry across all four groups. */
export function countTokens(tokens: Project["brain"]["tokens"]): number {
  return (
    Object.keys(tokens.color).length +
    Object.keys(tokens.space).length +
    Object.keys(tokens.radius).length +
    Object.keys(tokens.type).length
  );
}

/** Localised short date, or null when the value is not a valid date. */
export function formatDate(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function boardsLabel(count: number): string {
  return `${count} ${count === 1 ? "board" : "boards"}`;
}

import { resolveToken } from "@atelier/schema";
import type { Theme, Tokens } from "@atelier/schema";
import { isColour, isRecord } from "../canvas/plain.ts";
import { slashForm, typeSummary } from "../canvas/inspect.ts";

/** One token a picker offers: what is saved (`color.accent`), what is shown (`color/accent`), and what it is worth. */
export type TokenOption = {
  /** The token reference that is saved. */
  ref: string;
  /** The same in slash form, as the design shows it. */
  label: string;
  /** A colour that is safe to draw as a swatch. */
  swatch: string | null;
  /** What the token resolves to: "#3E6FB0", "16", "Inter 600 14/20". */
  detail: string;
};

export type TokenGroup = "color" | "space" | "radius" | "type";

/** The tokens of one group, in the order the file has them. The file is untrusted: only own keys with usable values count. */
export function tokenOptions(tokens: Tokens, group: TokenGroup, theme: Theme): TokenOption[] {
  const table = isRecord(tokens) && Object.hasOwn(tokens, group) ? tokens[group] : null;
  if (!isRecord(table)) return [];
  const options: TokenOption[] = [];
  for (const name of Object.keys(table).slice(0, 500)) {
    if (!/^[\w-]+$/.test(name)) continue;
    const ref = `${group}.${name}`;
    if (group === "type") {
      const summary = typeSummary(name, tokens);
      if (summary !== null) options.push({ ref, label: slashForm(ref), swatch: null, detail: summary });
      continue;
    }
    const value = resolveToken(ref, tokens, theme);
    if (value === null) continue;
    options.push({
      ref,
      label: slashForm(ref),
      swatch: group === "color" && typeof value === "string" && isColour(value) ? value : null,
      detail: String(value),
    });
  }
  return options;
}

/** The options that match what was typed (in either name form), at most `max`. */
export function filterOptions(options: TokenOption[], typed: string, max = 50): TokenOption[] {
  const q = typed.trim().toLowerCase().replace(/\./g, "/");
  const found = q === "" ? options : options.filter((o) => o.label.toLowerCase().includes(q) || o.detail.toLowerCase().includes(q));
  return found.slice(0, max);
}

import { artboardsOf } from "@atelier/schema";
import type { Project, Theme, Tokens } from "@atelier/schema";
import { isColour } from "../canvas/plain.ts";
import { typeSummary } from "../canvas/inspect.ts";
import { labelFor, selectionFor } from "../canvas/selection.ts";
import type { Selection } from "../canvas/selection.ts";

// What the Assets panel lists, from the project and nothing else: the components that have an artboard on a board
// of kind "components", the component names the brain maps to code that have none, and the brain's tokens.

export type ComponentAsset = {
  key: string;
  name: string;
  /** Where to jump; null for a component that is only in the brain ("code only"). */
  boardId: string | null;
  selection: Selection | null;
  boardName: string;
};

export type TokenAsset = { key: string; name: string; value: string; swatch: string | null };
export type TokenGroup = { id: "color" | "space" | "radius" | "type"; title: string; tokens: TokenAsset[] };

const GROUPS: { id: TokenGroup["id"]; title: string }[] = [
  { id: "color", title: "Colour" },
  { id: "space", title: "Space" },
  { id: "radius", title: "Radius" },
  { id: "type", title: "Type" },
];

const MAX_ITEMS = 500;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const norm = (s: string) => s.trim().toLowerCase();

/** The project's components: artboards of components boards first, then brain names with no artboard, marked code only. */
export function componentAssets(project: Project): ComponentAsset[] {
  const out: ComponentAsset[] = [];
  const designed = new Set<string>();
  for (const board of project.boards) {
    if (board.kind !== "components") continue;
    const artboards = artboardsOf(board);
    // A components board with nothing on it has no components.
    artboards.forEach((artboard, index) => {
      if (out.length >= MAX_ITEMS || typeof artboard !== "object" || artboard === null) return;
      const name = labelFor(artboard);
      designed.add(norm(name));
      if (typeof artboard.id === "string") designed.add(norm(artboard.id));
      out.push({
        key: `${board.id}:${index}`,
        name,
        boardId: board.id,
        selection: selectionFor(artboards, index, artboard),
        boardName: board.name.trim() === "" ? "Untitled board" : board.name,
      });
    });
  }
  const map: unknown = project.brain.componentMap;
  if (Array.isArray(map)) {
    map.forEach((entry: unknown, index) => {
      if (out.length >= MAX_ITEMS || !isRecord(entry) || typeof entry["designComponent"] !== "string") return;
      const name = entry["designComponent"].trim();
      if (name === "" || designed.has(norm(name))) return;
      designed.add(norm(name));
      out.push({ key: `code:${index}`, name, boardId: null, selection: null, boardName: "" });
    });
  }
  return out;
}

function own(group: unknown, name: string): unknown {
  return isRecord(group) && Object.hasOwn(group, name) ? group[name] : undefined;
}

/** The brain's tokens by group, with a swatch only for a colour that is one plain value. Empty groups are left out. */
export function tokenAssets(tokens: Tokens, theme: Theme): TokenGroup[] {
  const result: TokenGroup[] = [];
  for (const { id, title } of GROUPS) {
    const group: unknown = isRecord(tokens) && Object.hasOwn(tokens, id) ? (tokens as Record<string, unknown>)[id] : undefined;
    if (!isRecord(group)) continue;
    const list: TokenAsset[] = [];
    for (const name of Object.keys(group).slice(0, MAX_ITEMS)) {
      const entry = group[name];
      let value: string | null = null;
      let swatch: string | null = null;
      if (id === "color") {
        const c = own(entry, theme === "dark" ? "dark" : "light");
        if (typeof c === "string") {
          value = /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim().toUpperCase() : c.slice(0, 40);
          swatch = isColour(c) ? c : null;
        }
      } else if (id === "type") {
        value = typeSummary(name, tokens);
      } else if (typeof entry === "number" && Number.isFinite(entry)) {
        value = String(entry);
      }
      list.push({ key: `${id}.${name}`, name: `${id}/${name}`, value: value ?? "not a usable value", swatch });
    }
    if (list.length > 0) result.push({ id, title, tokens: list });
  }
  return result;
}

/** Keeps what holds the text (any case), in the same order. */
export const filterByName = <T extends { name: string }>(items: readonly T[], query: string): T[] => {
  const q = query.trim().toLowerCase();
  return q === "" ? [...items] : items.filter((item) => item.name.toLowerCase().includes(q));
};

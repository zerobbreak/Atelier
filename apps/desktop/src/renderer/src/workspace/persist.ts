import { clampRatio } from "./state.ts";
import type { LayoutMode, RememberedState } from "./state.ts";

/**
 * What the workspace remembers about a project, in this computer's localStorage (never in atelier.json: it is
 * personal, not design). Whatever is stored is untrusted: it is checked by hand and anything odd is ignored.
 */

/** `auto`: still the automatic fit when it was saved. Saved without the flag means the person set it. */
export type Viewport = { x: number; y: number; zoom: number; auto?: boolean };
export type Saved = RememberedState & {
  /** Each board's pan and zoom, by board id. */
  viewports: Record<string, Viewport>;
};

const VERSION = 1;
const MAX_BOARDS = 500;
const MAX_ID_LENGTH = 300;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
const MAX_OFFSET = 10_000_000;

export const storageKey = (projectId: string): string => `atelier.workspace.${projectId.slice(0, MAX_ID_LENGTH)}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && v !== "" && v.length <= MAX_ID_LENGTH;
const isBool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);

export function isViewport(v: unknown): v is Viewport {
  if (!isRecord(v)) return false;
  const { x, y, zoom } = v;
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    typeof zoom === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(zoom) &&
    Math.abs(x) <= MAX_OFFSET &&
    Math.abs(y) <= MAX_OFFSET &&
    zoom >= MIN_ZOOM &&
    zoom <= MAX_ZOOM
  );
}

/** The checked form of what was stored, or null when it isn't ours or is unusable. */
export function parseSaved(raw: unknown): Saved | null {
  if (!isRecord(raw) || raw["version"] !== VERSION) return null;
  const tabsRaw = raw["tabs"];
  if (!Array.isArray(tabsRaw) || tabsRaw.length > MAX_BOARDS) return null;
  const tabs = [...new Set(tabsRaw.filter(isId))];
  const panesRaw = raw["panes"];
  if (!Array.isArray(panesRaw) || !isId(panesRaw[0])) return null;
  const second = isId(panesRaw[1]) ? panesRaw[1] : null;
  const layout: LayoutMode = raw["layout"] === "split" ? "split" : "single";
  const ratioRaw = raw["ratio"];
  // No prototype, so an id like "__proto__" from storage is just a key.
  const viewports = Object.create(null) as Record<string, Viewport>;
  const vpRaw = raw["viewports"];
  if (isRecord(vpRaw)) {
    let count = 0;
    for (const [id, value] of Object.entries(vpRaw)) {
      if (count >= MAX_BOARDS) break;
      if (isId(id) && isViewport(value)) {
        viewports[id] = { x: value.x, y: value.y, zoom: value.zoom, ...((value as { auto?: unknown }).auto === true ? { auto: true } : {}) };
        count++;
      }
    }
  }
  return {
    tabs,
    layout,
    panes: [panesRaw[0], second],
    ratio: typeof ratioRaw === "number" ? clampRatio(ratioRaw) : 0.5,
    layersCollapsed: isBool(raw["layersCollapsed"], false),
    inspectorCollapsed: isBool(raw["inspectorCollapsed"], false),
    requestsOpen: isBool(raw["requestsOpen"], false),
    hintDismissed: isBool(raw["hintDismissed"], false),
    viewports,
  };
}

/** localStorage may be missing, full or blocked; every call here swallows that. */
function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadSaved(projectId: string): Saved | null {
  try {
    const text = storage()?.getItem(storageKey(projectId));
    if (text === null || text === undefined) return null;
    return parseSaved(JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

export function writeSaved(projectId: string, saved: Saved): void {
  try {
    storage()?.setItem(storageKey(projectId), JSON.stringify({ version: VERSION, ...saved }));
  } catch {
    // Nothing to do: the workspace just won't be remembered.
  }
}

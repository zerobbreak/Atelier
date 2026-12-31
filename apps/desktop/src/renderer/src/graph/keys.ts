import { keyIdFor } from "../workspace/keymap.ts";
import type { KeyEventLike } from "../workspace/keymap.ts";
import { ownsKeyboard } from "../workspace/useWorkspaceKeys.ts";

/** The graph's own shortcuts, shown wherever they are named. Written with Ctrl, never with Mac symbols. */
export const GRAPH_KEYS = {
  link: { label: "Link this board to another", keys: "L" },
  list: { label: "List view", keys: "Ctrl+Shift+L" },
  undo: { label: "Undo", keys: "Ctrl+Z" },
  redo: { label: "Redo", keys: "Ctrl+Shift+Z" },
  search: { label: "Search or jump to", keys: "Ctrl+K" },
} as const;

export type GraphKey = "link" | "list" | "undo" | "redo" | "search" | "fit" | "zoom-in" | "zoom-out" | "zoom-100" | "escape";

/** What a keydown means on the graph, or null. Pure. The workspace's own table is reused for the keys both screens share. */
export function graphKeyFor(event: KeyEventLike): GraphKey | null {
  if (event.metaKey) return null;
  const key = event.key;
  if (event.ctrlKey && !event.altKey && event.shiftKey && (key === "l" || key === "L")) return "list";
  if (!event.ctrlKey && !event.altKey && !event.shiftKey && (key === "l" || key === "L")) return "link";
  const id = keyIdFor(event);
  switch (id) {
    case "undo":
    case "redo":
    case "search":
    case "fit":
    case "zoom-in":
    case "zoom-out":
    case "zoom-100":
    case "escape":
      return id;
    default:
      return null;
  }
}

/**
 * True when something else has the keyboard: typing in a field, a menu, or a dialog that is open. The graph's keys then
 * stay out of the way. A dialog counts even when focus has fallen back to the page.
 */
export function keysAreBusy(target: EventTarget | null, doc: Document = document): boolean {
  return ownsKeyboard(target) || doc.querySelector("dialog[open]") !== null;
}

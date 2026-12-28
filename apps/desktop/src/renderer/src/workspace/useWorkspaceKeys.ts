import { useEffect, useRef } from "react";
import { keyIdFor } from "./keymap.ts";
import type { ToolId } from "./state.ts";

/** What the keys can do. Built fresh each render; the listener always calls the latest. */
export type KeyActions = {
  tool: (tool: ToolId) => void;
  toggleLayers: () => void;
  toggleInspector: () => void;
  focusPane: (pane: 0 | 1) => void;
  search: () => void;
  fit: () => void;
  zoom100: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  /** Escape: select the parent or clear; else show both panels. Returns false when there was nothing to do. */
  escape: () => boolean;
  /** Space held (or let go): the hand works while it is down. */
  space: (held: boolean) => void;
};

/**
 * Where typing, a dialog or a menu has the keyboard: the workspace's keys then stay out of the way. Any
 * element inside a field, a dialog or one of our popups counts.
 */
const OWN_THE_KEYBOARD =
  "input, textarea, select, [contenteditable]:not([contenteditable='false']), dialog, [role='dialog'], [role='menu'], [role='listbox'], [role='combobox'], [data-popup]";

export function ownsKeyboard(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OWN_THE_KEYBOARD) !== null;
}

/** Space pans only when nothing that takes Space (a button, a link) has focus. */
function spaceIsFree(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target === document.body || target === document.documentElement) return true;
  return target.closest(".atelier-canvas") !== null;
}

/** One keyboard handler for the whole workspace, not one per pane. */
export function useWorkspaceKeys(actions: KeyActions) {
  const latest = useRef(actions);
  latest.current = actions;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (ownsKeyboard(event.target)) {
        // Typing, a dialog or a menu has the keyboard, but the page must still never zoom.
        const id = keyIdFor(event);
        if (id === "zoom-in" || id === "zoom-out" || id === "zoom-100") event.preventDefault();
        return;
      }
      const a = latest.current;
      if (event.key === " " && !event.ctrlKey && !event.altKey && !event.metaKey && spaceIsFree(event.target)) {
        if (!event.repeat) a.space(true);
        event.preventDefault(); // the page must not scroll
        return;
      }
      const id = keyIdFor(event);
      if (id === null) return;
      switch (id) {
        case "tool-move":
          a.tool("move");
          break;
        case "tool-hand":
          a.tool("hand");
          break;
        case "layers-panel":
          a.toggleLayers();
          break;
        case "inspector-panel":
          a.toggleInspector();
          break;
        case "focus-pane-1":
          a.focusPane(0);
          break;
        case "focus-pane-2":
          a.focusPane(1);
          break;
        case "search":
          a.search();
          break;
        case "fit":
          a.fit();
          break;
        case "zoom-100":
          a.zoom100();
          break;
        case "zoom-in":
          a.zoomIn();
          break;
        case "zoom-out":
          a.zoomOut();
          break;
        case "escape":
          if (!a.escape()) return;
          break;
        default:
          return; // a key in the table with nothing behind it yet
      }
      event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " ") latest.current.space(false);
    };
    const onBlur = () => latest.current.space(false);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}

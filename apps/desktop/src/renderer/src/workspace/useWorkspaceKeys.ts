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
  /** Editing keys. Each says whether it did something: a key with nothing to act on is left alone (no preventDefault). */
  undo: () => boolean;
  redo: () => boolean;
  deleteSelection: () => boolean;
  duplicate: () => boolean;
  /** F2: the inspector's name field. */
  rename: () => boolean;
  /** Enter on a selected text part: edit it in place on the canvas. */
  editText: () => boolean;
  /** An arrow key on a selected artboard, in px (10 with Shift). */
  nudge: (dx: number, dy: number) => boolean;
  /** Shift+A: the prompt bar takes the keyboard. */
  askAgent: () => boolean;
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

/**
 * Enter, Delete, Backspace and the arrow keys belong to whatever has focus (a button, a tab, a menu), so the
 * workspace takes them only when focus is on the page itself, the canvas or the layers tree.
 */
export function keyIsFreeFor(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target === document.body || target === document.documentElement) return true;
  return target.closest(".atelier-canvas, [role='tree']") !== null;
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
        case "tool-frame":
          a.tool("frame");
          break;
        case "tool-shape":
          a.tool("shape");
          break;
        case "tool-text":
          a.tool("text");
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
        case "ask-agent":
          if (!a.askAgent()) return;
          break;
        case "undo":
          if (!a.undo()) return;
          break;
        case "redo":
          if (!a.redo()) return;
          break;
        case "duplicate":
          if (!a.duplicate()) return;
          break;
        case "rename":
          if (!a.rename()) return;
          break;
        case "delete":
          if (!keyIsFreeFor(event.target) || !a.deleteSelection()) return;
          break;
        case "edit-text":
          if (!keyIsFreeFor(event.target) || !a.editText()) return;
          break;
        case "nudge": {
          if (!keyIsFreeFor(event.target)) return;
          const step = event.shiftKey ? 10 : 1;
          const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
          const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
          if (!a.nudge(dx, dy)) return;
          break;
        }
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

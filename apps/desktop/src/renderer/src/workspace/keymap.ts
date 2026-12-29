/**
 * Every shortcut of the workspace in one table. The key handler reads it, and every tooltip and label takes
 * its text from it, so the two can't drift apart. Shortcuts are written with Ctrl, never with Mac symbols.
 */
export type KeyId =
  | "tool-move"
  | "tool-frame"
  | "tool-shape"
  | "tool-text"
  | "tool-pen"
  | "tool-image"
  | "tool-comment"
  | "tool-hand"
  | "ask-agent"
  | "layers-panel"
  | "inspector-panel"
  | "focus-pane-1"
  | "focus-pane-2"
  | "search"
  | "fit"
  | "zoom-100"
  | "zoom-in"
  | "zoom-out"
  | "undo"
  | "redo"
  | "delete"
  | "duplicate"
  | "rename"
  | "edit-text"
  | "nudge"
  | "all-boards-open"
  | "all-boards-beside"
  | "escape";

export type KeyEntry = { id: KeyId; label: string; keys: string };

export const KEY_MAP: Record<KeyId, KeyEntry> = {
  "tool-move": { id: "tool-move", label: "Move", keys: "V" },
  "tool-frame": { id: "tool-frame", label: "Frame", keys: "F" },
  "tool-shape": { id: "tool-shape", label: "Shape", keys: "R" },
  "tool-text": { id: "tool-text", label: "Text", keys: "T" },
  "tool-pen": { id: "tool-pen", label: "Pen", keys: "P" },
  "tool-image": { id: "tool-image", label: "Image", keys: "I" },
  "tool-comment": { id: "tool-comment", label: "Comment", keys: "C" },
  "tool-hand": { id: "tool-hand", label: "Hand", keys: "H" },
  "ask-agent": { id: "ask-agent", label: "Ask an agent", keys: "Shift+A" },
  "layers-panel": { id: "layers-panel", label: "Layers panel", keys: "Ctrl+\\" },
  "inspector-panel": { id: "inspector-panel", label: "Inspector", keys: "Ctrl+Shift+\\" },
  "focus-pane-1": { id: "focus-pane-1", label: "First pane", keys: "Ctrl+1" },
  "focus-pane-2": { id: "focus-pane-2", label: "Second pane", keys: "Ctrl+2" },
  search: { id: "search", label: "Search or jump to", keys: "Ctrl+K" },
  fit: { id: "fit", label: "Fit", keys: "Shift+1" },
  "zoom-100": { id: "zoom-100", label: "Zoom to 100%", keys: "Ctrl+0" },
  "zoom-in": { id: "zoom-in", label: "Zoom in", keys: "Ctrl+=" },
  "zoom-out": { id: "zoom-out", label: "Zoom out", keys: "Ctrl+-" },
  undo: { id: "undo", label: "Undo", keys: "Ctrl+Z" },
  redo: { id: "redo", label: "Redo", keys: "Ctrl+Shift+Z" },
  delete: { id: "delete", label: "Delete", keys: "Delete" },
  duplicate: { id: "duplicate", label: "Duplicate", keys: "Ctrl+D" },
  rename: { id: "rename", label: "Rename", keys: "F2" },
  "edit-text": { id: "edit-text", label: "Edit text", keys: "Enter" },
  nudge: { id: "nudge", label: "Move the artboard", keys: "Arrow keys" },
  "all-boards-open": { id: "all-boards-open", label: "Open", keys: "Enter" },
  "all-boards-beside": { id: "all-boards-beside", label: "Beside", keys: "Alt+Enter" },
  escape: { id: "escape", label: "Back out", keys: "Esc" },
};

/** "Move (V)": the text for a tooltip or an accessible name. */
export const withKeys = (id: KeyId): string => `${KEY_MAP[id].label} (${KEY_MAP[id].keys})`;

/** What a keydown means to the workspace, or null. Pure, so the table above is the only place a key is chosen. */
export type KeyEventLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

export function keyIdFor(event: KeyEventLike): KeyId | null {
  if (event.metaKey) return null;
  const { key, code, shiftKey, altKey } = event;
  if (event.ctrlKey) {
    if (altKey) return null;
    // Before the shift check below: Ctrl+Shift+Z is redo.
    if (key === "z" || key === "Z") return shiftKey ? "redo" : "undo";
    if (key === "y" || key === "Y") return shiftKey ? null : "redo";
    if (key === "d" || key === "D") return shiftKey ? null : "duplicate";
    if (key === "\\" || code === "Backslash" || key === "|") return shiftKey ? "inspector-panel" : "layers-panel";
    // The zoom keys count with Shift too: Ctrl+Shift+= is how "+" is typed on many keyboards.
    if (key === "=" || key === "+") return "zoom-in";
    if (key === "-" || key === "_") return "zoom-out";
    if (shiftKey) return null;
    switch (key) {
      case "1":
        return "focus-pane-1";
      case "2":
        return "focus-pane-2";
      case "0":
        return "zoom-100";
      case "k":
      case "K":
        return "search";
      default:
        return null;
    }
  }
  if (altKey) return null;
  if (key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight") return "nudge";
  if (shiftKey) {
    if (code === "Digit1" || key === "!") return "fit";
    if (key === "A") return "ask-agent";
    return null;
  }
  switch (key) {
    case "Delete":
    case "Backspace":
      return "delete";
    case "Enter":
      return "edit-text";
    case "F2":
      return "rename";
    case "v":
    case "V":
      return "tool-move";
    case "h":
    case "H":
      return "tool-hand";
    case "f":
    case "F":
      return "tool-frame";
    case "r":
    case "R":
      return "tool-shape";
    case "t":
    case "T":
      return "tool-text";
    case "Escape":
      return "escape";
    default:
      return null;
  }
}

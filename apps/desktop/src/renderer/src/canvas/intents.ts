// What a gesture on the canvas asks for, as plain data. The canvas works out WHAT the person did (which part, where,
// how big); the workspace turns it into board operations from the board as it is when the save's turn comes
// (`workspace/gestureOps.ts`). Keeping the two apart means the geometry and the operations can each be tested alone.

/** Where an artboard is drawn on the canvas right now, by artboard position. Used to pin artboards that have no saved place. */
export type Placement = { x: number; y: number };

export type InsertKind = "frame" | "shape" | "text" | "component";

export type Intent =
  /** Move a part into a frame. `index` is the place it was shown at, counting the part itself if it is already there. */
  | { kind: "move"; nodeId: string; parentId: string; index: number }
  /** Put an artboard somewhere else on the canvas. */
  | { kind: "move-artboard"; nodeId: string; x: number; y: number; placements: Placement[] }
  /** Set the size (and, for an artboard resized from a top or left handle, the place). Sides left out stay as they are. */
  | { kind: "resize"; nodeId: string; w?: number; h?: number; x?: number; y?: number; placements: Placement[] }
  /** Add a part inside a frame. `id` was made when the gesture began, so the new part can be selected. */
  | { kind: "insert"; what: InsertKind; id: string; parentId: string; index: number; w?: number; h?: number; component?: string }
  /** A new artboard on the empty canvas (the first frame of an empty board has no place of its own). */
  | { kind: "new-artboard"; id: string; x: number; y: number; w?: number; h?: number; placements: Placement[] }
  /** New words for a text part. */
  | { kind: "text"; nodeId: string; text: string };

/** What the canvas can do with an intent: save it, say whether it was saved. */
export type IntentHandler = (intent: Intent) => Promise<boolean>;

/** What a drag from the Assets panel (or a click on its Insert button) adds. */
export type DropSpec = { what: "component"; component: string };

/** A pointer position in client px, with the element under it (the canvas never looks anything up by selector). */
export type PointerSpot = { x: number; y: number; target: EventTarget | null };

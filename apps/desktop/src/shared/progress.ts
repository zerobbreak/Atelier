// What the window may be told about a run that Atelier started: a step from a short fixed list, and the board and
// part it is on. Never anything the model wrote beyond a suggestion's title, and that is cleaned and clipped in main.

export const RUN_STEPS = ["waiting", "starting", "brand", "boards", "reading", "selection", "suggesting", "finishing"] as const;
export type RunStep = (typeof RUN_STEPS)[number];

export type RunProgress = {
  step: RunStep;
  /** When Claude was started (ISO), or null while the request still waits behind another. */
  startedAt: string | null;
  /** The board and part Claude is looking at or writing about. Ids from the model: check them before using them. */
  boardId?: string;
  nodeId?: string;
  /** The title of the suggestion being written. */
  title?: string;
};

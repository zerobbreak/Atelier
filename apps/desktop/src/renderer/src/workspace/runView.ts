import { findNode, type Project } from "@atelier/schema";
import type { RunProgress } from "../../../shared/progress.ts";
import { labelFor } from "../canvas/selection.ts";

// What a run that Atelier started says about itself, in words, and where on the project it is. Pure. The ids in
// `progress` come from the model: they only count when the project has that board and part.

export type RunPlace = { boardId: string; boardName: string; nodeId: string | null; partName: string | null };

/** The board and part Claude is on, or null when it names none or one the project doesn't have. */
export function placeOf(progress: RunProgress | undefined, project: Project): RunPlace | null {
  if (progress?.boardId === undefined) return null;
  const board = project.boards.find((b) => b.id === progress.boardId);
  if (board === undefined) return null;
  if (progress.nodeId === undefined) return { boardId: board.id, boardName: board.name, nodeId: null, partName: null };
  const found = findNode(board.root, progress.nodeId);
  if (found === null) return null;
  return { boardId: board.id, boardName: board.name, nodeId: progress.nodeId, partName: labelFor(found.node) };
}

/** One short line: what Claude is doing now. */
export function describeStep(progress: RunProgress, project: Project): string {
  const place = placeOf(progress, project);
  switch (progress.step) {
    case "waiting":
      return "Waiting for its turn";
    case "starting":
      return "Starting Claude";
    case "brand":
      return "Reading the brand and rules";
    case "boards":
      return "Looking at the project's boards";
    case "selection":
      return "Checking what you selected";
    case "reading":
      return place?.partName != null ? `Reading ${place.partName}` : place !== null ? `Reading the ${place.boardName} board` : "Reading the board";
    case "suggesting":
      if (progress.title !== undefined && progress.title !== "") return `Writing a suggestion: ${progress.title}`;
      return place?.partName != null ? `Writing a suggestion for ${place.partName}` : "Writing a suggestion";
    case "finishing":
      return "Wrapping up";
  }
}

/** "12 s", "1 min 5 s". Empty before the run has started. */
export function elapsed(startedAt: string | null, now: number): string {
  if (startedAt === null) return "";
  const from = Date.parse(startedAt);
  if (!Number.isFinite(from)) return "";
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

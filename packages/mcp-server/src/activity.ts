import { cleanText, clipText, logActivity } from "@atelier/project-store";
import { describeSteps, touchedNodeIds, type Board, type EditStep } from "@atelier/schema";

/** Said after a save that worked when the note in Recent edits couldn't be written. One line, after the JSON. */
export const LOG_FAILED_LINE = "The change was saved, but it couldn't be added to Recent edits in Atelier (the agent notes file can't be used right now).";

const MAX_LOGGED_IDS = 200;
const MAX_ID_LENGTH = 1000;

/**
 * Adds an agent's saved change to Recent edits, with Revert when it has steps. Call it only after the save worked.
 * Returns false when the line couldn't be written. It never throws: the edit is already on disk.
 */
export async function logAgentEdit(
  folder: string,
  by: string,
  entry: { boardId: string; steps: EditStep[] | null; board: Board | null; summary?: string },
): Promise<boolean> {
  try {
    if (entry.steps !== null && entry.steps.length === 0) return true; // nothing changed, so nothing to show
    const summary =
      entry.summary ??
      (entry.board && entry.steps ? describeSteps(entry.steps, entry.board) : "Changed a board");
    const nodeIds = entry.steps === null ? [] : touchedNodeIds(entry.steps).filter((id) => id.length <= MAX_ID_LENGTH).slice(0, MAX_LOGGED_IDS);
    return await logActivity(folder, {
      by: { kind: "agent", name: by },
      boardId: entry.boardId,
      nodeIds,
      summary: clipText(cleanText(summary), 120),
      steps: entry.steps,
      via: "patch",
    });
  } catch {
    return false;
  }
}

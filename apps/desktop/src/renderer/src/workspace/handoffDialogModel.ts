import { handoffImages } from "@atelier/schema";
import type { ComponentIndex, HandoffRow, Project } from "@atelier/schema";
import { HANDOFF_TASK_MAX } from "../../../shared/handoff-ipc.ts";

// The rules of the Hand off window that aren't drawing: which screens, the task it starts with and what the package will hold.
// Pure, so they are tested without a screen.

/** The most screens one handoff may hold (main refuses more). */
export const MAX_SCREENS = 500;

export type Scope = "one" | "all";

/** The rows a scope stands for: the chosen screen, or every screen that has something on it. */
export function rowsFor(scope: Scope, all: readonly HandoffRow[], chosenKey: string): HandoffRow[] {
  if (scope === "one") return all.filter((r) => r.key === chosenKey);
  return all.filter((r) => r.hasContent).slice(0, MAX_SCREENS);
}

/** What the person is asked to start from. They can change every word. */
export function defaultTask(rows: readonly HandoffRow[]): string {
  const first = rows[0];
  if (first === undefined) return "Build the screens as working interface code in this project.";
  if (rows.length === 1) return `Build the "${first.name}" screen as working interface code in this project, matching the pictures and the details exactly.`;
  return `Build these ${rows.length} screens as working interface code in this project, matching the pictures and the details exactly.`;
}

export const clampTask = (text: string): string => (text.length > HANDOFF_TASK_MAX ? text.slice(0, HANDOFF_TASK_MAX) : text);

export type Contents = { screens: number; components: number; skipped: number };

/** How many pictures a package of these rows will hold: the same plan main draws from. */
export function contentsOf(project: Project, rows: readonly HandoffRow[], index: ComponentIndex): Contents {
  const plan = handoffImages(project, rows, index);
  return { screens: plan.screens.length, components: plan.components.length, skipped: plan.skipped.length };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "3 screens and 2 components" for the picture counts. */
export function picturesLine(c: Pick<Contents, "screens" | "components">): string {
  return `${plural(c.screens, "screen picture", "screen pictures")} and ${plural(c.components, "component picture", "component pictures")}`;
}

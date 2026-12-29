import { artboardsOf, arrowWords, findNode } from "@atelier/schema";
import type { Board, BoardFlowReport, FlowArrow, FlowReport, FlowStep, Project, ScreenRef } from "@atelier/schema";
import { isEmptyRoot, labelFor } from "../canvas/selection.ts";
import type { Located } from "../canvas/selection.ts";

// What the workspace reads from a flow report to show a step, an arrow or the board's flows. The rule for what a flow
// and a step are lives in @atelier/schema (flow-check.ts); nothing here decides it again.

/** The board is drawn as steps and arrows: it has arrows or screens saved, nothing on it yet, or the person turned the view on. */
export function flowViewOn(board: Board, turnedOn: ReadonlySet<string>): boolean {
  if (board.kind !== "flow") return false;
  return board.flow !== undefined || isEmptyRoot(board.root) || turnedOn.has(board.id);
}

export type PickedStep = { flow: FlowReport; flowIndex: number; step: FlowStep; number: number; of: number };

/** The step a selection is, or is inside (a part of a step is the step), in the flow report. Null for a flow itself or nothing. */
export function stepOf(report: BoardFlowReport, located: Located | null): PickedStep | null {
  if (located === null || located.ancestors.length === 0) return null;
  const flowIndex = report.flows.findIndex((f) => f.artboardIndex === located.artboardIndex);
  const flow = report.flows[flowIndex];
  if (flow === undefined) return null;
  // The step is the part of the flow's artboard that holds the selection: the selection itself, or its first ancestor under the artboard.
  const top = located.ancestors.length === 1 ? located.node : located.ancestors[1]!;
  const steps = flow.steps;
  const at = steps.findIndex((s) => s.node === top);
  const found = at !== -1 ? at : steps.findIndex((s) => !s.duplicate && s.id === top.id);
  const step = steps[found];
  if (step === undefined) return null;
  return { flow, flowIndex, step, number: steps.slice(0, found + 1).filter((s) => !s.duplicate).length, of: steps.filter((s) => !s.duplicate).length };
}

/** A step's name for people, by id, in one flow. */
export function stepNames(flow: FlowReport): Map<string, string> {
  const names = new Map<string, string>();
  for (const s of flow.steps) if (!s.duplicate && !names.has(s.id)) names.set(s.id, s.name);
  return names;
}

export const arrowsInto = (flow: FlowReport, stepId: string): FlowArrow[] => flow.arrows.filter((a) => a.to === stepId);
export const arrowsOutOf = (flow: FlowReport, stepId: string): FlowArrow[] => flow.arrows.filter((a) => a.from === stepId);

/** An arrow found by id in the report, with where it is. A file may repeat an id: `index` (its place in the list) says which. */
export function findArrow(report: BoardFlowReport, id: string, index: number | null = null): { flow: FlowReport; flowIndex: number; arrow: FlowArrow } | null {
  let first: { flow: FlowReport; flowIndex: number; arrow: FlowArrow } | null = null;
  for (let flowIndex = 0; flowIndex < report.flows.length; flowIndex++) {
    const flow = report.flows[flowIndex]!;
    for (const arrow of flow.arrows) {
      if (arrow.id !== id) continue;
      if (index === null || arrow.index === index) return { flow, flowIndex, arrow };
      first ??= { flow, flowIndex, arrow };
    }
  }
  return first;
}

/** The step a node is, or is inside (a node not in any step is not): used to bring a part of a step to the step. */
export function stepHolding(report: BoardFlowReport, nodeId: string): FlowStep | null {
  for (const flow of report.flows) {
    for (const step of flow.steps) {
      if (step.duplicate) continue;
      if (step.id === nodeId || findNode(step.node, nodeId) !== null) return step;
    }
  }
  return null;
}

/** "Arrow from Pay to Refused, labelled Refused": what a person using a screen reader hears. */
export function nameOfArrow(flow: FlowReport, arrow: FlowArrow): string {
  const names = stepNames(flow);
  return arrowWords(arrow, names.get(arrow.from) ?? arrow.from, names.get(arrow.to) ?? arrow.to);
}

/** "Pay to Card refused": an arrow's two ends, for a request's words. Long names are cut, so the words stay a sentence. */
export function arrowEnds({ flow, arrow }: { flow: FlowReport; arrow: FlowArrow }): string {
  const names = stepNames(flow);
  const short = (id: string) => {
    const chars = [...(names.get(id) ?? id)];
    return chars.length <= 20 ? chars.join("") : `${chars.slice(0, 19).join("")}…`;
  };
  return `${short(arrow.from)} to ${short(arrow.to)}`;
}

export type ScreenChoice = { ref: ScreenRef; board: string; name: string };

/** Every artboard of every board of screens: what a step can show. */
export function screenChoices(project: Project): ScreenChoice[] {
  const out: ScreenChoice[] = [];
  for (const board of project.boards) {
    if (board.kind !== "screens" || isEmptyRoot(board.root)) continue;
    const boardName = board.name.trim() === "" ? "Untitled board" : board.name;
    for (const artboard of artboardsOf(board)) out.push({ ref: { boardId: board.id, nodeId: String(artboard.id) }, board: boardName, name: labelFor(artboard) });
  }
  return out;
}

/** The choice a step's saved screen is, or null when there is none or it is not there any more. */
export const choiceFor = (choices: readonly ScreenChoice[], ref: ScreenRef | null): ScreenChoice | null =>
  ref === null ? null : (choices.find((c) => c.ref.boardId === ref.boardId && c.ref.nodeId === ref.nodeId) ?? null);

/** Where a screen is, as the artboard's position on its board (for "Open frame"). Null when it isn't there. */
export function screenPlace(project: Project, ref: ScreenRef | null): { boardId: string; artboardIndex: number; nodeId: string } | null {
  if (ref === null) return null;
  const board = project.boards.find((b) => b.id === ref.boardId);
  if (board === undefined || isEmptyRoot(board.root)) return null;
  const artboardIndex = artboardsOf(board).findIndex((a) => String(a.id) === ref.nodeId);
  return artboardIndex === -1 ? null : { boardId: board.id, artboardIndex, nodeId: ref.nodeId };
}

/** The count in the footer of the inspector's Checks and the layers: "N steps · N warnings". */
export function stepsAndWarnings(report: BoardFlowReport): string {
  const w = report.warnings.length;
  return `${report.stepCount} ${report.stepCount === 1 ? "step" : "steps"} · ${w} ${w === 1 ? "warning" : "warnings"}`;
}

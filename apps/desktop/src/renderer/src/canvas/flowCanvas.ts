// What the flow view needs from the workspace, and how the flows sit on the canvas. The rule for what a flow and a step
// are is in @atelier/schema (flow-check.ts); where things go inside a flow is flowLayout.ts. This only stacks the flows.

import type { BoardFlowReport, FlowArrow } from "@atelier/schema";
import { layoutFlow, layoutInputFor } from "./flowLayout.ts";
import type { FlowLayout } from "./flowLayout.ts";
import type { Placement } from "./placement.ts";

/** An arrow chosen on the canvas: its flow's position in the report, its index in the saved list, and its id. */
export type ArrowPick = { flowIndex: number; index: number; id: string };

/** The flow view of a board, as the canvas draws it. */
export type FlowCanvas = {
  report: BoardFlowReport;
  /** The arrow that is selected, if one is. */
  selectedArrow: ArrowPick | null;
  onSelectArrow: (flowIndex: number, arrow: FlowArrow) => void;
  /** An arrow was drawn from one step to another (by drag). Without it the canvas only shows. */
  onConnect?: (flowIndex: number, from: string, to: string) => void;
  /** The Frame tool was clicked: add a step to this flow (null: the canvas chooses). Without it nothing is added. */
  onAddStep?: (artboardIndex: number | null) => void;
  /** Arrow ids that are new or different in the board being compared; drawn with a mark. */
  changed?: ReadonlySet<string>;
};

/** Between one flow and the next (the next one's name sits in it), and between the last flow and the legend. */
export const FLOW_GAP = 88;
export const LEGEND_GAP = 44;
export const LEGEND_H = 44;
/** The legend is as wide as the widest flow, and never narrower than its own words. */
const LEGEND_MIN_W = 440;

export type StackedFlows = {
  layouts: FlowLayout[];
  /** Where each flow's box goes, by position in the report. */
  places: Placement[];
  /** Where each flow goes by the position of its artboard on the board (what the canvas controller reports). */
  byArtboard: Placement[];
  /** The key to the lines, under the last flow. */
  legend: { x: number; y: number; w: number; h: number };
};

/** Lays out every flow and stacks them down the canvas, in the order of the board. */
export function stackFlows(report: BoardFlowReport, artboardCount: number): StackedFlows {
  const layouts = report.flows.map((flow) => layoutFlow(layoutInputFor(flow)));
  const places: Placement[] = [];
  const byArtboard: Placement[] = Array.from({ length: artboardCount }, () => ({ x: 0, y: 0 }));
  let y = 0;
  layouts.forEach((layout, i) => {
    places.push({ x: 0, y });
    const at = report.flows[i]!.artboardIndex;
    if (at >= 0 && at < byArtboard.length) byArtboard[at] = { x: 0, y };
    y += layout.height + FLOW_GAP;
  });
  const bottom = layouts.length > 0 ? y - FLOW_GAP + LEGEND_GAP : 0;
  const legend = { x: 0, y: bottom, w: Math.max(LEGEND_MIN_W, ...layouts.map((l) => l.width)), h: LEGEND_H };
  return { layouts, places, byArtboard, legend };
}

/** The ids of the arrows that are new, or differ in where they go or what they say, in `after` compared with `before`. */
export function changedArrows(before: BoardFlowReport, after: BoardFlowReport): Set<string> {
  const was = new Map<string, string>();
  for (const flow of before.flows) {
    for (const a of flow.arrows) was.set(a.id, `${a.from}|${a.to}|${a.kind}|${a.label}`);
  }
  const out = new Set<string>();
  for (const flow of after.flows) {
    for (const a of flow.arrows) {
      if (was.get(a.id) !== `${a.from}|${a.to}|${a.kind}|${a.label}`) out.add(a.id);
    }
  }
  return out;
}

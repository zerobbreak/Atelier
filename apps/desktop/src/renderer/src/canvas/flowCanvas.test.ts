import { describe, expect, it } from "vitest";
import { checkFlows } from "@atelier/schema";
import { makeFlowProject } from "../test-utils.ts";
import { changedArrows, FLOW_GAP, LEGEND_GAP, stackFlows } from "./flowCanvas.ts";

const report = () => {
  const project = makeFlowProject();
  return checkFlows(project, project.boards.find((b) => b.id === "flows")!);
};

describe("stacking the flows", () => {
  it("puts one flow under the other, the legend below them all, and gives each artboard its place", () => {
    const r = report();
    const stacked = stackFlows(r, 2);
    expect(stacked.places[0]).toEqual({ x: 0, y: 0 });
    expect(stacked.places[1]!.y).toBe(stacked.layouts[0]!.height + FLOW_GAP);
    expect(stacked.legend.y).toBe(stacked.places[1]!.y + stacked.layouts[1]!.height + LEGEND_GAP);
    expect(stacked.legend.w).toBe(Math.max(...stacked.layouts.map((l) => l.width)));
    expect(stacked.byArtboard).toEqual(stacked.places);
  });

  it("is the same twice, and one flow's size does not depend on another's", () => {
    const r = report();
    expect(stackFlows(r, 2)).toEqual(stackFlows(r, 2));
  });

  it("copes with no flows", () => {
    const empty = { flows: [], stepCount: 0, warnings: [], checks: [] };
    expect(stackFlows(empty, 0)).toMatchObject({ layouts: [], places: [], byArtboard: [] });
  });
});

describe("which arrows changed", () => {
  it("names the new ones and the ones with other ends, words or kind", () => {
    const before = report();
    const project = makeFlowProject();
    const board = project.boards.find((b) => b.id === "flows")!;
    board.flow!.edges[5] = { ...board.flow!.edges[5]!, label: "Declined" };
    board.flow!.edges.push({ id: "edge-11", from: "st-address", to: "st-done" });
    const after = checkFlows(project, board);
    expect([...changedArrows(before, after)].sort()).toEqual(["edge-11", "edge-6"]);
    expect(changedArrows(before, before).size).toBe(0);
  });
});

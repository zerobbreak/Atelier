import { describe, expect, it } from "vitest";
import { checkFlows } from "@atelier/schema";
import type { Board } from "@atelier/schema";
import { locate } from "../canvas/selection.ts";
import { artboardsOf } from "@atelier/schema";
import { makeFlowProject, makeProject } from "../test-utils.ts";
import { arrowEnds, choiceFor, findArrow, flowViewOn, nameOfArrow, screenChoices, screenPlace, stepOf, stepsAndWarnings } from "./flowView.ts";

const project = makeFlowProject();
const flows = project.boards.find((b) => b.id === "flows")!;
const report = checkFlows(project, flows);
const none = new Set<string>();

describe("when a Flows board is drawn as steps", () => {
  it("has arrows or screens saved, or nothing on it, or the person turned it on", () => {
    expect(flowViewOn(flows, none)).toBe(true);
    const plain: Board = { ...flows, flow: undefined } as Board;
    delete (plain as { flow?: unknown }).flow;
    expect(flowViewOn(plain, none)).toBe(false);
    expect(flowViewOn(plain, new Set([plain.id]))).toBe(true);
    const empty: Board = { ...plain, root: { ...plain.root, children: [] } };
    expect(flowViewOn(empty, none)).toBe(true);
    const screens = project.boards.find((b) => b.id === "screens")!;
    expect(flowViewOn(screens, new Set([screens.id]))).toBe(false);
  });
});

describe("the step a selection is", () => {
  const artboards = artboardsOf(flows);
  it("is the step itself, or the step a part inside it belongs to, and nothing for the flow", () => {
    const step = locate(artboards, { id: "st-pay", artboardId: "buying", artboardIndex: 0 });
    expect(stepOf(report, step)).toMatchObject({ number: 4, of: 8, step: { id: "st-pay" } });
    const part = locate(artboards, { id: "st-pay-name", artboardId: "buying", artboardIndex: 0 });
    expect(part).not.toBeNull();
    expect(stepOf(report, part)?.step.id).toBe("st-pay");
    expect(stepOf(report, locate(artboards, { id: "buying", artboardId: "buying", artboardIndex: 0 }))).toBeNull();
    expect(stepOf(report, null)).toBeNull();
  });
});

describe("arrows and screens", () => {
  it("finds an arrow by id and names it for a screen reader", () => {
    const found = findArrow(report, "edge-7")!;
    expect(found.flowIndex).toBe(0);
    expect(nameOfArrow(found.flow, found.arrow)).toBe("Return arrow from Card refused to Pay, labelled Other card");
    expect(arrowEnds(found)).toBe("Card refused to Pay");
    expect(findArrow(report, "nope")).toBeNull();
  });

  it("lists every artboard of the screens boards, and says where a saved one is", () => {
    const choices = screenChoices(project);
    expect(choices.length).toBe(8);
    expect(choiceFor(choices, { boardId: "screens", nodeId: "pay" })?.name).toBe("pay");
    expect(choiceFor(choices, { boardId: "screens", nodeId: "gone" })).toBeNull();
    expect(screenPlace(project, { boardId: "screens", nodeId: "pay" })).toEqual({ boardId: "screens", artboardIndex: 3, nodeId: "pay" });
    expect(screenPlace(project, null)).toBeNull();
    expect(screenPlace(makeProject({ boards: [] }), { boardId: "screens", nodeId: "pay" })).toBeNull();
  });

  it("counts steps and warnings the way the checks do", () => {
    expect(stepsAndWarnings(report)).toBe("10 steps · 2 warnings");
  });
});

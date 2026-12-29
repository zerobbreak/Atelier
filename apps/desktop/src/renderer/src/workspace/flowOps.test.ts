import { describe, expect, it } from "vitest";
import { applyBoardEdit, checkFlows, findNode, readFlows } from "@atelier/schema";
import type { Board, Project } from "@atelier/schema";
import { makeFlowProject, makeProject } from "../test-utils.ts";
import { addArrowOps, addStepOps, kindOps, labelOps, removeArrowOps, screenOps } from "./flowOps.ts";

const project = (): Project => makeFlowProject();
const board = (p: Project): Board => p.boards.find((b) => b.id === "flows")!;
const tokens = (p: Project) => p.brain.tokens;

function apply(p: Project, plan: ReturnType<typeof addStepOps>): Project {
  if (!plan.ok) throw new Error(plan.reason);
  return applyBoardEdit(p, "flows", plan.ops).project;
}

describe("a new step", () => {
  it("goes at the end of the chosen flow, in the shape of its last step, named Step N, with that name as its words", () => {
    const p = project();
    const plan = addStepOps(board(p), tokens(p), 1, "abc123");
    expect(plan.ok).toBe(true);
    const next = apply(p, plan);
    const flow = readFlows(board(next))[1]!;
    expect(flow.steps.length).toBe(3);
    const added = flow.steps[2]!.node;
    expect(added.id).toBe("step-abc123");
    expect(added.name).toBe("Step 1");
    expect(added.size).toEqual({ w: 112, h: 76 });
    expect(added.children[0]).toMatchObject({ text: "Step 1" });
    expect(flow.steps.slice(0, 2).map((s) => s.id)).toEqual(["st-welcome", "st-parcel"]);
  });

  it("numbers by what is on the board, and uses the first flow when no flow is named", () => {
    const p = project();
    const once = apply(p, addStepOps(board(p), tokens(p), null, "aaaaaa"));
    const twice = apply(once, addStepOps(board(once), tokens(once), null, "bbbbbb"));
    expect(readFlows(board(twice))[0]!.steps.slice(-2).map((s) => s.node.name)).toEqual(["Step 1", "Step 2"]);
  });

  it("is made from the project's tokens in a flow with no steps, with no raw colours", () => {
    const p = makeProject({ boards: [{ id: "flows", kind: "flow", name: "F", chatIds: [], root: { id: "r", type: "frame", name: "r", size: { w: "hug", h: "hug" }, style: {}, children: [{ id: "f1", type: "frame", name: "Flow", size: { w: "hug", h: "hug" }, style: {}, children: [] }] } }] });
    const next = apply(p, addStepOps(board(p), tokens(p), 0, "zzzzzz"));
    const step = findNode(board(next).root, "step-zzzzzz")!.node;
    expect(JSON.stringify(step.style)).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(step.size).toEqual({ w: 112, h: 76 });
  });

  it("on a board with nothing on it makes a flow with one step", () => {
    const empty: Board = { id: "flows", kind: "flow", name: "F", chatIds: [], root: { id: "r", type: "frame", name: "r", size: { w: "hug", h: "hug" }, style: {}, children: [] } };
    const p = makeProject({ boards: [empty] });
    const plan = addStepOps(empty, tokens(p), null, "qqqqqq");
    expect(plan.ok && plan.select).toBe("step-qqqqqq");
    const next = apply(p, plan);
    const flows = readFlows(board(next));
    expect(flows.length).toBe(1);
    expect(flows[0]!.steps.map((s) => s.node.name)).toEqual(["Step 1"]);
  });

  it("refuses an id that is already used", () => {
    const p = project();
    const taken = addStepOps(board(p), tokens(p), 0, "abc123");
    const next = apply(p, taken);
    expect(addStepOps(board(next), tokens(next), 0, "abc123").ok).toBe(false);
  });
});

describe("arrows", () => {
  it("adds one with the next free id, and says why when it cannot", () => {
    const p = project();
    const plan = addArrowOps(board(p), "st-sign-in", "st-pay");
    expect(plan.ok && plan.edge).toBe("edge-11");
    expect(addArrowOps(board(p), "st-sign-in", "st-basket")).toMatchObject({ ok: false, reason: "There is already an arrow between those two steps." });
    expect(addArrowOps(board(p), "st-pay", "st-pay")).toMatchObject({ ok: false });
    expect(addArrowOps(board(p), "st-pay", "st-welcome")).toMatchObject({ ok: false, reason: "Both steps have to be in the same flow." });
    expect(addArrowOps(board(p), "st-pay", "nowhere")).toMatchObject({ ok: false });
  });

  it("a label is one operation; empty removes it; the same words change nothing", () => {
    const p = project();
    const plan = labelOps(board(p), "edge-6", "Declined");
    expect(plan.ok && plan.ops).toEqual([{ op: "update_edge", id: "edge-6", label: "Declined" }]);
    expect(labelOps(board(p), "edge-6", "  ")).toMatchObject({ ok: true, ops: [{ op: "update_edge", id: "edge-6", label: null }] });
    expect(labelOps(board(p), "edge-6", "Refused")).toMatchObject({ ok: true, ops: [] });
    expect(labelOps(board(p), "edge-6", "x".repeat(81))).toMatchObject({ ok: false });
    expect(labelOps(board(p), "gone", "x")).toMatchObject({ ok: false });
  });

  it("changes kind, removes, and sets a screen", () => {
    const p = project();
    expect(kindOps(board(p), "edge-6", "return")).toMatchObject({ ok: true, ops: [{ op: "update_edge", id: "edge-6", kind: "return" }] });
    expect(kindOps(board(p), "edge-6", "next")).toMatchObject({ ok: true, ops: [] });
    expect(removeArrowOps(board(p), "edge-6")).toMatchObject({ ok: true, ops: [{ op: "remove_edge", id: "edge-6" }] });
    expect(removeArrowOps(board(p), "gone")).toMatchObject({ ok: false });
    const set = screenOps(board(p), "st-help", { boardId: "screens", nodeId: "pay-refused" });
    const next = apply(p, set);
    expect(checkFlows(next, board(next)).flows[0]!.steps.find((s) => s.id === "st-help")?.status).toBe("designed");
  });
});

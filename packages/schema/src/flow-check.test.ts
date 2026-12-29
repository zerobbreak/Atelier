import { describe, expect, it } from "vitest";
import { arrowWords, checkFlows, createEmptyProject, flowCountsLine, hasContent, readFlows, screenStatus, stepName, warningPill } from "./index.ts";
import type { Board, FlowEdge, Node, Project, ScreenRef } from "./index.ts";

// --- Builders ----------------------------------------------------------------------------------

const n = (id: string, children: Node[] = [], extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children, ...extra });
const edge = (id: string, from: string, to: string, extra: Partial<FlowEdge> = {}): FlowEdge => ({ id, from, to, ...extra });

const screensBoard = (ids: string[] = ["sign-in", "basket", "address", "pay", "done", "basket-empty", "pay-refused", "status"], empty: string[] = []): Board => ({
  id: "screens",
  kind: "screens",
  name: "Screens",
  chatIds: [],
  root: n(
    "screens-root",
    ids.map((id) => n(id, empty.includes(id) ? [] : [n(`${id}-text`, [], { type: "text", text: id })])),
  ),
});

const project = (boards: Board[]): Project => ({ ...createEmptyProject({ id: "6f1c9d1e-2f0a-4c4e-9d6a-1d6f0a9b7c11", name: "T", now: "2026-01-01T00:00:00.000Z" }), boards });
const flowBoard = (flows: Node[], edges: FlowEdge[], screens: Record<string, ScreenRef> = {}): Board => ({
  id: "flows",
  kind: "flow",
  name: "Flows",
  chatIds: [],
  root: n("flows-root", flows),
  flow: { edges, ...(Object.keys(screens).length > 0 ? { screens } : {}) },
});
const step = (id: string, name = id) => n(id, [], { name });
const shot = (nodeId: string): ScreenRef => ({ boardId: "screens", nodeId });

/** The shape of the checkout sample: two flows, a loop back, a branch with no screen, a branch that stops. */
function checkoutShape(extraScreens: Record<string, ScreenRef> = {}) {
  const flows = [
    n("buying", [step("st-sign-in", "Sign in"), step("st-basket", "Basket"), step("st-address", "Address"), step("st-pay", "Pay"), step("st-done", "Thank you"), step("st-empty", "Empty basket"), step("st-refused", "Card refused"), step("st-help", "Ask for help")], {}, ),
    n("account", [step("st-welcome", "Welcome back"), step("st-parcel", "Parcel status")]),
  ];
  const edges = [
    edge("edge-1", "st-sign-in", "st-basket"),
    edge("edge-2", "st-basket", "st-address"),
    edge("edge-3", "st-address", "st-pay"),
    edge("edge-4", "st-pay", "st-done"),
    edge("edge-5", "st-basket", "st-empty", { label: "Takes out the last item" }),
    edge("edge-6", "st-pay", "st-refused", { label: "Refused" }),
    edge("edge-7", "st-refused", "st-pay", { label: "Other card", kind: "return" }),
    edge("edge-8", "st-refused", "st-basket", { label: "Change items" }),
    edge("edge-9", "st-refused", "st-help"),
    edge("edge-10", "st-welcome", "st-parcel", { label: "Follow the parcel" }),
  ];
  const screens = {
    "st-sign-in": shot("sign-in"),
    "st-basket": shot("basket"),
    "st-address": shot("address"),
    "st-pay": shot("pay"),
    "st-done": shot("done"),
    "st-empty": shot("basket-empty"),
    "st-refused": shot("pay-refused"),
    "st-welcome": shot("sign-in"),
    "st-parcel": shot("status"),
    ...extraScreens,
  };
  const board = flowBoard(flows, edges, screens);
  return { board, project: project([screensBoard(), board]) };
}

const kinds = (report: ReturnType<typeof checkFlows>) => report.warnings.map((w) => `${w.kind}:${w.stepId}`);

// --- The sample's shapes -----------------------------------------------------------------------

describe("checkFlows on the checkout shape", () => {
  const { board, project: p } = checkoutShape();
  const report = checkFlows(p, board);

  it("finds two flows and their steps", () => {
    expect(report.flows.map((f) => [f.name, f.steps.length])).toEqual([
      ["buying", 8],
      ["account", 2],
    ]);
    expect(report.stepCount).toBe(10);
    expect(flowCountsLine(report)).toBe("10 steps · 2 flows");
  });

  it("starts at the step nothing points to and follows the first forward arrow", () => {
    const buying = report.flows[0]!;
    expect(buying.start).toBe("st-sign-in");
    expect(buying.mainPath).toEqual(["st-sign-in", "st-basket", "st-address", "st-pay", "st-done"]);
    expect(buying.end).toBe("st-done");
  });

  it("warns about the one dead end and the one missing screen, and nothing else", () => {
    expect(kinds(report)).toEqual(["dead-end:st-empty", "missing-screen:st-help"]);
    expect(report.warnings).toHaveLength(2);
  });

  it("does not call the normal end, or a step with no screen, a dead end", () => {
    const dead = report.warnings.filter((w) => w.kind === "dead-end").map((w) => w.stepName);
    expect(dead).toEqual(["Empty basket"]);
  });

  it("gives each check a pass or a warning with the real names", () => {
    expect(report.checks.map((c) => [c.id, c.status, c.text])).toEqual([
      ["reachable", "pass", "Every step can be reached"],
      ["orphans", "pass", "No step is left on its own"],
      ["dead-ends", "warning", "1 dead end: Empty basket"],
      ["missing-screens", "warning", "1 missing screen: Ask for help"],
    ]);
  });

  it("counts the same warnings in the board total and in the flows", () => {
    expect(report.flows.reduce((total, f) => total + f.warnings.length, 0)).toBe(report.warnings.length);
    expect(report.checks.reduce((total, c) => total + c.names.length, 0)).toBe(report.warnings.length);
  });

  it("keeps the main path when the missing step gets a screen (that step then stops with no way on)", () => {
    const linked = checkoutShape({ "st-help": shot("status") });
    const after = checkFlows(linked.project, linked.board);
    expect(after.flows[0]!.mainPath).toEqual(report.flows[0]!.mainPath);
    expect(kinds(after)).toEqual(["dead-end:st-empty", "dead-end:st-help"]);
  });

  it("reads arrows with labels and kinds in file order", () => {
    const arrows = report.flows[0]!.arrows;
    expect(arrows.map((a) => a.id)).toEqual(["edge-1", "edge-2", "edge-3", "edge-4", "edge-5", "edge-6", "edge-7", "edge-8", "edge-9"]);
    expect(arrows.find((a) => a.id === "edge-7")).toMatchObject({ kind: "return", label: "Other card", from: "st-refused", to: "st-pay", index: 6 });
    expect(arrows.find((a) => a.id === "edge-1")).toMatchObject({ kind: "next", label: "" });
  });

  it("is a pure read: the board is not changed", () => {
    const before = JSON.stringify(board);
    checkFlows(p, board);
    expect(JSON.stringify(board)).toBe(before);
  });
});

// --- Status of a screen ------------------------------------------------------------------------

describe("screens: designed or missing", () => {
  it("is designed only when the screen exists and has content", () => {
    const board = flowBoard([n("f", [step("a"), step("b"), step("c"), step("d"), step("e")])], [edge("1", "a", "b"), edge("2", "b", "c"), edge("3", "c", "d"), edge("4", "d", "e")], {
      a: shot("sign-in"),
      b: shot("basket"), // empty below
      c: shot("nowhere"),
      d: { boardId: "gone", nodeId: "x" },
    });
    const p = project([screensBoard(["sign-in", "basket"], ["basket"]), board]);
    const steps = checkFlows(p, board).flows[0]!.steps;
    expect(steps.map((s) => [s.id, s.status, s.gap])).toEqual([
      ["a", "designed", null],
      ["b", "missing", "empty"],
      ["c", "missing", "gone"],
      ["d", "missing", "gone"],
      ["e", "missing", "none"],
    ]);
  });

  it("does not take a screen from a board that is not a screens board", () => {
    const other: Board = { ...screensBoard(), id: "ideas", kind: "research" };
    const board = flowBoard([n("f", [step("a")])], [], { a: { boardId: "ideas", nodeId: "sign-in" } });
    expect(checkFlows(project([other, board]), board).flows[0]!.steps[0]!.gap).toBe("gone");
  });

  it("says nothing is linked for a step the file has no entry for, even with an id like __proto__", () => {
    const board = flowBoard([n("f", [step("__proto__"), step("constructor")])], [], {});
    const report = checkFlows(project([screensBoard(), board]), board);
    expect(report.flows[0]!.steps.map((s) => s.gap)).toEqual(["none", "none"]);
  });

  it("screenStatus and hasContent agree on what content is", () => {
    expect(hasContent(n("x"))).toBe(false);
    expect(hasContent(n("x", [n("y")]))).toBe(true);
    expect(hasContent(n("x", [], { text: "  " }))).toBe(false);
    expect(hasContent(n("x", [], { type: "component" }))).toBe(true);
    expect(hasContent(null)).toBe(false);
    expect(screenStatus(project([screensBoard()]), shot("done")).status).toBe("designed");
    expect(screenStatus(project([screensBoard()]), null)).toEqual({ status: "missing", gap: "none" });
  });
});

// --- Odd files ---------------------------------------------------------------------------------

describe("odd flow files", () => {
  const run = (flows: Node[], edges: FlowEdge[], screens?: Record<string, ScreenRef>) => {
    const board = flowBoard(flows, edges, screens);
    return checkFlows(project([screensBoard(), board]), board);
  };

  it("has no flows for an empty board or another kind of board", () => {
    expect(run([], []).flows).toEqual([]);
    expect(run([], []).stepCount).toBe(0);
    expect(readFlows({ ...screensBoard() })).toEqual([]);
  });

  it("treats a flow with no steps as an empty flow", () => {
    const report = run([n("empty"), n("other", [step("a"), step("b")])], [edge("1", "a", "b")]);
    expect(report.flows.map((f) => f.steps.length)).toEqual([0, 2]);
    expect(report.flows[0]!.start).toBeNull();
    expect(report.flows[0]!.checks.every((c) => c.status === "pass" || c.id === "missing-screens")).toBe(true);
  });

  it("reads steps straight under the root as one flow", () => {
    const board: Board = { id: "flows", kind: "flow", name: "Flows", chatIds: [], root: n("r", [n("a", [], { type: "text", text: "a" }), n("b", [], { type: "text", text: "b" })]), flow: { edges: [edge("1", "a", "b")] } };
    const report = checkFlows(project([board]), board);
    expect(report.flows).toHaveLength(1);
    expect(report.flows[0]!.steps.map((s) => s.id)).toEqual(["a", "b"]);
    expect(report.flows[0]!.arrows).toHaveLength(1);
  });

  it("works with one flow", () => {
    const report = run([n("only", [step("a"), step("b"), step("c")])], [edge("1", "a", "b"), edge("2", "b", "c")]);
    expect(report.flows).toHaveLength(1);
    expect(report.flows[0]!.mainPath).toEqual(["a", "b", "c"]);
  });

  it("ignores arrows with unknown ends, to itself, across flows, or repeated", () => {
    const report = run(
      [n("f", [step("a"), step("b")]), n("g", [step("x"), step("y")])],
      [edge("1", "a", "b"), edge("2", "a", "ghost"), edge("3", "ghost", "b"), edge("4", "a", "a"), edge("5", "a", "x"), edge("6", "a", "b", { label: "again" }), edge("7", "x", "y")],
    );
    expect(report.flows[0]!.arrows.map((a) => a.id)).toEqual(["1"]);
    expect(report.flows[1]!.arrows.map((a) => a.id)).toEqual(["7"]);
  });

  it("copes with arrows that are not objects or have no strings", () => {
    const board = flowBoard([n("f", [step("a"), step("b")])], [edge("1", "a", "b")]);
    (board.flow!.edges as unknown[]).push(null, 4, "x", { id: 1, from: 2, to: 3 }, []);
    const report = checkFlows(project([board]), board);
    expect(report.flows[0]!.arrows).toHaveLength(1);
  });

  it("gives a step with a repeated id to the first, and ignores the second in arrows and checks", () => {
    const report = run([n("f", [step("a", "First"), step("a", "Second"), step("b")]), n("g", [step("a", "Third")])], [edge("1", "a", "b")]);
    expect(report.stepCount).toBe(4);
    expect(report.flows[0]!.steps.map((s) => [s.name, s.duplicate])).toEqual([
      ["First", false],
      ["Second", true],
      ["b", false],
    ]);
    expect(report.flows[1]!.steps[0]!.duplicate).toBe(true);
    const warned = report.warnings.map((w) => w.stepName);
    expect(warned).not.toContain("Second");
    expect(warned).not.toContain("Third");
    expect(report.flows[0]!.arrows).toHaveLength(1);
  });

  it("handles ids like __proto__ and constructor everywhere", () => {
    const report = run([n("f", [step("__proto__"), step("constructor"), step("toString")])], [edge("__proto__", "__proto__", "constructor"), edge("constructor", "constructor", "toString")]);
    expect(report.flows[0]!.mainPath).toEqual(["__proto__", "constructor", "toString"]);
    expect(report.flows[0]!.end).toBe("toString");
  });

  it("does not loop forever on a loop with no start", () => {
    const report = run([n("f", [step("a"), step("b"), step("c")])], [edge("1", "a", "b"), edge("2", "b", "c"), edge("3", "c", "a")]);
    const f = report.flows[0]!;
    expect(f.start).toBe("a");
    expect(f.mainPath).toEqual(["a", "b", "c"]);
    expect([...f.reachable].sort()).toEqual(["a", "b", "c"]);
    expect(kinds(report).filter((k) => !k.startsWith("missing-screen"))).toEqual([]);
  });

  it("skips a return arrow when walking the main path, and a forward arrow back to a step already on it", () => {
    const report = run([n("f", [step("a"), step("b"), step("c")])], [edge("1", "a", "b"), edge("2", "b", "a", { kind: "return" }), edge("3", "b", "a"), edge("4", "b", "c")]);
    expect(report.flows[0]!.mainPath).toEqual(["a", "b", "c"]);
  });

  it("calls a step with no arrows at all an orphan (but not a flow of one step)", () => {
    const report = run([n("f", [step("a"), step("b"), step("lonely")]), n("g", [step("solo")])], [edge("1", "a", "b")], { a: shot("sign-in"), b: shot("basket"), lonely: shot("done"), solo: shot("done") });
    expect(kinds(report)).toEqual(["orphan:lonely"]);
    expect(report.checks.find((c) => c.id === "orphans")!.text).toBe("1 step with no arrows: lonely");
  });

  it("does not name an orphan as unreachable or as a dead end", () => {
    const report = run([n("f", [step("lonely"), step("a"), step("b")])], [edge("1", "a", "b")], { lonely: shot("done"), a: shot("done"), b: shot("done") });
    const forLonely = report.warnings.filter((w) => w.stepId === "lonely").map((w) => w.kind);
    expect(forLonely).toEqual(["orphan"]);
  });

  it("does not let an orphan that comes first be the start", () => {
    const report = run([n("f", [step("lonely"), step("a"), step("b")])], [edge("1", "a", "b")]);
    expect(report.flows[0]!.start).toBe("a");
  });

  it("uses the first start when there are two, and flags the other as unreachable", () => {
    const report = run([n("f", [step("a"), step("b"), step("c"), step("d")])], [edge("1", "a", "b"), edge("2", "c", "d")], { a: shot("done"), b: shot("done"), c: shot("done"), d: shot("done") });
    expect(report.flows[0]!.start).toBe("a");
    expect(kinds(report)).toEqual(["unreachable:c", "unreachable:d"]);
    expect(report.checks.find((c) => c.id === "reachable")!.text).toBe("2 steps can't be reached from the start: c, d");
  });

  it("names three steps and counts the rest", () => {
    const steps = ["a", "b", "c", "d", "e", "f"].map((id) => step(id));
    const report = run([n("f", steps)], []);
    expect(report.checks.find((c) => c.id === "orphans")!.text).toBe("6 steps with no arrows: a, b, c and 3 more");
  });

  it("is quick for 2,000 steps", () => {
    const steps = Array.from({ length: 2000 }, (_, i) => step(`s${i}`));
    const edges = Array.from({ length: 499 }, (_, i) => edge(`e${i}`, `s${i}`, `s${i + 1}`));
    const started = Date.now();
    const report = run([n("big", steps)], edges);
    expect(Date.now() - started).toBeLessThan(1500);
    expect(report.stepCount).toBe(2000);
    expect(report.flows[0]!.mainPath).toHaveLength(500);
    expect(report.warnings.filter((w) => w.kind === "orphan")).toHaveLength(2000 - 500);
  });

  it("is quick for a long chain and a deep loop", () => {
    const steps = Array.from({ length: 500 }, (_, i) => step(`s${i}`));
    const edges = steps.slice(1).map((s, i) => edge(`e${i}`, `s${i}`, s.id));
    edges.push(edge("back", "s499", "s0"));
    const report = run([n("f", steps)], edges.slice(0, 500));
    expect(report.flows[0]!.mainPath).toHaveLength(500);
  });
});

describe("words", () => {
  it("names a step and an arrow", () => {
    expect(stepName(n("a", [], { name: "  Pay " }))).toBe("Pay");
    expect(stepName(n("a", [], { name: " " }))).toBe("Unnamed step");
    expect(stepName(null)).toBe("Unnamed step");
    expect(arrowWords({ label: "Refused", kind: "next" }, "Pay", "Refused")).toBe("Arrow from Pay to Refused, labelled Refused");
    expect(arrowWords({ label: "", kind: "return" }, "A", "B")).toBe("Return arrow from A to B");
  });

  it("has a short line for every warning", () => {
    for (const kind of ["orphan", "unreachable", "dead-end", "missing-screen"] as const) expect(warningPill(kind).length).toBeGreaterThan(5);
  });
});

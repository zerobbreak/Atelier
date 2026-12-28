import { describe, expect, it } from "vitest";
import {
  applyBoardEdit,
  applyBoardOperations,
  Board,
  BoardOperation,
  BoardOpError,
  createBoard,
  createEmptyProject,
  FlowEdge,
  flowsOf,
  parseProjectJson,
  Project,
  ScreenRef,
  type BoardOperation as Op,
  type Node,
} from "./index.ts";

// --- Builders ----------------------------------------------------------------------------------

function n(id: string, children: Node[] = [], extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children, ...extra };
}

function screens(): Board {
  return { id: "main", kind: "screens", name: "Main", chatIds: [], root: n("root", [n("screenA"), n("screenB")]) };
}

function flow(extra: Partial<Board> = {}): Board {
  return {
    id: "flows",
    kind: "flow",
    name: "Flows",
    chatIds: [],
    root: n("root", [n("flowA", [n("s1"), n("s2"), n("s3")]), n("flowB", [n("t1"), n("t2")])]),
    flow: { edges: [{ id: "e1", from: "s1", to: "s2" }], screens: { s1: { boardId: "main", nodeId: "screenA" } } },
    ...extra,
  };
}

function makeProject(boards: Board[] = [screens(), flow()]) {
  const base = createEmptyProject({ id: "6f1c9d1e-2f0a-4c4e-9d6a-1d6f0a9b7c11", name: "Test", now: "2026-01-01T00:00:00.000Z" });
  return { ...base, boards };
}

function refusal(fn: () => unknown): BoardOpError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BoardOpError);
    return e as BoardOpError;
  }
  throw new Error("expected a BoardOpError, but nothing was thrown");
}

const run = (ops: Op[], boardId = "flows", project = makeProject()) => {
  const out = applyBoardEdit(project, boardId, ops);
  return { ...out, board: out.project.boards.find((b) => b.id === boardId)! };
};

// --- Schema ------------------------------------------------------------------------------------

describe("flow data in the schema", () => {
  it("accepts arrows and screens, and refuses unknown keys, long labels and bad kinds", () => {
    expect(Board.safeParse(flow()).success).toBe(true);
    expect(FlowEdge.safeParse({ id: "e", from: "a", to: "b", label: "x".repeat(80), kind: "return" }).success).toBe(true);
    expect(FlowEdge.safeParse({ id: "e", from: "a", to: "b", label: "x".repeat(81) }).success).toBe(false);
    expect(FlowEdge.safeParse({ id: "e", from: "a", to: "b", kind: "sideways" }).success).toBe(false);
    expect(FlowEdge.safeParse({ id: "e", from: "a", to: "b", color: "red" }).success).toBe(false);
    expect(ScreenRef.safeParse({ boardId: "a", nodeId: "b", extra: 1 }).success).toBe(false);
    expect(Board.safeParse({ ...flow(), flow: { edges: [], extra: 1 } }).success).toBe(false);
    expect(Board.safeParse({ ...flow(), flow: { edges: Array.from({ length: 500 }, (_, i) => ({ id: `e${i}`, from: "a", to: "b" })) } }).success).toBe(true);
    expect(Board.safeParse({ ...flow(), flow: { edges: Array.from({ length: 501 }, (_, i) => ({ id: `e${i}`, from: "a", to: "b" })) } }).success).toBe(false);
  });

  it("opens files written before flows had arrows, and writes them back byte for byte", () => {
    const old = makeProject([screens(), flow({ flow: undefined })]);
    const text = JSON.stringify(Project.parse(old), null, 2);
    expect(text).not.toContain('"flow":');
    const parsed = parseProjectJson(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(JSON.stringify(parsed.project, null, 2)).toBe(text);
    // an unrelated edit doesn't add a flow key either
    const edited = applyBoardOperations(parsed.project, "flows", [{ op: "rename_board", name: "Renamed" }]).project;
    expect(JSON.stringify(edited)).not.toContain('"flow":');
    expect(edited.boards[1]).not.toHaveProperty("flow");
  });
});

describe("flowsOf", () => {
  it("gives each artboard of a flow board with its direct children as steps", () => {
    const flows = flowsOf(Board.parse(flow()));
    expect(flows.map((f) => f.artboard.id)).toEqual(["flowA", "flowB"]);
    expect(flows[0]!.steps.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(flows[1]!.steps.map((s) => s.id)).toEqual(["t1", "t2"]);
  });

  it("takes the root as the only flow when it has no frame child, and nothing for other boards", () => {
    const board: Board = { ...flow(), root: n("root", [n("a", [], { type: "text" }), n("b", [], { type: "text" })]) };
    const flows = flowsOf(board);
    expect(flows).toHaveLength(1);
    expect(flows[0]!.artboard.id).toBe("root");
    expect(flows[0]!.steps.map((s) => s.id)).toEqual(["a", "b"]);
    expect(flowsOf(screens())).toEqual([]);
    expect(flowsOf({ ...flow(), kind: "handoff" })).toEqual([]);
  });

  it("copes with odd data", () => {
    expect(flowsOf(null as unknown as Board)).toEqual([]);
    expect(flowsOf({ kind: "flow" } as unknown as Board)).toEqual([]);
    const odd = { ...flow(), root: { id: "r", type: "frame", children: [{ id: "x", type: "frame" }, 5, null] } } as unknown as Board;
    expect(() => flowsOf(odd)).not.toThrow();
  });
});

// --- Operations --------------------------------------------------------------------------------

describe("flow operations as a tool schema", () => {
  it("accept plain JSON and refuse unknown keys", () => {
    expect(BoardOperation.safeParse({ op: "add_edge", from: "a", to: "b", label: "Go", kind: "return" }).success).toBe(true);
    expect(BoardOperation.safeParse({ op: "add_edge", from: "a", to: "b", extra: 1 }).success).toBe(false);
    expect(BoardOperation.safeParse({ op: "add_edge", from: "a", to: "b", label: "x".repeat(81) }).success).toBe(false);
    expect(BoardOperation.safeParse({ op: "update_edge", id: "e", label: null }).success).toBe(true);
    expect(BoardOperation.safeParse({ op: "remove_edge", id: "e" }).success).toBe(true);
    expect(BoardOperation.safeParse({ op: "set_step_screen", nodeId: "s", screen: null }).success).toBe(true);
    expect(BoardOperation.safeParse({ op: "set_step_screen", nodeId: "s", screen: { boardId: "main" } }).success).toBe(false);
  });
});

describe("add_edge", () => {
  it("adds an arrow with a made id, label and kind, and keeps the others", () => {
    const { board, steps } = run([{ op: "add_edge", from: "s2", to: "s3", label: "Next", kind: "return" }, { op: "add_edge", from: "s1", to: "s3" }]);
    expect(board.flow?.edges).toEqual([
      { id: "e1", from: "s1", to: "s2" },
      { id: "edge-1", from: "s2", to: "s3", label: "Next", kind: "return" },
      { id: "edge-2", from: "s1", to: "s3" },
    ]);
    expect(board.flow?.screens).toEqual({ s1: { boardId: "main", nodeId: "screenA" } });
    expect(steps.map((s) => s.t)).toEqual(["edge", "edge"]);
  });

  it("makes ids that don't clash, and takes a given id", () => {
    const start = makeProject([screens(), flow({ flow: { edges: [{ id: "edge-1", from: "s1", to: "s2" }] } })]);
    expect(run([{ op: "add_edge", from: "s2", to: "s3" }], "flows", start).board.flow?.edges[1]!.id).toBe("edge-2");
    expect(run([{ op: "add_edge", id: "mine", from: "s2", to: "s3" }], "flows", start).board.flow?.edges[1]!.id).toBe("mine");
    expect(refusal(() => run([{ op: "add_edge", id: "edge-1", from: "s2", to: "s3" }], "flows", start)).message).toMatch(/already used/);
    expect(refusal(() => run([{ op: "add_edge", id: "bad id!", from: "s2", to: "s3" }], "flows", start)).message).toMatch(/must start with a letter or digit/);
  });

  it("works on a flow board that had no arrows at all", () => {
    const start = makeProject([screens(), flow({ flow: undefined })]);
    expect(run([{ op: "add_edge", from: "s1", to: "s2" }], "flows", start).board.flow).toEqual({ edges: [{ id: "edge-1", from: "s1", to: "s2" }] });
  });

  it("only works on boards of kind flow", () => {
    const error = refusal(() => run([{ op: "add_edge", from: "screenA", to: "screenB" }], "main"));
    expect(error.message).toMatch(/screens board/);
    expect(error.message).toMatch(/kind "flow"/);
    expect(error.opIndex).toBe(0);
  });

  it("needs both ends to be steps of the same flow, and different from each other", () => {
    expect(refusal(() => run([{ op: "add_edge", from: "s1", to: "s1" }])).message).toMatch(/same step/);
    expect(refusal(() => run([{ op: "add_edge", from: "s1", to: "nope" }])).message).toMatch(/isn't in board/);
    expect(refusal(() => run([{ op: "add_edge", from: "s1", to: "flowB" }])).message).toMatch(/isn't a step/);
    expect(refusal(() => run([{ op: "add_edge", from: "root", to: "s1" }])).message).toMatch(/isn't a step/);
    const wrongFlow = refusal(() => run([{ op: "add_edge", from: "s1", to: "t1" }]));
    expect(wrongFlow.message).toMatch(/different flows/);
    expect(wrongFlow.message).toContain("flowA");
    // the message lists real steps so an agent can recover
    expect(refusal(() => run([{ op: "add_edge", from: "s1", to: "flowB" }])).message).toContain('"s1"');
  });

  it("refuses a second arrow between the same two steps, whatever its kind", () => {
    const error = refusal(() => run([{ op: "add_edge", from: "s1", to: "s2", kind: "return" }]));
    expect(error.message).toMatch(/already an arrow from "s1" to "s2" \(id "e1"\)/);
    // the other direction is a different arrow
    expect(run([{ op: "add_edge", from: "s2", to: "s1" }]).board.flow?.edges).toHaveLength(2);
  });

  it("lets a batch use a step that an earlier operation inserted", () => {
    const { board } = run([
      { op: "insert", parentId: "flowA", node: n("s4") },
      { op: "add_edge", from: "s3", to: "s4" },
    ]);
    expect(board.flow?.edges.at(-1)).toEqual({ id: "edge-1", from: "s3", to: "s4" });
  });

  it("stops at 500 arrows", () => {
    const steps = Array.from({ length: 30 }, (_, i) => n(`p${i}`));
    const edges: FlowEdge[] = [];
    for (let a = 0; a < 30 && edges.length < 500; a++) for (let b = 0; b < 30 && edges.length < 500; b++) if (a !== b) edges.push({ id: `k${edges.length}`, from: `p${a}`, to: `p${b}` });
    const base = makeProject([screens()]);
    const { project, board } = createBoard(base, { kind: "flow", name: "Big", root: n("root", [n("f", steps)]), flow: { edges } });
    expect(board.flow?.edges).toHaveLength(500);
    expect(refusal(() => applyBoardOperations(project, board.id, [{ op: "add_edge", from: "p0", to: "p1", id: "extra" }])).message).toMatch(/limit is 500/);
  });
});

describe("update_edge", () => {
  const two = () => makeProject([screens(), flow({ flow: { edges: [{ id: "e1", from: "s1", to: "s2", label: "Go" }, { id: "e2", from: "s2", to: "s3" }] } })]);

  it("changes the label, kind and ends, and removes a label with null", () => {
    const { board } = run(
      [
        { op: "update_edge", id: "e1", label: null, kind: "return" },
        { op: "update_edge", id: "e2", label: "Back", from: "s3", to: "s1" },
      ],
      "flows",
      two(),
    );
    expect(board.flow?.edges).toEqual([
      { id: "e1", from: "s1", to: "s2", kind: "return" },
      { id: "e2", from: "s3", to: "s1", label: "Back" },
    ]);
  });

  it("applies the same rules to new ends, and ignores the arrow itself as a duplicate", () => {
    expect(refusal(() => run([{ op: "update_edge", id: "e2", from: "s1", to: "s2" }], "flows", two())).message).toMatch(/already an arrow/);
    expect(refusal(() => run([{ op: "update_edge", id: "e2", to: "t1" }], "flows", two())).message).toMatch(/different flows/);
    expect(refusal(() => run([{ op: "update_edge", id: "e2", to: "s2" }], "flows", two())).message).toMatch(/same step/);
    run([{ op: "update_edge", id: "e1", from: "s1", to: "s2", label: "Same ends" }], "flows", two());
  });

  it("refuses a missing arrow, naming the arrows there are, and an update that changes nothing", () => {
    expect(refusal(() => run([{ op: "update_edge", id: "nope", label: "x" }], "flows", two())).message).toMatch(/Its arrows: "e1", "e2"/);
    expect(refusal(() => run([{ op: "update_edge", id: "e1" }], "flows", two())).message).toMatch(/nothing to change/);
    expect(run([{ op: "update_edge", id: "e1", label: "Go" }], "flows", two()).steps).toEqual([]);
  });

  it("only judges what it touches: a label can change on an arrow that already dangles", () => {
    const start = makeProject([screens(), flow({ flow: { edges: [{ id: "d", from: "s1", to: "ghost" }] } })]);
    expect(run([{ op: "update_edge", id: "d", label: "Still works" }], "flows", start).board.flow?.edges).toEqual([{ id: "d", from: "s1", to: "ghost", label: "Still works" }]);
    expect(refusal(() => run([{ op: "update_edge", id: "d", from: "s2" }], "flows", start)).message).toMatch(/isn't in board/);
    run([{ op: "update_edge", id: "d", to: "s3" }], "flows", start);
    expect(run([{ op: "remove_edge", id: "d" }], "flows", start).board.flow).toBeUndefined();
  });
});

describe("remove_edge", () => {
  it("removes an arrow, and takes `flow` away when nothing is left in it", () => {
    const start = makeProject([screens(), flow({ flow: { edges: [{ id: "e1", from: "s1", to: "s2" }, { id: "e2", from: "s2", to: "s3" }] } })]);
    const { board } = run([{ op: "remove_edge", id: "e1" }], "flows", start);
    expect(board.flow?.edges.map((e) => e.id)).toEqual(["e2"]);
    expect(run([{ op: "remove_edge", id: "e1" }, { op: "remove_edge", id: "e2" }], "flows", start).board).not.toHaveProperty("flow");
    // but screens keep `flow` alive
    expect(run([{ op: "remove_edge", id: "e1" }], "flows").board.flow).toEqual({ edges: [], screens: { s1: { boardId: "main", nodeId: "screenA" } } });
  });

  it("refuses a missing arrow", () => {
    expect(refusal(() => run([{ op: "remove_edge", id: "nope" }])).message).toMatch(/isn't in board "flows"/);
    expect(refusal(() => run([{ op: "remove_edge", id: "e1" }], "main")).message).toMatch(/kind "flow"/);
  });
});

describe("set_step_screen", () => {
  it("shows an artboard of a screens board in a step, replaces it, and clears it", () => {
    const set = run([{ op: "set_step_screen", nodeId: "s2", screen: { boardId: "main", nodeId: "screenB" } }]);
    expect(set.board.flow?.screens).toEqual({ s1: { boardId: "main", nodeId: "screenA" }, s2: { boardId: "main", nodeId: "screenB" } });
    const replaced = run([{ op: "set_step_screen", nodeId: "s1", screen: { boardId: "main", nodeId: "screenB" } }]);
    expect(replaced.board.flow?.screens).toEqual({ s1: { boardId: "main", nodeId: "screenB" } });
    const cleared = run([{ op: "set_step_screen", nodeId: "s1", screen: null }]);
    expect(cleared.board.flow).toEqual({ edges: [{ id: "e1", from: "s1", to: "s2" }] });
    expect(run([{ op: "set_step_screen", nodeId: "s2", screen: null }]).steps).toEqual([]);
  });

  it("needs a step, and an artboard of a screens board that exists", () => {
    const go = (nodeId: string, screen: { boardId: string; nodeId: string }) => refusal(() => run([{ op: "set_step_screen", nodeId, screen }]));
    expect(go("flowA", { boardId: "main", nodeId: "screenA" }).message).toMatch(/isn't a step/);
    expect(go("nope", { boardId: "main", nodeId: "screenA" }).message).toMatch(/isn't in board/);
    expect(go("s1", { boardId: "nope", nodeId: "screenA" }).message).toMatch(/doesn't exist/);
    expect(go("s1", { boardId: "flows", nodeId: "flowA" }).message).toMatch(/flow board/);
    const notArtboard = go("s1", { boardId: "main", nodeId: "nope" });
    expect(notArtboard.message).toMatch(/isn't an artboard/);
    expect(notArtboard.message).toContain('"screenA"');
    expect(refusal(() => run([{ op: "set_step_screen", nodeId: "screenA", screen: null }], "main")).message).toMatch(/kind "flow"/);
  });
});

// --- What goes with a step ---------------------------------------------------------------------

describe("arrows and screens follow their steps", () => {
  const start = () =>
    makeProject([
      screens(),
      flow({
        flow: {
          edges: [{ id: "e1", from: "s1", to: "s2" }, { id: "e2", from: "s2", to: "s3" }, { id: "e3", from: "t1", to: "t2" }],
          screens: { s1: { boardId: "main", nodeId: "screenA" }, t2: { boardId: "main", nodeId: "screenB" } },
        },
      }),
    ]);

  it("drops them when a step is removed", () => {
    const { board, steps } = run([{ op: "remove", nodeId: "s2" }], "flows", start());
    expect(board.flow?.edges.map((e) => e.id)).toEqual(["e3"]);
    expect(steps.filter((s) => s.t === "edge")).toEqual([
      { t: "edge", id: "e1", index: 0, before: { id: "e1", from: "s1", to: "s2" }, after: null },
      // the second one is dropped after the first, so it was at index 0 by then
      { t: "edge", id: "e2", index: 0, before: { id: "e2", from: "s2", to: "s3" }, after: null },
    ]);
    expect(run([{ op: "remove", nodeId: "s1" }], "flows", start()).board.flow?.screens).toEqual({ t2: { boardId: "main", nodeId: "screenB" } });
  });

  it("drops them with a whole removed flow", () => {
    const { board } = run([{ op: "remove", nodeId: "flowA" }], "flows", start());
    expect(board.flow).toEqual({ edges: [{ id: "e3", from: "t1", to: "t2" }], screens: { t2: { boardId: "main", nodeId: "screenB" } } });
  });

  it("drops them when a step moves to another flow or out of a flow, but not within one", () => {
    expect(run([{ op: "move", nodeId: "s3", parentId: "flowB" }], "flows", start()).board.flow?.edges.map((e) => e.id)).toEqual(["e1", "e3"]);
    expect(run([{ op: "move", nodeId: "s1", parentId: "s2" }], "flows", start()).board.flow?.screens).toEqual({ t2: { boardId: "main", nodeId: "screenB" } });
    expect(run([{ op: "move", nodeId: "s3", parentId: "flowA", index: 0 }], "flows", start()).board.flow?.edges).toHaveLength(3);
  });

  it("drops them when the steps stop being steps", () => {
    // the root held only plain nodes, so it was the one flow; a frame under it makes every child an artboard
    const board: Board = { ...flow(), root: n("root", [n("a", [], { type: "text" }), n("b", [], { type: "text" })]), flow: { edges: [{ id: "e1", from: "a", to: "b" }], screens: { a: { boardId: "main", nodeId: "screenA" } } } };
    const out = run([{ op: "insert", parentId: "root", node: n("page") }], "flows", makeProject([screens(), board]));
    expect(out.board).not.toHaveProperty("flow");
    expect(out.steps.map((s) => s.t).sort()).toEqual(["edge", "insert", "step-screen"]);
  });

  it("leaves a dangling arrow alone when something unrelated is edited", () => {
    const board = flow({ flow: { edges: [{ id: "d", from: "s1", to: "ghost" }] } });
    const out = run([{ op: "remove", nodeId: "s3" }, { op: "update", nodeId: "t1", set: { name: "T" } }], "flows", makeProject([screens(), board]));
    expect(out.board.flow?.edges).toEqual([{ id: "d", from: "s1", to: "ghost" }]);
  });

  it("does nothing on a board that isn't a flow board", () => {
    const board = { ...flow(), kind: "handoff" as const };
    const out = run([{ op: "remove", nodeId: "s1" }], "flows", makeProject([screens(), board]));
    expect(out.steps.map((s) => s.t)).toEqual(["remove"]);
  });
});

// --- createBoard -------------------------------------------------------------------------------

describe("createBoard with a flow", () => {
  const root = () => n("root", [n("f", [n("a"), n("b"), n("c")])]);

  it("takes arrows and screens that follow the same rules", () => {
    const { board } = createBoard(makeProject([screens()]), {
      kind: "flow",
      name: "New flow",
      root: root(),
      flow: { edges: [{ id: "x1", from: "a", to: "b", label: "Go" }, { id: "x2", from: "b", to: "c", kind: "return" }], screens: { a: { boardId: "main", nodeId: "screenA" } } },
    });
    expect(board.flow?.edges).toHaveLength(2);
    expect(board.flow?.screens).toEqual({ a: { boardId: "main", nodeId: "screenA" } });
  });

  it("refuses a flow on any other kind, and arrows that break a rule", () => {
    const base = makeProject([screens()]);
    const make = (flow: Board["flow"], kind: Board["kind"] = "flow") => refusal(() => createBoard(base, { kind, name: "N", root: root(), flow }));
    expect(make({ edges: [] }, "screens").message).toMatch(/only boards of kind "flow"/);
    expect(make({ edges: [{ id: "x", from: "a", to: "a" }] }).message).toMatch(/same step/);
    expect(make({ edges: [{ id: "x", from: "a", to: "zzz" }] }).message).toMatch(/isn't in board/);
    expect(make({ edges: [{ id: "x", from: "a", to: "f" }] }).message).toMatch(/isn't a step/);
    expect(make({ edges: [{ id: "x", from: "a", to: "b" }, { id: "y", from: "a", to: "b" }] }).message).toMatch(/already an arrow/);
    expect(make({ edges: [{ id: "x", from: "a", to: "b" }, { id: "x", from: "b", to: "c" }] }).message).toMatch(/already used/);
    expect(make({ edges: [{ id: "bad id", from: "a", to: "b" }] }).message).toMatch(/must start with a letter or digit/);
    expect(make({ edges: [], screens: { a: { boardId: "nope", nodeId: "x" } } }).message).toMatch(/doesn't exist/);
    expect(make({ edges: [], screens: { f: { boardId: "main", nodeId: "screenA" } } }).message).toMatch(/isn't a step/);
    expect(make({ edges: [{ id: "x", from: "a", to: "b", label: "x".repeat(81) }] }).message).toMatch(/isn't valid/);
  });

  it("makes a flow board without `flow` when none is given", () => {
    const { board } = createBoard(makeProject([screens()]), { kind: "flow", name: "Plain" });
    expect(board).not.toHaveProperty("flow");
  });
});

// --- Files that already hold odd flow data -----------------------------------------------------

describe("files that already hold odd flow data", () => {
  it("still open and can still be edited, judging only what an operation touches", () => {
    const odd = flow({
      flow: {
        edges: [{ id: "dup", from: "s1", to: "s2" }, { id: "dup", from: "s2", to: "s3" }, { id: "self", from: "s3", to: "s3" }, { id: "cross", from: "s1", to: "t1" }],
        screens: { ghost: { boardId: "nowhere", nodeId: "x" } },
      },
    });
    const project = makeProject([screens(), odd]);
    expect(Project.safeParse(project).success).toBe(true);
    const out = run([{ op: "update", nodeId: "s1", set: { name: "One" } }, { op: "rename_board", name: "Fine" }], "flows", project);
    expect(out.board.flow).toEqual(odd.flow);
    // two arrows sharing an id can't be targeted, and the message says so
    expect(refusal(() => run([{ op: "remove_edge", id: "dup" }], "flows", project)).message).toMatch(/2 arrows in this board share the id "dup"/);
    // the others can
    expect(run([{ op: "remove_edge", id: "self" }], "flows", project).board.flow?.edges.map((e) => e.id)).toEqual(["dup", "dup", "cross"]);
  });
});

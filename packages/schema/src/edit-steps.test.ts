import { describe, expect, it } from "vitest";
import {
  applyBoardEdit,
  applyBoardOperations,
  applySteps,
  artboardsOf,
  Board,
  BOARD_LIMITS,
  BoardOpError,
  createEmptyProject,
  describeSteps,
  EditStep,
  flowsOf,
  invertSteps,
  StepConflictError,
  stepsAlreadyApplied,
  touchedNodeIds,
  walkNodes,
  type BoardOperation,
  type Node,
  type Project,
} from "./index.ts";
import { ownNodeLikes, sameJson } from "./board-util.ts";

// --- Builders ----------------------------------------------------------------------------------

function n(id: string, children: Node[] = [], extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children, ...extra };
}

//   root
//   ├─ screenA ── title (text "Hello", named "Buy button"), styled, body ── button
//   └─ screenB
function screensBoard(): Board {
  return {
    id: "main",
    kind: "screens",
    name: "Main",
    chatIds: [],
    layout: { screenA: { x: 0, y: 0 }, screenB: { x: 500, y: 0 } },
    root: n("root", [
      n("screenA", [
        n("title", [], { type: "text", text: "Hello", name: "Buy button" }),
        n("styled", [], { style: { border: "1px solid color.line", borderColor: "color.ink", opacity: 1 } }),
        n("body", [n("button")]),
      ]),
      n("screenB"),
    ]),
  };
}

//   root
//   ├─ flowA ── s1, s2, s3     (arrows s1→s2 "Next", s2→s3 return; s1 shows screenA)
//   └─ flowB ── t1, t2         (arrow t1→t2; t2 shows screenB)
function flowBoard(): Board {
  return {
    id: "flows",
    kind: "flow",
    name: "Flows",
    chatIds: [],
    layout: { flowA: { x: 0, y: 0 }, flowB: { x: 800, y: 0 } },
    root: n("root", [n("flowA", [n("s1"), n("s2"), n("s3")]), n("flowB", [n("t1"), n("t2")])]),
    flow: {
      edges: [
        { id: "e1", from: "s1", to: "s2", label: "Next" },
        { id: "e2", from: "s2", to: "s3", kind: "return" },
        { id: "e3", from: "t1", to: "t2" },
      ],
      screens: { s1: { boardId: "main", nodeId: "screenA" }, t2: { boardId: "main", nodeId: "screenB" } },
    },
  };
}

function makeProject(boards: Board[] = [screensBoard(), flowBoard()]): Project {
  const base = createEmptyProject({ id: "6f1c9d1e-2f0a-4c4e-9d6a-1d6f0a9b7c11", name: "Test", now: "2026-01-01T00:00:00.000Z" });
  return {
    ...base,
    brain: {
      ...base.brain,
      tokens: {
        color: { ink: { light: "#111111", dark: "#eeeeee" }, line: { light: "#cccccc", dark: "#333333" } },
        space: { "2": 8, "4": 16 },
        radius: { card: 12 },
        type: { body: { family: "Inter, sans-serif", size: 15, weight: 400, lineHeight: 22 } },
      },
    },
    // Parsed once so every key is in the order Zod writes it, and a round trip can be compared key by key.
    boards: boards.map((b) => Board.parse(b)),
  };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

function boardOf(project: Project, id: string): Board {
  const found = project.boards.find((b) => b.id === id);
  if (!found) throw new Error(`no board ${id}`);
  return found;
}

function find(root: Node, id: string): Node {
  for (const loc of walkNodes(root)) if (loc.node.id === id) return loc.node;
  throw new Error(`no node ${id}`);
}

/** Key order of every style object of the board, overrides included. `toEqual` ignores key order; undo must not. */
function styleOrders(board: Board): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const { node } of walkNodes(board.root)) {
    for (const item of ownNodeLikes(node)) out[`${node.id}@${item.path}`] = Object.keys(item.node.style ?? {});
  }
  return out;
}

function sameBoard(actual: Board, expected: Board) {
  expect(actual).toEqual(expected);
  expect(styleOrders(actual)).toEqual(styleOrders(expected));
  expect(actual.flow?.edges.map((e) => e.id)).toEqual(expected.flow?.edges.map((e) => e.id));
}

/** Steps are stored in a file, so they go through JSON and the schema before anything uses them. */
const stored = (steps: EditStep[]): EditStep[] => steps.map((s) => EditStep.parse(JSON.parse(JSON.stringify(s))));

/**
 * The central promise: apply the edit, undo it from its steps (the board is what it was, style key order included),
 * redo it from its steps (the board is what the edit made it).
 */
function roundTrip(project: Project, boardId: string, ops: BoardOperation[]) {
  const edit = applyBoardEdit(deepFreeze(project), boardId, deepFreeze(ops));
  const steps = deepFreeze(stored(edit.steps));
  const before = boardOf(project, boardId);
  const after = boardOf(edit.project, boardId);

  const undone = applySteps(deepFreeze(edit.project), boardId, invertSteps(steps));
  sameBoard(boardOf(undone.project, boardId), before);
  const redone = applySteps(undone.project, boardId, steps);
  sameBoard(boardOf(redone.project, boardId), after);

  expect(stepsAlreadyApplied(edit.project, boardId, steps)).toBe(true);
  if (!sameJson(before, after)) expect(stepsAlreadyApplied(project, boardId, steps)).toBe(false);
  // other boards are shared, not copied
  for (const other of project.boards) if (other.id !== boardId) expect(boardOf(undone.project, other.id)).toBe(other);
  return { steps, project: edit.project, after };
}

function conflict(fn: () => unknown): StepConflictError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(StepConflictError);
    return e as StepConflictError;
  }
  throw new Error("expected a StepConflictError, but nothing was thrown");
}

const fields = (steps: EditStep[]) => steps.flatMap((s) => (s.t === "set" ? [s.field] : []));

// --- One step per thing that changed -------------------------------------------------------------

describe("applyBoardEdit", () => {
  it("returns the same project and warnings as applyBoardOperations, plus steps", () => {
    const project = makeProject();
    const ops: BoardOperation[] = [
      { op: "update", nodeId: "title", set: { text: "Bye", style: { color: "color.nope" } } },
      { op: "rename_board", name: "Renamed" },
    ];
    const edit = applyBoardEdit(project, "main", ops);
    const plain = applyBoardOperations(project, "main", ops);
    expect(edit.project).toEqual(plain.project);
    expect(edit.warnings).toEqual(plain.warnings);
    expect(edit.warnings.length).toBeGreaterThan(0);
    expect(edit.steps.length).toBeGreaterThan(0);
  });

  it("writes one step per style key, per size axis and per field, and nothing for a field that stays the same", () => {
    const { steps } = applyBoardEdit(makeProject(), "main", [
      {
        op: "update",
        nodeId: "title",
        set: { name: "Buy button", text: "Bye", size: { w: 120, h: "hug" }, style: { color: "color.ink", opacity: 0.5 }, layout: { mode: "row", gap: "space.2", padding: "space.4", align: "center", wrap: false } },
      },
    ]);
    expect(fields(steps).sort()).toEqual(["layout", "size.w", "style.color", "style.opacity", "text"].sort());
    expect(steps.find((s) => s.t === "set" && s.field === "size.w")).toMatchObject({ before: "hug", after: 120 });
    expect(steps.find((s) => s.t === "set" && s.field === "text")).toMatchObject({ before: "Hello", after: "Bye" });
    // a field that was absent has no "before"
    expect(steps.find((s) => s.t === "set" && s.field === "layout")).not.toHaveProperty("before");
  });

  it("makes no step for a rename, a position or a style value that doesn't change", () => {
    const { steps } = applyBoardEdit(makeProject(), "main", [
      { op: "rename_board", name: "Main" },
      { op: "set_position", nodeId: "screenA", position: { x: 0, y: 0 } },
      { op: "update", nodeId: "styled", set: { style: { opacity: 1 } } },
      { op: "move", nodeId: "title", parentId: "screenA", index: 0 },
    ]);
    expect(steps).toEqual([]);
  });

  it("treats everything after the first dot of a style field as the key", () => {
    const project = makeProject();
    const { steps } = applyBoardEdit(project, "main", [{ op: "update", nodeId: "title", set: { style: { color: "color.ink" } } }]);
    expect(fields(steps)).toEqual(["style.color"]);
    const odd = { ...steps[0]!, field: "style.a.b.c" } as EditStep;
    expect(EditStep.safeParse(odd).success).toBe(true);
    // a style key with dots in it round-trips as one key
    const withDots = makeProject([{ ...screensBoard(), root: n("root", [n("screenA", [n("t", [], { style: { "x.y": "1" } })])]) }]);
    const flipped = applySteps(withDots, "main", [{ t: "set", nodeId: "t", field: "style.x.y", before: "1", after: "2" }]);
    expect(find(boardOf(flipped.project, "main").root, "t").style).toEqual({ "x.y": "2" });
  });

  it("refuses everything the same way applyBoardOperations does", () => {
    const project = makeProject();
    expect(() => applyBoardEdit(project, "main", [{ op: "remove", nodeId: "nope" }])).toThrow(BoardOpError);
    expect(() => applyBoardEdit(project, "nope", [{ op: "rename_board", name: "x" }])).toThrow(/doesn't exist/);
  });
});

// --- Undo and redo of every operation ----------------------------------------------------------

describe("undo and redo", () => {
  it("round-trips insert, with an index and a whole subtree", () => {
    roundTrip(makeProject(), "main", [
      { op: "insert", parentId: "screenA", index: 1, node: n("card", [n("label", [], { type: "text", text: "Hi" })]) },
      { op: "insert", parentId: "screenB", node: n("lone") },
    ]);
  });

  it("round-trips every field of update, set and unset", () => {
    const project = makeProject();
    roundTrip(project, "main", [
      { op: "update", nodeId: "title", set: { name: "Renamed", type: "frame", size: { w: 10 }, text: "Bye" } },
      { op: "update", nodeId: "body", set: { layout: { mode: "column", gap: "space.2", padding: "space.4", align: "start", wrap: true } } },
      { op: "update", nodeId: "button", set: { component: { ref: "Button", variant: "primary" }, a11y: { role: "button", label: "Go" } } },
      { op: "update", nodeId: "button", set: { states: { hover: { style: { color: "color.ink", opacity: 0.5 } } }, responsive: { sm: { size: { w: 100, h: "hug" } } } } },
    ]);
    // and the other way: removing what was set
    const withAll = applyBoardOperations(project, "main", [
      { op: "update", nodeId: "button", set: { component: { ref: "Button" }, a11y: { role: "button" }, text: "T", layout: { mode: "row", gap: "space.2", padding: "space.4", align: "start", wrap: false } } },
    ]).project;
    roundTrip(withAll, "main", [{ op: "update", nodeId: "button", unset: ["component", "a11y", "text", "layout"] }]);
  });

  it("restores the order of style keys, including a key deleted from the middle", () => {
    const project = makeProject();
    const { project: after, steps } = roundTrip(project, "main", [{ op: "update", nodeId: "styled", set: { style: { borderColor: null } } }]);
    expect(Object.keys(find(boardOf(after, "main").root, "styled").style)).toEqual(["border", "opacity"]);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ field: "style.borderColor", before: "color.ink", order: ["border", "borderColor", "opacity"] });

    roundTrip(project, "main", [
      { op: "update", nodeId: "styled", set: { style: { border: null, opacity: 0.5, color: "color.ink", padding: "4px" } } },
      { op: "update", nodeId: "styled", set: { style: { opacity: null, margin: "2px" } } },
    ]);
  });

  it("round-trips a batch that inserts, updates and moves the same node", () => {
    roundTrip(makeProject(), "main", [
      { op: "insert", parentId: "screenB", node: n("card", [], { style: { color: "color.ink", border: "1px solid color.line" } }) },
      { op: "update", nodeId: "card", set: { text: "Hi", type: "text", style: { color: null, opacity: 0.2, border: "none" } } },
      { op: "move", nodeId: "card", parentId: "body", index: 0 },
      { op: "update", nodeId: "card", set: { name: "Moved card" } },
      { op: "move", nodeId: "card", parentId: "screenA", index: 0 },
      { op: "set_position", nodeId: "screenB", position: { x: 1, y: 2 } },
    ]);
  });

  it("round-trips move (same parent, other parent) and remove", () => {
    const project = makeProject();
    roundTrip(project, "main", [{ op: "move", nodeId: "title", parentId: "screenA" }]);
    roundTrip(project, "main", [{ op: "move", nodeId: "button", parentId: "screenB", index: 0 }, { op: "move", nodeId: "body", parentId: "screenB", index: 0 }]);
    roundTrip(project, "main", [{ op: "remove", nodeId: "body" }, { op: "remove", nodeId: "title" }]);
  });

  it("round-trips positions, including the ones dropped with a removed artboard", () => {
    const project = makeProject();
    const { steps } = roundTrip(project, "main", [{ op: "remove", nodeId: "screenA" }]);
    expect(steps.map((s) => s.t)).toEqual(["remove", "position"]);
    roundTrip(project, "main", [{ op: "set_position", nodeId: "screenA", position: null }, { op: "set_position", nodeId: "screenB", position: { x: 9, y: 9 } }]);
    // an artboard that had no position gets one, and undo removes `layout` again
    const bare = makeProject([{ ...screensBoard(), layout: undefined }]);
    roundTrip(bare, "main", [{ op: "set_position", nodeId: "screenA", position: { x: 5, y: 5 } }]);
  });

  it("round-trips a rename", () => {
    roundTrip(makeProject(), "main", [{ op: "rename_board", name: "A new name" }]);
  });

  it("round-trips every flow operation", () => {
    const project = makeProject();
    roundTrip(project, "flows", [
      { op: "add_edge", from: "s1", to: "s3", label: "Skip" },
      { op: "add_edge", id: "back", from: "s3", to: "s1", kind: "return" },
      { op: "update_edge", id: "e1", label: null, kind: "return" },
      { op: "update_edge", id: "e3", from: "t2", to: "t1" },
      { op: "remove_edge", id: "e2" },
      { op: "set_step_screen", nodeId: "s2", screen: { boardId: "main", nodeId: "screenB" } },
      { op: "set_step_screen", nodeId: "s1", screen: null },
    ]);
    // the first arrow of a board that had none, then the last one removed again
    const bare = makeProject([screensBoard(), { ...flowBoard(), flow: undefined }]);
    const { after } = roundTrip(bare, "flows", [{ op: "add_edge", from: "s1", to: "s2" }]);
    expect(after.flow?.edges).toEqual([{ id: "edge-1", from: "s1", to: "s2" }]);
  });

  it("undoes the removal of ids like 'a b' and '1:x' with a saved position, arrows and a screen entry", () => {
    const board: Board = {
      id: "flows",
      kind: "flow",
      name: "Flows",
      chatIds: [],
      layout: { "a b": { x: 10, y: 20 }, other: { x: 400, y: 0 } },
      root: n("root", [n("a b", [n("1:x"), n("s2")]), n("other", [n("o1"), n("o2")])]),
      flow: {
        edges: [
          { id: "k1", from: "1:x", to: "s2" },
          { id: "k2", from: "o1", to: "o2" },
          { id: "k3", from: "s2", to: "1:x", kind: "return" },
        ],
        screens: { "1:x": { boardId: "main", nodeId: "screenA" }, o1: { boardId: "main", nodeId: "screenB" } },
      },
    };
    const project = makeProject([screensBoard(), board]);

    const whole = roundTrip(project, "flows", [{ op: "remove", nodeId: "a b" }]);
    expect(whole.after.flow).toEqual({ edges: [{ id: "k2", from: "o1", to: "o2" }], screens: { o1: { boardId: "main", nodeId: "screenB" } } });
    expect(whole.after.layout).toEqual({ other: { x: 400, y: 0 } });
    expect(whole.steps.map((s) => s.t).sort()).toEqual(["edge", "edge", "position", "remove", "step-screen"]);

    const one = roundTrip(project, "flows", [{ op: "remove", nodeId: "1:x" }]);
    expect(one.after.flow?.edges.map((e) => e.id)).toEqual(["k2"]);
    expect(one.after.flow?.screens).toEqual({ o1: { boardId: "main", nodeId: "screenB" } });

    // moving a step to another flow drops what was attached to it, and undo brings it back
    const moved = roundTrip(project, "flows", [{ op: "move", nodeId: "1:x", parentId: "other" }]);
    expect(moved.after.flow?.edges.map((e) => e.id)).toEqual(["k2"]);
    // a reorder inside the same flow keeps everything
    const reordered = roundTrip(project, "flows", [{ op: "move", nodeId: "1:x", parentId: "a b" }]);
    expect(reordered.steps.map((s) => s.t)).toEqual(["move"]);
    expect(reordered.after.flow).toEqual(boardOf(project, "flows").flow);
    roundTrip(project, "flows", [{ op: "move", nodeId: "s2", parentId: "a b", index: 0 }]);
  });

  it("handles artboards named like object members", () => {
    const board: Board = { ...screensBoard(), layout: { constructor: { x: 1, y: 2 }, toString: { x: 3, y: 4 } }, root: n("root", [n("constructor"), n("toString")]) };
    const project = makeProject([board]);
    roundTrip(project, "main", [{ op: "remove", nodeId: "constructor" }]);
    roundTrip(project, "main", [{ op: "set_position", nodeId: "toString", position: null }]);
  });

  it("stays exact for a file with a stale position and a dangling arrow, edited by something unrelated", () => {
    const board: Board = { ...flowBoard(), layout: { flowA: { x: 0, y: 0 }, gone: { x: 5, y: 5 } }, flow: { edges: [{ id: "d1", from: "s1", to: "ghost" }, { id: "e1", from: "s1", to: "s2" }] } };
    const project = makeProject([screensBoard(), board]);
    const { steps, after } = roundTrip(project, "flows", [{ op: "update", nodeId: "s3", set: { name: "Third" } }]);
    // the stale position is cleaned up and the step says so; the dangling arrow isn't touched
    expect(steps.filter((s) => s.t === "position")).toHaveLength(1);
    expect(after.flow?.edges.map((e) => e.id)).toEqual(["d1", "e1"]);
    roundTrip(project, "flows", [{ op: "update_edge", id: "d1", label: "Still here" }, { op: "remove_edge", id: "d1" }]);
  });
});

// --- Conflicts ---------------------------------------------------------------------------------

describe("conflicts", () => {
  it("lets an unrelated change between the edit and the undo through", () => {
    const project = makeProject();
    const edit = applyBoardEdit(project, "main", [{ op: "update", nodeId: "title", set: { text: "Bye" } }]);
    const later = applyBoardOperations(edit.project, "main", [{ op: "update", nodeId: "button", set: { name: "Renamed" } }, { op: "rename_board", name: "Elsewhere" }]);
    const undone = boardOf(applySteps(later.project, "main", invertSteps(edit.steps)).project, "main");
    expect(find(undone.root, "title").text).toBe("Hello");
    expect(find(undone.root, "button").name).toBe("Renamed");
    expect(undone.name).toBe("Elsewhere");
  });

  it("refuses when the same field changed, names the part, and changes nothing", () => {
    const project = makeProject();
    const edit = applyBoardEdit(project, "main", [{ op: "update", nodeId: "title", set: { text: "Bye" } }]);
    const later = deepFreeze(applyBoardOperations(edit.project, "main", [{ op: "update", nodeId: "title", set: { text: "Else" } }]).project);
    const error = conflict(() => applySteps(later, "main", invertSteps(edit.steps)));
    expect(error.message).toBe('The text of "Buy button" changed since then, so this can\'t be applied.');
    expect(error).toMatchObject({ nodeId: "title", field: "text" });
    // redo is refused the same way once someone else changed it
    conflict(() => applySteps(later, "main", edit.steps));
  });

  it("names a style key and a size axis in words", () => {
    const edit = applyBoardEdit(makeProject(), "main", [{ op: "update", nodeId: "title", set: { size: { w: 50 }, style: { color: "color.ink" } } }]);
    const later = applyBoardOperations(edit.project, "main", [{ op: "update", nodeId: "title", set: { size: { w: 60 }, style: { color: "color.line" } } }]).project;
    for (const step of invertSteps(edit.steps)) {
      const error = conflict(() => applySteps(later, "main", [step]));
      expect(error.message).toMatch(/^The ("color" style|width) of "Buy button" changed since then, so this can't be applied\.$/);
    }
  });

  it("lets a sibling inserted before, or a changed index, through", () => {
    const edit = applyBoardEdit(makeProject(), "main", [{ op: "remove", nodeId: "body" }]);
    const later = applyBoardOperations(edit.project, "main", [{ op: "insert", parentId: "screenA", index: 0, node: n("newTop") }]).project;
    const back = boardOf(applySteps(later, "main", invertSteps(edit.steps)).project, "main");
    expect(find(back.root, "screenA").children.map((c) => c.id)).toEqual(["newTop", "title", "body", "styled"]);
  });

  it("clamps an index that no longer fits", () => {
    const edit = applyBoardEdit(makeProject(), "main", [{ op: "remove", nodeId: "body" }]);
    // everything after it is gone, so index 2 is past the end now
    const later = applyBoardOperations(edit.project, "main", [{ op: "remove", nodeId: "styled" }]).project;
    const back = boardOf(applySteps(later, "main", invertSteps(edit.steps)).project, "main");
    expect(find(back.root, "screenA").children.map((c) => c.id)).toEqual(["title", "body"]);
  });

  it("refuses to undo an insert after the inserted part was changed, and changes nothing", () => {
    const edit = applyBoardEdit(makeProject(), "main", [{ op: "insert", parentId: "screenB", node: n("card") }]);
    const later = deepFreeze(applyBoardOperations(edit.project, "main", [{ op: "update", nodeId: "card", set: { name: "Mine now" } }]).project);
    const error = conflict(() => applySteps(later, "main", invertSteps(edit.steps)));
    expect(error.message).toBe('"Mine now" has changed since then, so this can\'t be applied.');
    expect(error.nodeId).toBe("card");
    // also when something was put inside it
    const filled = applyBoardOperations(edit.project, "main", [{ op: "insert", parentId: "card", node: n("inner") }]).project;
    conflict(() => applySteps(filled, "main", invertSteps(edit.steps)));
  });

  it("refuses an undo of a remove when the parent is gone or the id is in use", () => {
    const edit = applyBoardEdit(makeProject(), "main", [{ op: "remove", nodeId: "button" }]);
    const noParent = applyBoardOperations(edit.project, "main", [{ op: "remove", nodeId: "body" }]).project;
    expect(conflict(() => applySteps(noParent, "main", invertSteps(edit.steps))).message).toMatch(/nowhere to go/);
    const reused = applyBoardOperations(edit.project, "main", [{ op: "insert", parentId: "screenB", node: n("button") }]).project;
    expect(conflict(() => applySteps(reused, "main", invertSteps(edit.steps))).message).toMatch(/already has a part with the same id/);
  });

  it("refuses an undo of a move when the part was moved elsewhere, and into itself", () => {
    const edit = applyBoardEdit(makeProject(), "main", [{ op: "move", nodeId: "button", parentId: "screenB" }]);
    const elsewhere = applyBoardOperations(edit.project, "main", [{ op: "move", nodeId: "button", parentId: "title" }]).project;
    expect(conflict(() => applySteps(elsewhere, "main", invertSteps(edit.steps))).message).toMatch(/no longer where it was/);
    conflict(() => applySteps(makeProject(), "main", [{ t: "move", nodeId: "body", from: { parentId: "screenA", index: 2 }, to: { parentId: "button", index: 0 } }]));
  });

  it("refuses an undo of a position, a rename, an arrow and a screen that changed since", () => {
    const project = makeProject();
    const pos = applyBoardEdit(project, "main", [{ op: "set_position", nodeId: "screenA", position: { x: 7, y: 7 } }]);
    const posLater = applyBoardOperations(pos.project, "main", [{ op: "set_position", nodeId: "screenA", position: { x: 8, y: 8 } }]).project;
    expect(conflict(() => applySteps(posLater, "main", invertSteps(pos.steps))).message).toMatch(/canvas position of "screenA" changed/);

    const name = applyBoardEdit(project, "main", [{ op: "rename_board", name: "One" }]);
    const nameLater = applyBoardOperations(name.project, "main", [{ op: "rename_board", name: "Two" }]).project;
    expect(conflict(() => applySteps(nameLater, "main", invertSteps(name.steps))).message).toMatch(/board was renamed/);

    const arrow = applyBoardEdit(project, "flows", [{ op: "update_edge", id: "e1", label: "One" }]);
    const arrowLater = applyBoardOperations(arrow.project, "flows", [{ op: "update_edge", id: "e1", label: "Two" }]).project;
    expect(conflict(() => applySteps(arrowLater, "flows", invertSteps(arrow.steps))).message).toMatch(/The arrow from "s1" to "s2" changed/);

    const screen = applyBoardEdit(project, "flows", [{ op: "set_step_screen", nodeId: "s1", screen: null }]);
    const screenLater = applyBoardOperations(screen.project, "flows", [{ op: "set_step_screen", nodeId: "s1", screen: { boardId: "main", nodeId: "screenB" } }]).project;
    expect(conflict(() => applySteps(screenLater, "flows", invertSteps(screen.steps))).message).toMatch(/screen shown by "s1" changed/);
  });

  it("refuses a missing board, and a part that is gone or duplicated", () => {
    const project = makeProject();
    expect(conflict(() => applySteps(project, "nope", [])).message).toMatch(/board no longer exists/);
    expect(conflict(() => applySteps(project, "main", [{ t: "set", nodeId: "ghost", field: "name", before: "a", after: "b" }])).message).toMatch(/is gone/);
    const dup = makeProject([{ ...screensBoard(), root: n("root", [n("screenA", [n("x"), n("x")])]) }]);
    expect(conflict(() => applySteps(dup, "main", [{ t: "set", nodeId: "x", field: "name", before: "x", after: "y" }])).message).toMatch(/share the id "x"/);
  });

  it("is all or nothing: a later step that fails leaves no trace", () => {
    const project = deepFreeze(makeProject());
    conflict(() =>
      applySteps(project, "main", [
        { t: "set", nodeId: "title", field: "text", before: "Hello", after: "Changed" },
        { t: "set", nodeId: "body", field: "name", before: "wrong", after: "x" },
      ]),
    );
  });
});

describe("stepsAlreadyApplied", () => {
  it("still says yes when siblings came or went since", () => {
    const edit = applyBoardEdit(makeProject(), "main", [{ op: "insert", parentId: "screenB", index: 0, node: n("card") }]);
    const shifted = applyBoardOperations(edit.project, "main", [{ op: "insert", parentId: "screenB", index: 0, node: n("x") }]).project;
    expect(stepsAlreadyApplied(shifted, "main", edit.steps)).toBe(true);

    const arrows = applyBoardEdit(makeProject(), "flows", [{ op: "add_edge", from: "s1", to: "s3" }, { op: "update_edge", id: "e1", label: "Hi" }]);
    const fewer = applyBoardOperations(arrows.project, "flows", [{ op: "remove_edge", id: "e3" }]).project;
    expect(stepsAlreadyApplied(fewer, "flows", arrows.steps)).toBe(true);
  });

  it("tells a reorder that was done from one that wasn't", () => {
    const project = makeProject();
    const edit = applyBoardEdit(project, "main", [{ op: "move", nodeId: "title", parentId: "screenA" }]);
    expect(stepsAlreadyApplied(project, "main", edit.steps)).toBe(false);
    expect(stepsAlreadyApplied(edit.project, "main", edit.steps)).toBe(true);
    const other = applyBoardOperations(project, "main", [{ op: "move", nodeId: "title", parentId: "screenA", index: 1 }]).project;
    expect(stepsAlreadyApplied(other, "main", edit.steps)).toBe(false);
  });

  it("says no when a target holds something else, or its board is gone", () => {
    const edit = applyBoardEdit(makeProject(), "main", [{ op: "update", nodeId: "title", set: { text: "Bye" } }]);
    const changed = applyBoardOperations(edit.project, "main", [{ op: "update", nodeId: "title", set: { text: "Else" } }]).project;
    expect(stepsAlreadyApplied(changed, "main", edit.steps)).toBe(false);
    expect(stepsAlreadyApplied(edit.project, "nope", edit.steps)).toBe(false);
    expect(stepsAlreadyApplied(edit.project, "main", [])).toBe(true);
  });
});

describe("steps kept in memory", () => {
  it("undo and redo work without going through JSON first, even when a value held an undefined key", () => {
    const project = makeProject();
    const ops: BoardOperation[] = [
      { op: "update", nodeId: "button", set: { component: { ref: "Button", props: { gone: undefined, kept: 1 } }, a11y: { role: undefined, label: "Go" } } },
      { op: "insert", parentId: "screenB", node: n("card", [], { component: { ref: "C", props: { a: undefined } } }) },
    ];
    const edit = applyBoardEdit(project, "main", ops);
    const undone = applySteps(edit.project, "main", invertSteps(edit.steps));
    sameBoard(boardOf(undone.project, "main"), boardOf(project, "main"));
    sameBoard(boardOf(applySteps(undone.project, "main", edit.steps).project, "main"), boardOf(edit.project, "main"));
  });
});

describe("limits when applying steps", () => {
  it("refuses names and text that are too long, in every place a step can put them", () => {
    const project = makeProject();
    const long = "x".repeat(BOARD_LIMITS.textLength + 1);
    const name = "n".repeat(BOARD_LIMITS.nameLength + 1);
    const tooLong = (steps: EditStep[]) => expect(conflict(() => applySteps(project, "main", steps)).message).toMatch(/the limit is/);
    tooLong([{ t: "set", nodeId: "title", field: "name", before: "Buy button", after: name }]);
    tooLong([{ t: "set", nodeId: "title", field: "text", before: "Hello", after: long }]);
    tooLong([{ t: "set", nodeId: "title", field: "states", after: { hover: { name } } }]);
    tooLong([{ t: "insert", parentId: "screenB", index: 0, node: n("card", [n("inner", [], { name })]) }]);
    tooLong([{ t: "board-name", before: "Main", after: name }]);
  });

  it("lets a value that is exactly at the limit through", () => {
    const project = makeProject();
    const next = applySteps(project, "main", [{ t: "set", nodeId: "title", field: "name", before: "Buy button", after: "n".repeat(BOARD_LIMITS.nameLength) }]).project;
    expect(find(boardOf(next, "main").root, "title").name).toHaveLength(BOARD_LIMITS.nameLength);
  });
});

// --- What applySteps refuses on its own --------------------------------------------------------

describe("applySteps on steps from a file", () => {
  it("refuses fields and shapes that aren't valid steps", () => {
    const project = makeProject();
    for (const bad of [
      { t: "set", nodeId: "title", field: "id", before: "title", after: "x" },
      { t: "set", nodeId: "title", field: "children", before: [], after: [] },
      { t: "set", nodeId: "title", field: "size", before: {}, after: {} },
      { t: "set", nodeId: "title", field: "name", after: "x", extra: 1 },
      { t: "explode" },
      { t: "edge", id: "e1", index: 0, before: { id: "other", from: "s1", to: "s2" }, after: null },
    ]) {
      expect(EditStep.safeParse(bad).success).toBe(false);
      conflict(() => applySteps(project, "main", [bad as unknown as EditStep]));
    }
  });

  it("can always undo deleting a part that holds old values a new edit couldn't write", () => {
    const old = makeProject([
      {
        ...screensBoard(),
        root: n("root", [
          n("screenA", [n("title", [], { type: "text", text: "x".repeat(BOARD_LIMITS.textLength + 1), style: { background: "url(x)" } }), n("other")]),
        ]),
      },
    ]);
    const { project, steps } = applyBoardEdit(old, "main", [{ op: "remove", nodeId: "title" }]);
    const undo = invertSteps(steps);
    expect(() => applySteps(project, "main", undo)).toThrow(StepConflictError);
    expect(applySteps(project, "main", undo, { restoring: true }).project).toEqual(old);
  });

  it("refuses a restored style value that isn't safe, and doesn't mind an old unsafe value elsewhere", () => {
    const project = makeProject();
    const error = conflict(() => applySteps(project, "main", [{ t: "set", nodeId: "title", field: "style.background", after: "url(https://example.com/x.png)" }]));
    expect(error.message).toMatch(/can't show safely/);
    expect(error.field).toBe("style.background");
    // an unsafe value that is already in the file, on a part the steps don't touch, never blocks an undo
    const old = makeProject([{ ...screensBoard(), root: n("root", [n("screenA", [n("title", [], { style: { background: "url(x)" } }), n("other")])]) }]);
    applySteps(old, "main", [{ t: "set", nodeId: "other", field: "name", before: "other", after: "fine" }]);
  });

  it("refuses an insert that would nest too deeply, and a move into itself", () => {
    const project = makeProject();
    let deep = n("d70");
    for (let i = 69; i >= 1; i--) deep = n(`d${i}`, [deep]);
    conflict(() => applySteps(project, "main", [{ t: "insert", parentId: "screenB", index: 0, node: deep }]));
    conflict(() => applySteps(project, "main", [{ t: "move", nodeId: "screenA", from: { parentId: "root", index: 0 }, to: { parentId: "body", index: 0 } }]));
  });

  it("never changes its inputs, and doesn't share nodes with the steps", () => {
    const project = deepFreeze(makeProject());
    const steps = deepFreeze(stored([{ t: "insert", parentId: "screenB", index: 0, node: n("card") }]));
    const out = applySteps(project, "main", steps).project;
    expect(find(boardOf(out, "main").root, "card")).not.toBe((steps[0] as { node: Node }).node);
  });

  it("returns a board that parses", () => {
    const project = makeProject();
    const edit = applyBoardEdit(project, "main", [{ op: "remove", nodeId: "screenA" }, { op: "insert", parentId: "root", node: n("screenA") }]);
    const undone = applySteps(edit.project, "main", invertSteps(edit.steps)).project;
    expect(Board.safeParse(boardOf(undone, "main")).success).toBe(true);
  });
});

// --- invertSteps, describeSteps, touchedNodeIds ------------------------------------------------

describe("invertSteps", () => {
  it("reverses the order and swaps the sides, without changing its input", () => {
    const steps = deepFreeze(applyBoardEdit(makeProject(), "main", [{ op: "update", nodeId: "title", set: { text: "A", name: "B" } }, { op: "remove", nodeId: "body" }]).steps);
    const inverse = invertSteps(steps);
    expect(inverse.map((s) => s.t)).toEqual([...steps].reverse().map((s) => (s.t === "remove" ? "insert" : s.t)));
    expect(invertSteps(inverse)).toEqual(steps);
  });
});

describe("describeSteps", () => {
  const board = () => boardOf(makeProject(), "main");
  const describeEdit = (ops: BoardOperation[], boardId = "main") => {
    const edit = applyBoardEdit(makeProject(), boardId, ops);
    return describeSteps(edit.steps, boardOf(edit.project, boardId));
  };

  it("says what happened in plain words", () => {
    expect(describeEdit([{ op: "update", nodeId: "title", set: { text: "Bye" } }])).toBe("Changed text of Buy button");
    expect(describeEdit([{ op: "insert", parentId: "screenB", node: n("hdr", [], { name: "Header" }) }])).toBe("Added Header");
    expect(describeEdit([{ op: "move", nodeId: "title", parentId: "screenB" }, { op: "move", nodeId: "styled", parentId: "screenB" }, { op: "move", nodeId: "body", parentId: "screenB" }])).toBe("Moved 3 parts");
    expect(describeEdit([{ op: "remove", nodeId: "screenA" }])).toBe("Removed screenA");
    expect(describeEdit([{ op: "update", nodeId: "title", set: { text: "Bye", style: { color: "color.ink" } } }])).toBe("Changed text and style of Buy button");
    expect(describeEdit([{ op: "rename_board", name: "Shop" }])).toBe("Renamed the board to Shop");
    expect(describeEdit([{ op: "add_edge", from: "s1", to: "s3" }], "flows")).toBe("Added an arrow");
    expect(describeEdit([{ op: "set_position", nodeId: "screenA", position: { x: 5, y: 5 } }])).toBe("Placed screenA on the canvas");
    expect(describeEdit([{ op: "set_position", nodeId: "screenA", position: null }])).toBe("Cleared the canvas position of screenA");
    expect(describeEdit([{ op: "set_step_screen", nodeId: "s2", screen: { boardId: "main", nodeId: "screenA" } }], "flows")).toBe("Chose a screen for s2");
  });

  it("doesn't mention a position that was only cleaned up", () => {
    const stale = makeProject([{ ...screensBoard(), layout: { screenA: { x: 0, y: 0 }, gone: { x: 5, y: 5 } } }]);
    const edit = applyBoardEdit(stale, "main", [{ op: "rename_board", name: "Shop" }]);
    expect(edit.steps.map((s) => s.t).sort()).toEqual(["board-name", "position"]);
    expect(describeSteps(edit.steps, boardOf(edit.project, "main"))).toBe("Renamed the board to Shop");
    const removed = applyBoardEdit(makeProject(), "main", [{ op: "remove", nodeId: "screenB" }]);
    expect(describeSteps(removed.steps, boardOf(removed.project, "main"))).toBe("Removed screenB");
  });

  it("is never longer than 120 characters, and keeps to one line", () => {
    const long = "x".repeat(100);
    const text = describeEdit([
      { op: "update", nodeId: "title", set: { name: `${long}\n\nmore`.slice(0, 118), text: "a" } },
      { op: "insert", parentId: "screenB", node: n("a1", [], { name: long }) },
      { op: "remove", nodeId: "body" },
      { op: "rename_board", name: long.slice(0, 100) },
    ]);
    expect(text.length).toBeLessThanOrEqual(120);
    expect(text).not.toContain("\n");
    expect(describeSteps([], board())).toBe("Changed the board");
  });
});

describe("touchedNodeIds", () => {
  it("lists each changed part once, in order", () => {
    const edit = applyBoardEdit(makeProject(), "main", [
      { op: "update", nodeId: "title", set: { text: "A", name: "B" } },
      { op: "insert", parentId: "screenB", node: n("card") },
      { op: "update", nodeId: "title", set: { text: "C" } },
      { op: "remove", nodeId: "screenA" },
      { op: "rename_board", name: "Z" },
    ]);
    expect(touchedNodeIds(edit.steps)).toEqual(["title", "card", "screenA"]);
    const flow = applyBoardEdit(makeProject(), "flows", [{ op: "update_edge", id: "e1", to: "s3" }]);
    expect(touchedNodeIds(flow.steps)).toEqual(["s1", "s2", "s3"]);
  });
});

// --- Random batches ----------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("random batches", () => {
  // Each batch is applied, undone, redone and checked key by key, so this takes a few seconds on a slow computer.
  it("round-trips 200 seeded random batches of every operation", { timeout: 120_000 }, () => {
    const rand = mulberry32(20261228);
    const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)]!;
    const int = (max: number) => Math.floor(rand() * (max + 1));
    let counter = 0;
    const fresh = () => `g${++counter}`;

    const styleKeys = ["color", "opacity", "border", "borderColor", "borderWidth", "padding", "gap", "margin"];
    const styleValues: Array<string | number> = ["color.ink", "color.line", "1px solid color.line", 0.5, 1, "#ffffff", "8px"];
    const layouts = [
      { mode: "row", gap: "space.2", padding: "space.4", align: "center", wrap: false },
      { mode: "column", gap: "space.4", padding: "space.2", align: "start end", wrap: true },
    ] as const;

    const randomStyle = (): Record<string, string | number> => Object.fromEntries(Array.from({ length: int(3) }, () => [pick(styleKeys), pick(styleValues)]));
    const randomNode = (depth: number): Node =>
      n(fresh(), depth > 0 && rand() < 0.5 ? Array.from({ length: 1 + int(2) }, () => randomNode(depth - 1)) : [], {
        type: pick(["frame", "text", "component", "slot"] as const),
        style: randomStyle(),
        ...(rand() < 0.3 ? { text: `t${int(9)}` } : {}),
      });

    /** Most nodes start with three or four style keys, so deleting or re-adding one has an order to keep. */
    const withStyles = (project: Project): Project => ({
      ...project,
      boards: project.boards.map((b) => {
        const copy = Board.parse(b);
        for (const { node } of walkNodes(copy.root)) {
          if (rand() < 0.75) node.style = Object.fromEntries(Array.from({ length: 3 + int(1) }, () => [pick(styleKeys), pick(styleValues)]));
        }
        return copy;
      }),
    });

    function randomOp(board: Board): BoardOperation {
      const nodes = [...walkNodes(board.root)].map((l) => l.node);
      const edges = board.flow?.edges ?? [];
      const steps = flowsOf(board).flatMap((f) => f.steps);
      const kinds = ["insert", "update", "move", "remove", "set_position", "rename_board"];
      if (board.kind === "flow") kinds.push("add_edge", "update_edge", "remove_edge", "set_step_screen");
      switch (pick(kinds)) {
        case "insert": {
          const parent = pick(nodes);
          return { op: "insert", parentId: parent.id, ...(rand() < 0.5 ? { index: int(parent.children.length) } : {}), node: randomNode(1) };
        }
        case "update": {
          const set: Record<string, unknown> = {};
          if (rand() < 0.3) set["name"] = `Name ${int(99)}`;
          if (rand() < 0.2) set["type"] = pick(["frame", "text", "component", "slot"]);
          if (rand() < 0.3) set["size"] = rand() < 0.5 ? { w: 10 + int(300) } : { w: "fill", h: "hug" };
          if (rand() < 0.6) set["style"] = Object.fromEntries(Array.from({ length: 1 + int(3) }, () => [pick(styleKeys), rand() < 0.35 ? null : pick(styleValues)]));
          if (rand() < 0.2) set["text"] = `Text ${int(9)}`;
          if (rand() < 0.15) set["layout"] = pick([...layouts]);
          if (rand() < 0.1) set["states"] = { hover: { style: randomStyle() } };
          if (rand() < 0.1) set["responsive"] = { sm: { style: randomStyle(), size: { w: 100, h: "hug" } } };
          if (rand() < 0.1) set["a11y"] = { role: "button" };
          if (rand() < 0.1) set["component"] = { ref: `C${int(3)}` };
          const unset = (["layout", "text", "component", "states", "responsive", "a11y"] as const).filter((f) => !(f in set) && rand() < 0.15);
          if (Object.keys(set).length === 0 && unset.length === 0) set["name"] = "Fallback";
          return { op: "update", nodeId: pick(nodes).id, set: set as never, ...(unset.length > 0 ? { unset: [...unset] } : {}) };
        }
        case "move": {
          const parent = pick(nodes);
          return { op: "move", nodeId: pick(nodes).id, parentId: parent.id, ...(rand() < 0.6 ? { index: int(parent.children.length) } : {}) };
        }
        case "remove":
          return { op: "remove", nodeId: pick(nodes).id };
        case "set_position": {
          const target = rand() < 0.85 ? pick(artboardsOf(board)) : pick(nodes);
          return { op: "set_position", nodeId: target.id, position: rand() < 0.3 ? null : { x: int(2000) - 500, y: int(2000) - 500 } };
        }
        case "add_edge":
          if (steps.length < 2) break;
          return { op: "add_edge", from: pick(steps).id, to: pick(steps).id, ...(rand() < 0.5 ? { label: `L${int(9)}` } : {}), ...(rand() < 0.3 ? { kind: pick(["next", "return"] as const) } : {}) };
        case "update_edge":
          if (edges.length === 0) break;
          return {
            op: "update_edge",
            id: pick(edges).id,
            ...(rand() < 0.5 ? { label: rand() < 0.4 ? null : `M${int(9)}` } : {}),
            ...(rand() < 0.3 ? { kind: pick(["next", "return"] as const) } : {}),
            ...(rand() < 0.3 && steps.length > 0 ? { to: pick(steps).id } : {}),
            ...(rand() < 0.2 && steps.length > 0 ? { from: pick(steps).id } : {}),
          };
        case "remove_edge":
          if (edges.length === 0) break;
          return { op: "remove_edge", id: pick(edges).id };
        case "set_step_screen":
          if (steps.length === 0) break;
          return { op: "set_step_screen", nodeId: pick(steps).id, screen: rand() < 0.3 ? null : { boardId: "main", nodeId: pick(["screenA", "screenB"]) } };
      }
      return { op: "rename_board", name: `Board ${int(99)}` };
    }

    const seen = new Map<string, number>();
    let accepted = 0;
    let attempts = 0;
    while (accepted < 200 && attempts < 3000) {
      attempts++;
      const boardId = rand() < 0.5 ? "flows" : "main";
      const base = withStyles(makeProject());
      let working = base;
      const ops: BoardOperation[] = [];
      for (let i = 0, count = 1 + int(5); i < count; i++) {
        const op = randomOp(boardOf(working, boardId));
        try {
          working = applyBoardOperations(working, boardId, [op]).project;
          ops.push(op);
        } catch (e) {
          if (!(e instanceof BoardOpError)) throw e;
        }
      }
      if (ops.length === 0) continue;
      accepted++;
      for (const op of ops) seen.set(op.op, (seen.get(op.op) ?? 0) + 1);
      const { project } = roundTrip(base, boardId, ops);
      // the whole batch gives the same board as the operations one by one
      expect(boardOf(project, boardId)).toEqual(boardOf(working, boardId));
    }

    expect(accepted).toBe(200);
    for (const op of ["insert", "update", "move", "remove", "set_position", "rename_board", "add_edge", "update_edge", "remove_edge", "set_step_screen"]) {
      expect(seen.get(op) ?? 0, `operation ${op} was never accepted`).toBeGreaterThanOrEqual(5);
    }
  });
});

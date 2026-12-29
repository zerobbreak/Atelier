import { describe, expect, it } from "vitest";
import { applyBoardEdit, applySteps, artboardsOf, invertSteps, walkNodes } from "@atelier/schema";
import type { Board, Node, Project, Tokens } from "@atelier/schema";
import { makeProject } from "../test-utils.ts";
import { addClusterOps, addNoteOps, findCluster, newTail } from "./researchOps.ts";
import { clusterOf } from "./researchView.ts";

function n(id: string, extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra };
}

const tokens: Tokens = {
  color: {
    ink: { light: "#111111", dark: "#eeeeee" },
    "ink-muted": { light: "#666666", dark: "#aaaaaa" },
    surface: { light: "#ffffff", dark: "#222222" },
    line: { light: "#dddddd", dark: "#333333" },
    dash: { light: "#bbbbbb", dark: "#444444" },
    "danger-soft": { light: "#fbe7e4", dark: "#3f211d" },
  },
  space: { "0": 0, "2": 8, "3": 12 },
  radius: { card: 16, control: 8 },
  type: {
    strong: { family: "Inter", size: 14, weight: 600, lineHeight: 20 },
    note: { family: "Inter", size: 12, weight: 400, lineHeight: 16 },
    noteSource: { family: "Inter", size: 12, weight: 600, lineHeight: 16 },
  },
};

const QUOTE = "Charged twice and no email";

/** A note as the sample file draws one: named after its quote, with a quote text and a source text, styled with tokens. */
function note(id: string, quote: string, source: string): Node {
  return n(id, {
    name: quote,
    size: { w: 148, h: 80 },
    layout: { mode: "column", gap: "space.0", padding: "space.2", align: "stretch between", wrap: false },
    style: { backgroundColor: "color.danger-soft", border: "1px solid color.line", borderRadius: "radius.control" },
    a11y: { label: quote },
    responsive: { sm: { text: quote, name: quote, a11y: { label: quote } } },
    states: { hover: { text: quote, style: { opacity: 0.9 } } },
    children: [
      n(`${id}-q`, { type: "text", name: "Quote", text: quote, style: { font: "type.note", color: "color.ink" }, size: { w: "fill", h: "hug" } }),
      n(`${id}-s`, { type: "text", name: quote, text: source, style: { font: "type.noteSource", color: "color.ink-muted" }, size: { w: "fill", h: "hug" } }),
    ],
  });
}

function researchBoard(notes: Node[]): Board {
  return {
    id: "r",
    kind: "research",
    name: "Research",
    chatIds: [],
    root: n("root", {
      children: [
        n("c1", {
          size: { w: 330, h: 318 },
          children: [n("c1-title", { type: "text", name: "Title", text: "Refused cards" }), n("c1-notes", { name: "Notes", children: notes })],
        }),
      ],
    }),
  };
}

const projectOf = (board: Board): Project => makeProject({ boards: [board], brain: { ...makeProject().brain, tokens } });

function apply(project: Project, ops: Parameters<typeof applyBoardEdit>[2]) {
  return applyBoardEdit(project, "r", ops);
}

describe("addNoteOps", () => {
  const board = researchBoard([note("a", "First quote here", "P1"), note("b", QUOTE, "P2")]);

  it("copies the shape of the last note after it, in the same frame, with fresh ids and empty words", () => {
    const plan = addNoteOps(board, 0, "c1", "t1");
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const out = apply(projectOf(board), plan.ops);
    const after = out.project.boards[0]!;
    const cluster = clusterOf(artboardsOf(after)[0]!, 0)!;
    expect(cluster.notes).toHaveLength(3);
    const added = cluster.notes[2]!;
    expect(added.frame.id).toBe(plan.select);
    expect(added.quoteText).toBe("");
    expect(added.sourceText).toBe("");
    expect(added.quote.id).toBe(plan.edit);
    // the same shape and its own style and tokens
    expect(added.frame.size).toEqual({ w: 148, h: 80 });
    expect(added.frame.style).toEqual({ backgroundColor: "color.danger-soft", border: "1px solid color.line", borderRadius: "radius.control" });
    expect(added.frame.layout).toEqual(cluster.notes[1]!.frame.layout);
    expect(added.quote.style).toEqual({ font: "type.note", color: "color.ink" });
    // it sits after the last note, in the notes frame
    expect(added.parent.id).toBe("c1-notes");
    // fresh ids: none shared with any other part
    const ids = [...walkNodes(after.root)].map((x) => x.node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("leaves nothing of the old words in what it inserts (names, labels, overrides)", () => {
    const plan = addNoteOps(board, 0, "c1", "t1");
    if (!plan.ok) throw new Error("expected a plan");
    const json = JSON.stringify(plan.ops);
    expect(json).not.toContain(QUOTE);
    expect(json).not.toContain("P2");
    expect(json).toContain("Quote");
    expect(json).toContain("Source");
  });

  it("is one edit and one undo step", () => {
    const plan = addNoteOps(board, 0, "c1", "t1");
    if (!plan.ok) throw new Error("expected a plan");
    const project = projectOf(board);
    const out = apply(project, plan.ops);
    expect(out.steps).toHaveLength(1);
    const undone = applySteps(out.project, "r", invertSteps(out.steps)).project;
    expect(undone.boards[0]).toEqual(project.boards[0]);
  });

  it("the same tail gives the same ids, so the caller can select and open it before the save", () => {
    const one = addNoteOps(board, 0, "c1", "zz");
    const two = addNoteOps(board, 0, "c1", "zz");
    expect(one).toEqual(two);
  });

  it("a note added into a cluster with notes straight in the artboard goes in the artboard", () => {
    const flat: Board = { ...board, root: n("root", { children: [n("c1", { children: [n("c1-title", { type: "text", text: "T" }), note("a", "q", "P1")] })] }) };
    const plan = addNoteOps(flat, 0, "c1", "t1");
    if (!plan.ok) throw new Error("expected a plan");
    expect(plan.ops[0]).toMatchObject({ op: "insert", parentId: "c1", index: 2 });
  });

  it("refuses when the id is already taken or the cluster has no notes", () => {
    expect(addNoteOps(researchBoard([]), 0, "c1", "t1")).toMatchObject({ ok: false });
    const taken = researchBoard([note("a", "q", "P1"), n("note-t1")]);
    expect(addNoteOps(taken, 0, "c1", "t1")).toMatchObject({ ok: false });
    expect(addNoteOps(board, 0, "missing", "t1")).toMatchObject({ ok: false });
  });

  it("finds the cluster by position, then by id", () => {
    expect(findCluster(board, 0, "c1")?.notes).toHaveLength(2);
    expect(findCluster(board, 5, "c1")?.notes).toHaveLength(2);
    expect(findCluster(board, 0, "nope")).toBeNull();
  });

  it("works for a hostile id", () => {
    const hostile = researchBoard([note("__proto__", "q", "P1")]);
    const plan = addNoteOps(hostile, 0, "c1", "t1");
    expect(plan.ok).toBe(true);
  });
});

describe("addClusterOps", () => {
  const empty: Board = { id: "r", kind: "research", name: "Research", chatIds: [], root: n("root") };

  it("makes a cluster with a title and one empty note, in one edit, that the engine accepts and the rule reads as a cluster", () => {
    const project = projectOf(empty);
    const plan = addClusterOps(empty, tokens, "t1");
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.ops).toHaveLength(1);
    const out = apply(project, plan.ops);
    expect(out.steps).toHaveLength(1);
    const after = out.project.boards[0]!;
    const cluster = clusterOf(artboardsOf(after)[0]!, 0)!;
    expect(cluster.notes).toHaveLength(1);
    expect(cluster.notes[0]!.quoteText).toBe("");
    expect(cluster.notes[0]!.sourceText).toBe("");
    expect(plan.select).toBe(artboardsOf(after)[0]!.id);
  });

  it("uses only the project's own tokens", () => {
    const plan = addClusterOps(empty, tokens, "t1");
    if (!plan.ok) throw new Error("expected a plan");
    const json = JSON.stringify(plan.ops);
    // every colour, radius, space and type value is a token reference
    expect(json).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(json).toContain("color.dash");
    expect(json).toContain("space.2");
    expect(json).toContain("type.strong");
  });

  it("leaves out a token kind the project does not have, and writes no raw value instead", () => {
    const bare: Tokens = { color: {}, space: {}, radius: {}, type: {} };
    const plan = addClusterOps(empty, bare, "t1");
    if (!plan.ok) throw new Error("expected a plan");
    const nodes = [...walkNodes((plan.ops[0] as { node: Node }).node)].map((x) => x.node);
    for (const node of nodes) {
      expect(node.layout).toBeUndefined();
      expect(node.style).toEqual({});
    }
    // and the engine still accepts it
    expect(() => apply(projectOf(empty), plan.ops)).not.toThrow();
    expect(clusterOf(artboardsOf(apply(projectOf(empty), plan.ops).project.boards[0]!)[0]!, 0)?.notes).toHaveLength(1);
  });

  it("a second press finds the board no longer empty and adds nothing", () => {
    const filled = researchBoard([note("a", "q", "P1")]);
    expect(addClusterOps(filled, tokens, "t2")).toMatchObject({ ok: true, ops: [] });
  });
});

describe("newTail", () => {
  it("is made of safe characters", () => {
    for (let i = 0; i < 50; i++) expect(newTail()).toMatch(/^[a-z0-9]{6}$/);
    expect(newTail(() => 0)).toBe("aaaaaa");
  });
});

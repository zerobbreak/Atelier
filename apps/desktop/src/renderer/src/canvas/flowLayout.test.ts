import { describe, expect, it } from "vitest";
import { checkFlows } from "@atelier/schema";
import type { Board, FlowEdge, Project } from "@atelier/schema";
import { makeFlowProject } from "../test-utils.ts";
import { CARD_H, CARD_W, COL_PITCH, GRID_COLUMNS, ROW_PITCH, TOP_PAD, layoutFlow, layoutInputFor, pillWidth, segmentBoxes } from "./flowLayout.ts";
import type { FlowLayout, LayoutInput, Rect } from "./flowLayout.ts";

const flowsOf = (project: Project) => checkFlows(project, project.boards.find((b) => b.id === "flows")!);
const layoutOf = (project: Project, flow: number) => {
  const report = flowsOf(project).flows[flow]!;
  const input = layoutInputFor(report);
  return { report, input, layout: layoutFlow(input) };
};

const overlap = (a: Rect, b: Rect, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
const shrink = (r: Rect, by: number): Rect => ({ x: r.x + by, y: r.y + by, w: r.w - 2 * by, h: r.h - 2 * by });

/** Every pair of things that must not touch, as readable strings. Empty means the picture is clean. */
function clashes(input: LayoutInput, layout: FlowLayout, withPills = true): string[] {
  const found: string[] = [];
  const idOf = (i: number) => input.steps[i]!.id;
  // Cards with cards.
  layout.cards.forEach((a, i) => layout.cards.forEach((b, j) => i < j && overlap(a, b) && found.push(`card ${idOf(i)} / card ${idOf(j)}`)));
  // Arrows through cards (an arrow may touch its own ends: cards are shrunk by 1px).
  layout.arrows.forEach((arrow, k) => {
    for (const box of segmentBoxes(arrow.points, 0)) {
      layout.cards.forEach((c, i) => overlap(box, shrink(c, 1)) && found.push(`arrow ${input.arrows[k]!.index} through card ${idOf(i)}`));
    }
  });
  // Two arrows lying on each other: two parallel pieces that share a stretch longer than a pixel.
  const pieces = layout.arrows.flatMap((a, k) => a.points.slice(1).map((p, i) => ({ k, a: a.points[i]!, b: p })));
  pieces.forEach((s, i) =>
    pieces.forEach((t, j) => {
      if (i >= j || s.k === t.k) return;
      const sv = Math.abs(s.a.x - s.b.x) < 0.01;
      const tv = Math.abs(t.a.x - t.b.x) < 0.01;
      if (sv !== tv) return;
      if (sv ? Math.abs(s.a.x - t.a.x) > 1.5 : Math.abs(s.a.y - t.a.y) > 1.5) return;
      const [s1, s2] = sv ? [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)] : [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)];
      const [t1, t2] = sv ? [Math.min(t.a.y, t.b.y), Math.max(t.a.y, t.b.y)] : [Math.min(t.a.x, t.b.x), Math.max(t.a.x, t.b.x)];
      if (Math.min(s2, t2) - Math.max(s1, t1) > 1) found.push(`arrows ${input.arrows[s.k]!.index} and ${input.arrows[t.k]!.index} lie on each other`);
    }),
  );
  if (!withPills) return found;
  const pills = layout.arrows.map((a, k) => ({ k, rect: a.pill })).filter((p): p is { k: number; rect: Rect } => p.rect !== null);
  const warnings = layout.warnings.filter((w) => w.w > 0);
  for (const p of pills) {
    layout.cards.forEach((c, i) => overlap(p.rect, c) && found.push(`pill of arrow ${input.arrows[p.k]!.index} covers card ${idOf(i)}`));
    warnings.forEach((w) => overlap(p.rect, w) && found.push(`pill of arrow ${input.arrows[p.k]!.index} covers a warning`));
    pills.forEach((q) => p.k < q.k && overlap(p.rect, q.rect) && found.push(`pills of arrows ${input.arrows[p.k]!.index} and ${input.arrows[q.k]!.index} cover each other`));
    layout.arrows.forEach((other, k) => {
      if (k === p.k) return;
      for (const box of segmentBoxes(other.points, 2)) if (overlap(p.rect, box)) found.push(`pill of arrow ${input.arrows[p.k]!.index} covers arrow ${input.arrows[k]!.index}`);
    });
  }
  warnings.forEach((w, a) => {
    layout.cards.forEach((c, i) => overlap(w, c) && found.push(`warning ${a} covers card ${idOf(i)}`));
    warnings.forEach((v, b) => a < b && overlap(w, v) && found.push(`warnings ${a} and ${b} cover each other`));
    layout.arrows.forEach((arrow, k) => {
      for (const box of segmentBoxes(arrow.points, 2)) if (overlap(w, box)) found.push(`warning ${a} covers arrow ${input.arrows[k]!.index}`);
    });
  });
  return found;
}

const cellsById = (input: LayoutInput, layout: FlowLayout) => Object.fromEntries(input.steps.map((s, i) => [s.id, `${layout.cells[i]!.col},${layout.cells[i]!.row}`]));

describe("layoutFlow on the checkout shape", () => {
  const project = makeFlowProject();

  it("puts the main path on the first row, 138 apart, and branches below it", () => {
    const { input, layout } = layoutOf(project, 0);
    expect(cellsById(input, layout)).toEqual({
      "st-sign-in": "0,0",
      "st-basket": "1,0",
      "st-address": "2,0",
      "st-pay": "3,0",
      "st-done": "4,0",
      "st-empty": "1,1", // a branch of a step on the first row: its column, one row down
      "st-refused": "3,1",
      "st-help": "4,1", // a branch of a branch: on to the right
    });
    const pay = layout.cards[3]!;
    const done = layout.cards[4]!;
    expect(done.x - pay.x).toBe(COL_PITCH);
    expect(layout.cards[5]!.y - layout.cards[1]!.y).toBe(ROW_PITCH);
    expect(layout.cards.every((c) => c.w === CARD_W && c.h === CARD_H)).toBe(true);
  });

  it("has nothing covering anything on either flow", () => {
    for (const flow of [0, 1]) {
      const { input, layout } = layoutOf(project, flow);
      expect(clashes(input, layout)).toEqual([]);
    }
  });

  it("keeps every part of the picture inside its box", () => {
    const { layout } = layoutOf(project, 0);
    const all = [...layout.cards, ...layout.warnings, ...layout.arrows.flatMap((a) => (a.pill ? [a.pill] : []))];
    for (const r of all) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(layout.width);
      expect(r.y + r.h).toBeLessThanOrEqual(layout.height);
    }
    for (const a of layout.arrows) for (const p of a.points) expect(p.x >= 0 && p.y >= 0 && p.x <= layout.width && p.y <= layout.height).toBe(true);
  });

  it("starts at the left edge and just under the name, with no empty band above", () => {
    const { layout } = layoutOf(project, 0);
    const all = [...layout.cards, ...layout.warnings, ...layout.arrows.flatMap((a) => (a.pill ? [a.pill] : []))];
    expect(Math.min(...all.map((r) => r.x))).toBe(0);
    expect(Math.min(...all.map((r) => r.y))).toBe(TOP_PAD);
    expect(layout.cards[0]!.y).toBe(TOP_PAD);
  });

  it("puts every label beside or on its own arrow", () => {
    const { input, layout } = layoutOf(project, 0);
    layout.arrows.forEach((a, k) => {
      if (a.pill === null) return;
      expect(segmentBoxes(a.points).some((box) => overlap(a.pill!, box, 10)), input.arrows[k]!.label).toBe(true);
    });
  });

  it("draws every arrow right-angled, ending at a card's edge", () => {
    const { input, layout } = layoutOf(project, 0);
    layout.arrows.forEach((a, k) => {
      expect(a.points.length).toBeGreaterThanOrEqual(2);
      a.points.slice(1).forEach((p, i) => expect(p.x === a.points[i]!.x || p.y === a.points[i]!.y).toBe(true));
      const from = layout.cards[input.steps.findIndex((s) => s.id === input.arrows[k]!.from)]!;
      const to = layout.cards[input.steps.findIndex((s) => s.id === input.arrows[k]!.to)]!;
      const onEdge = (p: { x: number; y: number }, r: Rect) => (Math.abs(p.x - r.x) < 0.5 || Math.abs(p.x - r.x - r.w) < 0.5 || Math.abs(p.y - r.y) < 0.5 || Math.abs(p.y - r.y - r.h) < 0.5) && p.x >= r.x - 0.5 && p.x <= r.x + r.w + 0.5 && p.y >= r.y - 0.5 && p.y <= r.y + r.h + 0.5;
      expect(onEdge(a.points[0]!, from)).toBe(true);
      expect(onEdge(a.points[a.points.length - 1]!, to)).toBe(true);
    });
  });

  it("makes an arrow to a step with no screen dashed, and no other", () => {
    const { input, layout } = layoutOf(project, 0);
    const dashed = layout.arrows.map((a, k) => [input.arrows[k]!.to, a.dashed]).filter(([, d]) => d).map(([to]) => to);
    expect(dashed).toEqual(["st-help"]);
  });

  it("gives each warning a place under or beside its own step", () => {
    const { report, layout } = layoutOf(project, 0);
    expect(report.warnings.map((w) => w.stepId)).toEqual(["st-empty", "st-help"]);
    const empty = layout.cards[5]!;
    const w = layout.warnings[0]!;
    expect(w.y).toBeGreaterThanOrEqual(empty.y + empty.h);
    expect(w.h).toBe(28);
  });

  it("is the same twice, and is not changed by renaming a step or editing a label", () => {
    const a = layoutOf(project, 0).layout;
    const b = layoutOf(project, 0).layout;
    expect(b).toEqual(a);
    const renamed: Project = structuredClone(project);
    const flows = renamed.boards.find((x) => x.id === "flows")!;
    flows.root.children[0]!.children[3]!.name = "A much longer name for this step than before";
    expect(layoutOf(renamed, 0).layout.cards).toEqual(a.cards);
    const shorter = structuredClone(project);
    shorter.boards.find((x) => x.id === "flows")!.flow!.edges[5]!.label = "No";
    expect(layoutOf(shorter, 0).layout.cards).toEqual(a.cards);
  });

  it("moves only the new step when a step is added at the end of a flow", () => {
    const before = layoutOf(project, 0);
    const grown: Project = structuredClone(project);
    const board = grown.boards.find((x) => x.id === "flows")!;
    board.root.children[0]!.children.push({ id: "st-new", type: "frame", name: "Step 9", size: { w: 112, h: 76 }, style: {}, children: [] });
    const after = layoutOf(grown, 0);
    expect(after.layout.cards.slice(0, 8)).toEqual(before.layout.cards);
    expect(after.layout.cards).toHaveLength(9);
  });

  it("places a new arrow's target without moving the others much: a new branch lands in a free cell", () => {
    const before = layoutOf(project, 0);
    const grown: Project = structuredClone(project);
    const board = grown.boards.find((x) => x.id === "flows")!;
    board.root.children[0]!.children.push({ id: "st-new", type: "frame", name: "New", size: { w: 112, h: 76 }, style: {}, children: [] });
    board.flow!.edges.push({ id: "edge-new", from: "st-address", to: "st-new", label: "Gift" });
    const after = layoutOf(grown, 0);
    // Everything that was placed stays where it was.
    expect(after.layout.cards.slice(0, 8)).toEqual(before.layout.cards);
    expect(clashes(after.input, after.layout)).toEqual([]);
  });
});

// ---- other shapes ----

const input = (ids: string[], edges: Array<[string, string, ("return" | "next")?, string?]>, extra: Partial<LayoutInput> = {}): LayoutInput => ({
  steps: ids.map((id) => ({ id, duplicate: false })),
  arrows: edges.map(([from, to, kind, label], index) => ({ index, from, to, kind: kind ?? "next", label: label ?? "" })),
  mainPath: [],
  warnings: [],
  missing: new Set(),
  ...extra,
});

describe("layoutFlow on other shapes", () => {
  it("is empty for an empty flow", () => {
    const out = layoutFlow(input([], []));
    expect(out.cards).toEqual([]);
    expect(out.width).toBeGreaterThan(0);
  });

  it("puts steps with no arrows in a grid, GRID_COLUMNS wide", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `s${i}`);
    const out = layoutFlow(input(ids, []));
    expect(out.cells.map((c) => `${c.col},${c.row}`).slice(0, GRID_COLUMNS + 1)).toEqual(["0,0", "1,0", "2,0", "3,0", "4,0", "5,0", "6,0", "7,0", "0,1"]);
    expect(clashes(input(ids, []), out)).toEqual([]);
  });

  it("keeps a loop in its row and draws the way back round the row", () => {
    const flow = input(["a", "b", "c"], [["a", "b"], ["b", "c"], ["c", "a"]], { mainPath: ["a", "b", "c"] });
    const out = layoutFlow(flow);
    expect(out.cells.map((c) => c.row)).toEqual([0, 0, 0]);
    expect(clashes(flow, out)).toEqual([]);
  });

  it("does not loop forever when the main path is empty and arrows form a loop", () => {
    const flow = input(["a", "b"], [["a", "b"], ["b", "a"]]);
    const out = layoutFlow(flow);
    expect(out.cells).toHaveLength(2);
    expect(clashes(flow, out)).toEqual([]);
  });

  it("gives two arrows between the same two steps their own lines", () => {
    const flow = input(["a", "b"], [["a", "b", "next", "Yes"], ["b", "a", "return", "Back"]], { mainPath: ["a", "b"] });
    const out = layoutFlow(flow);
    expect(clashes(flow, out)).toEqual([]);
  });

  it("starts a second group of steps in a band of its own below", () => {
    const flow = input(["a", "b", "c", "d"], [["a", "b"], ["c", "d"]], { mainPath: ["a", "b"] });
    const out = layoutFlow(flow);
    expect(out.cells[2]).toEqual({ col: 0, row: 1 });
    expect(out.cells[3]).toEqual({ col: 1, row: 1 });
    expect(clashes(flow, out)).toEqual([]);
  });

  it("ignores arrows to unknown steps, and places a repeated id in the grid", () => {
    const flow: LayoutInput = {
      steps: [
        { id: "a", duplicate: false },
        { id: "a", duplicate: true },
        { id: "b", duplicate: false },
      ],
      arrows: [
        { index: 0, from: "a", to: "b", kind: "next", label: "" },
        { index: 1, from: "a", to: "ghost", kind: "next", label: "" },
      ],
      mainPath: ["a", "b"],
      warnings: [],
      missing: new Set(),
    };
    const out = layoutFlow(flow);
    expect(out.arrows[1]!.points).toEqual([]);
    expect(out.cells[1]!.row).toBeGreaterThan(0);
    expect(clashes(flow, out)).toEqual([]);
  });

  it("copes with a branch that has many branches", () => {
    const ids = ["root", ...Array.from({ length: 12 }, (_, i) => `k${i}`)];
    const flow = input(ids, ids.slice(1).map((id): [string, string] => ["root", id]), { mainPath: ["root", "k0"] });
    const out = layoutFlow(flow);
    expect(clashes(flow, out)).toEqual([]);
    expect(new Set(out.cells.map((c) => `${c.col},${c.row}`)).size).toBe(ids.length);
  });

  it("keeps a long label off the cards when the lane between two columns is narrow", () => {
    const flow = input(["a", "b"], [["a", "b", "next", "A long label that is much wider than the lane between the columns"]], { mainPath: ["a", "b"] });
    const out = layoutFlow(flow);
    const pill = out.arrows[0]!.pill!;
    expect(pill.w).toBe(pillWidth("A long label that is much wider than the lane between the columns"));
    expect(clashes(flow, out)).toEqual([]);
  });

  it("makes pills no wider than the cap", () => {
    expect(pillWidth("x".repeat(80))).toBe(200);
    expect(pillWidth("")).toBeLessThan(40);
  });

  it("is quick for 2,000 steps", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `s${i}`);
    const edges: Array<[string, string]> = Array.from({ length: 499 }, (_, i) => [`s${i}`, `s${i + 1}`]);
    const started = performance.now();
    const out = layoutFlow(input(ids, edges, { mainPath: ids.slice(0, 500) }));
    expect(performance.now() - started).toBeLessThan(3000);
    expect(out.cards).toHaveLength(2000);
    expect(new Set(out.cells.map((c) => `${c.col},${c.row}`)).size).toBe(2000);
  });
});

// ---- many random flows: the hard rules hold for all of them ----

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("layoutFlow on random flows", () => {
  it("never puts cards on each other, an arrow through a card, or two arrows on one line", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = random(seed);
      const count = 2 + Math.floor(r() * 16);
      const board: Board = {
        id: "flows",
        kind: "flow",
        name: "Flows",
        chatIds: [],
        root: { id: "r", type: "frame", name: "r", size: { w: "hug", h: "hug" }, style: {}, children: [{ id: "f", type: "frame", name: "f", size: { w: "hug", h: "hug" }, style: {}, children: Array.from({ length: count }, (_, i) => ({ id: `s${i}`, type: "frame" as const, name: `s${i}`, size: { w: 112, h: 76 }, style: {}, children: [] })) }] },
      };
      const edges: FlowEdge[] = [];
      const wanted = Math.floor(r() * count * 2);
      for (let e = 0; e < wanted; e++) {
        const from = Math.floor(r() * count);
        const to = Math.floor(r() * count);
        const kind = r() < 0.2 ? ("return" as const) : undefined;
        edges.push({ id: `e${e}`, from: `s${from}`, to: `s${to}`, label: r() < 0.5 ? `Label ${e} ${"x".repeat(Math.floor(r() * 20))}` : undefined, ...(kind ? { kind } : {}) } as FlowEdge);
      }
      board.flow = { edges };
      const project = { ...makeFlowProject(), boards: [board] } as Project;
      const report = checkFlows(project, board).flows[0]!;
      const flow = layoutInputFor(report);
      const out = layoutFlow(flow);
      const bad = clashes(flow, out, false);
      if (bad.length > 0) console.log(JSON.stringify({ seed, bad, arrows: flow.arrows, cells: out.cells, pts: out.arrows.map((a) => a.points) }));
      expect(bad, `seed ${seed}`).toEqual([]);
    }
  });
});

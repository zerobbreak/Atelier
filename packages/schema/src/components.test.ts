import { describe, expect, it } from "vitest";
import {
  MAX_DETACH_PARTS,
  MAX_INSTANCE_DEPTH,
  MAX_INSTANCE_PARTS,
  applyState,
  buildComponentIndex,
  componentsOf,
  countParts,
  detachInstance,
  groupOf,
  instanceRoot,
  instancesByComponent,
  instancesOf,
  resolveComponent,
  resolveInstance,
  sheetCellCount,
  statesOf,
  variantSheet,
  withFirstText,
  type Board,
  type ComponentInfo,
  type Node,
  type Project,
} from "./index.ts";

const frame = (id: string, name: string, children: Node[] = [], extra: Partial<Node> = {}): Node => ({
  id,
  type: "frame",
  name,
  size: { w: "hug", h: "hug" },
  style: {},
  children,
  ...extra,
});
const text = (id: string, value: string): Node => ({ id, type: "text", name: id, size: { w: "hug", h: "hug" }, style: {}, text: value, children: [] });
const inst = (id: string, ref: string, variant?: string, label?: string): Node => ({
  id,
  type: "component",
  name: id,
  size: { w: "fill", h: 44 },
  style: {},
  component: variant === undefined ? { ref } : { ref, variant },
  ...(label !== undefined ? { text: label } : {}),
  children: [],
});

function project(boards: Board[]): Project {
  return {
    schemaVersion: 1,
    id: "00000000-0000-4000-8000-000000000000",
    name: "P",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    brain: { brand: "", audience: "", rules: [], tokens: { color: {}, space: {}, radius: {}, type: {} }, componentMap: [] },
    boards,
    links: [],
    skills: [],
  };
}
const board = (id: string, kind: Board["kind"], children: Node[]): Board => ({ id, kind, name: id, root: frame(`${id}-root`, id, children), chatIds: [] });

const button = (id = "button", name = "Button / Primary") =>
  frame(id, name, [
    frame(`${id}-sm`, "sm", [text(`${id}-sm-l`, "Go")], { states: { hover: { style: { backgroundColor: "color.accent" } }, disabled: { children: [text(`${id}-sm-dl`, "Off")] } } }),
    frame(`${id}-md`, "md", [text(`${id}-md-l`, "Go")], { states: { hover: { style: { backgroundColor: "color.accent" } } } }),
  ]);

describe("componentsOf", () => {
  it("lists the artboards of components boards with group and variants", () => {
    const p = project([board("c", "components", [button(), frame("plain", "Plain", [text("t", "x")])]), board("s", "screens", [frame("a", "A")])]);
    const list = componentsOf(p);
    expect(list.map((c) => [c.id, c.group, c.variants.map((v) => v.name)])).toEqual([
      ["button", "Button", ["sm", "md"]],
      ["plain", "", ["Plain"]],
    ]);
    // an artboard whose children are not frames is its own only variant
    expect(list[1]!.variants[0]!.node).toBe(list[1]!.artboard);
  });

  it("has no components on a board with nothing on it", () => {
    const empty: Board = { id: "e", kind: "components", name: "E", root: frame("er", "E"), chatIds: [] };
    expect(componentsOf(project([empty]))).toEqual([]);
  });

  it("groups by the first ' / ' only", () => {
    expect(groupOf("A / B / C")).toBe("A");
    expect(groupOf("Solo")).toBe("");
    expect(groupOf(" / x")).toBe("");
  });

  it("survives odd data", () => {
    const odd = { boards: [null, { kind: "components", root: null }, { kind: "components", root: { children: "no" } }] } as unknown as Project;
    expect(() => componentsOf(odd)).not.toThrow();
    expect(componentsOf({} as Project)).toEqual([]);
  });
});

describe("resolveComponent", () => {
  const p = project([board("c", "components", [button(), frame("dup1", "Twin"), frame("dup2", "Twin")])]);
  const index = buildComponentIndex(p);

  it("finds by artboard id, then by exact name", () => {
    expect(resolveComponent(index, "button")).toMatchObject({ ok: true, component: { id: "button" } });
    expect(resolveComponent(index, "Button / Primary")).toMatchObject({ ok: true, component: { id: "button" } });
    expect(resolveComponent(index, "button / primary")).toMatchObject({ ok: false });
  });

  it("says why when nothing or two things match", () => {
    const none = resolveComponent(index, "Nope");
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.reason).toContain("Nope");
    const two = resolveComponent(index, "Twin");
    expect(two.ok).toBe(false);
    if (!two.ok) expect(two.reason).toContain("More than one");
    expect(resolveComponent(index, "").ok).toBe(false);
  });

  it("two components with the same id are ambiguous too", () => {
    const q = project([board("c", "components", [frame("same", "One")]), board("d", "components", [frame("same", "Two")])]);
    expect(resolveComponent(q, "same").ok).toBe(false);
    expect(resolveComponent(q, "One").ok).toBe(true);
  });

  it("picks a variant by id, then name, and falls back to the first with a note", () => {
    const byName = resolveComponent(index, "button", "md");
    expect(byName.ok && byName.variant.id).toBe("button-md");
    const byId = resolveComponent(index, "button", "button-sm");
    expect(byId.ok && byId.variant.name).toBe("sm");
    const missing = resolveComponent(index, "button", "xl");
    expect(missing.ok && missing.variant.name).toBe("sm");
    expect(missing.ok && missing.note).toContain("xl");
    const none = resolveComponent(index, "button");
    expect(none.ok && none.note).toBeUndefined();
  });

  it("treats __proto__, constructor and toString as plain names", () => {
    const hostile = project([
      board("c", "components", [frame("__proto__", "constructor", [frame("hasOwnProperty", "toString")])]),
      board("s", "screens", [frame("a", "A", [inst("i1", "__proto__"), inst("i2", "constructor", "__proto__"), inst("i3", "toString"), inst("i4", "valueOf")])]),
    ]);
    expect(() => buildComponentIndex(hostile)).not.toThrow();
    expect(resolveComponent(hostile, "__proto__")).toMatchObject({ ok: true, component: { name: "constructor" } });
    expect(resolveComponent(hostile, "constructor", "__proto__")).toMatchObject({ ok: true, note: expect.stringContaining("__proto__") });
    expect(resolveComponent(hostile, "valueOf").ok).toBe(false);
    expect(resolveComponent(hostile, "hasOwnProperty").ok).toBe(false);
    expect(Object.prototype).not.toHaveProperty("name");
  });
});

describe("instancesOf", () => {
  const p = project([
    board("c", "components", [button(), frame("card", "Card / Item", [inst("nested", "Button / Primary", "md")])]),
    board("s", "screens", [frame("a1", "A1", [inst("x", "Button / Primary", "md"), inst("y", "button", "sm"), inst("z", "Missing")]), frame("a2", "A2", [inst("w", "button")])]),
    board("h", "handoff", [frame("h1", "H1", [inst("v", "Button / Primary")])]),
  ]);

  it("lists every node that points at it, with board and artboard, by id or name", () => {
    const list = instancesOf(p, "button");
    expect(list.map((i) => [i.node.id, i.boardId, i.artboardId])).toEqual([
      ["nested", "c", "card"],
      ["x", "s", "a1"],
      ["y", "s", "a1"],
      ["w", "s", "a2"],
      ["v", "h", "h1"],
    ]);
  });

  it("gives counts that equal the list, per component, from one pass", () => {
    const all = instancesByComponent(p);
    const total = [...all.values()].reduce((n, l) => n + l.length, 0);
    expect(total).toBe(5); // the unresolved one is not counted anywhere
    for (const [info, list] of all) expect(instancesOf(p, info).length).toBe(list.length);
  });

  it("returns nothing for an unknown or ambiguous id", () => {
    expect(instancesOf(p, "nope")).toEqual([]);
  });
});

describe("instanceRoot", () => {
  it("puts the instance's id, size and style over the variant and its text in place of the first text", () => {
    const variant = frame("v", "md", [frame("inner", "in", [text("l1", "Go"), text("l2", "Second")])], { size: { w: 112, h: 44 }, style: { backgroundColor: "color.accent", borderRadius: "radius.control" } });
    const i = inst("i", "x", "md", "Pay now");
    i.style = { backgroundColor: "color.danger" };
    const before = JSON.stringify(variant);
    const root = instanceRoot(variant, i);
    expect(root.id).toBe("i");
    expect(root.type).toBe("frame");
    expect(root.size).toEqual({ w: "fill", h: 44 });
    expect(root.style).toEqual({ backgroundColor: "color.danger", borderRadius: "radius.control" });
    const inner = root.children[0]!;
    expect(inner.children.map((c) => c.text)).toEqual(["Pay now", "Second"]);
    expect(JSON.stringify(variant)).toBe(before);
  });

  it("keeps the variant's text when the instance has none, and a text-only variant can be relabelled", () => {
    const variant = frame("v", "md", [text("l", "Go")]);
    expect(instanceRoot(variant, inst("i", "x")).children[0]!.text).toBe("Go");
    expect(withFirstText(text("t", "a"), "b")).toMatchObject({ done: true, node: { text: "b" } });
    expect(withFirstText(frame("f", "F"), "b").done).toBe(false);
  });
});

describe("resolveInstance: cycles, depth and the cap", () => {
  it("refuses a component that holds itself, directly or through another", () => {
    const p = project([
      board("c", "components", [frame("a", "A", [inst("a-in-b", "B")]), frame("b", "B", [inst("b-in-a", "A")]), frame("self", "Self", [inst("s-in-s", "Self")])]),
      board("s", "screens", [frame("x", "X", [inst("i", "A")])]),
    ]);
    const index = buildComponentIndex(p);
    const [a, b, self] = index.components;
    const budget = { left: MAX_INSTANCE_PARTS };
    // drawing A on a screen is fine; inside it, B is fine; inside that, A again is the cycle
    const first = resolveInstance(index, inst("i", "A"), [], budget);
    expect(first.ok).toBe(true);
    const second = resolveInstance(index, inst("n", "B"), [a!], budget);
    expect(second.ok).toBe(true);
    const third = resolveInstance(index, inst("n2", "A"), [a!, b!], budget);
    expect(third).toMatchObject({ ok: false });
    if (!third.ok) expect(third.reason).toContain("inside itself");
    expect(resolveInstance(index, inst("q", "Self"), [self!], budget).ok).toBe(false);
  });

  it("stops at the depth limit", () => {
    const comps = Array.from({ length: MAX_INSTANCE_DEPTH + 2 }, (_, k) => frame(`c${k}`, `C${k}`, [inst(`n${k}`, `C${k + 1}`)]));
    const index = buildComponentIndex(project([board("c", "components", comps)]));
    const stack = index.components.slice(0, MAX_INSTANCE_DEPTH);
    const refused = resolveInstance(index, inst("x", "C7"), stack, { left: 100 });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toContain("nested");
    expect(resolveInstance(index, inst("x", "C7"), stack.slice(0, 2), { left: 100 }).ok).toBe(true);
  });

  it("takes parts off one shared budget and refuses what would go over it", () => {
    const big = frame("big", "Big", Array.from({ length: 10 }, (_, k) => text(`t${k}`, "x")));
    const index = buildComponentIndex(project([board("c", "components", [big])]));
    expect(countParts(big, 1000)).toBe(11);
    expect(countParts(big, 3)).toBeGreaterThan(3); // stops early
    const budget = { left: 25 };
    expect(resolveInstance(index, inst("a", "Big"), [], budget).ok).toBe(true);
    expect(budget.left).toBe(14);
    expect(resolveInstance(index, inst("b", "Big"), [], budget).ok).toBe(true);
    expect(budget.left).toBe(3);
    const over = resolveInstance(index, inst("c", "Big"), [], budget);
    expect(over.ok).toBe(false);
    expect(budget.left).toBe(3);
  });

  it("does not explode on a component that holds many of the next one", () => {
    // 20 levels, 4 instances of the next one at each: 4^20 parts if it were drawn without a cap
    const comps = Array.from({ length: 20 }, (_, k) => frame(`c${k}`, `C${k}`, k === 19 ? [text("end", "x")] : [1, 2, 3, 4].map((m) => inst(`i${k}-${m}`, `C${k + 1}`)), {}));
    const index = buildComponentIndex(project([board("c", "components", comps)]));
    // a walk like the renderer's: draw an instance, then draw the instances inside it
    const budget = { left: MAX_INSTANCE_PARTS };
    let drawn = 0;
    const draw = (node: Node, stack: ComponentInfo[]): void => {
      const r = resolveInstance(index, node, stack, budget);
      if (!r.ok) return;
      drawn++;
      for (const child of r.root.children) if (child.type === "component") draw(child, [...stack, r.component]);
      if (drawn > 100_000) throw new Error("not capped");
    };
    draw(inst("top", "C0"), []);
    expect(drawn).toBeLessThanOrEqual(MAX_INSTANCE_PARTS);
    expect(budget.left).toBeGreaterThanOrEqual(0);
  });

  it("explains an unresolved instance", () => {
    const index = buildComponentIndex(project([]));
    const r = resolveInstance(index, inst("i", "Missing"), [], { left: 10 });
    expect(r).toMatchObject({ ok: false });
    expect(resolveInstance(index, text("t", "x"), [], { left: 10 }).ok).toBe(false);
  });
});

describe("states", () => {
  const node = frame("v", "md", [text("l", "Go")], {
    style: { backgroundColor: "color.accent", borderRadius: "radius.control" },
    size: { w: 112, h: 44 },
    states: { hover: { style: { backgroundColor: "color.accent-strong" } }, disabled: { children: [text("d", "Off")], size: { w: 100 } } as Partial<Node> },
    responsive: { sm: { style: { opacity: 0.5 } } },
  });

  it("lists the states a node has, in the usual order", () => {
    expect(statesOf(node)).toEqual(["hover", "disabled"]);
    expect(statesOf(frame("x", "x"))).toEqual([]);
    expect(statesOf({ states: { __proto__: { hover: {} }, focus: 3 } })).toEqual([]);
  });

  it("merges style and size by key and replaces children, leaving the input alone", () => {
    const before = JSON.stringify(node);
    const hover = applyState(node, "hover");
    expect(hover.style).toEqual({ backgroundColor: "color.accent-strong", borderRadius: "radius.control" });
    expect(hover.children[0]!.id).toBe("l");
    expect(hover.states).toBeUndefined();
    expect(hover.responsive).toBeUndefined();
    const off = applyState(node, "disabled");
    expect(off.children.map((c) => c.id)).toEqual(["d"]);
    expect(off.size).toEqual({ w: 100, h: 44 });
    expect(JSON.stringify(node)).toBe(before);
    expect(applyState(node, "error")).toBe(node);
  });

  it("can't change id or type, and ignores a hostile key", () => {
    const hostile = JSON.parse('{"id":"v","type":"frame","name":"v","size":{"w":1,"h":1},"style":{},"children":[],"states":{"hover":{"id":"other","type":"text","__proto__":{"polluted":true},"style":{"__proto__":{"x":1},"color":"red"}}}}') as Node;
    const out = applyState(hostile, "hover");
    expect(out.id).toBe("v");
    expect(out.type).toBe("frame");
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(out.style["color"]).toBe("red");
    expect(Object.getPrototypeOf(out.style)).toBe(Object.prototype);
  });
});

describe("variantSheet", () => {
  it("is a grid for several variants and a row for one", () => {
    const grid = variantSheet(button());
    expect(grid).toMatchObject({ mode: "grid", states: ["hover", "disabled"] });
    expect(grid!.variants).toHaveLength(2);
    // Default plus 2 states on sm, Default plus 1 on md
    expect(sheetCellCount(grid!)).toBe(5);
    const one = variantSheet(frame("i", "Input", [frame("v", "md", [], { states: { focus: {}, error: {} } })]));
    expect(one).toMatchObject({ mode: "row", states: ["focus", "error"] });
    expect(sheetCellCount(one!)).toBe(3);
  });

  it("keeps the normal drawing for anything else", () => {
    expect(variantSheet(frame("a", "A"))).toBeNull();
    expect(variantSheet(frame("a", "A", [frame("v", "md")]))).toBeNull(); // no states anywhere
    expect(variantSheet(frame("a", "A", [frame("v", "md", [], { states: { hover: {} } }), text("t", "loose")]))).toBeNull();
    expect(variantSheet(null as unknown as Node)).toBeNull();
    expect(variantSheet({ children: "no" } as unknown as Node)).toBeNull();
  });
});

describe("detachInstance", () => {
  const comp = frame("btn", "Btn", [
    frame("md", "md", [text("l", "Go")], {
      states: { disabled: { children: [text("dl", "Off")] } },
      responsive: { sm: { children: [text("rl", "Short")] } },
    }),
  ]);
  const p = project([board("c", "components", [comp, frame("holder", "Holder", [inst("nest", "Btn")])])]);
  const index = buildComponentIndex(p);

  it("copies the stored variant with new ids everywhere and the instance's own settings", () => {
    let n = 0;
    const r = detachInstance(index, inst("i", "Btn", "md", "Pay"), () => `n${++n}`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ids: string[] = [];
    const collect = (node: Node) => {
      ids.push(node.id);
      node.children.forEach(collect);
      for (const group of [node.states, node.responsive]) for (const part of Object.values(group ?? {})) (part?.children ?? []).forEach(collect);
    };
    collect(r.node);
    expect(ids).toEqual(["n1", "n2", "n3", "n4"]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(r.node.type).toBe("frame");
    expect(r.node.name).toBe("i");
    expect(r.node.size).toEqual({ w: "fill", h: 44 });
    expect(r.node.children[0]!.text).toBe("Pay");
  });

  it("leaves nested instances as instances and refuses what it can't resolve", () => {
    const holder = frame("holder2", "Holder2", [frame("hv", "md", [inst("n", "Btn")])]);
    const q = buildComponentIndex(project([board("c", "components", [comp, holder])]));
    const r = detachInstance(q, inst("i", "Holder2"), () => "z" + Math.random());
    expect(r.ok && r.node.children[0]!.type).toBe("component");
    expect(detachInstance(index, inst("i", "Gone"), () => "x")).toMatchObject({ ok: false });
    expect(detachInstance(index, text("t", "x"), () => "x")).toMatchObject({ ok: false });
  });

  it("refuses a component too big to copy", () => {
    const big = frame("big", "Big", Array.from({ length: MAX_DETACH_PARTS + 5 }, (_, k) => text(`t${k}`, "x")));
    const q = buildComponentIndex(project([board("c", "components", [big])]));
    expect(detachInstance(q, inst("i", "Big"), () => "x").ok).toBe(false);
  });
});

import { buildComponentIndex, applyBoardEdit, findNode } from "@atelier/schema";
import type { Board, BoardOperation, Node, Project } from "@atelier/schema";
import { describe, expect, it } from "vitest";
import { makeProject } from "../test-utils.ts";
import { allIds, detachOps, variantOps } from "./componentOps.ts";
import { componentPicks, groupComponents, instancesWord, scopeName, shortName, usedBy } from "./componentView.ts";
import { boardWithStateView, stateOps, stateView } from "./stateOps.ts";
import { instancesByComponent, componentsOf } from "@atelier/schema";
import { selectionFor, locate } from "../canvas/selection.ts";

// The pure parts of component editing: Detach and variant changes, editing one state as one `states` update, and what
// the inspector and Assets panel list. Nothing here draws.

const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
const text = (id: string, t: string): Node => n(id, { type: "text", text: t });

function components(): Board {
  return {
    id: "c",
    kind: "components",
    name: "Components",
    chatIds: [],
    root: n("croot", {
      children: [
        n("btn", {
          name: "Button / Primary",
          children: [
            n("btn-md", { name: "md", size: { w: 112, h: 44 }, style: { backgroundColor: "color.brand" }, states: { hover: { style: { backgroundColor: "color.ink" } }, focus: { style: {} } }, children: [text("lbl", "Label")] }),
            n("btn-lg", { name: "lg", size: { w: 140, h: 52 }, children: [text("lbl2", "Label")] }),
          ],
        }),
        n("pla", { name: "Plain", children: [n("pla-md", { name: "md", children: [] })] }),
      ],
    }),
  };
}
function screens(): Board {
  return {
    id: "s",
    kind: "screens",
    name: "Screens",
    chatIds: [],
    root: n("sroot", {
      children: [
        n("home", {
          name: "Home",
          size: { w: 400, h: 300 },
          children: [
            n("cta", { type: "component", name: "Buy", text: "Buy now", component: { ref: "Button / Primary", variant: "md", props: { a: 1 } } }),
            n("bad", { type: "component", name: "Bad", component: { ref: "Nope" } }),
          ],
        }),
      ],
    }),
  };
}
const project = (): Project => makeProject({ boards: [screens(), components()] });
const idx = () => buildComponentIndex(project());
const find = (b: Board, id: string) => findNode(b.root, id)?.node;
const apply = (b: Board, ops: BoardOperation[]): Board => {
  const p = makeProject({ boards: [b] });
  return applyBoardEdit(p, b.id, ops).project.boards[0]!;
};

describe("detachOps", () => {
  it("is an insert after the instance and a remove, selects the copy, and leaves nothing pointing at the component", () => {
    const board = screens();
    const r = detachOps(board, idx(), "cta");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ops.map((o) => o.op)).toEqual(["insert", "remove"]);
    const after = apply(board, r.ops);
    expect(find(after, "cta")).toBeUndefined();
    const copy = find(after, r.select!)!;
    expect(copy.type).toBe("frame");
    expect(JSON.stringify(copy)).toContain("Buy now");
    expect(JSON.stringify(copy)).not.toContain('"btn-md"');
    expect(JSON.stringify(copy)).not.toContain('"component"');
  });
  it("gives new ids that nothing in the board has", () => {
    const board = screens();
    const r = detachOps(board, idx(), "cta");
    if (!r.ok) throw new Error("no");
    const before = allIds(board);
    const copy = (r.ops[0] as { node: Node }).node;
    const ids: string[] = [];
    const walk = (x: Node) => (ids.push(x.id), x.children.forEach(walk));
    walk(copy);
    for (const id of ids) expect(before.has(id)).toBe(false);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("refuses an unresolved instance, a plain part, the root and a part that is gone, each with a reason", () => {
    const board = screens();
    for (const id of ["bad", "home", "sroot", "missing"]) {
      const r = detachOps(board, idx(), id);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason.length).toBeGreaterThan(5);
    }
  });
});

describe("variantOps", () => {
  it("sends the whole component object, props kept, and nothing when the variant is the same", () => {
    const board = screens();
    const r = variantOps(board, "cta", "lg");
    expect(r).toEqual({ ok: true, ops: [{ op: "update", nodeId: "cta", set: { component: { ref: "Button / Primary", variant: "lg", props: { a: 1 } } } }] });
    expect(variantOps(board, "cta", "md")).toEqual({ ok: true, ops: [] });
    expect(variantOps(board, "home", "md").ok).toBe(false);
  });
});

describe("editing one state", () => {
  const board = components();
  const made = (set: Partial<NonNullable<Extract<BoardOperation, { op: "update" }>["set"]>>): BoardOperation[] => [{ op: "update", nodeId: "btn-md", set }];

  it("shows the variant as the state draws it", () => {
    const view = stateView(find(board, "btn-md")!, undefined, "hover");
    expect(view.style).toEqual({ backgroundColor: "color.ink" });
    expect(view.size).toEqual({ w: 112, h: 44 });
    expect(find(boardWithStateView(board, "btn-md", undefined, "hover"), "btn-md")?.style).toEqual({ backgroundColor: "color.ink" });
    expect(find(board, "btn-md")?.style).toEqual({ backgroundColor: "color.brand" });
  });

  it("turns a style change into one update of the whole states object, leaving the node and the other states alone", () => {
    const r = stateOps(board, "btn-md", "hover", made({ style: { opacity: 0.5 } }));
    expect(r).toEqual({
      ok: true,
      ops: [{ op: "update", nodeId: "btn-md", set: { states: { hover: { style: { backgroundColor: "color.ink", opacity: 0.5 } }, focus: { style: {} } } } }],
    });
    const after = apply(board, (r as { ops: BoardOperation[] }).ops);
    expect(find(after, "btn-md")?.style).toEqual({ backgroundColor: "color.brand" });
  });

  it("writes a whole width and height for a size, since a state's size can't be half given", () => {
    const r = stateOps(board, "btn-md", "hover", made({ size: { w: 130 } as never }));
    if (!r.ok) throw new Error(r.reason);
    const after = apply(board, r.ops);
    expect(find(after, "btn-md")?.states?.hover?.size).toEqual({ w: 130, h: 44 });
  });

  it("clearing a value takes it out of the state and keeps the state, even empty", () => {
    const r = stateOps(board, "btn-md", "hover", made({ style: { backgroundColor: null } as never }));
    if (!r.ok) throw new Error(r.reason);
    const after = apply(board, r.ops);
    expect(find(after, "btn-md")?.states?.hover).toEqual({});
  });

  it("says nothing changed as no operations, and refuses what a state can't hold with a reason", () => {
    expect(stateOps(board, "btn-md", "hover", made({ style: { backgroundColor: "color.ink" } }))).toEqual({ ok: true, ops: [] });
    for (const set of [{ name: "x" }, { text: "x" }, { component: { ref: "a" } }]) {
      const r = stateOps(board, "btn-md", "hover", made(set));
      expect(r.ok).toBe(false);
    }
    // clearing what the state doesn't override is refused with a reason rather than quietly doing nothing
    expect(stateOps(board, "btn-md", "hover", made({ style: { opacity: null } as never }))).toMatchObject({ ok: false });
    expect(stateOps(board, "btn-md", "loading", made({ style: { opacity: 1 } })).ok).toBe(false);
    expect(stateOps(board, "gone", "hover", made({ style: { opacity: 1 } })).ok).toBe(false);
  });
});

describe("what the inspector and Assets list say", () => {
  const index = idx();
  it("counts the instances on each board, and the counts add up to the list", () => {
    const list = instancesByComponent(project(), index);
    const primary = componentsOf(project()).find((c) => c.name === "Button / Primary")!;
    const mine = [...list.entries()].find(([c]) => c.name === primary.name)![1];
    const groups = usedBy(mine);
    expect(groups.reduce((s, g) => s + g.count, 0)).toBe(mine.length);
    expect(instancesWord(1)).toBe("1 instance");
    expect(instancesWord(14)).toBe("14 instances");
  });
  it("groups by the name before the slash, with the ungrouped last, and shortens names", () => {
    const g = groupComponents(index.components);
    expect(g.map((x) => x.label)).toEqual(["Button", "Other"]);
    expect(shortName(index.components[0]!)).toBe("Primary");
    expect(shortName(index.components[1]!)).toBe("Plain");
  });
  it("finds the component, variant and state a selection is on, and names the scope without the state", () => {
    const artboards = [index.components[0]!.artboard];
    const md = index.components[0]!.variants[0]!.node;
    const sel = selectionFor(artboards, 0, md, "hover")!;
    const located = locate(artboards, sel)!;
    const picks = componentPicks(index, located)!;
    expect(picks.variantIndex).toBe(0);
    expect(picks.state).toBe("hover");
    expect(picks.stateChoices.map((c) => c.label)).toEqual(["Default", "Hover", "Focus"]);
    expect(picks.sizeChoices.map((c) => c.label)).toEqual(["md", "lg"]);
    expect(scopeName(picks, md, "x")).toBe("Primary, md");
    expect(scopeName(picks, md.children[0]!, "Label")).toBe("Label");
    expect(scopeName(null, md, "fallback")).toBe("fallback");
    expect(componentPicks(undefined, located)).toBeNull();
  });
});

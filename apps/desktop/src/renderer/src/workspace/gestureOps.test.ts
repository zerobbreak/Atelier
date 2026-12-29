import { describe, expect, it } from "vitest";
import { applyBoardEdit, artboardsOf, findNode } from "@atelier/schema";
import type { Board, Node, Tokens } from "@atelier/schema";
import { makeProject } from "../test-utils.ts";
import type { Intent } from "../canvas/intents.ts";
import { freshNodeId, moveProblem, nextName, pinUnplaced, planIntent, shapeFillToken, textFontToken } from "./gestureOps.ts";
import type { Planned } from "./gestureOps.ts";
import { sizeBothOps } from "./fieldOps.ts";

const tokens: Tokens = {
  color: { paper: { light: "#ffffff", dark: "#111111" }, ink: { light: "#111111", dark: "#eeeeee" }, sand: { light: "#f5efe6", dark: "#222222" } },
  space: { "2": 8 },
  radius: { card: 12 },
  type: { display: { family: "Inter", size: 32, weight: 700, lineHeight: 40 }, body: { family: "Inter", size: 14, weight: 400, lineHeight: 20 } },
};

function n(id: string, extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra };
}

/** Two artboards (one with a saved place), the first holding a row of three parts and an empty frame. */
function board(): Board {
  return {
    id: "b1",
    kind: "screens",
    name: "Screens",
    chatIds: [],
    root: n("root", {
      children: [
        n("home", {
          size: { w: 400, h: 300 },
          responsive: { sm: { size: { w: 400, h: 500 } } },
          children: [
            n("a", { type: "text", text: "A" }),
            n("b", { children: [n("deep")] }),
            n("c"),
            n("empty"),
          ],
        }),
        n("about", { size: { w: 300, h: 200 } }),
        n("third", { size: { w: 300, h: 200 } }),
      ],
    }),
    layout: { home: { x: 10, y: 20 } },
  };
}

const placements = [
  { x: 10, y: 20 },
  { x: 490, y: 20 },
  { x: 870, y: 20 },
];

/** Plans an intent and applies the result to the board with the real engine, so a bad operation shows up as an error here. */
function run(b: Board, intent: Intent, t: Tokens = tokens): { planned: Planned; after: Board | null } {
  const planned = planIntent(b, intent, t);
  if (!planned.ok) return { planned, after: null };
  if (planned.ops.length === 0) return { planned, after: b };
  const project = makeProject({ boards: [b] });
  const result = applyBoardEdit(project, b.id, planned.ops);
  return { planned, after: result.project.boards[0]! };
}
const kids = (b: Board, id: string) => findNode(b.root, id)!.node.children.map((c) => c.id);

describe("moving a part", () => {
  it("moves a part later in its own frame (the engine counts after it is taken out)", () => {
    const { after } = run(board(), { kind: "move", nodeId: "a", parentId: "home", index: 3 });
    expect(kids(after!, "home")).toEqual(["b", "c", "a", "empty"]);
  });

  it("moves a part earlier", () => {
    const { after } = run(board(), { kind: "move", nodeId: "c", parentId: "home", index: 0 });
    expect(kids(after!, "home")).toEqual(["c", "a", "b", "empty"]);
  });

  it("moves it to the end of the frame when dropped past the last part", () => {
    const { after } = run(board(), { kind: "move", nodeId: "a", parentId: "home", index: 4 });
    expect(kids(after!, "home")).toEqual(["b", "c", "empty", "a"]);
  });

  it("moves a part into another frame, and into an empty one", () => {
    const into = run(board(), { kind: "move", nodeId: "a", parentId: "b", index: 0 }).after!;
    expect(kids(into, "b")).toEqual(["a", "deep"]);
    const empty = run(board(), { kind: "move", nodeId: "a", parentId: "empty", index: 0 }).after!;
    expect(kids(empty, "empty")).toEqual(["a"]);
  });

  it("selects the part that moved", () => {
    expect(run(board(), { kind: "move", nodeId: "a", parentId: "empty", index: 0 }).planned).toMatchObject({ ok: true, select: "a" });
  });

  it("dropping a part where it already is sends nothing", () => {
    expect(run(board(), { kind: "move", nodeId: "b", parentId: "home", index: 1 }).planned).toEqual({ ok: true, ops: [] });
    expect(run(board(), { kind: "move", nodeId: "b", parentId: "home", index: 2 }).planned).toEqual({ ok: true, ops: [] });
  });

  it("a part can't go into itself or into its own parts", () => {
    expect(run(board(), { kind: "move", nodeId: "b", parentId: "b", index: 0 }).planned).toMatchObject({ ok: false });
    expect(run(board(), { kind: "move", nodeId: "b", parentId: "deep", index: 0 }).planned).toMatchObject({ ok: false });
    expect(moveProblem(board(), "home", "deep")).toMatch(/into itself/);
  });

  it("only goes into a frame, and not into a part that is not there", () => {
    expect(moveProblem(board(), "c", "a")).toMatch(/Only a frame/);
    expect(moveProblem(board(), "c", "nope")).toMatch(/isn't on the board/);
    expect(moveProblem(board(), "nope", "home")).toMatch(/isn't on the board/);
    expect(moveProblem(board(), "root", "home")).toMatch(/root/);
  });

  it("an artboard moved into a frame stops being an artboard", () => {
    const { after } = run(board(), { kind: "move", nodeId: "about", parentId: "home", index: 4 });
    expect(artboardsOf(after!).map((a) => a.id)).toEqual(["home", "third"]);
    expect(kids(after!, "home")).toContain("about");
  });

  it("a text or component can't be dropped straight on a board that has frames: it would become a screen", () => {
    const b = board();
    b.root.children.push(n("note", { type: "text", text: "Note" }));
    expect(moveProblem(b, "a", "root")).toMatch(/Only frames/);
    expect(moveProblem(b, "c", "root")).toBeNull();
  });

  describe("when the root is the board's only artboard", () => {
    // The root has no frame child (a slot is not a frame), so the root itself is the one artboard.
    const solo = (): Board => ({
      id: "b1",
      kind: "screens",
      name: "Solo",
      chatIds: [],
      root: n("root", { size: { w: 320, h: 200 }, children: [n("t", { type: "text", text: "Hi" }), n("holder", { type: "slot", children: [n("inner")] })] }),
    });
    it("really is the only artboard", () => {
      expect(artboardsOf(solo()).map((a) => a.id)).toEqual(["root"]);
    });
    it("a frame can't be put straight on it: its other parts would become screens", () => {
      expect(moveProblem(solo(), "inner", "root")).toMatch(/screen is its root/);
    });
    it("a text can", () => {
      expect(moveProblem(solo(), "t", "root")).toBeNull();
    });
  });
});

describe("moving an artboard", () => {
  it("puts it at the new place, rounded, and pins the artboards that had no saved place", () => {
    const { after, planned } = run(board(), { kind: "move-artboard", nodeId: "about", x: 1200.4, y: -30.6, placements });
    expect(after!.layout).toEqual({ home: { x: 10, y: 20 }, about: { x: 1200, y: -31 }, third: { x: 870, y: 20 } });
    expect(planned).toMatchObject({ ok: true });
  });

  it("pins nothing for an artboard that already has a place, and moving it keeps the others where they are", () => {
    const { after } = run(board(), { kind: "move-artboard", nodeId: "home", x: 0, y: 0, placements });
    expect(after!.layout!["home"]).toEqual({ x: 0, y: 0 });
    expect(after!.layout!["about"]).toEqual({ x: 490, y: 20 });
    expect(after!.layout!["third"]).toEqual({ x: 870, y: 20 });
  });

  it("sends nothing when it stays where it is", () => {
    expect(run(board(), { kind: "move-artboard", nodeId: "home", x: 10, y: 20, placements }).planned).toEqual({ ok: true, ops: [] });
    expect(run(board(), { kind: "move-artboard", nodeId: "about", x: 490, y: 20, placements }).planned).toEqual({ ok: true, ops: [] });
  });

  it("only an artboard has a place", () => {
    expect(run(board(), { kind: "move-artboard", nodeId: "a", x: 1, y: 1, placements }).planned).toMatchObject({ ok: false });
  });

  it("refuses a place off the canvas", () => {
    expect(run(board(), { kind: "move-artboard", nodeId: "home", x: 5_000_000, y: 0, placements }).planned).toMatchObject({ ok: false });
    expect(run(board(), { kind: "move-artboard", nodeId: "home", x: Number.NaN, y: 0, placements }).planned).toMatchObject({ ok: false });
  });
});

describe("pinUnplaced", () => {
  it("pins by drawn place, skips saved places, duplicates and the artboard being placed", () => {
    expect(pinUnplaced(board(), placements)).toEqual([
      { op: "set_position", nodeId: "about", position: { x: 490, y: 20 } },
      { op: "set_position", nodeId: "third", position: { x: 870, y: 20 } },
    ]);
    expect(pinUnplaced(board(), placements, "about").map((o) => (o as { nodeId: string }).nodeId)).toEqual(["third"]);
  });
  it("leaves out an artboard with no drawn place yet", () => {
    expect(pinUnplaced(board(), [placements[0]!])).toEqual([]);
  });
});

describe("resizing", () => {
  it("sets width and height in one edit", () => {
    const { after } = run(board(), { kind: "resize", nodeId: "about", w: 320, h: 240, placements });
    expect(findNode(after!.root, "about")!.node.size).toEqual({ w: 320, h: 240 });
  });

  it("leaves a hug side alone when only the other changed", () => {
    const { after } = run(board(), { kind: "resize", nodeId: "b", w: 120, placements });
    expect(findNode(after!.root, "b")!.node.size).toEqual({ w: 120, h: "hug" });
  });

  it("an artboard resized from a top or left handle keeps its far corner by moving, and pins the others", () => {
    const { after } = run(board(), { kind: "resize", nodeId: "about", w: 340, h: 220, x: 450, y: 0, placements });
    expect(after!.layout!["about"]).toEqual({ x: 450, y: 0 });
    expect(after!.layout!["third"]).toEqual({ x: 870, y: 20 });
    expect(findNode(after!.root, "about")!.node.size).toEqual({ w: 340, h: 220 });
  });

  it("changes the override both sides come from with ONE operation, so neither is lost", () => {
    // `home` is 400 wide, so its small-screen override sets both sides.
    const planned = sizeBothOps(board(), "home", { w: 380, h: 520 });
    expect(planned).toMatchObject({ ok: true });
    if (!planned.ok) throw new Error();
    expect(planned.ops).toHaveLength(1);
    const { after } = run(board(), { kind: "resize", nodeId: "home", w: 380, h: 520, placements });
    const home = findNode(after!.root, "home")!.node;
    expect(home.responsive).toEqual({ sm: { size: { w: 380, h: 520 } } });
    expect(home.size).toEqual({ w: 400, h: 300 });
  });

  it("an override keeps the side that did not change", () => {
    const b = board();
    const home = findNode(b.root, "home")!.node;
    home.responsive = { sm: { size: { w: 390, h: 500 } } };
    const { after } = run(b, { kind: "resize", nodeId: "home", w: 380, h: 500, placements });
    const next = findNode(after!.root, "home")!.node;
    expect(next.responsive).toEqual({ sm: { size: { w: 380, h: 500 } } });
    expect(next.size).toEqual({ w: 400, h: 300 });
  });

  it("sends nothing when the size did not change, and refuses a size it can't draw", () => {
    expect(run(board(), { kind: "resize", nodeId: "about", w: 300, h: 200, placements }).planned).toEqual({ ok: true, ops: [] });
    expect(run(board(), { kind: "resize", nodeId: "about", w: 99_999, placements }).planned).toMatchObject({ ok: false });
    expect(run(board(), { kind: "resize", nodeId: "gone", w: 10, placements }).planned).toMatchObject({ ok: false });
  });
});

describe("inserting", () => {
  it("a frame inside a frame, at the place shown, with the default size", () => {
    const { after, planned } = run(board(), { kind: "insert", what: "frame", id: "new-1", parentId: "home", index: 1 });
    expect(kids(after!, "home")).toEqual(["a", "new-1", "b", "c", "empty"]);
    expect(findNode(after!.root, "new-1")!.node).toMatchObject({ type: "frame", size: { w: 160, h: 120 }, name: "Frame 1" });
    expect(planned).toMatchObject({ ok: true, select: "new-1" });
  });

  it("a dragged size replaces the default", () => {
    const { after } = run(board(), { kind: "insert", what: "frame", id: "new-1", parentId: "empty", index: 0, w: 220, h: 64 });
    expect(findNode(after!.root, "new-1")!.node.size).toEqual({ w: 220, h: 64 });
  });

  it("a shape is a frame filled with a colour the project has, 96 by 96", () => {
    const { after } = run(board(), { kind: "insert", what: "shape", id: "s", parentId: "empty", index: 0 });
    const shape = findNode(after!.root, "s")!.node;
    expect(shape).toMatchObject({ type: "frame", size: { w: 96, h: 96 }, name: "Shape 1" });
    expect(shape.style).toEqual({ backgroundColor: "color.ink" });
    expect(Object.keys(tokens.color)).toContain("ink");
  });

  it("a shape needs a colour in the brain, and says so when there is none", () => {
    const planned = planIntent(board(), { kind: "insert", what: "shape", id: "s", parentId: "empty", index: 0 }, { ...tokens, color: {} });
    expect(planned).toMatchObject({ ok: false });
    expect((planned as { reason: string }).reason).toMatch(/colour/);
  });

  it("text hugs its words and uses the body type", () => {
    const { after } = run(board(), { kind: "insert", what: "text", id: "t", parentId: "home", index: 4 });
    expect(findNode(after!.root, "t")!.node).toMatchObject({ type: "text", text: "Text", size: { w: "hug", h: "hug" }, style: { font: "type.body" } });
  });

  it("text in a project with no type tokens has no font", () => {
    const planned = planIntent(board(), { kind: "insert", what: "text", id: "t", parentId: "home", index: 0 }, { ...tokens, type: {} });
    expect(planned).toMatchObject({ ok: true });
    if (!planned.ok) throw new Error();
    expect(planned.ops[0]).toMatchObject({ node: { style: {} } });
  });

  it("a component instance refers to the component by name", () => {
    const { after } = run(board(), { kind: "insert", what: "component", id: "i", parentId: "empty", index: 0, component: "Button" });
    expect(findNode(after!.root, "i")!.node).toMatchObject({ type: "component", name: "Button", component: { ref: "Button" } });
  });

  it("an index that is too big goes last", () => {
    const { after } = run(board(), { kind: "insert", what: "frame", id: "x", parentId: "home", index: 99 });
    expect(kids(after!, "home").at(-1)).toBe("x");
  });

  it("doesn't put text or a component straight on a board with frames", () => {
    expect(run(board(), { kind: "insert", what: "text", id: "t", parentId: "root", index: 0 }).planned).toMatchObject({ ok: false });
    expect(run(board(), { kind: "insert", what: "component", id: "t", parentId: "root", index: 0, component: "Card" }).planned).toMatchObject({ ok: false });
  });

  it("a frame inserted straight on the board is a new artboard", () => {
    const { after } = run(board(), { kind: "insert", what: "frame", id: "f", parentId: "root", index: 3 });
    expect(artboardsOf(after!).map((a) => a.id)).toEqual(["home", "about", "third", "f"]);
  });

  it("refuses a frame that is gone, and a part that can't hold others", () => {
    expect(run(board(), { kind: "insert", what: "frame", id: "x", parentId: "nope", index: 0 }).planned).toMatchObject({ ok: false });
    expect(run(board(), { kind: "insert", what: "frame", id: "x", parentId: "a", index: 0 }).planned).toMatchObject({ ok: false });
  });

  it("on a board whose root is its only artboard, a frame can go on the root (it becomes a screen)", () => {
    const solo: Board = { id: "b1", kind: "screens", name: "Solo", chatIds: [], root: n("root", { children: [n("t", { type: "text", text: "Hi" })] }) };
    expect(artboardsOf(solo).map((a) => a.id)).toEqual(["root"]);
    const { after } = run(solo, { kind: "insert", what: "frame", id: "f", parentId: "root", index: 1 });
    expect(artboardsOf(after!).map((a) => a.id)).toEqual(["t", "f"]);
  });

  it("text inside the only artboard is fine", () => {
    const solo: Board = { id: "b1", kind: "screens", name: "Solo", chatIds: [], root: n("root", { children: [n("t", { type: "text", text: "Hi" })] }) };
    const { after } = run(solo, { kind: "insert", what: "text", id: "t2", parentId: "root", index: 1 });
    expect(artboardsOf(after!).map((a) => a.id)).toEqual(["root"]);
  });
});

describe("a new artboard", () => {
  it("is 390 by 844 at the place drawn, and the other artboards keep their places", () => {
    const { after } = run(board(), { kind: "new-artboard", id: "screen", x: 1500.2, y: 40, placements });
    expect(artboardsOf(after!).map((a) => a.id)).toEqual(["home", "about", "third", "screen"]);
    expect(findNode(after!.root, "screen")!.node.size).toEqual({ w: 390, h: 844 });
    expect(after!.layout).toEqual({ home: { x: 10, y: 20 }, about: { x: 490, y: 20 }, third: { x: 870, y: 20 }, screen: { x: 1500, y: 40 } });
  });

  it("takes a dragged size", () => {
    const { after } = run(board(), { kind: "new-artboard", id: "screen", x: 0, y: 0, w: 600, h: 400, placements });
    expect(findNode(after!.root, "screen")!.node.size).toEqual({ w: 600, h: 400 });
  });

  it("the first frame of an empty board needs no place", () => {
    const empty: Board = { id: "b1", kind: "screens", name: "New", chatIds: [], root: n("root", { size: { w: 1280, h: 800 } }) };
    const { after, planned } = run(empty, { kind: "new-artboard", id: "first", x: 0, y: 0, placements: [] });
    expect(planned).toMatchObject({ ok: true, select: "first" });
    expect(artboardsOf(after!).map((a) => a.id)).toEqual(["first"]);
    expect(after!.layout).toBeUndefined();
  });

  it("is refused beside a root that is itself the only artboard", () => {
    const solo: Board = { id: "b1", kind: "screens", name: "Solo", chatIds: [], root: n("root", { children: [n("t", { type: "text", text: "Hi" })] }) };
    const planned = planIntent(solo, { kind: "new-artboard", id: "x", x: 0, y: 0, placements: [{ x: 0, y: 0 }] }, tokens);
    expect(planned).toMatchObject({ ok: false });
    expect((planned as { reason: string }).reason).toMatch(/root/);
  });

  it("names it after the frames already there", () => {
    const first = run(board(), { kind: "new-artboard", id: "s1", x: 0, y: 0, placements }).after!;
    expect(findNode(first.root, "s1")!.node.name).toBe("Frame 1");
    const second = run(first, { kind: "new-artboard", id: "s2", x: 0, y: 0, placements: [...placements, { x: 0, y: 0 }] }).after!;
    expect(findNode(second.root, "s2")!.node.name).toBe("Frame 2");
  });
});

describe("text", () => {
  it("changes the words and keeps them exactly as typed", () => {
    const { after } = run(board(), { kind: "text", nodeId: "a", text: "  Hello\nthere " });
    expect(findNode(after!.root, "a")!.node.text).toBe("  Hello\nthere ");
  });
  it("sends nothing for the same words", () => {
    expect(run(board(), { kind: "text", nodeId: "a", text: "A" }).planned).toEqual({ ok: true, ops: [] });
  });
});

describe("ids, names and tokens", () => {
  it("makes ids the engine accepts and that nothing uses", () => {
    const b = board();
    const id = freshNodeId(b, "frame", () => 0);
    expect(id).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
    const taken = freshNodeId(b, "home", () => 0.5);
    expect(findNode(b.root, taken)).toBeNull();
  });
  it("skips ids that are taken", () => {
    const b = board();
    b.root.children.push(n("frame-aaaaa"));
    expect(freshNodeId(b, "frame", () => 0)).not.toBe("frame-aaaaa");
  });
  it("counts names up", () => {
    const b = board();
    expect(nextName(b, "Frame")).toBe("Frame 1");
    findNode(b.root, "c")!.node.name = "Frame 7";
    expect(nextName(b, "Frame")).toBe("Frame 8");
  });
  it("picks a brand-like fill, else the first colour that isn't white", () => {
    expect(shapeFillToken(tokens)).toBe("color.ink");
    expect(shapeFillToken({ ...tokens, color: { ...tokens.color, accent: { light: "#ff0000", dark: "#ff0000" } } })).toBe("color.accent");
    expect(shapeFillToken({ ...tokens, color: {} })).toBeNull();
    expect(shapeFillToken({ ...tokens, color: { only: { light: "#ffffff", dark: "#000" } } })).toBe("color.only");
  });
  it("picks the body type, else the first", () => {
    expect(textFontToken(tokens)).toBe("type.body");
    expect(textFontToken({ ...tokens, type: { display: tokens.type["display"]! } })).toBe("type.display");
    expect(textFontToken({ ...tokens, type: {} })).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import type { Node } from "@atelier/schema";
import { autoScrollDelta, remapOpen, ROW_HEIGHT, rowDrop, siblingMove } from "./layersDnd.ts";
import { buildRows, rowKey } from "./layersTree.ts";

const n = (id: string, children: Node[] = [], extra: Partial<Node> = {}): Node => ({
  id,
  type: "frame",
  name: id,
  size: { w: "hug", h: "hug" },
  style: {},
  children,
  ...extra,
});
const text = (id: string) => n(id, [], { type: "text", text: id });

// A root with two artboards: "home" (header > title; list > a, b; note) and "about" (body).
const build = () => {
  const home = n("home", [n("header", [text("title")]), n("list", [text("a"), text("b")]), text("note")]);
  const about = n("about", [text("body")]);
  const root = n("root", [home, about]);
  return { root, home, about, artboards: [home, about] };
};
const open = (...keys: string[]) => new Set(keys);
const allOpen = open(rowKey(0, []), rowKey(0, [0]), rowKey(0, [1]), rowKey(1, []));
const rowsOf = (artboards: Node[], keys = allOpen) => buildRows(artboards, keys, "").rows;
const at = (rows: ReturnType<typeof rowsOf>, label: string) => rows.findIndex((r) => r.label === label);

describe("rowDrop", () => {
  it("a frame's row: the top quarter is before it, the middle is into it", () => {
    const { artboards, root } = build();
    const rows = rowsOf(artboards);
    const list = at(rows, "list");
    expect(rowDrop(rows, list, 2, root)).toMatchObject({ parentId: "home", index: 1, indicator: { type: "line", row: list, edge: "top" } });
    expect(rowDrop(rows, list, ROW_HEIGHT / 2, root)).toMatchObject({ parentId: "list", index: 2, indicator: { type: "into", row: list } });
  });

  it("the bottom quarter of an open frame is its first child; of a closed one, after it", () => {
    const { artboards, root } = build();
    const rows = rowsOf(artboards);
    const list = at(rows, "list");
    expect(rowDrop(rows, list, ROW_HEIGHT - 2, root)).toMatchObject({ parentId: "list", index: 0, indicator: { type: "line", edge: "bottom", depth: 2 } });
    const closed = rowsOf(artboards, open(rowKey(0, []), rowKey(1, [])));
    const header = at(closed, "header");
    expect(rowDrop(closed, header, ROW_HEIGHT - 2, root)).toMatchObject({ parentId: "home", index: 1, indicator: { edge: "bottom", depth: 1 } });
  });

  it("a part that can't hold others has two halves: before and after", () => {
    const { artboards, root } = build();
    const rows = rowsOf(artboards);
    const b = at(rows, "b");
    expect(rowDrop(rows, b, 4, root)).toMatchObject({ parentId: "list", index: 1, indicator: { edge: "top" } });
    expect(rowDrop(rows, b, 20, root)).toMatchObject({ parentId: "list", index: 2, indicator: { edge: "bottom" } });
  });

  it("artboards sit on the root; dropping beside one is a place among them", () => {
    const { artboards, root } = build();
    const rows = rowsOf(artboards);
    const about = at(rows, "about");
    expect(rowDrop(rows, about, 1, root)).toMatchObject({ parentId: "root", index: 1 });
    expect(rowDrop(rows, about, ROW_HEIGHT - 1, root)).toMatchObject({ parentId: "about", index: 0 }); // open: first child
  });

  it("beside a root that is its own artboard means into it", () => {
    const solo = n("root", [text("t")]);
    const rows = buildRows([solo], open(rowKey(0, [])), "").rows;
    expect(rowDrop(rows, 0, 2, solo)).toMatchObject({ parentId: "root", index: 1, indicator: { type: "into" } });
    expect(rowDrop(rows, 0, ROW_HEIGHT / 2, solo)).toMatchObject({ parentId: "root", index: 1, indicator: { type: "into" } });
  });

  it("a row that isn't there is nothing", () => {
    const { artboards, root } = build();
    expect(rowDrop(rowsOf(artboards), 99, 0, root)).toBeNull();
  });
});

describe("siblingMove (Alt+Up and Alt+Down)", () => {
  it("steps one place among the siblings, counting the part itself", () => {
    const { artboards, root } = build();
    const rows = rowsOf(artboards);
    expect(siblingMove(rows, at(rows, "b"), root, -1)).toEqual({ parentId: "list", index: 0 });
    expect(siblingMove(rows, at(rows, "a"), root, 1)).toEqual({ parentId: "list", index: 2 });
  });

  it("stops at the first and last place", () => {
    const { artboards, root } = build();
    const rows = rowsOf(artboards);
    expect(siblingMove(rows, at(rows, "a"), root, -1)).toBeNull();
    expect(siblingMove(rows, at(rows, "b"), root, 1)).toBeNull();
  });

  it("works for artboards, among the root's children", () => {
    const { artboards, root } = build();
    const rows = rowsOf(artboards);
    expect(siblingMove(rows, at(rows, "home"), root, 1)).toEqual({ parentId: "root", index: 2 });
    expect(siblingMove(rows, at(rows, "about"), root, -1)).toEqual({ parentId: "root", index: 0 });
    expect(siblingMove(rows, at(rows, "home"), root, -1)).toBeNull();
  });

  it("a root that is its own artboard has no siblings", () => {
    const solo = n("root", [text("t")]);
    const rows = buildRows([solo], open(rowKey(0, [])), "").rows;
    expect(siblingMove(rows, 0, solo, 1)).toBeNull();
  });
});

describe("autoScrollDelta", () => {
  it("is zero in the middle and scrolls faster the closer to an edge", () => {
    expect(autoScrollDelta(150, 100, 300)).toBe(0);
    expect(autoScrollDelta(120, 100, 300)).toBeLessThan(0);
    expect(autoScrollDelta(101, 100, 300)).toBeLessThan(autoScrollDelta(130, 100, 300));
    expect(autoScrollDelta(290, 100, 300)).toBeGreaterThan(0);
  });

  it("keeps scrolling when the pointer has left the tree, at the top speed, and ignores an empty box", () => {
    expect(autoScrollDelta(0, 100, 300)).toBe(-18);
    expect(autoScrollDelta(500, 100, 300)).toBe(18);
    expect(autoScrollDelta(10, 100, 100)).toBe(0);
  });
});

describe("remapOpen", () => {
  it("carries an open row to where its part is now", () => {
    const before = build();
    // "list" (artboard 0, child 1) is open. Then "list" moves to the first place.
    const o = open(rowKey(0, [1]));
    const after = build();
    after.home.children = [after.home.children[1]!, after.home.children[0]!, after.home.children[2]!];
    const next = remapOpen(before.artboards, after.artboards, o);
    expect([...next]).toEqual([rowKey(0, [0])]);
  });

  it("returns the same set when nothing moved, and drops rows whose part is gone", () => {
    const before = build();
    const o = open(rowKey(0, []), rowKey(0, [1]));
    expect(remapOpen(before.artboards, build().artboards, o)).toBe(o);
    const after = build();
    after.home.children = [after.home.children[0]!, after.home.children[2]!];
    expect([...remapOpen(before.artboards, after.artboards, o)]).toEqual([rowKey(0, [])]);
  });

  it("follows a part that went into another artboard", () => {
    const before = build();
    const o = open(rowKey(0, [1]));
    const after = build();
    const list = after.home.children.splice(1, 1)[0]!;
    after.about.children.push(list);
    expect([...remapOpen(before.artboards, after.artboards, o)]).toEqual([rowKey(1, [1])]);
  });
});

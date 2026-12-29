import { describe, expect, it } from "vitest";
import type { Node } from "@atelier/schema";
import { locate } from "../canvas/selection.ts";
import { buildRows, MAX_TREE_NODES, moveActive, pathKeys, rowKey, selectedKey, typeAhead } from "./layersTree.ts";

const n = (id: string, children: Node[] = [], extra: Partial<Node> = {}): Node => ({
  id,
  type: "frame",
  name: id,
  size: { w: "hug", h: "hug" },
  style: {},
  children,
  ...extra,
});

const art1 = n("art1", [n("header", [n("title", [], { type: "text" })]), n("list", [n("a"), n("b", [n("deep")])]), n("footer", [], { type: "slot" })]);
const art2 = n("art2", [n("only")]);
const artboards = [art1, art2];
const open = (...keys: string[]) => new Set(keys);
const labels = (rows: { label: string }[]) => rows.map((r) => r.label);

describe("buildRows", () => {
  it("shows every artboard and nothing else when nothing is open", () => {
    const { rows, total } = buildRows(artboards, open(), "");
    expect(labels(rows)).toEqual(["art1", "art2"]);
    expect(rows.every((r) => r.depth === 0 && r.kind === "artboard")).toBe(true);
    expect(rows[0]).toMatchObject({ hasChildren: true, expanded: false, posInSet: 1, setSize: 2 });
    expect(total).toBe(10);
  });

  it("opens only what is expanded, in order, with levels, kinds and sibling positions", () => {
    const { rows } = buildRows(artboards, open(rowKey(0, []), rowKey(0, [1])), "");
    expect(labels(rows)).toEqual(["art1", "header", "list", "a", "b", "footer", "art2"]);
    const list = rows.find((r) => r.label === "list")!;
    expect(list).toMatchObject({ depth: 1, expanded: true, posInSet: 2, setSize: 3, parentKey: rowKey(0, []) });
    expect(rows.find((r) => r.label === "footer")?.kind).toBe("slot");
    expect(rows.find((r) => r.label === "b")).toMatchObject({ hasChildren: true, expanded: false, setSize: 2 });
  });

  it("ignores an expansion whose parent is closed", () => {
    const { rows } = buildRows(artboards, open(rowKey(0, [1])), "");
    expect(labels(rows)).toEqual(["art1", "art2"]);
  });

  it("filters by name and keeps the parents of every match, all open", () => {
    const { rows } = buildRows(artboards, open(), "DEEP");
    expect(labels(rows)).toEqual(["art1", "list", "b", "deep"]);
    expect(rows.map((r) => r.expanded)).toEqual([true, true, true, false]);
    expect(buildRows(artboards, open(), "zzz").rows).toEqual([]);
  });

  it("gives nameless nodes a name that a filter can match", () => {
    const nameless = n("x", [], { name: "" });
    expect(labels(buildRows([n("art", [nameless])], open(), "unnamed").rows)).toEqual(["art", "Unnamed frame"]);
  });

  it("gives repeated ids different keys", () => {
    const { rows } = buildRows([n("same", [n("same")])], open(rowKey(0, [])), "");
    expect(new Set(rows.map((r) => r.key)).size).toBe(2);
  });

  it("copes with odd children and stops walking a huge tree", () => {
    const odd = { id: "odd", type: "frame", name: "odd", children: [null, 5, "x", { id: "ok", name: "ok" }] } as unknown as Node;
    expect(labels(buildRows([odd], open(rowKey(0, [])), "").rows)).toEqual(["odd", "ok"]);
    const wide = n("wide", Array.from({ length: MAX_TREE_NODES + 10 }, (_, i) => n(`c${i}`)));
    const built = buildRows([wide], open(rowKey(0, [])), "");
    expect(built.truncated).toBe(true);
    expect(built.total).toBe(MAX_TREE_NODES);
  });

  it("handles 5,000 layers without trouble", () => {
    const big = n("big", Array.from({ length: 50 }, (_, i) => n(`g${i}`, Array.from({ length: 99 }, (_, j) => n(`n${i}-${j}`)))));
    const closed = buildRows([big], open(), "");
    expect(closed.rows).toHaveLength(1);
    expect(closed.total).toBe(5001);
    const all = new Set<string>([rowKey(0, [])]);
    for (let i = 0; i < 50; i++) all.add(rowKey(0, [i]));
    expect(buildRows([big], all, "").rows).toHaveLength(5001);
  });
});

describe("selection keys", () => {
  const at = (id: string, artboardId: string, artboardIndex: number) => locate(artboards, { id, artboardId, artboardIndex })!;

  it("lists every row that must be open to show the selection", () => {
    expect(pathKeys(at("deep", "art1", 0))).toEqual([rowKey(0, []), rowKey(0, [1]), rowKey(0, [1, 1])]);
    expect(pathKeys(at("art2", "art2", 1))).toEqual([rowKey(1, [])]);
    expect(selectedKey(at("deep", "art1", 0))).toBe(rowKey(0, [1, 1, 0]));
    expect(selectedKey(null)).toBeNull();
  });

  it("opens the selection when those keys are expanded", () => {
    const keys = new Set(pathKeys(at("deep", "art1", 0)));
    const { rows } = buildRows(artboards, keys, "");
    expect(rows.find((r) => r.key === selectedKey(at("deep", "art1", 0)))?.label).toBe("deep");
  });
});

describe("keyboard rules", () => {
  const rows = buildRows(artboards, open(rowKey(0, []), rowKey(0, [1])), "").rows; // art1 header list a b footer art2

  it("moves up, down, to the first and to the last row, stopping at the ends", () => {
    expect(moveActive(rows, 0, { type: "next" }).active).toBe(1);
    expect(moveActive(rows, 0, { type: "prev" }).active).toBe(0);
    expect(moveActive(rows, 6, { type: "next" }).active).toBe(6);
    expect(moveActive(rows, 3, { type: "first" }).active).toBe(0);
    expect(moveActive(rows, 3, { type: "last" }).active).toBe(6);
  });

  it("Right opens a closed row, then goes to its first child; Left closes, then goes to the parent", () => {
    const header = rows.findIndex((r) => r.label === "header");
    expect(moveActive(rows, header, { type: "right" })).toEqual({ active: header, toggle: { key: rows[header]!.key, open: true } });
    const list = rows.findIndex((r) => r.label === "list");
    expect(moveActive(rows, list, { type: "right" })).toEqual({ active: list + 1, toggle: null });
    expect(moveActive(rows, list, { type: "left" })).toEqual({ active: list, toggle: { key: rows[list]!.key, open: false } });
    const a = rows.findIndex((r) => r.label === "a");
    expect(moveActive(rows, a, { type: "left" })).toEqual({ active: list, toggle: null });
    expect(moveActive(rows, a, { type: "right" })).toEqual({ active: a, toggle: null });
    expect(moveActive(rows, 0, { type: "left" })).toEqual({ active: 0, toggle: { key: rows[0]!.key, open: false } });
  });

  it("does nothing with no rows", () => {
    expect(moveActive([], 0, { type: "next" })).toEqual({ active: 0, toggle: null });
  });

  it("type-ahead finds the next row that starts with the text, wrapping round", () => {
    const find = (from: number, prefix: string, includeFrom = false) => typeAhead(rows, from, prefix, includeFrom);
    expect(rows[find(0, "li")]!.label).toBe("list");
    expect(rows[find(0, "A")]!.label).toBe("a");
    expect(rows[find(5, "a")]!.label).toBe("art2");
    expect(rows[find(6, "art")]!.label).toBe("art1");
    expect(rows[find(1, "header", true)]!.label).toBe("header");
    expect(find(0, "zzz")).toBe(-1);
    expect(find(0, "")).toBe(-1);
  });
});

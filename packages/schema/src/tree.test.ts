import { describe, expect, it } from "vitest";
import { ancestorsOf, artboardsOf, duplicateNodeIds, findNode, walkNodes, type Board, type Node, type NodeLocation } from "./index.ts";

function node(id: string, children: Node[] = [], type: Node["type"] = "frame"): Node {
  return { id, type, name: id, size: { w: "hug", h: "hug" }, style: {}, children };
}

function board(root: Node): Board {
  return { id: "b", kind: "screens", name: "B", root, chatIds: [] };
}

//        r
//      /   \
//     a     d
//    / \     \
//   b   c     e
const sample = () => node("r", [node("a", [node("b"), node("c")]), node("d", [node("e")])]);

describe("walkNodes", () => {
  it("visits in pre-order with parent, index and path", () => {
    const locs = [...walkNodes(sample())];
    expect(locs.map((l) => l.node.id)).toEqual(["r", "a", "b", "c", "d", "e"]);
    const byId = new Map(locs.map((l) => [l.node.id, l]));
    expect(byId.get("r")).toMatchObject({ parent: null, index: 0, path: [] });
    expect(byId.get("c")).toMatchObject({ index: 1, path: [0, 1] });
    expect(byId.get("c")!.parent!.id).toBe("a");
    expect(byId.get("e")).toMatchObject({ index: 0, path: [1, 0] });
    expect(byId.get("d")).toMatchObject({ index: 1, path: [1] });
  });

  it("does not descend into states or responsive overrides", () => {
    const root = node("r", [node("a")]);
    root.states = { hover: { children: [node("hidden")] } };
    root.responsive = { sm: { children: [node("hidden2")] } };
    expect([...walkNodes(root)].map((l) => l.node.id)).toEqual(["r", "a"]);
  });

  it("walks a 5,000-node wide tree", () => {
    const kids = Array.from({ length: 5000 }, (_, i) => node(`k${i}`));
    const locs = [...walkNodes(node("root", kids))];
    expect(locs).toHaveLength(5001);
    expect(locs[1]!.node.id).toBe("k0");
    expect(locs[5000]!.node.id).toBe("k4999");
    expect(locs[5000]!.path).toEqual([4999]);
  });

  it("walks a 64-deep tree, and a far deeper one without recursing", () => {
    for (const depth of [64, 20000]) {
      let n = node("leaf");
      for (let i = 1; i < depth; i++) n = node(`n${i}`, [n]);
      let count = 0;
      let last: NodeLocation | undefined;
      for (const loc of walkNodes(n)) {
        count++;
        last = loc;
      }
      expect(count).toBe(depth);
      expect(last!.node.id).toBe("leaf");
      expect(last!.path).toHaveLength(depth - 1);
    }
  });

  it("copes with a missing children array and non-object children", () => {
    const odd = { id: "r", type: "frame", name: "r", size: { w: 1, h: 1 }, style: {} } as unknown as Node;
    expect([...walkNodes(odd)].map((l) => l.node.id)).toEqual(["r"]);
    const mixed = node("r", [null, "x", 3, node("ok")] as unknown as Node[]);
    const locs = [...walkNodes(mixed)];
    expect(locs.map((l) => l.node.id)).toEqual(["r", "ok"]);
    expect(locs[1]).toMatchObject({ index: 3, path: [3] });
    expect([...walkNodes(null as unknown as Node)]).toEqual([]);
  });
});

describe("findNode", () => {
  it("finds the root, a nested node and returns null for a miss", () => {
    const root = sample();
    expect(findNode(root, "r")).toMatchObject({ parent: null, path: [] });
    expect(findNode(root, "e")).toMatchObject({ path: [1, 0], index: 0 });
    expect(findNode(root, "e")!.parent!.id).toBe("d");
    expect(findNode(root, "zzz")).toBeNull();
  });

  it("returns the first match in pre-order when ids repeat", () => {
    const root = node("r", [node("a", [node("x")]), node("x")]);
    expect(findNode(root, "x")!.path).toEqual([0, 0]);
  });
});

describe("ancestorsOf", () => {
  it("lists ancestors root first, excluding the node", () => {
    const root = sample();
    expect(ancestorsOf(root, "c").map((n) => n.id)).toEqual(["r", "a"]);
    expect(ancestorsOf(root, "a").map((n) => n.id)).toEqual(["r"]);
  });
  it("is empty for the root and for an unknown id", () => {
    const root = sample();
    expect(ancestorsOf(root, "r")).toEqual([]);
    expect(ancestorsOf(root, "nope")).toEqual([]);
  });
  it("works on a deep chain", () => {
    let n = node("leaf");
    for (let i = 1; i < 64; i++) n = node(`n${i}`, [n]);
    const a = ancestorsOf(n, "leaf");
    expect(a).toHaveLength(63);
    expect(a[0]).toBe(n);
  });
});

describe("duplicateNodeIds", () => {
  it("is empty when ids are unique", () => {
    expect(duplicateNodeIds(sample())).toEqual([]);
  });
  it("lists each duplicate once, however many times it repeats", () => {
    const root = node("r", [node("x", [node("y")]), node("y"), node("x"), node("x"), node("r")]);
    expect(duplicateNodeIds(root).sort()).toEqual(["r", "x", "y"]);
  });
});

describe("artboardsOf", () => {
  it("returns every direct child when at least one is a frame", () => {
    const root = node("r", [node("a"), node("t", [], "text"), node("c", [], "component")]);
    expect(artboardsOf(board(root)).map((n) => n.id)).toEqual(["a", "t", "c"]);
  });
  it("returns every direct child when only the last one is a frame", () => {
    const root = node("r", [node("t", [], "text"), node("f")]);
    expect(artboardsOf(board(root)).map((n) => n.id)).toEqual(["t", "f"]);
  });
  it("returns the root alone when no direct child is a frame", () => {
    const root = node("r", [node("t", [], "text"), node("c", [], "component"), node("s", [], "slot")]);
    expect(artboardsOf(board(root))).toEqual([root]);
  });
  it("a frame deeper down does not make its ancestors' siblings artboards", () => {
    const root = node("r", [node("t", [node("deep")], "text")]);
    expect(artboardsOf(board(root))).toEqual([root]);
  });
  it("returns the root alone for an empty root", () => {
    const root = node("r");
    expect(artboardsOf(board(root))).toEqual([root]);
  });
  it("returns nothing for a board with no usable root", () => {
    expect(artboardsOf({} as unknown as Board)).toEqual([]);
    expect(artboardsOf(null as unknown as Board)).toEqual([]);
    expect(artboardsOf({ root: "x" } as unknown as Board)).toEqual([]);
  });
  it("copes with a root that has no children array", () => {
    const root = { id: "r", type: "frame", name: "r", size: { w: 1, h: 1 }, style: {} } as unknown as Node;
    expect(artboardsOf(board(root))).toEqual([root]);
  });
});

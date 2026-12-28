import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  applyBoardOperations,
  artboardsOf,
  Board,
  BOARD_LIMITS,
  BoardOperation,
  BoardOpError,
  createBoard,
  createEmptyProject,
  type Node,
  type Project,
} from "./index.ts";

// --- Builders ----------------------------------------------------------------------------------

function n(id: string, children: Node[] = [], extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children, ...extra };
}

//   root
//   ├─ screenA ── title (text), body ── button
//   └─ screenB
function mainBoard(): Board {
  return {
    id: "main",
    kind: "screens",
    name: "Main",
    chatIds: [],
    layout: { screenA: { x: 0, y: 0 }, screenB: { x: 500, y: 0 } },
    root: n("root", [n("screenA", [n("title", [], { type: "text", text: "Hello" }), n("body", [n("button")])]), n("screenB")]),
  };
}

function makeProject(boards: Board[] = [mainBoard()]): Project {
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
    boards,
  };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** Applies to board "main" of a deep-frozen project with deep-frozen operations, so any change to an input throws. */
function run(ops: BoardOperation[], project: Project = makeProject()) {
  return applyBoardOperations(deepFreeze(project), "main", deepFreeze(ops));
}

function boardOf(project: Project, id = "main"): Board {
  const found = project.boards.find((b) => b.id === id);
  if (!found) throw new Error(`no board ${id}`);
  return found;
}

function preorder(node: Node): string[] {
  return [node.id, ...node.children.flatMap(preorder)];
}

function find(root: Node, id: string): Node {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.id === id) return node;
    stack.push(...node.children);
  }
  throw new Error(`no node ${id}`);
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

/** A chain of `count` frames, each inside the previous one. */
function chain(prefix: string, count: number): Node {
  let node = n(`${prefix}${count}`);
  for (let i = count - 1; i >= 1; i--) node = n(`${prefix}${i}`, [node]);
  return node;
}

// --- JSON Schema -------------------------------------------------------------------------------

describe("BoardOperation as a tool schema", () => {
  it("converts to JSON Schema, recursive Node included, and keeps the descriptions", () => {
    const single = z.toJSONSchema(BoardOperation, { io: "input" });
    const many = z.toJSONSchema(z.array(BoardOperation), { io: "input" });
    const text = JSON.stringify(single);
    expect(JSON.stringify(many)).toContain("Delete a node and everything inside it.");
    expect(text).toContain("Delete a node and everything inside it.");
    expect(text).toContain("Merged by key into the existing style");
    expect(text).toContain("can't be patched");
    // the recursive Node is expressed with references, not inlined forever
    expect(text).toContain("$ref");
    expect(text).toContain('"children"');
  });

  it("describes every top-level field of every operation", () => {
    const schema = z.toJSONSchema(BoardOperation, { io: "input" }) as {
      oneOf?: Array<{ properties: Record<string, { description?: string }> }>;
      anyOf?: Array<{ properties: Record<string, { description?: string }> }>;
    };
    const branches = schema.oneOf ?? schema.anyOf ?? [];
    expect(branches).toHaveLength(10);
    for (const branch of branches) {
      for (const [name, prop] of Object.entries(branch.properties)) {
        expect(prop.description, `property ${name}`).toBeTruthy();
      }
    }
  });

  it("accepts plain JSON and refuses unknown keys", () => {
    const ok = BoardOperation.safeParse(JSON.parse('{"op":"update","nodeId":"a","set":{"style":{"color":null}},"unset":["text"]}'));
    expect(ok.success).toBe(true);
    expect(BoardOperation.safeParse({ op: "remove", nodeId: "a", extra: 1 }).success).toBe(false);
    expect(BoardOperation.safeParse({ op: "update", nodeId: "a", set: { id: "b" } }).success).toBe(false);
    expect(BoardOperation.safeParse({ op: "update", nodeId: "a", set: { children: [] } }).success).toBe(false);
    expect(BoardOperation.safeParse({ op: "update", nodeId: "a", set: { size: { w: 1, z: 2 } } }).success).toBe(false);
    expect(BoardOperation.safeParse({ op: "explode" }).success).toBe(false);
  });
});

// --- insert ------------------------------------------------------------------------------------

describe("insert", () => {
  it("adds at the end by default and at a given index", () => {
    const { project } = run([
      { op: "insert", parentId: "screenA", node: n("last") },
      { op: "insert", parentId: "screenA", index: 0, node: n("first") },
      { op: "insert", parentId: "screenA", index: 2, node: n("middle") },
    ]);
    expect(boardOf(project).root.children[0]!.children.map((c) => c.id)).toEqual(["first", "title", "middle", "body", "last"]);
  });

  it("lets a later operation use a node an earlier one inserted", () => {
    const { project } = run([
      { op: "insert", parentId: "screenB", node: n("card") },
      { op: "insert", parentId: "card", node: n("label", [], { type: "text", text: "Hi" }) },
      { op: "update", nodeId: "label", set: { text: "Hello" } },
    ]);
    expect(preorder(boardOf(project).root)).toContain("label");
    expect(find(boardOf(project).root, "label").text).toBe("Hello");
  });

  it("inserts a whole subtree", () => {
    const { project } = run([{ op: "insert", parentId: "screenB", node: n("a", [n("b", [n("c")])]) }]);
    expect(preorder(boardOf(project).root)).toEqual(["root", "screenA", "title", "body", "button", "screenB", "a", "b", "c"]);
  });

  it("refuses an index past the end instead of clamping it", () => {
    const error = refusal(() => run([{ op: "insert", parentId: "screenB", index: 1, node: n("x") }]));
    expect(error.opIndex).toBe(0);
    expect(error.message).toContain("index 1");
    expect(error.message).toContain("0 to 0");
  });

  it("refuses a missing parent", () => {
    const error = refusal(() => run([{ op: "insert", parentId: "nope", node: n("x") }]));
    expect(error.message).toContain('"nope"');
    expect(error.message).toContain("insert");
  });

  it.each([
    ["has a space", "a b"],
    ["starts with an underscore", "_x"],
    ["starts with a dash", "-x"],
    ["is empty", ""],
    ["has a dot", "a.b"],
    ["is too long", "x".repeat(BOARD_LIMITS.idLength + 1)],
  ])("refuses a new id that %s", (_why, id) => {
    const error = refusal(() => run([{ op: "insert", parentId: "screenB", node: n(id) }]));
    expect(error.opIndex).toBe(0);
    expect(error.message).toContain("new node id");
  });

  it("accepts an id of exactly the maximum length, and ids named like object members", () => {
    const longId = "x".repeat(BOARD_LIMITS.idLength);
    const { project } = run([
      { op: "insert", parentId: "screenB", node: n(longId) },
      { op: "insert", parentId: "screenB", node: n("constructor") },
      { op: "insert", parentId: "constructor", node: n("toString") },
    ]);
    expect(preorder(boardOf(project).root)).toContain(longId);
    expect(find(boardOf(project).root, "toString")).toBeDefined();
  });

  it("refuses an id that already exists, and one repeated inside the new subtree", () => {
    expect(refusal(() => run([{ op: "insert", parentId: "screenB", node: n("title") }])).message).toContain("already used");
    const error = refusal(() => run([{ op: "insert", parentId: "screenB", node: n("a", [n("b"), n("b")]) }]));
    expect(error.message).toContain('"b"');
  });

  it("checks ids deeper in the subtree, not just the top node", () => {
    const error = refusal(() => run([{ op: "insert", parentId: "screenB", node: n("a", [n("bad id")]) }]));
    expect(error.message).toContain("bad id");
  });

  it("refuses over-long names and text", () => {
    expect(
      refusal(() => run([{ op: "insert", parentId: "screenB", node: n("a", [], { name: "x".repeat(BOARD_LIMITS.nameLength + 1) }) }])).message,
    ).toContain("limit is 120");
    expect(
      refusal(() => run([{ op: "insert", parentId: "screenB", node: n("a", [], { type: "text", text: "x".repeat(BOARD_LIMITS.textLength + 1) }) }])).message,
    ).toContain("limit is 10000");
    expect(
      run([{ op: "insert", parentId: "screenB", node: n("a", [], { type: "text", text: "x".repeat(BOARD_LIMITS.textLength) }) }]).project,
    ).toBeDefined();
  });

  it("refuses a node that isn't a valid Node", () => {
    const bad = { id: "x", type: "frame", name: "x", size: { w: "hug" }, style: {}, children: [] } as unknown as Node;
    const error = refusal(() => run([{ op: "insert", parentId: "screenB", node: bad }]));
    expect(error.opIndex).toBe(0);
    expect(error.message).toContain("Operation 0 (insert)");
    expect(error.message).toContain("invalid");
  });
});

// --- update ------------------------------------------------------------------------------------

describe("update", () => {
  it("sets simple fields and replaces objects whole", () => {
    const { project } = run([
      {
        op: "update",
        nodeId: "title",
        set: {
          name: "Heading",
          type: "text",
          text: "Welcome",
          layout: { mode: "row", gap: "space.2", padding: "space.4", align: "center", wrap: true },
          a11y: { role: "heading", label: "Welcome" },
          component: { ref: "Button", variant: "primary" },
          states: { hover: { style: { color: "color.ink" } } },
          responsive: { sm: { style: { color: "color.ink" } } },
        },
      },
    ]);
    expect(find(boardOf(project).root, "title")).toMatchObject({
      name: "Heading",
      text: "Welcome",
      layout: { mode: "row", wrap: true },
      a11y: { role: "heading" },
      component: { ref: "Button", variant: "primary" },
      states: { hover: { style: { color: "color.ink" } } },
      responsive: { sm: { style: { color: "color.ink" } } },
    });
  });

  it("merges size by key", () => {
    const { project } = run([
      { op: "update", nodeId: "screenA", set: { size: { w: 390 } } },
      { op: "update", nodeId: "screenA", set: { size: { h: "fill" } } },
    ]);
    expect(find(boardOf(project).root, "screenA").size).toEqual({ w: 390, h: "fill" });
  });

  it("merges style by key and deletes a key given null", () => {
    const start = makeProject([{ ...mainBoard(), root: n("root", [n("screenA", [], { style: { color: "color.ink", opacity: 0.5 } })]) }]);
    const { project } = run(
      [{ op: "update", nodeId: "screenA", set: { style: { color: null, background: "color.line", missing: null } } }],
      start,
    );
    expect(find(boardOf(project).root, "screenA").style).toEqual({ opacity: 0.5, background: "color.line" });
  });

  it("replaces other fields instead of merging", () => {
    const start = makeProject([
      { ...mainBoard(), root: n("root", [n("screenA", [], { a11y: { role: "main", label: "Page" } })]) },
    ]);
    const { project } = run([{ op: "update", nodeId: "screenA", set: { a11y: { role: "region" } } }], start);
    expect(find(boardOf(project).root, "screenA").a11y).toEqual({ role: "region" });
  });

  it("removes optional fields with unset", () => {
    const start = makeProject([
      {
        ...mainBoard(),
        root: n("root", [
          n("screenA", [], {
            text: "x",
            a11y: { role: "main" },
            layout: { mode: "row", gap: "space.2", padding: "space.2", align: "start", wrap: false },
            component: { ref: "C" },
            states: { hover: {} },
            responsive: { sm: {} },
          }),
        ]),
      },
    ]);
    const { project } = run([{ op: "update", nodeId: "screenA", unset: ["text", "a11y", "layout", "component", "states", "responsive"] }], start);
    const node = find(boardOf(project).root, "screenA");
    for (const field of ["text", "a11y", "layout", "component", "states", "responsive"]) expect(Object.hasOwn(node, field)).toBe(false);
  });

  it("refuses an update that changes nothing, and a field that is both set and unset", () => {
    expect(refusal(() => run([{ op: "update", nodeId: "title" }])).message).toContain("nothing to change");
    expect(refusal(() => run([{ op: "update", nodeId: "title", set: {} }])).message).toContain("nothing to change");
    expect(refusal(() => run([{ op: "update", nodeId: "title", set: { text: "a" }, unset: ["text"] }])).message).toContain("both set and unset");
  });

  it("refuses a missing node", () => {
    const error = refusal(() => run([{ op: "update", nodeId: "ghost", set: { name: "x" } }]));
    expect(error.message).toContain('"ghost"');
    expect(error.opIndex).toBe(0);
  });

  it("refuses an over-long name or text", () => {
    expect(refusal(() => run([{ op: "update", nodeId: "title", set: { name: "x".repeat(121) } }])).message).toContain("limit is 120");
    expect(refusal(() => run([{ op: "update", nodeId: "title", set: { text: "x".repeat(10001) } }])).message).toContain("limit is 10000");
  });

  it("refuses an unsafe style value with the operation, node and property named", () => {
    const error = refusal(() =>
      run([
        { op: "update", nodeId: "screenB", set: { name: "ok" } },
        { op: "update", nodeId: "title", set: { style: { background: "url(https://example.com/x.png)" } } },
      ]),
    );
    expect(error.opIndex).toBe(1);
    expect(error.message).toContain("Operation 1 (update)");
    expect(error.message).toContain('"title"');
    expect(error.message).toContain("style.background");
    expect(error.message).toContain("unsafe");
  });

  it("refuses unsafe values hidden in states, responsive and compound values", () => {
    expect(
      refusal(() => run([{ op: "update", nodeId: "title", set: { states: { hover: { style: { color: "red; position: fixed" } } } } }])).message,
    ).toContain("states.hover.style.color");
    expect(
      refusal(() => run([{ op: "update", nodeId: "title", set: { responsive: { sm: { style: { background: "var(--x)" } } } } }])).message,
    ).toContain("responsive.sm.style.background");
    expect(refusal(() => run([{ op: "update", nodeId: "title", set: { style: { border: "1px solid url(x)" } } }])).message).toContain("style.border");
  });

  it("explains an unsafe font and an unsafe token value in their own words", () => {
    const font = refusal(() => run([{ op: "update", nodeId: "title", set: { style: { font: "bold 16px Inter" } } }]));
    expect(font.message).toContain("type token");
    expect(font.message).toContain("fontFamily");
    const unsafeToken = makeProject();
    unsafeToken.brain.tokens.color["evil"] = { light: "url(https://example.com/x)", dark: "#000000" };
    const token = refusal(() => run([{ op: "update", nodeId: "title", set: { style: { color: "color.evil" } } }], unsafeToken));
    expect(token.message).toContain("token whose value in the project brain is unsafe");
  });

  it("lets a later operation fix an earlier unsafe value", () => {
    const { project } = run([
      { op: "update", nodeId: "title", set: { style: { background: "url(x)" } } },
      { op: "update", nodeId: "title", set: { style: { background: null } } },
    ]);
    expect(find(boardOf(project).root, "title").style).toEqual({});
  });

  it("keeps an unsafe-looking key that is only a deleted entry out of the result", () => {
    // deleting an unknown key is harmless: nothing is stored, nothing is checked
    const { project, warnings } = run([{ op: "update", nodeId: "title", set: { style: { zIndex: null } } }]);
    expect(find(boardOf(project).root, "title").style).toEqual({});
    expect(warnings).toEqual([]);
  });

  it("can't be used to pollute prototypes through a style key called __proto__ or constructor", () => {
    const style = JSON.parse('{"__proto__": {"color": "red"}, "constructor": "x", "opacity": 1}') as Record<string, string>;
    const { project } = run([{ op: "update", nodeId: "title", set: { style } }]);
    const result = find(boardOf(project).root, "title").style;
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(result["color"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["color"]).toBeUndefined();
    // constructor is an ordinary (unknown) property name: stored, and warned about
    expect(result["constructor"]).toBe("x");
    expect(result["opacity"]).toBe(1);
  });
});

// --- move --------------------------------------------------------------------------------------

describe("move", () => {
  it("moves a node, with its children, to another parent", () => {
    const { project } = run([{ op: "move", nodeId: "body", parentId: "screenB" }]);
    const root = boardOf(project).root;
    expect(find(root, "screenA").children.map((c) => c.id)).toEqual(["title"]);
    expect(find(root, "screenB").children.map((c) => c.id)).toEqual(["body"]);
    expect(find(root, "body").children.map((c) => c.id)).toEqual(["button"]);
  });

  it("counts the index after the node is taken out, so a later index under the same parent works", () => {
    const start = makeProject([{ ...mainBoard(), root: n("root", [n("p", [n("a"), n("b"), n("c")])]) }]);
    const order = (ops: BoardOperation[]) => find(boardOf(run(ops, start).project).root, "p").children.map((c) => c.id);
    expect(order([{ op: "move", nodeId: "a", parentId: "p", index: 2 }])).toEqual(["b", "c", "a"]);
    expect(order([{ op: "move", nodeId: "a", parentId: "p" }])).toEqual(["b", "c", "a"]);
    expect(order([{ op: "move", nodeId: "c", parentId: "p", index: 0 }])).toEqual(["c", "a", "b"]);
    expect(order([{ op: "move", nodeId: "a", parentId: "p", index: 1 }])).toEqual(["b", "a", "c"]);
    // after taking "a" out only two children are left, so 3 is out of range
    expect(refusal(() => run([{ op: "move", nodeId: "a", parentId: "p", index: 3 }], start)).message).toContain("0 to 2");
  });

  it("uses the full child count for a different parent", () => {
    const { project } = run([{ op: "move", nodeId: "button", parentId: "screenA", index: 2 }]);
    expect(find(boardOf(project).root, "screenA").children.map((c) => c.id)).toEqual(["title", "body", "button"]);
    expect(refusal(() => run([{ op: "move", nodeId: "button", parentId: "screenA", index: 3 }])).message).toContain("0 to 2");
  });

  it("refuses to move the root, a node into itself, and a node into its own descendants", () => {
    expect(refusal(() => run([{ op: "move", nodeId: "root", parentId: "screenB" }])).message).toContain("root");
    expect(refusal(() => run([{ op: "move", nodeId: "screenA", parentId: "screenA" }])).message).toContain("into itself");
    expect(refusal(() => run([{ op: "move", nodeId: "screenA", parentId: "button" }])).message).toContain("into itself or into one of its own children");
  });

  it("refuses a missing node or parent", () => {
    expect(refusal(() => run([{ op: "move", nodeId: "ghost", parentId: "screenB" }])).message).toContain('"ghost"');
    expect(refusal(() => run([{ op: "move", nodeId: "title", parentId: "ghost" }])).message).toContain('"ghost"');
  });

  it("allows moving up to a parent that is not inside the node (a sibling's subtree)", () => {
    const { project } = run([{ op: "move", nodeId: "title", parentId: "button" }]);
    expect(find(boardOf(project).root, "button").children.map((c) => c.id)).toEqual(["title"]);
  });
});

// --- remove ------------------------------------------------------------------------------------

describe("remove", () => {
  it("deletes a node with its children", () => {
    const { project } = run([{ op: "remove", nodeId: "body" }]);
    expect(preorder(boardOf(project).root)).toEqual(["root", "screenA", "title", "screenB"]);
  });

  it("refuses the root and a missing node", () => {
    expect(refusal(() => run([{ op: "remove", nodeId: "root" }])).message).toContain("can't be removed");
    expect(refusal(() => run([{ op: "remove", nodeId: "ghost" }])).message).toContain('"ghost"');
  });

  it("drops the layout entry of a removed artboard", () => {
    const { project } = run([{ op: "remove", nodeId: "screenB" }]);
    expect(boardOf(project).layout).toEqual({ screenA: { x: 0, y: 0 } });
  });

  it("leaves out `layout` altogether when no entry is left", () => {
    const { project } = run([{ op: "remove", nodeId: "screenA" }, { op: "remove", nodeId: "screenB" }]);
    // the root has no children left, so it is the only artboard and none of the old entries apply
    expect(Object.hasOwn(boardOf(project), "layout")).toBe(false);
  });
});

// --- set_position ------------------------------------------------------------------------------

describe("set_position", () => {
  it("sets, replaces and clears an artboard position", () => {
    const set = run([{ op: "set_position", nodeId: "screenA", position: { x: 40, y: -20 } }]);
    expect(boardOf(set.project).layout).toEqual({ screenA: { x: 40, y: -20 }, screenB: { x: 500, y: 0 } });
    const cleared = run([{ op: "set_position", nodeId: "screenB", position: null }]);
    expect(boardOf(cleared.project).layout).toEqual({ screenA: { x: 0, y: 0 } });
  });

  it("works on the root when it is the only artboard", () => {
    const start = makeProject([{ ...mainBoard(), layout: undefined, root: n("root", [n("t", [], { type: "text" })]) }]);
    const { project } = run([{ op: "set_position", nodeId: "root", position: { x: 1, y: 2 } }], start);
    expect(boardOf(project).layout).toEqual({ root: { x: 1, y: 2 } });
  });

  it("refuses a node that is not an artboard, naming the artboards", () => {
    const error = refusal(() => run([{ op: "set_position", nodeId: "title", position: { x: 0, y: 0 } }]));
    expect(error.message).toContain("isn't an artboard");
    expect(error.message).toContain('"screenA"');
    expect(refusal(() => run([{ op: "set_position", nodeId: "root", position: { x: 0, y: 0 } }])).message).toContain("isn't an artboard");
  });

  it("refuses positions the schema doesn't allow", () => {
    expect(refusal(() => run([{ op: "set_position", nodeId: "screenA", position: { x: 2_000_000, y: 0 } }])).opIndex).toBe(0);
    expect(refusal(() => run([{ op: "set_position", nodeId: "screenA", position: { x: Number.NaN, y: 0 } }])).opIndex).toBe(0);
  });

  it("drops the entry when a node stops being an artboard", () => {
    // moving screenB into screenA means it is no longer a direct child of the root
    const { project } = run([{ op: "move", nodeId: "screenB", parentId: "screenA" }]);
    expect(boardOf(project).layout).toEqual({ screenA: { x: 0, y: 0 } });
  });

  it("drops every entry when the root becomes the only artboard", () => {
    // no frame is left directly under the root, so the root itself is the only artboard
    const { project } = run([
      { op: "update", nodeId: "screenA", set: { type: "text" } },
      { op: "update", nodeId: "screenB", set: { type: "slot" } },
    ]);
    expect(artboardsOf(boardOf(project)).map((a) => a.id)).toEqual(["root"]);
    expect(Object.hasOwn(boardOf(project), "layout")).toBe(false);
  });

  it("does not hand a removed artboard's position to a new node that reuses its id", () => {
    const { project } = run([
      { op: "remove", nodeId: "screenB" },
      { op: "insert", parentId: "root", node: n("screenB") },
    ]);
    expect(boardOf(project).layout).toEqual({ screenA: { x: 0, y: 0 } });
  });

  it("does not keep a position for a node that stopped being an artboard and became one again", () => {
    const { project } = run([
      { op: "move", nodeId: "screenB", parentId: "screenA" },
      { op: "move", nodeId: "screenB", parentId: "root" },
    ]);
    expect(boardOf(project).layout).toEqual({ screenA: { x: 0, y: 0 } });
  });

  it("handles ids like constructor and __proto__ as plain keys", () => {
    const json =
      '{"id":"main","kind":"screens","name":"Main","chatIds":[],"root":{"id":"root","type":"frame","name":"Root","size":{"w":"hug","h":"hug"},"style":{},"children":[' +
      '{"id":"__proto__","type":"frame","name":"P","size":{"w":"hug","h":"hug"},"style":{},"children":[]},' +
      '{"id":"constructor","type":"frame","name":"C","size":{"w":"hug","h":"hug"},"style":{},"children":[]}]}}';
    const start = makeProject([JSON.parse(json) as Board]);
    const { project } = run(
      [
        { op: "update", nodeId: "__proto__", set: { name: "renamed" } },
        { op: "move", nodeId: "constructor", parentId: "__proto__" },
        { op: "move", nodeId: "constructor", parentId: "root" },
        { op: "set_position", nodeId: "constructor", position: { x: 7, y: 8 } },
      ],
      start,
    );
    const board = boardOf(project);
    expect(Object.getPrototypeOf(board.layout)).toBe(Object.prototype);
    expect(board.layout).toEqual({ constructor: { x: 7, y: 8 } });
    expect(board.root.children[0]!.name).toBe("renamed");
    expect(Board.safeParse(board).success).toBe(true);
    // a record key called __proto__ is never stored, so asking for one is refused rather than silently lost
    expect(refusal(() => run([{ op: "set_position", nodeId: "__proto__", position: { x: 5, y: 6 } }], start)).message).toContain("canvas position key");
  });
});

// --- rename_board ------------------------------------------------------------------------------

describe("rename_board", () => {
  it("renames the board, trimming the name", () => {
    expect(boardOf(run([{ op: "rename_board", name: "  Checkout  " }]).project).name).toBe("Checkout");
  });

  it("refuses a blank or over-long name", () => {
    expect(refusal(() => run([{ op: "rename_board", name: "   " }])).message).toContain("blank");
    expect(refusal(() => run([{ op: "rename_board", name: "" }])).opIndex).toBe(0);
    expect(refusal(() => run([{ op: "rename_board", name: "x".repeat(121) }])).opIndex).toBe(0);
  });
});

// --- batches and inputs ------------------------------------------------------------------------

describe("batches", () => {
  it("never changes the input project, its boards or the operations (all deep-frozen)", () => {
    const project = deepFreeze(makeProject());
    const before = JSON.stringify(project);
    const ops = deepFreeze<BoardOperation[]>([
      { op: "insert", parentId: "screenB", node: n("extra", [n("deep")]) },
      { op: "update", nodeId: "title", set: { name: "New", style: { color: "color.ink" } } },
      { op: "move", nodeId: "body", parentId: "screenB" },
      { op: "remove", nodeId: "extra" },
      { op: "set_position", nodeId: "screenA", position: { x: 9, y: 9 } },
      { op: "rename_board", name: "Renamed" },
    ]);
    const result = applyBoardOperations(project, "main", ops);
    expect(JSON.stringify(project)).toBe(before);
    expect(result.project).not.toBe(project);
    expect(boardOf(result.project).name).toBe("Renamed");
  });

  it("shares untouched boards with the input and keeps every other field of the project", () => {
    const other: Board = { ...mainBoard(), id: "other" };
    const project = makeProject([mainBoard(), other]);
    const { project: next } = applyBoardOperations(project, "main", [{ op: "rename_board", name: "X" }]);
    expect(next.boards[1]).toBe(project.boards[1]);
    expect(next.brain).toBe(project.brain);
    expect(next.updatedAt).toBe(project.updatedAt);
  });

  it("is all or nothing: a failing last operation leaves no trace", () => {
    const project = deepFreeze(makeProject());
    const before = JSON.stringify(project);
    const error = refusal(() =>
      applyBoardOperations(project, "main", [
        { op: "insert", parentId: "screenB", node: n("ok1") },
        { op: "remove", nodeId: "title" },
        { op: "rename_board", name: "Gone" },
        { op: "update", nodeId: "does-not-exist", set: { name: "x" } },
      ]),
    );
    expect(error.opIndex).toBe(3);
    expect(error.message).toContain("Operation 3 (update)");
    expect(JSON.stringify(project)).toBe(before);
  });

  it("returns a board that parses", () => {
    const { project } = run([
      { op: "insert", parentId: "screenB", node: n("card", [], { layout: { mode: "column", gap: "space.4", padding: "space.2", align: "start", wrap: false } }) },
    ]);
    expect(Board.safeParse(boardOf(project)).success).toBe(true);
  });

  it("refuses an unknown board, an empty batch and too many operations", () => {
    expect(refusal(() => applyBoardOperations(makeProject(), "nope", [{ op: "rename_board", name: "x" }])).message).toContain('"nope"');
    expect(refusal(() => run([])).message).toContain("No operations");
    const tooMany = Array.from({ length: BOARD_LIMITS.opsPerPatch + 1 }, () => ({ op: "rename_board", name: "x" }) as const);
    expect(refusal(() => run(tooMany)).message).toContain("too many");
    const exactly = Array.from({ length: BOARD_LIMITS.opsPerPatch }, () => ({ op: "rename_board", name: "x" }) as const);
    expect(run(exactly).project).toBeDefined();
  });

  it("refuses an invalid operation with its index and the list of valid ones", () => {
    const error = refusal(() => run([{ op: "rename_board", name: "x" }, { op: "explode" } as unknown as BoardOperation]));
    expect(error.opIndex).toBe(1);
    expect(error.message).toContain("Valid operations");
    const extra = refusal(() => run([{ op: "remove", nodeId: "title", force: true } as unknown as BoardOperation]));
    expect(extra.opIndex).toBe(0);
  });

  it("refuses two boards that share the target id", () => {
    const project = makeProject([mainBoard(), mainBoard()]);
    expect(refusal(() => run([{ op: "rename_board", name: "x" }], project)).message).toContain("share the id");
  });
});

// --- limits ------------------------------------------------------------------------------------

describe("limits", () => {
  it("allows nesting up to the maximum depth and refuses one level more", () => {
    // root > screenA > body > button is 4 levels, so a chain of 60 below button ends at depth 64
    const ok = run([{ op: "insert", parentId: "button", node: chain("c", 60) }]);
    expect(preorder(boardOf(ok.project).root)).toContain("c60");
    const error = refusal(() => run([{ op: "insert", parentId: "button", node: chain("c", 61) }]));
    expect(error.message).toContain("64 levels");
    expect(error.opIndex).toBe(0);
  });

  it("counts states and responsive overrides as levels", () => {
    // button is at depth 4; each override level adds one
    const nest = (depth: number): NonNullable<Node["states"]> => {
      let inner: Partial<Node> = {};
      for (let i = 0; i < depth; i++) inner = { states: { hover: inner } };
      return (inner as Node).states ?? {};
    };
    expect(run([{ op: "update", nodeId: "button", set: { states: nest(59) } }]).project).toBeDefined();
    expect(refusal(() => run([{ op: "update", nodeId: "button", set: { states: nest(62) } }])).message).toMatch(/levels deep/);
  });

  it("only checks limits on what an operation supplies, so a board already over them can still be edited", () => {
    const kids = Array.from({ length: BOARD_LIMITS.nodesPerBoard + 5 }, (_, i) => n(`k${i}`));
    kids[0] = n("long", [], { type: "text", text: "x".repeat(BOARD_LIMITS.textLength + 2000) });
    const over = makeProject([{ ...mainBoard(), layout: undefined, root: n("root", kids) }]);
    const { project } = run(
      [
        { op: "update", nodeId: "long", set: { style: { color: "color.ink" } } },
        { op: "move", nodeId: "k1", parentId: "k2" },
        { op: "remove", nodeId: "k3" },
        { op: "rename_board", name: "Still works" },
      ],
      over,
    );
    expect(boardOf(project).name).toBe("Still works");
    expect(refusal(() => run([{ op: "insert", parentId: "root", node: n("more") }], over)).message).toContain("limit is 5000");
  });

  it("counts real nodes toward the limit, not the override objects", () => {
    const kids = Array.from({ length: BOARD_LIMITS.nodesPerBoard - 1 }, (_, i) => n(`k${i}`));
    const full = makeProject([{ ...mainBoard(), layout: undefined, root: n("root", kids) }]);
    const states = { hover: {}, focus: {}, disabled: {}, loading: {}, empty: {}, error: {} };
    expect(run([{ op: "update", nodeId: "k0", set: { states } }], full).project).toBeDefined();
    // a node inside an override's children does count
    const error = refusal(() => run([{ op: "update", nodeId: "k0", set: { states: { hover: { children: [n("hidden")] } } } }], full));
    expect(error.message).toContain("5001");
  });

  it("refuses an insert that would pass the node limit", () => {
    const kids = Array.from({ length: BOARD_LIMITS.nodesPerBoard - 1 }, (_, i) => n(`k${i}`));
    const full = makeProject([{ ...mainBoard(), layout: undefined, root: n("root", kids) }]);
    const error = refusal(() => run([{ op: "insert", parentId: "root", node: n("one-too-many") }], full));
    expect(error.message).toContain("5001");
    expect(error.message).toContain("5000");
    // one fewer fits exactly
    const ok = run([{ op: "remove", nodeId: "k0" }, { op: "insert", parentId: "root", node: n("fits") }], full);
    expect(preorder(boardOf(ok.project).root)).toHaveLength(BOARD_LIMITS.nodesPerBoard);
  });
});

// --- duplicates already in the file ------------------------------------------------------------

describe("ids that are already duplicated in the file", () => {
  const duplicated = () =>
    makeProject([{ ...mainBoard(), layout: undefined, root: n("root", [n("dup", [n("inner")]), n("dup"), n("solo")]) }]);

  it("still allows edits that don't name the duplicated id", () => {
    const { project } = run(
      [{ op: "update", nodeId: "solo", set: { name: "Solo" } }, { op: "insert", parentId: "solo", node: n("fresh") }],
      duplicated(),
    );
    expect(find(boardOf(project).root, "solo").name).toBe("Solo");
  });

  it("refuses to target a duplicated id, as a node or as a parent", () => {
    for (const ops of [
      [{ op: "update", nodeId: "dup", set: { name: "x" } }],
      [{ op: "remove", nodeId: "dup" }],
      [{ op: "move", nodeId: "dup", parentId: "solo" }],
      [{ op: "move", nodeId: "solo", parentId: "dup" }],
      [{ op: "insert", parentId: "dup", node: n("x") }],
    ] as BoardOperation[][]) {
      const error = refusal(() => run(ops, duplicated()));
      expect(error.message).toContain("share the id");
      expect(error.message).toContain('"dup"');
    }
  });

  it("refuses a new node that would reuse the duplicated id", () => {
    expect(refusal(() => run([{ op: "insert", parentId: "solo", node: n("dup") }], duplicated())).message).toContain("already used");
  });
});

// --- warnings ----------------------------------------------------------------------------------

describe("warnings", () => {
  it("warns about unknown tokens, naming the token, for inserted nodes", () => {
    const { warnings } = run([
      { op: "insert", parentId: "screenB", node: n("card", [], { style: { color: "color.nope", border: "1px solid color.ghost", background: "color.line" } }) },
    ]);
    expect(warnings).toHaveLength(2);
    expect(warnings.every((w) => w.nodeId === "card")).toBe(true);
    expect(warnings[0]!.message).toContain('"color.nope"');
    expect(warnings[0]!.message).toContain("isn't in the project brain");
    expect(warnings[1]!.message).toContain('"color.ghost"');
    expect(warnings[1]!.message).toContain("style.border");
  });

  it("warns about unknown style properties", () => {
    const { warnings } = run([{ op: "update", nodeId: "title", set: { style: { zIndex: 5, position: "fixed" } } }]);
    expect(warnings.map((w) => w.message).sort()).toEqual([
      "style.position isn't a style property Atelier can show, so it is ignored.",
      "style.zIndex isn't a style property Atelier can show, so it is ignored.",
    ]);
  });

  it("warns about gap and padding tokens that don't exist, or aren't space tokens", () => {
    const { warnings } = run([
      {
        op: "insert",
        parentId: "screenB",
        node: n("card", [], { layout: { mode: "row", gap: "space.99", padding: "color.ink", align: "start", wrap: false } }),
      },
    ]);
    expect(warnings.map((w) => w.message)).toEqual([
      'layout.gap uses "space.99", which isn\'t a space token in the project brain.',
      'layout.padding uses "color.ink", which isn\'t a space token in the project brain.',
    ]);
  });

  it("looks inside states and responsive overrides, including layout tokens", () => {
    const { warnings } = run([
      {
        op: "update",
        nodeId: "title",
        set: {
          states: { hover: { style: { color: "color.nope" } } },
          responsive: { sm: { layout: { mode: "row", gap: "space.99", padding: "space.2", align: "start", wrap: false } } },
        },
      },
    ]);
    const messages = warnings.map((w) => w.message);
    expect(messages.some((m) => m.startsWith("states.hover.style.color") && m.includes("color.nope"))).toBe(true);
    expect(messages.some((m) => m.startsWith("responsive.sm.layout.gap") && m.includes("space.99"))).toBe(true);
  });

  it("only covers touched or inserted nodes, and once each", () => {
    const bad = makeProject([
      { ...mainBoard(), root: n("root", [n("screenA", [], { style: { color: "color.old-bad" } }), n("screenB")]) },
    ]);
    const quiet = run([{ op: "rename_board", name: "Renamed" }, { op: "update", nodeId: "screenB", set: { name: "B" } }], bad);
    expect(quiet.warnings).toEqual([]);
    const loud = run(
      [
        { op: "update", nodeId: "screenA", set: { name: "A" } },
        { op: "update", nodeId: "screenA", set: { name: "A2" } },
      ],
      bad,
    );
    expect(loud.warnings).toHaveLength(1);
    expect(loud.warnings[0]!.nodeId).toBe("screenA");
  });

  it("gives no warnings for a clean node and skips nodes removed later in the batch", () => {
    const clean = run([{ op: "insert", parentId: "screenB", node: n("ok", [], { style: { color: "color.ink", font: "type.body" } }) }]);
    expect(clean.warnings).toEqual([]);
    const removed = run([
      { op: "insert", parentId: "screenB", node: n("bad", [], { style: { color: "color.nope" } }) },
      { op: "remove", nodeId: "bad" },
    ]);
    expect(removed.warnings).toEqual([]);
  });

  it("does not warn about moved nodes", () => {
    const bad = makeProject([
      { ...mainBoard(), root: n("root", [n("screenA", [], { style: { color: "color.old-bad" } }), n("screenB")]) },
    ]);
    expect(run([{ op: "move", nodeId: "screenA", parentId: "screenB" }], bad).warnings).toEqual([]);
  });
});

// --- createBoard -------------------------------------------------------------------------------

describe("createBoard", () => {
  it("makes a readable id from the name, adding -2, -3 when taken", () => {
    const first = createBoard(makeProject(), { kind: "screens", name: "Checkout flow" });
    expect(first.board.id).toBe("checkout-flow");
    const second = createBoard(first.project, { kind: "screens", name: "Checkout flow" });
    expect(second.board.id).toBe("checkout-flow-2");
    const third = createBoard(second.project, { kind: "flow", name: "Checkout Flow!" });
    expect(third.board.id).toBe("checkout-flow-3");
    expect(third.project.boards.map((b) => b.id)).toEqual(["main", "checkout-flow", "checkout-flow-2", "checkout-flow-3"]);
  });

  it("falls back to 'board' when the name has nothing usable", () => {
    const { board, project } = createBoard(makeProject(), { kind: "research", name: "???" });
    expect(board.id).toBe("board");
    expect(createBoard(project, { kind: "research", name: "!!!" }).board.id).toBe("board-2");
  });

  it("makes an empty root frame, no chats, and leaves the input alone", () => {
    const project = deepFreeze(makeProject());
    const { board, project: next, warnings } = createBoard(project, { kind: "screens", name: "  New  " });
    expect(board).toMatchObject({ id: "new", kind: "screens", name: "New", chatIds: [] });
    expect(board.root).toMatchObject({ id: "root", type: "frame", children: [] });
    expect(warnings).toEqual([]);
    expect(project.boards).toHaveLength(1);
    expect(next.boards).toHaveLength(2);
    expect(next.boards[1]).toBe(board);
    expect(Board.safeParse(board).success).toBe(true);
  });

  it("uses a given id, root and layout", () => {
    const { board } = createBoard(makeProject(), {
      id: "My_Board-1",
      kind: "screens",
      name: "Mine",
      root: n("r", [n("one"), n("two")]),
      layout: { one: { x: 1, y: 2 }, notAnArtboard: { x: 3, y: 4 } },
    });
    expect(board.id).toBe("My_Board-1");
    expect(board.root.id).toBe("r");
    // positions only for real artboards
    expect(board.layout).toEqual({ one: { x: 1, y: 2 } });
  });

  it.each([
    ["has a space", "a b"],
    ["starts with an underscore", "_x"],
    ["is empty", ""],
    ["is too long", "x".repeat(81)],
  ])("refuses a board id that %s", (_why, id) => {
    const error = refusal(() => createBoard(makeProject(), { id, kind: "screens", name: "X" }));
    expect(error.opIndex).toBeNull();
    expect(error.message).toContain("board id");
  });

  it("refuses an id that is taken, a bad name, too many boards", () => {
    expect(refusal(() => createBoard(makeProject(), { id: "main", kind: "screens", name: "X" })).message).toContain("already used");
    expect(refusal(() => createBoard(makeProject(), { kind: "screens", name: "   " })).message).toContain("1 to 120");
    expect(refusal(() => createBoard(makeProject(), { kind: "screens", name: "x".repeat(121) })).message).toContain("1 to 120");
    const boards = Array.from({ length: BOARD_LIMITS.boards }, (_, i) => ({ ...mainBoard(), id: `b${i}` }));
    expect(refusal(() => createBoard(makeProject(boards), { kind: "screens", name: "X" })).message).toContain("limit is 200");
  });

  it("checks a given root: ids, duplicates, depth, node count, unsafe styles", () => {
    const create = (root: Node) => () => createBoard(makeProject(), { kind: "screens", name: "X", root });
    expect(refusal(create(n("bad id"))).message).toContain("new node id");
    expect(refusal(create(n("r", [n("a"), n("a")]))).message).toContain("already used");
    expect(refusal(create(chain("c", 65))).message).toContain("64 levels");
    expect(refusal(create(n("r", [], { style: { background: "url(x)" } }))).message).toContain("unsafe");
    const kids = Array.from({ length: BOARD_LIMITS.nodesPerBoard }, (_, i) => n(`k${i}`));
    expect(refusal(create(n("r", kids))).message).toContain("5001");
    expect(refusal(create({ id: "r" } as unknown as Node)).message).toContain("isn't valid");
    expect(createBoard(makeProject(), { kind: "screens", name: "X", root: chain("c", 64) }).board).toBeDefined();
  });

  it("warns about every node of a given root", () => {
    const { warnings } = createBoard(makeProject(), {
      kind: "screens",
      name: "X",
      root: n("r", [n("a", [], { style: { color: "color.nope" } })], { layout: { mode: "row", gap: "space.99", padding: "space.2", align: "start", wrap: false } }),
    });
    expect(warnings.map((w) => w.nodeId).sort()).toEqual(["a", "r"]);
  });
});

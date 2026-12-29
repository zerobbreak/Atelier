import { describe, expect, it } from "vitest";
import { applyBoardEdit, artboardsOf } from "@atelier/schema";
import type { Board, Node, Project, Tokens } from "@atelier/schema";
import { makeProject } from "../test-utils.ts";
import {
  alignWords,
  borderKeys,
  fillKey,
  fromSlashForm,
  layoutOps,
  nameOps,
  parseCoordinate,
  parseSize,
  parseSpaceRef,
  positionOps,
  sizeOps,
  spaceTokens,
  styleOps,
  textOps,
} from "./fieldOps.ts";
import type { FieldResult } from "./fieldOps.ts";
import { copyWithNewIds, deleteOps, duplicateOps, freshId } from "./nodeOps.ts";

const tokens: Tokens = {
  color: { ink: { light: "#111111", dark: "#eeeeee" }, brand: { light: "#3355ff", dark: "#99aaff" } },
  space: { "2": 8, "4": 16 },
  radius: { card: 12 },
  type: { body: { family: "Inter, sans-serif", size: 14, weight: 400, lineHeight: 20 } },
};

function n(id: string, extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra };
}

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
          layout: { mode: "column", gap: "space.2", padding: "space.4", align: "stretch start", wrap: false },
          style: { backgroundColor: "color.brand", opacity: 0.5 },
          responsive: { sm: { style: { backgroundColor: "color.ink" }, size: { w: 400, h: 500 } } },
          children: [
            n("title", { type: "text", text: "Hello", style: { font: "type.body", color: "color.ink" } }),
            n("card", { children: [n("deep")] }),
            n("last"),
          ],
        }),
        n("wide", { size: { w: 900, h: 300 }, style: { background: "#ffffff" } }),
      ],
    }),
    layout: { home: { x: 10, y: 20 } },
  };
}

/** Applies a result with the real engine, so the tests check what would be saved. */
function apply(b: Board, result: FieldResult): Board {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  const base = makeProject();
  const project: Project = { ...base, brain: { ...base.brain, tokens }, boards: [b] };
  return applyBoardEdit(project, b.id, result.ops).project.boards[0]!;
}
const node = (b: Board, id: string): Node => {
  const stack = [b.root];
  while (stack.length) {
    const c = stack.pop()!;
    if (c.id === id) return c;
    stack.push(...c.children);
  }
  throw new Error(id);
};

describe("typed text", () => {
  it("turns slash form into dots only for the four token groups", () => {
    expect(fromSlashForm("color/accent")).toBe("color.accent");
    expect(fromSlashForm("0 0 4px color/ink")).toBe("0 0 4px color.ink");
    expect(fromSlashForm("rgb(0 0 0 / 0.14)")).toBe("rgb(0 0 0 / 0.14)");
    expect(fromSlashForm("a/b")).toBe("a/b");
  });
  it("reads sizes: a whole number, hug or fill", () => {
    expect(parseSize(" 120 ")).toBe(120);
    expect(parseSize("120px")).toBe(120);
    expect(parseSize("HUG")).toBe("hug");
    expect(parseSize("fill")).toBe("fill");
    for (const bad of ["12.5", "-3", "wide", "", "99999"]) expect(parseSize(bad)).toEqual({ reason: expect.any(String) });
  });
  it("reads coordinates as whole numbers within the canvas", () => {
    expect(parseCoordinate("-40")).toBe(-40);
    expect(parseCoordinate("1.5")).toEqual({ reason: expect.any(String) });
    expect(parseCoordinate("9999999")).toEqual({ reason: expect.any(String) });
  });
  it("lists space tokens smallest first and finds the one that was typed", () => {
    expect(spaceTokens(tokens).map((t) => t.name)).toEqual(["2", "4"]);
    expect(parseSpaceRef("space/4", tokens)).toBe("space.4");
    expect(parseSpaceRef("space.9", tokens)).toBeNull();
    expect(parseSpaceRef("color.ink", tokens)).toBeNull();
  });
});

describe("style fields", () => {
  it("saves a token as a token ref, and a plain number as a number", () => {
    const b = board();
    const filled = apply(b, styleOps(b, "wide", "backgroundColor", "color/brand", "color", tokens));
    expect(node(filled, "wide").style["backgroundColor"]).toBe("color.brand");
    const rounded = apply(b, styleOps(b, "wide", "borderRadius", "8", "radius", tokens));
    expect(node(rounded, "wide").style["borderRadius"]).toBe(8);
    const tokenised = apply(b, styleOps(b, "wide", "borderRadius", "radius/card", "radius", tokens));
    expect(node(tokenised, "wide").style["borderRadius"]).toBe("radius.card");
  });
  it("reads opacity as a percentage", () => {
    const b = board();
    expect(node(apply(b, styleOps(b, "wide", "opacity", "40%", "opacity", tokens)), "wide").style["opacity"]).toBe(0.4);
    expect(node(apply(b, styleOps(b, "wide", "opacity", "40", "opacity", tokens)), "wide").style["opacity"]).toBe(0.4);
    for (const bad of ["150", "-1", "half"]) expect(styleOps(b, "wide", "opacity", bad, "opacity", tokens)).toEqual({ ok: false, reason: expect.any(String) });
  });
  it("clears a value with empty text, and saves nothing when nothing changed", () => {
    const b = board();
    expect(node(apply(b, styleOps(b, "home", "opacity", "", "opacity", tokens)), "home").style).not.toHaveProperty("opacity");
    expect(styleOps(b, "home", "opacity", "50%", "opacity", tokens)).toEqual({ ok: true, ops: [] });
    expect(styleOps(b, "wide", "opacity", "", "opacity", tokens)).toEqual({ ok: true, ops: [] });
    expect(styleOps(b, "home", "backgroundColor", "color/ink", "color", tokens)).toEqual({ ok: true, ops: [] });
  });
  it("refuses unsafe values and unknown tokens before sending, with a plain reason", () => {
    const b = board();
    for (const bad of ["url(http://x)", "red; color: blue", "var(--x)", "red /* c */"]) {
      const r = styleOps(b, "wide", "backgroundColor", bad, "color", tokens);
      expect(r.ok).toBe(false);
    }
    const unknown = styleOps(b, "wide", "backgroundColor", "color/nope", "color", tokens);
    expect(unknown).toEqual({ ok: false, reason: expect.stringContaining("token") });
    expect(styleOps(b, "wide", "font", "Arial", "font", tokens)).toEqual({ ok: false, reason: expect.stringContaining("type style") });
    expect(styleOps(b, "wide", "borderRadius", "-4", "radius", tokens).ok).toBe(false);
  });
  it("writes the fill to the key the node already uses", () => {
    const b = board();
    expect(fillKey(node(b, "wide"), undefined)).toBe("background");
    expect(fillKey(node(b, "home"), undefined)).toBe("backgroundColor");
    expect(fillKey(node(b, "title"), undefined)).toBe("backgroundColor");
  });
  it("lists the border keys the node stores, else the one shorthand", () => {
    const b = board();
    expect(borderKeys(node(b, "wide"), undefined)).toEqual(["border"]);
    const withLonghands = apply(b, { ok: true, ops: [{ op: "update", nodeId: "wide", set: { style: { borderWidth: 1, borderColor: "color.ink" } } }] });
    expect(borderKeys(node(withLonghands, "wide"), undefined)).toEqual(["borderWidth", "borderColor"]);
  });
});

describe("responsive overrides", () => {
  it("edits the override when the shown value comes from it, and sends the whole responsive object", () => {
    const b = board();
    // `home` is 400 wide, so its breakpoint is sm and the override's fill is the one shown.
    const result = styleOps(b, "home", "backgroundColor", "color/brand", "color", tokens);
    expect(result.ok && result.ops).toEqual([
      { op: "update", nodeId: "home", set: { responsive: { sm: { style: { backgroundColor: "color.brand" }, size: { w: 400, h: 500 } } } } },
    ]);
    const after = apply(b, result);
    expect(node(after, "home").style["backgroundColor"]).toBe("color.brand"); // base untouched
    expect(node(after, "home").responsive?.sm?.style?.["backgroundColor"]).toBe("color.brand");
  });
  it("edits the base value for a style the override doesn't set", () => {
    const b = board();
    const after = apply(b, styleOps(b, "home", "opacity", "20%", "opacity", tokens));
    expect(node(after, "home").style["opacity"]).toBe(0.2);
    expect(node(after, "home").responsive?.sm?.style).toEqual({ backgroundColor: "color.ink" });
  });
  it("edits the override's size when the artboard has one for its width, not the base size", () => {
    const b = board();
    const h = apply(b, sizeOps(b, "home", "h", "320"));
    expect(node(h, "home").responsive?.sm?.size).toEqual({ w: 400, h: 320 });
    expect(node(h, "home").size).toEqual({ w: 400, h: 300 });
  });
  it("edits the base size when there is no override for it", () => {
    const b = board();
    const w = apply(b, sizeOps(b, "wide", "w", "950"));
    expect(node(w, "wide").size).toEqual({ w: 950, h: 300 });
  });
  it("removing the override's last value drops its key, and the whole object when nothing is left", () => {
    const b = board();
    const only: Board = { ...b, root: n("root", { children: [n("a", { size: { w: 400, h: 300 }, style: { opacity: 1 }, responsive: { sm: { style: { opacity: 0.5 } } } })] }) };
    const after = apply(only, styleOps(only, "a", "opacity", "", "opacity", tokens));
    expect(node(after, "a").responsive).toBeUndefined();
    expect(node(after, "a").style["opacity"]).toBe(1);
    const first = apply(b, styleOps(b, "home", "backgroundColor", "", "color", tokens));
    expect(node(first, "home").responsive?.sm).toEqual({ size: { w: 400, h: 500 } });
  });
});

describe("size, name and text", () => {
  it("saves hug, fill and px, and nothing when unchanged", () => {
    const b = board();
    expect(node(apply(b, sizeOps(b, "wide", "w", "fill")), "wide").size.w).toBe("fill");
    expect(node(apply(b, sizeOps(b, "wide", "h", "120")), "wide").size.h).toBe(120);
    expect(sizeOps(b, "wide", "w", "900")).toEqual({ ok: true, ops: [] });
    expect(sizeOps(b, "wide", "w", "wide")).toEqual({ ok: false, reason: expect.any(String) });
  });
  it("renames, trimming the ends, within the limit", () => {
    const b = board();
    expect(node(apply(b, nameOps(b, "wide", "  Landing  ")), "wide").name).toBe("Landing");
    expect(nameOps(b, "wide", "wide")).toEqual({ ok: true, ops: [] });
    expect(nameOps(b, "wide", "x".repeat(121)).ok).toBe(false);
  });
  it("keeps text exactly as typed, long text included", () => {
    const b = board();
    const long = `  ${"word ".repeat(1000)}  \n`;
    expect(node(apply(b, textOps(b, "title", long)), "title").text).toBe(long);
    expect(textOps(b, "title", "Hello")).toEqual({ ok: true, ops: [] });
    expect(textOps(b, "title", "x".repeat(10001)).ok).toBe(false);
  });
});

describe("auto layout", () => {
  it("changes one field and sends the whole layout", () => {
    const b = board();
    const result = layoutOps(b, "home", { mode: "row" }, tokens);
    expect(result).toEqual({
      ok: true,
      ops: [{ op: "update", nodeId: "home", set: { layout: { mode: "row", gap: "space.2", padding: "space.4", align: "stretch start", wrap: false } } }],
    });
    expect(node(apply(b, result), "home").layout?.mode).toBe("row");
  });
  it("only takes space tokens the project has for gap and padding", () => {
    const b = board();
    expect(node(apply(b, layoutOps(b, "home", { gap: "space/4" }, tokens)), "home").layout?.gap).toBe("space.4");
    for (const bad of ["12", "color.ink", "space.99"]) expect(layoutOps(b, "home", { gap: bad }, tokens).ok).toBe(false);
  });
  it("turns auto layout on with the smallest space token, and off again", () => {
    const b = board();
    const on = apply(b, layoutOps(b, "wide", { mode: "row" }, tokens));
    expect(node(on, "wide").layout).toEqual({ mode: "row", gap: "space.2", padding: "space.2", align: "stretch start", wrap: false });
    const off = apply(on, layoutOps(on, "wide", null, tokens));
    expect(node(off, "wide").layout).toBeUndefined();
    expect(layoutOps(b, "wide", null, tokens)).toEqual({ ok: true, ops: [] });
  });
  it("can't turn it on in a project with no space tokens", () => {
    const b = board();
    const empty: Tokens = { ...tokens, space: {} };
    expect(layoutOps(b, "wide", { mode: "row" }, empty)).toEqual({ ok: false, reason: expect.stringContaining("spacing token") });
  });
  it("saves nothing for an unchanged value", () => {
    const b = board();
    expect(layoutOps(b, "home", { wrap: false, align: "stretch start" }, tokens)).toEqual({ ok: true, ops: [] });
  });
  it("two edits in turn both survive when the second is built after the first was saved", () => {
    const b = board();
    const first = apply(b, layoutOps(b, "home", { gap: "space.4" }, tokens));
    const second = apply(first, layoutOps(first, "home", { padding: "space.2" }, tokens));
    expect(node(second, "home").layout).toMatchObject({ gap: "space.4", padding: "space.2" });
  });
  it("reads align as two words", () => {
    expect(alignWords("center between")).toEqual({ items: "center", content: "between" });
    expect(alignWords("stretch start")).toEqual({ items: "stretch", content: "start" });
    expect(alignWords("between")).toEqual({ items: "stretch", content: "between" });
    expect(alignWords(undefined)).toEqual({ items: "stretch", content: "start" });
  });
});

describe("an artboard's place", () => {
  it("sets one axis and keeps the other from the saved place", () => {
    const b = board();
    expect(positionOps(b, "home", { x: 50 }, null)).toEqual({ ok: true, ops: [{ op: "set_position", nodeId: "home", position: { x: 50, y: 20 } }] });
  });
  it("takes the other axis from what was drawn when nothing is saved", () => {
    const b = board();
    expect(positionOps(b, "wide", { y: 5 }, { x: 481.4, y: 0 })).toEqual({ ok: true, ops: [{ op: "set_position", nodeId: "wide", position: { x: 481, y: 5 } }] });
  });
  it("falls back to where the canvas would put it", () => {
    const b = board();
    const r = positionOps(b, "wide", { y: 5 }, null);
    expect(r.ok && r.ops[0]).toMatchObject({ position: { y: 5 } });
  });
  it("is only for artboards and saves nothing when unchanged", () => {
    const b = board();
    expect(positionOps(b, "title", { x: 1 }, null).ok).toBe(false);
    expect(positionOps(b, "home", { x: 10 }, null)).toEqual({ ok: true, ops: [] });
    expect(node(apply(b, positionOps(b, "home", { x: 50 }, null)), "home")).toBeTruthy();
  });
});

describe("delete and duplicate", () => {
  it("deletes and selects the next part beside it, else the one before, else the parent", () => {
    const b = board();
    expect(deleteOps(b, "card")).toMatchObject({ ok: true, select: "last" });
    expect(deleteOps(b, "last")).toMatchObject({ ok: true, select: "card" });
    expect(deleteOps(b, "deep")).toMatchObject({ ok: true, select: "card" });
    expect(deleteOps(b, "home")).toMatchObject({ ok: true, select: "wide" });
  });
  it("selects nothing after the only artboard of a board with a frame root is deleted", () => {
    const only = { ...board(), root: n("root", { children: [n("one")] }) };
    expect(deleteOps(only, "one")).toMatchObject({ ok: true, select: null });
  });
  it("can't delete the root, and says so", () => {
    expect(deleteOps(board(), "root")).toEqual({ ok: false, reason: expect.stringContaining("root") });
  });
  it("selects the root when its only child is deleted and the root is the artboard", () => {
    const solo: Board = { ...board(), root: n("solo", { children: [n("only", { type: "text", text: "x" })] }) };
    expect(artboardsOf(solo).map((a) => a.id)).toEqual(["solo"]);
    expect(deleteOps(solo, "only")).toMatchObject({ ok: true, select: "solo" });
  });
  it("duplicates a part right after the original, with new ids all the way down", () => {
    const b = board();
    const r = duplicateOps(b, "card");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ops).toHaveLength(1);
    expect(r.ops[0]).toMatchObject({ op: "insert", parentId: "home", index: 2 });
    const after = apply(b, r);
    const ids: string[] = [];
    const walk = (x: Node) => (ids.push(x.id), x.children.forEach(walk));
    walk(after.root);
    expect(new Set(ids).size).toBe(ids.length);
    expect(r.newId).toBe("card-copy");
    expect(node(after, "card-copy").children[0]!.id).toBe("deep-copy");
    expect(r.select).toBe("card-copy");
    // The original is untouched.
    expect(node(after, "card").children[0]!.id).toBe("deep");
  });
  it("makes valid ids from odd ones and numbers a second copy", () => {
    const taken = new Set(["a b", "1:x", "a-b-copy"]);
    expect(freshId("a b", taken)).toBe("a-b-copy-2");
    expect(freshId("1:x", taken)).toBe("1-x-copy");
    expect(freshId("___", taken)).toBe("part-copy");
    expect(freshId("x".repeat(200), new Set()).length).toBeLessThanOrEqual(80);
    const copy = copyWithNewIds(n("a b", { children: [n("1:x")] }), new Set(["a b", "1:x"]));
    expect(copy.id).toBe("a-b-copy");
    expect(copy.children[0]!.id).toBe("1-x-copy");
  });
  it("refuses to duplicate the root", () => {
    expect(duplicateOps(board(), "root").ok).toBe(false);
  });
});

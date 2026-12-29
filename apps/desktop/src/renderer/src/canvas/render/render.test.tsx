import { render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Node, Tokens } from "@atelier/schema";
import { computeNode, mixesShorthands } from "./compute.ts";
import type { RenderContext } from "./compute.ts";
import { parseAlign, sizeStyle } from "./layout.ts";
import type { ParentInfo } from "./layout.ts";
import { breakpointFor, describeNode, effectiveNode, renderArtboard } from "./index.ts";

const tokens: Tokens = {
  color: {
    ink: { light: "#111111", dark: "#eeeeee" },
    line: { light: "#cccccc", dark: "#333333" },
    brand: { light: "#3355ff", dark: "#99aaff" },
  },
  space: { "2": 8, "4": 16, zero: 0 },
  radius: { card: 12 },
  type: {
    body: { family: "Inter, sans-serif", size: 14, weight: 400, lineHeight: 20 },
    title: { family: "Georgia, serif", size: 28, weight: 700, lineHeight: 34 },
  },
};
const light: RenderContext = { tokens, theme: "light" };
const dark: RenderContext = { tokens, theme: "dark" };

function node(partial: Partial<Node> & { id: string }): Node {
  return { type: "frame", name: partial.id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...partial };
}

function layout(mode: "row" | "column" | "grid", extra: Partial<NonNullable<Node["layout"]>> = {}): NonNullable<Node["layout"]> {
  return { mode, gap: "space.2", padding: "space.4", align: "stretch start", wrap: false, ...extra };
}

const row: ParentInfo = { kind: "row", alignItems: "stretch" };
const column: ParentInfo = { kind: "column", alignItems: "stretch" };
const grid: ParentInfo = { kind: "grid", alignItems: "stretch" };

const html = (n: Node, ctx = light) => renderToStaticMarkup(renderArtboard(n, ctx));
const mount = (n: Node, ctx = light) => render(renderArtboard(n, ctx)).container;

afterEach(() => vi.restoreAllMocks());

describe("layout modes", () => {
  it("row and column are flex with that direction", () => {
    for (const mode of ["row", "column"] as const) {
      const { style } = computeNode(node({ id: "a", layout: layout(mode) }), light, column, false);
      expect(style).toMatchObject({ display: "flex", flexDirection: mode, gap: 8, padding: 16 });
    }
  });

  it("grid uses style.gridTemplateColumns, or the auto-fill default", () => {
    const custom = computeNode(node({ id: "a", layout: layout("grid"), style: { gridTemplateColumns: "1fr 2fr" } }), light, column, false);
    expect(custom.style).toMatchObject({ display: "grid", gridTemplateColumns: "1fr 2fr" });
    const auto = computeNode(node({ id: "a", layout: layout("grid") }), light, column, false);
    expect(auto.style.gridTemplateColumns).toBe("repeat(auto-fill, minmax(min(160px, 100%), 1fr))");
  });

  it("wrap sets flexWrap on flex layouts only", () => {
    expect(computeNode(node({ id: "a", layout: layout("row", { wrap: true }) }), light, column, false).style.flexWrap).toBe("wrap");
    expect(computeNode(node({ id: "a", layout: layout("row") }), light, column, false).style.flexWrap).toBeUndefined();
    expect(computeNode(node({ id: "a", layout: layout("grid", { wrap: true }) }), light, column, false).style.flexWrap).toBeUndefined();
  });

  it("a frame without layout is a column with no gap or padding", () => {
    const { style } = computeNode(node({ id: "a" }), light, column, false);
    expect(style).toMatchObject({ display: "flex", flexDirection: "column" });
    expect(style.gap).toBeUndefined();
    expect(style.padding).toBeUndefined();
  });

  it("a missing gap or padding token is 0 plus an unknown-token issue", () => {
    const n = node({ id: "a", layout: layout("row", { gap: "space.nope", padding: "color.ink" }) });
    const { style, issues } = computeNode(n, light, column, false);
    expect(style).toMatchObject({ gap: 0, padding: 0 });
    expect(issues).toEqual([
      { property: "layout.gap", value: "space.nope", reason: "unknown-token" },
      { property: "layout.padding", value: "color.ink", reason: "unknown-token" },
    ]);
    expect(describeNode(n, light).issues).toHaveLength(2);
  });
});

describe("layout.align", () => {
  it.each([
    ["center", "center", "flex-start"],
    ["start", "flex-start", "flex-start"],
    ["end", "flex-end", "flex-start"],
    ["stretch", "stretch", "flex-start"],
    ["baseline", "baseline", "flex-start"],
    ["center between", "center", "space-between"],
    ["start around", "flex-start", "space-around"],
    ["end evenly", "flex-end", "space-evenly"],
    ["stretch center", "stretch", "center"],
    ["center space-between", "center", "space-between"],
    ["flex-start flex-end", "flex-start", "flex-end"],
    ["CENTER   End", "center", "flex-end"],
    ["between", "stretch", "space-between"],
    ["nonsense", "stretch", "flex-start"],
    ["center nonsense", "center", "flex-start"],
    ["center end extra", "center", "flex-end"],
    ["", "stretch", "flex-start"],
    ["constructor __proto__", "stretch", "flex-start"],
  ])("%j -> alignItems %s, justifyContent %s", (align, alignItems, justifyContent) => {
    expect(parseAlign(align)).toEqual({ alignItems, justifyContent });
  });

  it("falls back to the defaults for a non-string", () => {
    expect(parseAlign(undefined)).toEqual({ alignItems: "stretch", justifyContent: "flex-start" });
    expect(parseAlign(5)).toEqual({ alignItems: "stretch", justifyContent: "flex-start" });
  });
});

describe("size", () => {
  it("a number is that many px and does not shrink; negative is 0; capped at 20000", () => {
    expect(sizeStyle({ w: 120, h: 40 }, row)).toEqual({ width: "120px", height: "40px", flexShrink: 0 });
    expect(sizeStyle({ w: -5, h: 99999 }, column)).toEqual({ width: "0px", height: "20000px", flexShrink: 0 });
  });

  it("row: width is the main axis, height the cross axis", () => {
    expect(sizeStyle({ w: "fill", h: "fill" }, row)).toEqual({ flexGrow: 1, flexBasis: "0%", minWidth: 0, alignSelf: "stretch" });
    expect(sizeStyle({ w: "hug", h: "hug" }, row)).toEqual({ width: "fit-content", height: "fit-content", alignSelf: "flex-start" });
  });

  it("column: height is the main axis, width the cross axis", () => {
    expect(sizeStyle({ w: "fill", h: "fill" }, column)).toEqual({ flexGrow: 1, flexBasis: "0%", minHeight: 0, alignSelf: "stretch" });
    expect(sizeStyle({ w: "hug", h: "hug" }, column)).toEqual({ width: "fit-content", height: "fit-content", alignSelf: "flex-start" });
  });

  it("hug on the cross axis takes the parent's alignment unless it stretches", () => {
    expect(sizeStyle({ w: "hug", h: "hug" }, { kind: "column", alignItems: "center" }).alignSelf).toBe("center");
    expect(sizeStyle({ w: "hug", h: "hug" }, { kind: "row", alignItems: "flex-end" }).alignSelf).toBe("flex-end");
    expect(sizeStyle({ w: "hug", h: "hug" }, { kind: "row", alignItems: "baseline" }).alignSelf).toBe("baseline");
    // a hug on the main axis alone does not touch alignSelf
    expect(sizeStyle({ w: "hug", h: 10 }, row).alignSelf).toBeUndefined();
  });

  it("grid: fill is 100% of the cell", () => {
    expect(sizeStyle({ w: "fill", h: "fill" }, grid)).toEqual({ width: "100%", height: "100%" });
    expect(sizeStyle({ w: "hug", h: 30 }, grid)).toEqual({ width: "fit-content", height: "30px", flexShrink: 0 });
  });

  it("at the root, fill has no parent and hugs", () => {
    const root = { kind: "none", alignItems: "stretch" } as const;
    expect(sizeStyle({ w: "fill", h: "fill" }, root)).toEqual({ width: "fit-content", height: "fit-content" });
    expect(sizeStyle({ w: 800, h: "hug" }, root)).toEqual({ width: "800px", flexShrink: 0, height: "fit-content" });
    const el = computeNode(node({ id: "a", size: { w: "fill", h: "fill" } }), light, column, true);
    expect(el.style).toMatchObject({ width: "fit-content", height: "fit-content" });
  });

  it("ignores values that are not sizes", () => {
    expect(sizeStyle({ w: "wide", h: null }, row)).toEqual({});
    expect(sizeStyle(undefined, row)).toEqual({});
  });
});

describe("tokens in both themes", () => {
  const n = node({ id: "a", style: { color: "color.ink", border: "1px solid color.line", borderRadius: "radius.card", padding: "space.4" } });

  it("colours follow the theme; spaces and radii are px", () => {
    expect(describeNode(n, light).style).toEqual({
      color: "#111111",
      border: "1px solid #cccccc",
      borderRadius: 12,
      padding: 16,
    });
    expect(describeNode(n, dark).style).toMatchObject({ color: "#eeeeee", border: "1px solid #333333" });
  });

  it("shows up in the markup", () => {
    expect(html(n, light)).toContain("color:#111111");
    expect(html(n, dark)).toContain("color:#eeeeee");
  });
});

describe("font tokens", () => {
  it("font: type.body becomes family, size, weight and line height", () => {
    const { style, issues } = describeNode(node({ id: "a", style: { font: "type.title" } }), light);
    expect(style).toEqual({ fontFamily: "Georgia, serif", fontSize: "28px", fontWeight: 700, lineHeight: "34px" });
    expect(issues).toEqual([]);
    const out = html(node({ id: "a", style: { font: "type.body" } }));
    expect(out).toContain("font-family:Inter, sans-serif");
    expect(out).toContain("font-size:14px");
    expect(out).toContain("font-weight:400");
    expect(out).toContain("line-height:20px");
  });

  it("an unknown font token is an issue, not a style", () => {
    const { style, issues } = describeNode(node({ id: "a", style: { font: "type.huge" } }), light);
    expect(style).toEqual({});
    expect(issues).toEqual([{ property: "font", value: "type.huge", reason: "unknown-token" }]);
  });
});

describe("unsafe and unknown styles", () => {
  const bad = node({
    id: "a",
    style: {
      position: "fixed",
      zIndex: 99,
      pointerEvents: "none",
      cursor: "pointer",
      content: "x",
      backgroundImage: "url(https://example.invalid/a.png)",
      background: "image-set(a 1x)",
      color: "color.missing",
      width: "100vw",
      margin: "var(--x)",
      fontFamily: "x; } body { display:none",
      opacity: 0.5,
    },
  });

  it("leaves them out of the DOM and lists them", () => {
    const out = html(bad);
    for (const word of ["position:fixed", "z-index", "pointer-events", "cursor", "url(", "image-set", "var(", "100vw", "body {", "example.invalid"]) {
      expect(out).not.toContain(word);
    }
    expect(out).toContain("opacity:0.5");
    const { style, issues } = describeNode(bad, light);
    expect(style).toEqual({ opacity: 0.5 });
    expect(Object.fromEntries(issues.map((i) => [i.property, i.reason]))).toMatchObject({
      position: "unknown-property",
      zIndex: "unknown-property",
      backgroundImage: "unsafe-value",
      background: "unsafe-value",
      color: "unknown-token",
      margin: "unsafe-value",
      fontFamily: "unsafe-value",
    });
  });

  it("the live DOM has no remote resource attributes", () => {
    const container = mount(bad);
    expect(container.querySelector("[src],[href],[srcset],link,img,iframe,script,style")).toBeNull();
  });
});

describe("artboard root", () => {
  it("writes `all: initial` first, then display, boxSizing, the default font, colours, containment", () => {
    const { style } = computeNode(node({ id: "a", layout: layout("row"), size: { w: 400, h: "hug" } }), light, column, true);
    const keys = Object.keys(style);
    expect(keys.slice(0, 4)).toEqual(["all", "display", "boxSizing", "minWidth"]);
    expect(style).toMatchObject({
      all: "initial",
      display: "flex",
      boxSizing: "border-box",
      fontFamily: "Inter, system-ui, sans-serif",
      fontSize: "16px",
      lineHeight: 1.5,
      color: "#1d1c19",
      backgroundColor: "#ffffff",
      contain: "layout paint style",
      isolation: "isolate",
      position: "relative",
    });
    expect(keys.indexOf("fontFamily")).toBeGreaterThan(keys.indexOf("boxSizing"));
    expect(keys.indexOf("position")).toBeLessThan(keys.indexOf("flexDirection"));
  });

  it("React keeps `all` first in the serialised style", () => {
    const out = html(node({ id: "a", style: { color: "color.ink" } }));
    expect(out).toMatch(/style="all:initial;display:flex;box-sizing:border-box;min-width:0;/);
  });

  it("dark theme swaps the default colours", () => {
    expect(computeNode(node({ id: "a" }), dark, column, true).style).toMatchObject({ color: "#f6f4ee", backgroundColor: "#1d1c19" });
  });

  it("the node's own style wins over the defaults without moving `all`", () => {
    const { style } = computeNode(
      node({ id: "a", style: { color: "color.brand", background: "color.line", fontFamily: "Georgia, serif", fontSize: 20 } }),
      dark,
      column,
      true,
    );
    expect(style).toMatchObject({ color: "#99aaff", background: "#333333", fontFamily: "Georgia, serif", fontSize: 20 });
    expect(Object.keys(style)[0]).toBe("all");
  });

  it("only the root gets the artboard defaults", () => {
    const out = html(node({ id: "a", children: [node({ id: "b" })] }));
    expect(out.match(/all:initial/g)).toHaveLength(1);
    expect(out.match(/contain:layout paint style/g)).toHaveLength(1);
  });
});

describe("every node is one plain div", () => {
  const tree = node({
    id: "root",
    layout: layout("column"),
    children: [
      node({ id: "t", type: "text", text: "Hello", children: [] }),
      node({ id: "c", type: "component", component: { ref: "Button" } }),
      node({ id: "s", type: "slot", name: "content" }),
      node({ id: "f", children: [node({ id: "deep" })] }),
    ],
  });

  it("carries data-node-id, data-node-type, box-sizing and min-width", () => {
    const container = mount(tree);
    const all = container.querySelectorAll("[data-node-id]");
    expect(all).toHaveLength(6);
    for (const el of all) {
      expect(el.tagName).toBe("DIV");
      expect(el.getAttribute("data-node-type")).toMatch(/^(frame|text|component|slot)$/);
    }
    expect(html(tree).match(/box-sizing:border-box;min-width:0/g)).toHaveLength(6);
    expect(container.querySelector('[data-node-id="t"]')?.getAttribute("data-node-type")).toBe("text");
  });

  it("outputs no attributes other than data-* and style", () => {
    const container = mount(tree);
    for (const el of container.querySelectorAll("*")) {
      for (const a of el.getAttributeNames()) expect(a).toMatch(/^(data-node-id|data-node-type|style)$/);
    }
  });

  it("an unknown type renders as a frame and never throws", () => {
    const odd = { ...node({ id: "x" }), type: "script" } as unknown as Node;
    expect(mount(odd).querySelector('[data-node-id="x"]')?.getAttribute("data-node-type")).toBe("frame");
  });
});

describe("text", () => {
  it("is a React text child with pre-wrap, and <script> stays text", () => {
    const evil = '<script>alert(1)</script><img src=x onerror="alert(2)">';
    const container = mount(node({ id: "a", type: "text", text: evil }));
    const el = container.querySelector('[data-node-id="a"]')!;
    expect(el.textContent).toBe(evil);
    expect(container.querySelector("script,img")).toBeNull();
    expect(el.children).toHaveLength(0);
    expect(html(node({ id: "a", type: "text", text: evil }))).toContain("white-space:pre-wrap");
    expect(html(node({ id: "a", type: "text", text: evil }))).not.toContain("<script>");
  });

  it("the node's own whiteSpace wins", () => {
    const { style } = computeNode(node({ id: "a", type: "text", text: "x", style: { whiteSpace: "nowrap" } }), light, column, false);
    expect(style.whiteSpace).toBe("nowrap");
  });

  it("a text node with no text shows nothing", () => {
    const a = mount(node({ id: "a", type: "text" }));
    expect(a.querySelector('[data-node-id="a"]')?.textContent).toBe("");
    const b = mount(node({ id: "b", type: "text", text: "" }));
    expect(b.querySelector('[data-node-id="b"]')?.textContent).toBe("");
    expect(html(node({ id: "a", type: "text" }))).not.toContain("white-space");
  });
});

describe("placeholders", () => {
  it("a component is a dashed box labelled with ref and variant, then its text and children", () => {
    const n = node({
      id: "c",
      type: "component",
      component: { ref: "Button", variant: "primary" },
      text: "Save",
      children: [node({ id: "inner", type: "text", text: "child" })],
    });
    const container = mount(n);
    const el = container.querySelector('[data-node-id="c"]') as HTMLElement;
    expect(el.textContent).toBe("Button / primarySavechild");
    expect(el.firstElementChild?.textContent).toBe("Button / primary");
    expect(container.querySelector('[data-node-id="inner"]')?.textContent).toBe("child");
    const { style } = computeNode(n, light, column, false);
    expect(style).toMatchObject({ border: "1px dashed currentColor", padding: 8, fontSize: "12px" });
  });

  it("a component without a variant shows just the ref", () => {
    expect(mount(node({ id: "c", type: "component", component: { ref: "Card" } })).textContent).toBe("Card");
  });

  it("the node's own style wins over the placeholder's", () => {
    const { style } = computeNode(
      node({ id: "c", type: "component", component: { ref: "X" }, style: { padding: "space.4", fontSize: 18 } }),
      light,
      column,
      false,
    );
    expect(style).toMatchObject({ padding: 16, fontSize: 18 });
  });

  it("an empty slot is a labelled placeholder; a slot with children shows only them", () => {
    const empty = mount(node({ id: "s", type: "slot", name: "content" }));
    expect(empty.textContent).toBe("Slot: content");
    expect(computeNode(node({ id: "s", type: "slot" }), light, column, false).style.border).toBe("1px dashed currentColor");

    const full = mount(node({ id: "s", type: "slot", name: "content", children: [node({ id: "k", type: "text", text: "inside" })] }));
    expect(full.textContent).toBe("inside");
    expect(computeNode(node({ id: "s", type: "slot", children: [node({ id: "k" })] }), light, column, false).style.border).toBeUndefined();
  });
});

describe("overrides", () => {
  const base = node({
    id: "a",
    name: "Base",
    size: { w: 1000, h: "hug" },
    style: { color: "color.ink", opacity: 1 },
    layout: layout("row"),
    text: "base",
    responsive: {
      sm: { style: { color: "color.brand" }, size: { w: 300 } as Node["size"], layout: layout("column"), text: "small" },
      lg: { id: "hijack", type: "text", children: [node({ id: "x" })], style: { opacity: 0.5 } } as Partial<Node>,
    },
  });

  it("breakpointFor reads a numeric width", () => {
    const at = (w: Node["size"]["w"]) => breakpointFor(node({ id: "a", size: { w, h: "hug" } }));
    expect([at(0), at(767), at(768), at(1279), at(1280), at(5000)]).toEqual(["sm", "sm", "md", "md", "lg", "lg"]);
    expect(at("hug")).toBeUndefined();
    expect(at("fill")).toBeUndefined();
  });

  it("merges style and size key by key, replaces other fields", () => {
    const eff = effectiveNode(base, "sm");
    expect(eff.style).toEqual({ color: "color.brand", opacity: 1 });
    expect(eff.size).toEqual({ w: 300, h: "hug" });
    expect(eff.layout?.mode).toBe("column");
    expect(eff.text).toBe("small");
    expect(base.style).toEqual({ color: "color.ink", opacity: 1 });
  });

  it("cannot change id, type or children", () => {
    const eff = effectiveNode(base, "lg");
    expect(eff.id).toBe("a");
    expect(eff.type).toBe("frame");
    expect(eff.children).toEqual([]);
    expect(eff.style.opacity).toBe(0.5);
  });

  it("returns the node unchanged with no breakpoint or no override", () => {
    expect(effectiveNode(base, undefined)).toBe(base);
    expect(effectiveNode(base, "md")).toBe(base);
  });

  it("does not let __proto__ in an override reach the prototype", () => {
    const hostile = JSON.parse('{"id":"a","type":"frame","name":"a","size":{"w":500,"h":"hug"},"style":{},"children":[],"responsive":{"sm":{"__proto__":{"polluted":1},"style":{"__proto__":{"polluted":2}}}}}') as Node;
    const eff = effectiveNode(hostile, "sm") as unknown as Record<string, unknown>;
    expect(eff["polluted"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("the whole tree uses the artboard's breakpoint", () => {
    const artboard = node({
      id: "root",
      size: { w: 500, h: "hug" },
      children: [node({ id: "kid", text: "wide", responsive: { sm: { text: "narrow" } } })],
    });
    expect(mount(artboard).querySelector('[data-node-id="kid"]')?.textContent).toBe("narrow");
    const wide = { ...artboard, size: { w: 1400, h: "hug" } } as Node;
    expect(mount(wide).querySelector('[data-node-id="kid"]')?.textContent).toBe("wide");
  });

  it("describeNode applies the breakpoint", () => {
    expect(describeNode(base, light).style).toEqual({ color: "#111111", opacity: 1 });
    expect(describeNode(base, light, "sm").style).toEqual({ color: "#3355ff", opacity: 1 });
  });
});

describe("duplicate ids", () => {
  it("render without a React key warning", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const dupes = node({
      id: "same",
      children: [node({ id: "same" }), node({ id: "same", children: [node({ id: "same" })] }), node({ id: "same", type: "text", text: "x" })],
    });
    const container = mount(dupes);
    expect(container.querySelectorAll('[data-node-id="same"]')).toHaveLength(5);
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("accessibility", () => {
  it("never outputs role, aria-*, tabIndex, title or handlers from the file", () => {
    const hostile = node({
      id: "a",
      a11y: { role: "alert", label: "Boom" },
      children: [node({ id: "b", a11y: { role: "button", label: "Press" }, style: { onClick: "alert(1)", tabIndex: 0 } })],
      states: { hover: { text: "hover" } },
    });
    const out = html(hostile);
    for (const word of ["role", "aria-", "tabindex", "title=", "onclick", "Boom", "Press"]) {
      expect(out.toLowerCase()).not.toContain(word.toLowerCase());
    }
    const container = mount(hostile);
    expect(container.querySelector("[role],[aria-label],[tabindex],[title]")).toBeNull();
  });
});

describe("bad data never throws", () => {
  it("survives a tree 64 levels deep and one far deeper than allowed", () => {
    const chain = (depth: number): Node => {
      let n = node({ id: `n${depth}`, type: "text", text: "leaf" });
      for (let i = depth - 1; i >= 0; i--) n = node({ id: `n${i}`, children: [n] });
      return n;
    };
    expect(mount(chain(63)).querySelectorAll("[data-node-id]")).toHaveLength(64);
    expect(() => html(chain(5000))).not.toThrow();
  });

  it("survives junk in every field", () => {
    const junk = [
      null,
      undefined,
      5,
      "str",
      [],
      {},
      { children: "nope", style: [], size: 3, layout: "row" },
      { id: 7, type: {}, name: [], layout: { mode: "diagonal", gap: 3, padding: null, align: 9, wrap: "yes" }, style: { color: {}, opacity: NaN }, size: { w: NaN, h: Infinity } },
      { id: "a", children: [null, 1, "x", {}, [], { id: "b", children: null }], responsive: { sm: 4, md: null, lg: [] } },
      { id: "a", type: "component", component: 5, text: 5 },
      { id: "a", type: "slot", name: 5 },
    ];
    for (const j of junk) {
      expect(() => renderToStaticMarkup(renderArtboard(j as unknown as Node, light))).not.toThrow();
      expect(() => describeNode(j as unknown as Node, light, "sm")).not.toThrow();
      expect(() => effectiveNode(j as unknown as Node, "sm")).not.toThrow();
      expect(() => breakpointFor(j as unknown as Node)).not.toThrow();
    }
  });

  it("survives missing token groups and an odd theme", () => {
    const n = node({ id: "a", layout: layout("row"), style: { color: "color.ink", font: "type.body" } });
    const ctx = { tokens: {} as Tokens, theme: "sepia" as unknown as "light" };
    expect(() => html(n, ctx)).not.toThrow();
    expect(describeNode(n, ctx).issues.length).toBeGreaterThan(0);
    expect(() => html(n, { tokens: null as unknown as Tokens, theme: "light" })).not.toThrow();
  });

  it("stops at the node budget instead of freezing", () => {
    const shared = node({ id: "leaf" });
    const wide = node({ id: "root", children: Array.from({ length: 30_000 }, () => shared) });
    const out = html(wide);
    expect(out.match(/data-node-id="leaf"/g)!.length).toBeLessThan(30_000);
  });
});

describe("live updates", () => {
  it("knows when a style mixes a shorthand with its longhand", () => {
    expect(mixesShorthands({ padding: 8, paddingTop: 2 })).toBe(true);
    expect(mixesShorthands({ gap: 8, rowGap: 2 })).toBe(true);
    expect(mixesShorthands({ borderColor: "red", borderTopColor: "blue" })).toBe(true);
    expect(mixesShorthands({ borderRadius: 8, borderTopLeftRadius: 0 })).toBe(true);
    expect(mixesShorthands({ padding: 8, margin: 2, display: "flex", flexDirection: "row" })).toBe(false);
  });

  it("keeps a longhand when only the shorthand changes", () => {
    const at = (padding: string) =>
      node({ id: "root", children: [node({ id: "a", layout: layout("row", { padding }), style: { paddingTop: 3 } })] });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = render(renderArtboard(at("space.2"), light));
    view.rerender(renderArtboard(at("space.4"), light));
    const el = view.container.querySelector<HTMLElement>('[data-node-id="a"]')!;
    expect(el.style.paddingTop).toBe("3px");
    expect(el.style.paddingLeft).toBe("16px");
    expect(errors).not.toHaveBeenCalled();
  });

  it("a root with its own background gets no default behind it", () => {
    const { style } = computeNode(node({ id: "a", style: { background: "color.line" } }), light, column, true);
    expect(style).not.toHaveProperty("backgroundColor");
  });
});

describe("quotes", () => {
  it("marks only the text parts whose ids are in the set, and nothing when there is no set", () => {
    const tree = node({ id: "root", children: [node({ id: "q", type: "text", text: "A" }), node({ id: "s", type: "text", text: "B" }), node({ id: "f" })] });
    const marked = mount(tree, { ...light, quotes: new Set(["q", "f"]) });
    expect(marked.querySelector('[data-node-id="q"]')).toHaveAttribute("data-quote", "true");
    expect(marked.querySelector('[data-node-id="s"]')).not.toHaveAttribute("data-quote");
    expect(marked.querySelector('[data-node-id="f"]')).not.toHaveAttribute("data-quote"); // not a text part
    expect(mount(tree).querySelector("[data-quote]")).toBeNull();
  });
});

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildComponentIndex } from "@atelier/schema";
import type { Board, Node, Project, Tokens } from "@atelier/schema";
import type { RenderContext } from "./compute.ts";
import { describeInstance, isSheetArtboard, renderArtboard } from "./index.ts";

const tokens: Tokens = {
  color: { ink: { light: "#111111", dark: "#eeeeee" }, accent: { light: "#b84a22", dark: "#b84a22" }, strong: { light: "#9e3e1a", dark: "#9e3e1a" } },
  space: { "2": 8 },
  radius: {},
  type: { body: { family: "Inter", size: 14, weight: 600, lineHeight: 20 } },
};

const frame = (id: string, name: string, children: Node[] = [], extra: Partial<Node> = {}): Node => ({ id, type: "frame", name, size: { w: "hug", h: "hug" }, style: {}, children, ...extra });
const text = (id: string, value: string): Node => ({ id, type: "text", name: id, size: { w: "hug", h: "hug" }, style: { font: "type.body" }, text: value, children: [] });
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
const board = (id: string, kind: Board["kind"], children: Node[]): Board => ({ id, kind, name: id, root: frame(`${id}-root`, id, children), chatIds: [] });
const project = (boards: Board[]): Project => ({
  schemaVersion: 1,
  id: "00000000-0000-4000-8000-000000000000",
  name: "P",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  brain: { brand: "", audience: "", rules: [], tokens, componentMap: [] },
  boards,
  links: [],
  skills: [],
});
const ctxFor = (p: Project): RenderContext => ({ tokens, theme: "light", components: buildComponentIndex(p) });
const mount = (n: Node, ctx: RenderContext) => render(renderArtboard(n, ctx)).container;

const button = () =>
  frame("btn", "Button / Primary", [
    frame("btn-md", "md", [text("btn-label", "Continue")], {
      size: { w: 112, h: 44 },
      style: { backgroundColor: "color.accent" },
      states: { hover: { style: { backgroundColor: "color.strong" } }, disabled: { children: [text("btn-off", "Unavailable")] } },
    }),
    frame("btn-lg", "lg", [text("btn-label-lg", "Continue")], { size: { w: 112, h: 52 }, states: { hover: { style: { backgroundColor: "color.strong" } } } }),
  ]);
const screens = (...kids: Node[]) => board("s", "screens", [frame("a", "A", kids)]);

describe("instances draw the real component", () => {
  const p = project([board("c", "components", [button()]), screens(inst("i1", "Button / Primary", "md", "Pay now"), inst("i2", "btn"), inst("i3", "Nothing here"))]);
  const ctx = ctxFor(p);
  const artboard = p.boards[1]!.root.children[0]!;

  it("shows the component's parts with the instance's label, size and its own id on the root", () => {
    const dom = mount(artboard, ctx);
    const root = dom.querySelector('[data-node-id="i1"]') as HTMLElement;
    expect(root.getAttribute("data-node-type")).toBe("component");
    expect(root.textContent).toBe("Pay now");
    expect(root.style.height).toBe("44px");
    expect(root.style.backgroundColor).not.toBe("");
    // the second one has no variant and no text: the first variant, its own words
    expect((dom.querySelector('[data-node-id="i2"]') as HTMLElement).textContent).toBe("Continue");
  });

  it("gives the parts inside no id or type, so a click, a measure or a drop finds the instance", () => {
    const dom = mount(artboard, ctx);
    expect(dom.querySelector('[data-node-id="btn-label"]')).toBeNull();
    expect(dom.querySelector('[data-node-id="btn-md"]')).toBeNull();
    const inner = dom.querySelectorAll('[data-node-id="i1"] [data-instance-part]');
    expect([...inner].map((e) => e.getAttribute("data-instance-part"))).toEqual(["text"]);
    for (const el of dom.querySelectorAll('[data-node-id="i1"] *')) {
      expect(el.hasAttribute("data-node-id")).toBe(false);
      expect(el.hasAttribute("data-node-type")).toBe(false);
    }
    // every id in the drawn artboard is one of the artboard's own nodes
    const ids = [...dom.querySelectorAll("[data-node-id]")].map((e) => e.getAttribute("data-node-id"));
    expect(ids).toEqual(["a", "i1", "i2", "i3"]);
  });

  it("keeps the placeholder, with its label, for one that can't be resolved", () => {
    const dom = mount(artboard, ctx);
    const el = dom.querySelector('[data-node-id="i3"]') as HTMLElement;
    expect(el.getAttribute("data-node-type")).toBe("component");
    expect(el.textContent).toBe("Nothing here");
    expect(el.style.border).toContain("dashed");
    const why = describeInstance(p.boards[1]!.root.children[0]!.children[2]!, ctx, artboard);
    expect(why).toMatchObject({ ok: false });
  });

  it("without a component index an instance is still the labelled box", () => {
    const dom = mount(artboard, { tokens, theme: "light" });
    expect((dom.querySelector('[data-node-id="i1"]') as HTMLElement).textContent).toContain("Button / Primary / md");
  });

  it("follows a change to the component in every instance", () => {
    const changed = project([board("c", "components", [{ ...button(), children: [{ ...button().children[0]!, children: [text("btn-label", "Go")] }, button().children[1]!] }]), screens(inst("i1", "Button / Primary", "md"), inst("i2", "Button / Primary", "md"))]);
    const dom = mount(changed.boards[1]!.root.children[0]!, ctxFor(changed));
    expect([...dom.querySelectorAll("[data-node-type=component]")].map((e) => e.textContent)).toEqual(["Go", "Go"]);
  });

  it("falls back to the first variant when the asked one is missing", () => {
    const q = project([board("c", "components", [button()]), screens(inst("i1", "btn", "xl"))]);
    const dom = mount(q.boards[1]!.root.children[0]!, ctxFor(q));
    expect((dom.querySelector('[data-node-id="i1"]') as HTMLElement).style.height).toBe("44px");
    expect(describeInstance(q.boards[1]!.root.children[0]!.children[0]!, ctxFor(q))).toMatchObject({ ok: true, note: expect.stringContaining("xl") });
  });
});

describe("nested, cyclic and huge", () => {
  it("draws a component inside a component, still with no ids inside", () => {
    const p = project([
      board("c", "components", [frame("card", "Card", [frame("card-md", "md", [inst("in-card", "Button / Primary", "md", "Buy")])]), button()]),
      screens(inst("top", "Card")),
    ]);
    const dom = mount(p.boards[1]!.root.children[0]!, ctxFor(p));
    expect(dom.querySelector('[data-node-id="top"]')!.textContent).toBe("Buy");
    expect(dom.querySelector('[data-node-id="in-card"]')).toBeNull();
    expect(dom.querySelectorAll("[data-node-id]")).toHaveLength(2);
  });

  it("draws a component that holds itself once, and stops", () => {
    const p = project([
      board("c", "components", [frame("a", "A", [frame("a-v", "v", [text("t", "A"), inst("n", "B")])]), frame("b", "B", [frame("b-v", "v", [text("u", "B"), inst("m", "A")])])]),
      screens(inst("top", "A")),
    ]);
    const dom = mount(p.boards[1]!.root.children[0]!, ctxFor(p));
    const top = dom.querySelector('[data-node-id="top"]') as HTMLElement;
    // A, then B inside it, then the A inside B is refused: shown as its label
    expect(top.textContent).toContain("A");
    expect(top.textContent).toContain("B");
    expect(top.textContent!.length).toBeLessThan(80);
  });

  it("drawing the component's own artboard doesn't draw it inside itself", () => {
    const p = project([board("c", "components", [frame("self", "Self", [frame("v", "v", [inst("n", "Self")])])])]);
    const dom = mount(p.boards[0]!.root.children[0]!, ctxFor(p));
    expect(dom.querySelector('[data-node-id="n"]')!.textContent).toBe("Self");
  });

  it("bounds the work for a component that holds many of the next one", () => {
    const comps = Array.from({ length: 12 }, (_, k) => frame(`c${k}`, `C${k}`, k === 11 ? [text("end", "x")] : [1, 2, 3, 4, 5].map((m) => inst(`i${k}-${m}`, `C${k + 1}`))));
    const p = project([board("c", "components", comps), screens(inst("top", "C0"))]);
    const start = Date.now();
    const dom = mount(p.boards[1]!.root.children[0]!, ctxFor(p));
    // Without the bound this would be 5^11 parts and never end. The count is the real check; the clock is wide because a busy computer is slow.
    expect(Date.now() - start).toBeLessThan(20_000);
    expect(dom.querySelectorAll("*").length).toBeLessThan(25_000);
  }, 30_000);

  it("is safe with ids and names like __proto__ and constructor", () => {
    const p = project([
      board("c", "components", [frame("__proto__", "constructor", [text("toString", "ok")])]),
      screens(inst("__proto__", "__proto__"), inst("constructor", "constructor", "__proto__"), inst("hasOwnProperty", "valueOf")),
    ]);
    const dom = mount(p.boards[1]!.root.children[0]!, ctxFor(p));
    expect(dom.querySelectorAll('[data-node-type="component"]')).toHaveLength(3);
    expect(({} as Record<string, unknown>)["name"]).toBeUndefined();
  });
});

describe("the variant sheet", () => {
  const p = project([
    board("c", "components", [button(), frame("plain", "Plain", [text("pt", "hi")])]),
    board("x", "screens", [frame("sheet-like", "Looks like a sheet", [frame("v", "md", [text("t", "x")], { states: { hover: { style: { backgroundColor: "color.strong" } } } })])]),
  ]);
  const ctx = ctxFor(p);
  const sheet = p.boards[0]!.root.children[0]!;

  it("is drawn for a components artboard whose variants have states, and only then", () => {
    expect(isSheetArtboard(sheet, ctx)).toBe(true);
    expect(isSheetArtboard(p.boards[0]!.root.children[1]!, ctx)).toBe(false);
    expect(isSheetArtboard(p.boards[1]!.root.children[0]!, ctx)).toBe(false); // not a components board
    expect(isSheetArtboard(sheet, { tokens, theme: "light" })).toBe(false);
  });

  it("has a cell for Default and each state that exists, with the artboard's name and the count of cells", () => {
    const dom = mount(sheet, ctx);
    const root = dom.firstElementChild as HTMLElement;
    expect(root.getAttribute("data-node-id")).toBe("btn");
    expect(root.getAttribute("data-sheet")).toBe("true");
    expect(root.textContent).toContain("Button / Primary");
    // md: Default, hover, disabled; lg: Default, hover
    expect(root.textContent).toContain("5 variants");
    expect(root.textContent).toContain("md · 44px");
    expect(root.textContent).toContain("lg · 52px");
    for (const label of ["Default", "Hover", "Disabled"]) expect(root.textContent).toContain(label);
    expect(root.textContent).not.toContain("Loading");
  });

  it("makes the Default cell the real variant and the state cells marked copies with no ids", () => {
    const dom = mount(sheet, ctx);
    // the real variants, each once, with their own parts
    expect(dom.querySelectorAll('[data-node-id="btn-md"]')).toHaveLength(1);
    expect(dom.querySelectorAll('[data-node-id="btn-lg"]')).toHaveLength(1);
    expect(dom.querySelectorAll('[data-node-id="btn-label"]')).toHaveLength(1);
    // copies: marked with the variant and the state, never with an id or a type
    const copies = [...dom.querySelectorAll("[data-sheet-state]")];
    expect(copies.map((c) => `${c.getAttribute("data-sheet-cell")}:${c.getAttribute("data-sheet-state")}`).sort()).toEqual(["btn-lg:hover", "btn-md:disabled", "btn-md:hover"]);
    for (const copy of copies) {
      expect(copy.hasAttribute("data-node-id")).toBe(false);
      expect(copy.hasAttribute("data-node-type")).toBe(false);
      for (const inner of copy.querySelectorAll("*")) expect(inner.hasAttribute("data-node-id")).toBe(false);
    }
    // the state is applied: the disabled copy has its own label, the hover copy its own fill
    const disabled = dom.querySelector('[data-sheet-cell="btn-md"][data-sheet-state="disabled"]') as HTMLElement;
    expect(disabled.textContent).toBe("Unavailable");
    const hover = dom.querySelector('[data-sheet-cell="btn-md"][data-sheet-state="hover"]') as HTMLElement;
    const real = dom.querySelector('[data-node-id="btn-md"]') as HTMLElement;
    expect(hover.style.backgroundColor).not.toBe(real.style.backgroundColor);
    expect(real.textContent).toBe("Continue");
  });

  it("draws a single variant with states as one row of states", () => {
    const one = frame("field", "Field / Text", [frame("field-md", "md", [text("ft", "Email")], { size: { w: 196, h: 36 }, states: { focus: {}, error: {} } })]);
    const q = project([board("c", "components", [one])]);
    const root = mount(q.boards[0]!.root.children[0]!, ctxFor(q)).firstElementChild as HTMLElement;
    expect(root.textContent).toContain("3 variants");
    for (const label of ["Default", "Focus", "Error"]) expect(root.textContent).toContain(label);
    expect(root.querySelectorAll("[data-sheet-state]")).toHaveLength(2);
  });

  it("falls back to the normal drawing when the variants are odd", () => {
    const odd = frame("odd", "Odd", [frame("v", "v", [], { states: { hover: {} } }), text("loose", "not a frame")]);
    const q = project([board("c", "components", [odd])]);
    const root = mount(q.boards[0]!.root.children[0]!, ctxFor(q)).firstElementChild as HTMLElement;
    expect(root.hasAttribute("data-sheet")).toBe(false);
    expect(root.querySelector('[data-node-id="loose"]')).not.toBeNull();
  });

  it("survives a state with nothing in it and hostile state keys", () => {
    const hostile = JSON.parse('{"id":"h","type":"frame","name":"H","size":{"w":"hug","h":"hug"},"style":{},"children":[{"id":"hv","type":"frame","name":"v","size":{"w":10,"h":10},"style":{},"children":[],"states":{"hover":null,"focus":{"__proto__":{"x":1},"style":{"color":"red"}}}}]}') as Node;
    const q = project([board("c", "components", [hostile])]);
    expect(() => mount(q.boards[0]!.root.children[0]!, ctxFor(q))).not.toThrow();
  });
});

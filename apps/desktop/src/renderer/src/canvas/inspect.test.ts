import { describe, expect, it } from "vitest";
import type { Node, Tokens } from "@atelier/schema";
import { countBinding, describeValue, inspect, quickFacts, slashForm, typeSummary } from "./inspect.ts";
import type { Measured } from "./inspect.ts";
import { locate } from "./selection.ts";
import type { RenderContext } from "./render/index.ts";

const tokens: Tokens = {
  color: {
    accent: { light: "#b84a22", dark: "#e07a52" },
    ink: { light: "#1d1c19", dark: "#f6f4ee" },
    paper: { light: "#ffffff", dark: "#1d1c19" },
    pale: { light: "#cccccc", dark: "#333333" },
  },
  space: { "2": 8, "4": 16 },
  radius: { control: 8 },
  type: { button: { family: "Inter, system-ui, sans-serif", size: 14, weight: 600, lineHeight: 20 } },
};
const ctx: RenderContext = { tokens, theme: "light" };

const n = (id: string, extra: Partial<Node> = {}, children: Node[] = []): Node => ({
  id,
  type: "frame",
  name: id,
  size: { w: "hug", h: "hug" },
  style: {},
  children,
  ...extra,
});

const measured = (extra: Partial<Measured> = {}): Measured => ({ w: 342, h: 44, x: 24, y: 634, radius: 8, lines: 1, ...extra });
const at = (artboard: Node, id: string) => locate([artboard], { id, artboardId: artboard.id, artboardIndex: 0 })!;

describe("describeValue", () => {
  it("shows a colour token in slash form with its swatch and value", () => {
    const v = describeValue("backgroundColor", "color.accent", ctx, "#b84a22");
    expect(v).toMatchObject({ text: "color/accent", token: true, swatch: "#b84a22", resolved: "#B84A22", missing: false });
  });

  it("resolves the colour for the current theme", () => {
    const dark = describeValue("color", "color.accent", { ...ctx, theme: "dark" }, undefined);
    expect(dark.resolved).toBe("#E07A52");
  });

  it("shows numbers for space and radius tokens, and the type summary for a type token", () => {
    expect(describeValue("borderRadius", "radius.control", ctx, 8)).toMatchObject({ text: "radius/control", resolved: "8", swatch: null });
    expect(describeValue("font", "type.button", ctx, undefined)).toMatchObject({ text: "type/button", resolved: "Inter 600 14/20" });
  });

  it("flags a token the project doesn't have", () => {
    expect(describeValue("color", "color.nope", ctx, undefined)).toMatchObject({ token: true, missing: true, resolved: null });
    expect(describeValue("font", "type.nope", ctx, undefined)).toMatchObject({ missing: true });
  });

  it("shows raw values as written, with a swatch only for a plain colour", () => {
    expect(describeValue("backgroundColor", "#112233", ctx, "#112233")).toMatchObject({ text: "#112233", token: false, swatch: "#112233", resolved: null });
    expect(describeValue("backgroundColor", "linear-gradient(red, blue)", ctx, undefined).swatch).toBeNull();
    expect(describeValue("opacity", 0.5, ctx, 0.5).text).toBe("50%");
    expect(describeValue("padding", 12, ctx, 12).text).toBe("12");
  });

  it("writes tokens inside a longer value in slash form and shows what it drew", () => {
    const v = describeValue("border", "1px solid color.ink", ctx, "1px solid #1d1c19");
    expect(v).toMatchObject({ text: "1px solid color/ink", token: true, resolved: "1px solid #1d1c19" });
    expect(slashForm("a color.ink b")).toBe("a color/ink b");
  });

  it("never throws on odd values", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    expect(describeValue("color", cyclic, ctx, undefined).text).toBe("(too complex to show)");
    expect(describeValue("color", null, ctx, undefined).text).toBe("null");
    expect(describeValue("color", "color.__proto__", ctx, undefined).missing).toBe(true);
    expect(typeSummary("__proto__", tokens)).toBeNull();
  });
});

describe("countBinding", () => {
  it("counts style, gap and padding values by whether they use a token", () => {
    const node = n("a", {
      style: { backgroundColor: "color.accent", color: "#fff", borderRadius: 8, font: "type.button" },
      layout: { mode: "row", gap: "space.2", padding: "12px", align: "start", wrap: false },
    });
    expect(countBinding(node)).toEqual({ bound: 3, hard: 3 });
  });

  it("is zero for a node with nothing and for odd data", () => {
    expect(countBinding(n("a"))).toEqual({ bound: 0, hard: 0 });
    expect(countBinding({ id: "x", style: 5, layout: "no" } as unknown as Node)).toEqual({ bound: 0, hard: 0 });
  });
});

describe("inspect", () => {
  const button = n("button", {
    type: "component",
    name: "Checkout",
    component: { ref: "Button", variant: "Primary" },
    size: { w: "fill", h: 44 },
    style: { backgroundColor: "color.accent", borderRadius: "radius.control", color: "color.paper", font: "type.button" },
    text: "Checkout",
    layout: { mode: "row", gap: "space.2", padding: "space.4", align: "center between", wrap: true },
  });
  const board = n("page", { size: { w: 390, h: "hug" } }, [button]);

  it("describes an instance: ref and variant, fill, radius, type and a passing contrast", () => {
    const info = inspect(at(board, "button"), ctx, measured());
    expect(info).toMatchObject({ name: "Checkout", subtitle: "Button / Primary", isInstance: true, isArtboard: false });
    expect(info.layout).toMatchObject({ x: "24", y: "634", w: "342", h: "44", wHint: "fill", hHint: null });
    expect(info.layout.auto).toMatchObject({ mode: "Row", align: "center between", padding: "16", gap: "8", wrap: true });
    expect(info.appearance.map((r) => [r.label, r.value.text])).toEqual([
      ["Fill", "color/accent"],
      ["Radius", "radius/control"],
      ["Opacity", "100%"],
    ]);
    expect(info.text?.style?.value).toMatchObject({ text: "type/button", resolved: "Inter 600 14/20" });
    expect(info.text?.color.value.text).toBe("color/paper");
    expect(info.contrast?.status).toBe("pass");
    expect(info.counts).toEqual({ bound: 6, hard: 0 });
  });

  it("checks target size and one-line only for something interactive", () => {
    const info = inspect(at(board, "button"), ctx, measured({ h: 40, lines: 2 }));
    const byId = Object.fromEntries(info.checks.map((c) => [c.id, c]));
    expect(byId["target"]).toMatchObject({ status: "pass", detail: "Pass · under 44" });
    expect(byId["line"]).toMatchObject({ status: "fail" });
    const plainFrame = n("p", { text: "hello" }, []);
    const quiet = inspect(at(n("page2", {}, [plainFrame]), "p"), ctx, measured());
    expect(quiet.checks.map((c) => c.id)).toEqual(["contrast"]);
  });

  it("checks one line for text inside an interactive node", () => {
    const label = n("label", { type: "text", name: "Label", text: "Go" });
    const parent = n("press", { type: "frame", a11y: { role: "button" } }, [label]);
    const info = inspect(at(n("art", {}, [parent]), "label"), ctx, measured({ lines: 1 }));
    expect(info.checks.map((c) => c.id)).toEqual(["contrast", "line"]);
  });

  it("says it can't tell without measurements and for translucent colours", () => {
    const info = inspect(at(board, "button"), ctx, null);
    expect(info.checks.find((c) => c.id === "target")).toMatchObject({ status: "unknown" });
    expect(info.checks.find((c) => c.id === "line")).toMatchObject({ status: "unknown" });
    const faint = n("t", { type: "text", text: "Hi", style: { color: "rgba(0,0,0,0.4)" } });
    const result = inspect(at(n("art", {}, [faint]), "t"), ctx, measured());
    expect(result.contrast).toMatchObject({ status: "unknown", text: "Can't tell" });
    expect(result.checks[0]).toMatchObject({ status: "unknown" });
  });

  it("fails weak contrast against the nearest opaque background", () => {
    const pale = n("t", { type: "text", text: "Hi", style: { color: "color.pale" } });
    const info = inspect(at(n("art", { style: { backgroundColor: "color.paper" } }, [pale]), "t"), ctx, measured());
    expect(info.contrast?.status).toBe("fail");
    expect(info.checks[0]).toMatchObject({ status: "fail" });
  });

  it("reports an artboard by its canvas position and calls it an artboard", () => {
    const info = inspect(at(board, "page"), ctx, measured({ x: 120, y: -40, w: 390, h: 700 }));
    expect(info.subtitle).toBe("Frame · artboard");
    expect(info.layout).toMatchObject({ x: "120", y: "-40", w: "390", h: "700" });
  });

  it("falls back to the stored size without a measurement, and to dashes when there is neither", () => {
    expect(inspect(at(board, "page"), ctx, null).layout).toMatchObject({ x: "—", y: "—", w: "390", h: "—", hHint: "hug" });
  });

  it("marks values that come from the artboard's responsive override", () => {
    const item = n("item", {
      style: { backgroundColor: "color.paper", padding: 4 },
      layout: { mode: "column", gap: "space.2", padding: "space.2", align: "start", wrap: false },
      responsive: {
        sm: { style: { backgroundColor: "color.accent" }, size: { w: 100, h: "hug" }, layout: { mode: "row", gap: "space.4", padding: "space.4", align: "start", wrap: false } },
      },
    });
    const info = inspect(at(n("art", { size: { w: 320, h: "hug" } }, [item]), "item"), ctx, measured());
    const fill = info.appearance.find((r) => r.id === "fill")!;
    expect(fill.value.text).toBe("color/accent");
    expect(fill.from).toBe("sm");
    expect(info.more.find((r) => r.label === "padding")?.from).toBeNull();
    expect(info.layout.sizeFrom).toBe("sm");
    expect(info.layout.auto).toMatchObject({ mode: "Row", from: "sm" });
  });

  it("shows no override mark on a wide artboard that has no matching override", () => {
    const item = n("item", { style: { backgroundColor: "color.paper" }, responsive: { sm: { style: { backgroundColor: "color.accent" } } } });
    const info = inspect(at(n("art", { size: { w: 1400, h: "hug" } }, [item]), "item"), ctx, measured());
    expect(info.appearance.find((r) => r.id === "fill")?.from).toBeNull();
    expect(info.appearance.find((r) => r.id === "fill")?.value.text).toBe("color/paper");
  });

  it("keeps every other stored style in More styles, drawn or not", () => {
    const item = n("item", { style: { color: "color.ink", padding: 12, transform: "rotate(3deg)", backgroundImage: "url(https://x/y.png)" } });
    const info = inspect(at(n("art", {}, [item]), "item"), ctx, measured());
    expect(info.more.map((r) => r.label).sort()).toEqual(["backgroundImage", "color", "padding", "transform"]);
    expect(info.more.find((r) => r.label === "transform")?.value.resolved).toBe("not drawn");
    expect(info.issues.map((i) => i.reason).sort()).toEqual(["unknown-property", "unsafe-value"]);
  });

  it("shows None, 0 and 100% when nothing is stored, but nothing extra for bare text", () => {
    const frame = inspect(at(n("art", {}, [n("f")]), "f"), ctx, measured());
    expect(frame.appearance.map((r) => r.value.text)).toEqual(["None", "0", "100%"]);
    const text = inspect(at(n("art", {}, [n("t", { type: "text", text: "Hi" })]), "t"), ctx, measured());
    expect(text.appearance).toEqual([]);
  });

  it("copes with odd and missing data", () => {
    const odd = { id: 5, type: "mystery", name: 7, style: ["x"], layout: 3, size: "big", component: [], states: "no", responsive: 4, a11y: "z", children: 9 } as unknown as Node;
    const artboard = n("art", {}, [odd]);
    const located = { node: odd, artboard, artboardIndex: 0, ancestors: [artboard], parent: artboard };
    const info = inspect(located, ctx, null);
    expect(info.kind).toBe("frame");
    expect(info.layout.auto).toBeNull();
    expect(info.component).toBeNull();
    expect(info.states).toBeNull();
    expect(info.a11y).toBeNull();
    expect(info.counts).toEqual({ bound: 0, hard: 0 });
  });

  it("reads breakpoints and states, accessibility and the component's props", () => {
    const item = n("i", { type: "component", component: { ref: "Card", props: { a: 1 } }, states: { hover: {} }, responsive: { md: {} }, a11y: { role: "button", label: "Open" } });
    const info = inspect(at(n("art", { size: { w: 800, h: "hug" } }, [item]), "i"), ctx, measured());
    expect(info.component).toEqual({ ref: "Card", variant: "none", props: '{"a":1}' });
    expect(info.states).toEqual({ states: ["hover"], breakpoints: ["md"], artboard: "md" });
    expect(info.a11y).toEqual({ role: "button", label: "Open" });
  });
});

describe("quickFacts", () => {
  it("gives the name, fill and radius for the quick bar", () => {
    const item = n("item", { name: "Pay", style: { backgroundColor: "color.accent", borderRadius: "radius.control" } });
    const artboard = n("art", {}, [item]);
    const facts = quickFacts(at(artboard, "item"), ctx, null);
    expect(facts.name).toBe("Pay");
    expect(facts.fill).toMatchObject({ text: "color/accent", swatch: "#b84a22" });
    expect(facts.radius).toBe("8");
  });

  it("has no fill when none is stored and falls back to the drawn radius", () => {
    const facts = quickFacts(at(n("art", {}, [n("item")]), "item"), ctx, 6);
    expect(facts.fill).toBeNull();
    expect(facts.radius).toBe("6");
    expect(quickFacts(at(n("art", {}, [n("item")]), "item"), ctx, 0).radius).toBeNull();
  });
});

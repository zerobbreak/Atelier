import { describe, expect, it } from "vitest";
import {
  checkContrast,
  checkOneLine,
  checkTarget,
  contrastRatio,
  looksInteractive,
  parseColour,
  requiredRatio,
  showRatio,
} from "./checks.ts";

const rgb = (hex: string) => parseColour(hex)!;
type S = Record<string, string | number>;

describe("parseColour", () => {
  it("reads hex, rgb and hsl forms", () => {
    expect(parseColour("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColour("#1D1C19")).toEqual({ r: 29, g: 28, b: 25, a: 1 });
    expect(parseColour("#00000080")!.a).toBeCloseTo(0.5, 2);
    expect(parseColour("rgb(10, 20, 30)")).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(parseColour("rgba(10 20 30 / 50%)")).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColour("hsl(0, 100%, 50%)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColour("transparent")!.a).toBe(0);
  });

  it("gives null for anything else", () => {
    for (const odd of ["", "red", "#12", "#12345", "rgb(1,2)", "rgb(a,b,c)", "linear-gradient(red, blue)", "var(--x)", 4, null, undefined, {}]) {
      expect(parseColour(odd)).toBeNull();
    }
  });
});

describe("contrast maths", () => {
  it("matches known pairs", () => {
    expect(contrastRatio(rgb("#000000"), rgb("#ffffff"))).toBeCloseTo(21, 5);
    expect(contrastRatio(rgb("#ffffff"), rgb("#ffffff"))).toBeCloseTo(1, 5);
    // #767676 on white is the classic 4.54:1 pass; #777777 is 4.48:1.
    expect(contrastRatio(rgb("#767676"), rgb("#ffffff"))).toBeGreaterThan(4.5);
    expect(contrastRatio(rgb("#777777"), rgb("#ffffff"))).toBeLessThan(4.5);
  });

  it("needs 3:1 only for large text", () => {
    expect(requiredRatio(14, 400)).toBe(4.5);
    expect(requiredRatio(18, 700)).toBe(4.5);
    expect(requiredRatio(18.66, 700)).toBe(3);
    expect(requiredRatio(24, 400)).toBe(3);
  });

  it("shows a cut ratio, never one rounded up to a pass", () => {
    expect(showRatio(4.49)).toBe("4.4:1");
    expect(showRatio(21)).toBe("21.0:1");
  });
});

describe("checkContrast", () => {
  it("passes dark text on the theme's white by default", () => {
    const result = checkContrast([{}, { fontSize: "14px" }], "light");
    expect(result).toMatchObject({ status: "pass", required: 4.5 });
  });

  it("uses the theme's own defaults in dark mode", () => {
    expect(checkContrast([{}], "dark")).toMatchObject({ status: "pass" });
    // Dark text on the dark artboard fails.
    expect(checkContrast([{}, { color: "#1d1c19" }], "dark")).toMatchObject({ status: "fail" });
  });

  it("finds the nearest opaque background above the text and inherits colour and size", () => {
    const chain: S[] = [{ backgroundColor: "#b84a22", color: "#ffffff", fontSize: "16px" }, { backgroundColor: "transparent" }, {}];
    const result = checkContrast(chain, "light");
    expect(result).toMatchObject({ status: "pass" });
    if (result.status !== "unknown") expect(result.ratio).toBeGreaterThan(4.5);
  });

  it("fails weak text and applies the large-text limit", () => {
    const weak: S[] = [{ backgroundColor: "#ffffff" }, { color: "#8a8478", fontSize: "14px" }];
    expect(checkContrast(weak, "light")).toMatchObject({ status: "fail", required: 4.5 });
    const large: S[] = [{ backgroundColor: "#ffffff" }, { color: "#8a8478", fontSize: "24px" }];
    expect(checkContrast(large, "light")).toMatchObject({ status: "pass", required: 3 });
  });

  it("can't tell with a translucent colour, background, opacity, gradient or unparsable colour", () => {
    const cant = (chain: Record<string, string | number>[]) => checkContrast(chain, "light").status === "unknown";
    expect(cant([{}, { color: "rgba(0,0,0,0.5)" }])).toBe(true);
    expect(cant([{ backgroundColor: "rgba(0,0,0,0.5)" }, {}])).toBe(true);
    expect(cant([{ opacity: 0.5 }, {}])).toBe(true);
    expect(cant([{}, { opacity: 0.9 }])).toBe(true);
    expect(cant([{ backgroundImage: "linear-gradient(red, blue)" }, {}])).toBe(true);
    expect(cant([{ background: "linear-gradient(red, blue)" }, {}])).toBe(true);
    expect(cant([{}, { color: "tomato" }])).toBe(true);
    expect(cant([{ backgroundColor: "papayawhip" }, {}])).toBe(true);
    expect(cant([])).toBe(true);
  });

  it("treats an opacity of exactly 1 as opaque", () => {
    expect(checkContrast([{ opacity: 1 }, {}], "light").status).toBe("pass");
  });
});

describe("checkTarget", () => {
  it("passes from 24 px, notes under 44, fails under 24", () => {
    expect(checkTarget(342, 44)).toEqual({ status: "pass", w: 342, h: 44, note: null });
    expect(checkTarget(342, 40)).toMatchObject({ status: "pass", note: "under 44" });
    expect(checkTarget(24, 24)).toMatchObject({ status: "pass", note: "under 44" });
    expect(checkTarget(100, 23.9)).toMatchObject({ status: "fail" });
  });

  it("can't tell without a measured size", () => {
    expect(checkTarget(null, 40)).toEqual({ status: "unknown" });
    expect(checkTarget(Number.NaN, 40)).toEqual({ status: "unknown" });
  });
});

describe("checkOneLine", () => {
  it("passes one line, fails more, can't tell when unmeasured", () => {
    expect(checkOneLine(1)).toEqual({ status: "pass", lines: 1 });
    expect(checkOneLine(2)).toEqual({ status: "fail", lines: 2 });
    expect(checkOneLine(null)).toEqual({ status: "unknown" });
    expect(checkOneLine(0)).toEqual({ status: "unknown" });
  });
});

describe("looksInteractive", () => {
  it("is true for instances, roles and hover or focus states", () => {
    expect(looksInteractive({ type: "component" })).toBe(true);
    expect(looksInteractive({ type: "frame", a11y: { role: "Button" } })).toBe(true);
    expect(looksInteractive({ type: "frame", a11y: { role: "link" } })).toBe(true);
    expect(looksInteractive({ type: "frame", states: { hover: {} } })).toBe(true);
    expect(looksInteractive({ type: "frame", states: { focus: {} } })).toBe(true);
  });

  it("is false for plain nodes and odd data", () => {
    expect(looksInteractive({ type: "frame" })).toBe(false);
    expect(looksInteractive({ type: "text", a11y: { role: "heading" }, states: { error: {} } })).toBe(false);
    expect(looksInteractive(null)).toBe(false);
    expect(looksInteractive("button")).toBe(false);
    expect(looksInteractive({ a11y: 5, states: 5 })).toBe(false);
  });
});

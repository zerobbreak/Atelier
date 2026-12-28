import { describe, expect, it } from "vitest";
import {
  ALLOWED_STYLE_PROPERTIES,
  isSafeStyleValue,
  resolveStyle,
  resolveToken,
  type Node,
  type Tokens,
} from "./index.ts";

const tokens: Tokens = {
  color: {
    ink: { light: "#1D1C19", dark: "#FFFFFF" },
    line: { light: "#E5E0D8", dark: "#333333" },
    "ink-muted": { light: "#6B665E", dark: "#A8A39A" },
  },
  space: { "2": 8, "4": 16, "0": 0 },
  radius: { card: 12 },
  type: {
    body: { family: "Inter, system-ui", size: 14, weight: 400, lineHeight: 20 },
    title: { family: "Fraunces", size: 28, weight: 600, lineHeight: 34 },
  },
};

const style = (s: Record<string, string | number>) => s as Node["style"];
const resolve = (s: Record<string, string | number>, theme: "light" | "dark" = "light", t: Tokens = tokens) =>
  resolveStyle(style(s), t, theme);

describe("ALLOWED_STYLE_PROPERTIES", () => {
  it("contains the properties the brief lists", () => {
    for (const p of [
      "color", "opacity", "background", "backgroundColor", "backgroundImage", "border", "borderTop", "borderLeftColor",
      "borderBottomWidth", "borderRightStyle", "borderRadius", "borderTopLeftRadius", "borderBottomRightRadius", "boxShadow",
      "outline", "outlineOffset", "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "textAlign",
      "textDecoration", "textTransform", "textOverflow", "textWrap", "whiteSpace", "wordBreak", "overflowWrap",
      "fontVariantNumeric", "overflow", "overflowX", "overflowY", "minWidth", "maxWidth", "minHeight", "maxHeight",
      "aspectRatio", "margin", "marginTop", "marginLeft", "padding", "paddingBottom", "paddingRight", "gap", "rowGap",
      "columnGap", "alignSelf", "justifySelf", "justifyContent", "alignItems", "flexGrow", "flexShrink", "flexBasis", "order",
      "gridTemplateColumns", "gridTemplateRows", "gridColumn", "gridRow", "gridAutoFlow", "gridAutoRows", "gridAutoColumns",
      "font",
    ]) {
      expect(ALLOWED_STYLE_PROPERTIES.has(p), p).toBe(true);
    }
  });
  it("never contains the forbidden ones, nor vendor or custom properties", () => {
    for (const p of [
      "position", "inset", "top", "right", "bottom", "left", "zIndex", "content", "cursor", "pointerEvents", "animation",
      "transition", "transform", "filter", "backdropFilter", "clipPath", "mask", "all", "display", "width", "height",
      "--x", "WebkitMask", "WebkitBoxReflect",
    ]) {
      expect(ALLOWED_STYLE_PROPERTIES.has(p), p).toBe(false);
    }
    for (const p of ALLOWED_STYLE_PROPERTIES) {
      expect(p.startsWith("--") || p.startsWith("Webkit")).toBe(false);
    }
  });
});

describe("isSafeStyleValue", () => {
  it("accepts ordinary values", () => {
    for (const v of ["#fff", "1px solid #ccc", "0 1px 2px rgba(0,0,0,.2)", "linear-gradient(90deg, #fff, #000)", "repeat(3, 1fr)", 0, -4.5, 1e6, ""]) {
      expect(isSafeStyleValue(v), String(v)).toBe(true);
    }
  });
  it("refuses non-finite numbers", () => {
    for (const v of [NaN, Infinity, -Infinity]) expect(isSafeStyleValue(v)).toBe(false);
  });
  it("refuses each unsafe function, any case, with or without a space before the bracket", () => {
    for (const fn of ["url", "image", "image-set", "cross-fade", "element", "src", "var", "env", "attr", "expression"]) {
      for (const form of [`${fn}(x)`, `${fn.toUpperCase()}(x)`, `${fn[0]!.toUpperCase()}${fn.slice(1)}(x)`, `${fn} (x)`, `${fn}\t(x)`, `a ${fn}   (x) b`]) {
        expect(isSafeStyleValue(form), form).toBe(false);
      }
    }
    expect(isSafeStyleValue("-webkit-image-set(x 1x)")).toBe(false);
    expect(isSafeStyleValue("URL(http://evil.example/x.png)")).toBe(false);
    expect(isSafeStyleValue("uRl ( http://evil.example )")).toBe(false);
  });
  it("refuses the characters and sequences that break out of a declaration", () => {
    for (const v of ["a@b", "@import x", "a\\b", "red; display:none", "a{b", "a}b", "a<b", "/* c */", "a/**/b"]) {
      expect(isSafeStyleValue(v), v).toBe(false);
    }
  });
  it("refuses control characters", () => {
    for (const v of ["a\u0000b", "a\nb", "a\tb", "a\u001fb", "a\u007fb", "a\u0085b", "a\u2028b", "a\u2029b"]) {
      expect(isSafeStyleValue(v), JSON.stringify(v)).toBe(false);
    }
  });
  it("refuses more than 500 characters but allows exactly 500", () => {
    expect(isSafeStyleValue("a".repeat(500))).toBe(true);
    expect(isSafeStyleValue("a".repeat(501))).toBe(false);
  });
  it("refuses values that are not a string or number", () => {
    for (const v of [null, undefined, {}, [], true]) expect(isSafeStyleValue(v as unknown as string)).toBe(false);
  });
});

describe("resolveToken", () => {
  it("resolves colour by theme", () => {
    expect(resolveToken("color.ink", tokens, "light")).toBe("#1D1C19");
    expect(resolveToken("color.ink", tokens, "dark")).toBe("#FFFFFF");
    expect(resolveToken("color.ink-muted", tokens, "dark")).toBe("#A8A39A");
  });
  it("resolves space and radius to numbers, including 0", () => {
    expect(resolveToken("space.4", tokens, "light")).toBe(16);
    expect(resolveToken("space.0", tokens, "light")).toBe(0);
    expect(resolveToken("radius.card", tokens, "dark")).toBe(12);
  });
  it("is null for missing tokens, the type group, and things that are not references", () => {
    for (const ref of ["color.nope", "space.99", "radius.nope", "type.body", "Inter.var", "0.5", "1.5", "space", "", "color.ink.x", "color.", ".ink", "Color.ink", "color.in k"]) {
      expect(resolveToken(ref, tokens, "light"), ref).toBeNull();
    }
  });
  it("treats prototype keys as unknown, never a crash", () => {
    for (const ref of ["color.constructor", "color.__proto__", "color.toString", "space.constructor", "radius.hasOwnProperty", "color.valueOf"]) {
      expect(resolveToken(ref, tokens, "light"), ref).toBeNull();
    }
  });
  it("survives malformed token tables", () => {
    const broken = { color: null, space: "x", radius: { card: "12" } } as unknown as Tokens;
    expect(resolveToken("color.ink", broken, "light")).toBeNull();
    expect(resolveToken("space.4", broken, "light")).toBeNull();
    expect(resolveToken("radius.card", broken, "light")).toBeNull();
    expect(resolveToken("color.ink", undefined as unknown as Tokens, "light")).toBeNull();
    expect(resolveToken(5 as unknown as string, tokens, "light")).toBeNull();
  });
});

describe("resolveStyle: tokens", () => {
  it("turns exact space and radius references into numbers and colours into strings", () => {
    const r = resolve({ padding: "space.4", borderRadius: "radius.card", color: "color.ink", gap: "space.2" });
    expect(r.style).toEqual({ padding: 16, borderRadius: 12, color: "#1D1C19", gap: 8 });
    expect(r.issues).toEqual([]);
  });
  it("uses the dark value in dark theme", () => {
    expect(resolve({ color: "color.ink" }, "dark").style).toEqual({ color: "#FFFFFF" });
    expect(resolve({ color: "color.ink" }, "light").style).toEqual({ color: "#1D1C19" });
  });
  it("replaces references inside a longer string, adding px to space and radius", () => {
    expect(resolve({ border: "1px solid color.line" }).style).toEqual({ border: "1px solid #E5E0D8" });
    expect(resolve({ border: "1px solid color.line" }, "dark").style).toEqual({ border: "1px solid #333333" });
    expect(resolve({ padding: "space.2 space.4" }).style).toEqual({ padding: "8px 16px" });
    expect(resolve({ borderRadius: "radius.card 0 0 radius.card" }).style).toEqual({ borderRadius: "12px 0 0 12px" });
    expect(resolve({ boxShadow: "0 space.2 space.4 color.ink" }).style).toEqual({ boxShadow: "0 8px 16px #1D1C19" });
    expect(resolve({ padding: "calc(space.4 + 2px)" }).style).toEqual({ padding: "calc(16px + 2px)" });
    expect(resolve({ padding: "space.0 space.4" }).style).toEqual({ padding: "0px 16px" });
  });
  it("accepts hyphenated token names, including in longer strings", () => {
    expect(resolve({ color: "color.ink-muted" }).style).toEqual({ color: "#6B665E" });
    expect(resolve({ border: "1px solid color.ink-muted" }).style).toEqual({ border: "1px solid #6B665E" });
  });
  it("leaves things that are not references alone", () => {
    const r = resolve({ fontFamily: "Inter.var", opacity: "0.5", lineHeight: "1.5", aspectRatio: "16 / 9", flexGrow: 1 });
    expect(r.style).toEqual({ fontFamily: "Inter.var", opacity: "0.5", lineHeight: "1.5", aspectRatio: "16 / 9", flexGrow: 1 });
    expect(r.issues).toEqual([]);
  });
  it("does not treat a reference glued to a word, dot or hyphen as one", () => {
    const r = resolve({ fontFamily: "monospace.color, mycolor.ink, a-color.ink, color.ink.x, space.4.5" });
    expect(r.issues).toEqual([]);
    expect(r.style["fontFamily"]).toBe("monospace.color, mycolor.ink, a-color.ink, color.ink.x, space.4.5");
  });
  it("passes numbers through untouched", () => {
    expect(resolve({ opacity: 0.5, order: -1, flexGrow: 0 }).style).toEqual({ opacity: 0.5, order: -1, flexGrow: 0 });
  });
  it("drops the whole property for a missing token, in either form", () => {
    const r = resolve({ color: "color.nope", border: "1px solid color.nope", padding: "space.2 space.99", margin: "space.4" });
    expect(r.style).toEqual({ margin: 16 });
    expect(r.issues).toEqual([
      { property: "color", value: "color.nope", reason: "unknown-token" },
      { property: "border", value: "1px solid color.nope", reason: "unknown-token" },
      { property: "padding", value: "space.2 space.99", reason: "unknown-token" },
    ]);
  });
  it("reports a type reference outside `font` as unknown-token", () => {
    const r = resolve({ fontSize: "type.body", border: "1px solid type.body" });
    expect(r.style).toEqual({});
    expect(r.issues.map((i) => [i.property, i.reason])).toEqual([["fontSize", "unknown-token"], ["border", "unknown-token"]]);
  });
  it("treats prototype keys as unknown tokens, never a crash", () => {
    const r = resolve({
      color: "color.constructor",
      background: "color.__proto__",
      padding: "space.toString",
      border: "1px solid color.hasOwnProperty",
      margin: "radius.valueOf radius.card",
      font: "type.constructor",
    });
    expect(r.style).toEqual({});
    expect(r.issues.map((i) => i.reason)).toEqual(Array(6).fill("unknown-token"));
  });
  it("copes with a property literally named __proto__ or constructor", () => {
    const s = JSON.parse('{"__proto__": "x", "constructor": "y", "toString": "z", "color": "color.ink"}') as Node["style"];
    const r = resolveStyle(s, tokens, "light");
    expect(r.style).toEqual({ color: "#1D1C19" });
    expect(r.issues.map((i) => i.property).sort()).toEqual(["__proto__", "constructor", "toString"]);
    expect(Object.getPrototypeOf(r.style)).toBe(Object.prototype);
  });
  it("works when tokens have prototype-named entries of their own", () => {
    const t = JSON.parse('{"color":{"constructor":{"light":"#111","dark":"#eee"}},"space":{},"radius":{},"type":{}}') as Tokens;
    expect(resolve({ color: "color.constructor" }, "dark", t).style).toEqual({ color: "#eee" });
  });
});

describe("resolveStyle: properties", () => {
  it("drops properties off the allow-list with unknown-property", () => {
    const r = resolve({
      position: "fixed", zIndex: 9999, display: "none", width: 100, height: "100%", cursor: "pointer", transform: "scale(2)",
      "--x": "1", WebkitMask: "none", pointerEvents: "none", content: "x", color: "color.ink",
    });
    expect(r.style).toEqual({ color: "#1D1C19" });
    expect(r.issues.every((i) => i.reason === "unknown-property")).toBe(true);
    expect(r.issues.map((i) => i.property)).toEqual([
      "position", "zIndex", "display", "width", "height", "cursor", "transform", "--x", "WebkitMask", "pointerEvents", "content",
    ]);
  });
  it("reports the original value as text", () => {
    const r = resolve({ zIndex: 5, position: "absolute" });
    expect(r.issues).toEqual([
      { property: "zIndex", value: "5", reason: "unknown-property" },
      { property: "position", value: "absolute", reason: "unknown-property" },
    ]);
  });
  it("cuts the issue value to 200 characters", () => {
    const r = resolve({ color: "a".repeat(600) });
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]!.reason).toBe("unsafe-value");
    expect(r.issues[0]!.value).toBe("a".repeat(200));
  });
  it("never throws on strange input", () => {
    for (const s of [null, undefined, "x", 5, [], [1, 2]] as unknown[]) {
      expect(resolveStyle(s as Node["style"], tokens, "light")).toEqual({ style: {}, issues: [] });
    }
    const r = resolveStyle({ color: null, padding: {}, opacity: true, margin: [1] } as unknown as Node["style"], tokens, "light");
    expect(r.style).toEqual({});
    expect(r.issues.map((i) => [i.property, i.value, i.reason])).toEqual([
      ["color", "null", "unsafe-value"],
      ["padding", "{}", "unsafe-value"],
      ["opacity", "true", "unsafe-value"],
      ["margin", "[1]", "unsafe-value"],
    ]);
    expect(() => resolveStyle({ color: "color.ink" }, undefined as unknown as Tokens, "light")).not.toThrow();
    expect(resolveStyle({ color: "color.ink" }, undefined as unknown as Tokens, "light").issues[0]!.reason).toBe("unknown-token");
  });
  it("drops non-finite numbers as unsafe-value", () => {
    const r = resolve({ opacity: NaN, order: Infinity });
    expect(r.style).toEqual({});
    expect(r.issues.map((i) => i.reason)).toEqual(["unsafe-value", "unsafe-value"]);
  });
});

describe("resolveStyle: unsafe values", () => {
  const unsafe: Array<[string, string]> = [
    ["url", "url(https://evil.example/x.png)"],
    ["url upper", "URL(https://evil.example/x.png)"],
    ["url mixed", "uRl(https://evil.example/x.png)"],
    ["url space", "url (https://evil.example/x.png)"],
    ["image", "image(https://evil.example/x.png)"],
    ["image-set", "image-set(\"x.png\" 1x)"],
    ["cross-fade", "cross-fade(a, b, 50%)"],
    ["element", "element(#id)"],
    ["src", "src(\"x\")"],
    ["var", "var(--x)"],
    ["env", "env(safe-area-inset-top)"],
    ["attr", "attr(data-x)"],
    ["expression", "expression(alert(1))"],
    ["at", "@import 'x'"],
    ["backslash", "\\75rl(x)"],
    ["semicolon", "red; background: blue"],
    ["open brace", "red {"],
    ["close brace", "red }"],
    ["angle", "</style><script>"],
    ["comment", "red /* x */"],
    ["control", "red\u0000"],
    ["newline", "red\nblue"],
    ["long", "a".repeat(501)],
  ];
  it.each(unsafe)("drops %s as unsafe-value", (_name, value) => {
    const r = resolve({ backgroundImage: value, color: "color.ink" });
    expect(r.style).toEqual({ color: "#1D1C19" });
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ property: "backgroundImage", reason: "unsafe-value" });
  });
  it("catches an unsafe pattern inside a longer string that also has tokens", () => {
    const r = resolve({ background: "color.ink url(https://evil.example/x.png)" });
    expect(r.style).toEqual({});
    expect(r.issues[0]!.reason).toBe("unsafe-value");
  });
  it("allows gradients", () => {
    expect(resolve({ backgroundImage: "linear-gradient(90deg, color.ink, color.line)" }).style).toEqual({
      backgroundImage: "linear-gradient(90deg, #1D1C19, #E5E0D8)",
    });
  });
  it("catches an unsafe pattern hidden in a token's own value (exact and inside a string)", () => {
    const evil: Tokens = {
      color: {
        a: { light: "url(https://evil.example/x.png)", dark: "x" },
        b: { light: "red; display:none", dark: "x" },
        c: { light: "ur", dark: "x" },
        d: { light: "l(x)", dark: "x" },
        big: { light: "a".repeat(600), dark: "x" },
      },
      space: {},
      radius: {},
      type: { bad: { family: "Inter; display:none", size: 14, weight: 400, lineHeight: 20 } },
    };
    expect(resolve({ background: "color.a" }, "light", evil)).toEqual({
      style: {},
      issues: [{ property: "background", value: "color.a", reason: "unsafe-value" }],
    });
    expect(resolve({ border: "1px solid color.a" }, "light", evil).issues[0]!.reason).toBe("unsafe-value");
    expect(resolve({ color: "color.b" }, "light", evil).issues[0]!.reason).toBe("unsafe-value");
    expect(resolve({ color: "color.big" }, "light", evil).issues[0]!.reason).toBe("unsafe-value");
    // Neither half is unsafe alone; together they spell url(.
    expect(resolve({ background: "color.c" }, "light", evil).style).toEqual({ background: "ur" });
    const joined = resolve({ background: "color.cthing" }, "light", evil);
    expect(joined.issues[0]!.reason).toBe("unknown-token");
    const spelled = resolve({ background: "color.c color.d" }, "light", evil);
    expect(spelled.style).toEqual({ background: "ur l(x)" });
    expect(resolve({ font: "type.bad" }, "light", evil)).toEqual({
      style: {},
      issues: [{ property: "font", value: "type.bad", reason: "unsafe-value" }],
    });
    // The dark value is the one that is checked in dark theme.
    expect(resolve({ background: "color.a" }, "dark", evil).style).toEqual({ background: "x" });
  });
});

describe("resolveStyle: font", () => {
  it("expands a type token to family, size, weight and line height", () => {
    const r = resolve({ font: "type.body" });
    expect(r.style).toEqual({ fontFamily: "Inter, system-ui", fontSize: "14px", fontWeight: 400, lineHeight: "20px" });
    expect(r.issues).toEqual([]);
    expect(resolve({ font: "type.title" }).style).toEqual({ fontFamily: "Fraunces", fontSize: "28px", fontWeight: 600, lineHeight: "34px" });
  });
  it("lets explicit properties win, whatever the key order", () => {
    const a = resolve({ font: "type.body", fontSize: 18, fontWeight: 700 });
    const b = resolve({ fontSize: 18, fontWeight: 700, font: "type.body" });
    const c = resolve({ fontSize: 18, font: "type.body", fontWeight: 700 });
    const expected = { fontFamily: "Inter, system-ui", fontSize: 18, fontWeight: 700, lineHeight: "20px" };
    expect(a.style).toEqual(expected);
    expect(b.style).toEqual(expected);
    expect(c.style).toEqual(expected);
  });
  it("explicit lineHeight and fontFamily win too, and tokens inside them resolve", () => {
    const r = resolve({ lineHeight: "1.5", fontFamily: "Georgia", font: "type.body" });
    expect(r.style).toEqual({ lineHeight: "1.5", fontFamily: "Georgia", fontSize: "14px", fontWeight: 400 });
  });
  it("an explicit property that is dropped does not block the font's value", () => {
    const r = resolve({ font: "type.body", fontSize: "type.title" });
    expect(r.style["fontSize"]).toBe("14px");
    expect(r.issues).toEqual([{ property: "fontSize", value: "type.title", reason: "unknown-token" }]);
  });
  it("a font that is not a type reference is unsafe-value", () => {
    for (const v of ["Inter 14px", "color.ink", "space.4", "type", "type.body.x", "bold 12px/1.5 Arial", ""]) {
      const r = resolve({ font: v });
      expect(r.style, v).toEqual({});
      expect(r.issues, v).toEqual([{ property: "font", value: v, reason: "unsafe-value" }]);
    }
    expect(resolve({ font: 12 }).issues).toEqual([{ property: "font", value: "12", reason: "unsafe-value" }]);
  });
  it("a missing type token is unknown-token", () => {
    expect(resolve({ font: "type.nope" })).toEqual({
      style: {},
      issues: [{ property: "font", value: "type.nope", reason: "unknown-token" }],
    });
  });
  it("is the same in dark theme (type is not themed)", () => {
    expect(resolve({ font: "type.body" }, "dark").style).toEqual(resolve({ font: "type.body" }, "light").style);
  });
});

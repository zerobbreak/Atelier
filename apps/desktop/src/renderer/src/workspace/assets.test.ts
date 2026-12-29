import { describe, expect, it } from "vitest";
import type { Board, Node, Project, Tokens } from "@atelier/schema";
import { makeProject } from "../test-utils.ts";
import { componentAssets, filterByName, tokenAssets } from "./assets.ts";
import { parseSaved } from "./persist.ts";

const frame = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: 100, h: 100 }, style: {}, children: [], ...extra });
const board = (id: string, kind: Board["kind"], artboards: Node[]): Board => ({ id, kind, name: id, chatIds: [], root: frame("root", { children: artboards }) });
const withMap = (project: Project, map: unknown): Project => ({ ...project, brain: { ...project.brain, componentMap: map as never } });

describe("componentAssets", () => {
  it("lists the artboards of components boards, then component names that only the brain knows, marked code only", () => {
    const base = makeProject({ boards: [board("s", "screens", [frame("not-a-component")]), board("c", "components", [frame("a", { name: "Alpha" }), frame("b", { name: "Beta" })])] });
    const list = componentAssets(withMap(base, [{ designComponent: "Alpha" }, { designComponent: "Gamma" }, { designComponent: "  " }, 4, null]));
    expect(list.map((c) => [c.name, c.boardId !== null])).toEqual([
      ["Alpha", true],
      ["Beta", true],
      ["Gamma", false],
    ]);
    expect(list[0]!.selection).toMatchObject({ id: "a", artboardIndex: 0 });
    expect(list[2]!.selection).toBeNull();
  });

  it("gives nothing for a project with no components board and no component map, and never throws on odd maps", () => {
    const base = makeProject({ boards: [board("s", "screens", [frame("a")])] });
    expect(componentAssets(base)).toEqual([]);
    expect(componentAssets(withMap(base, "no"))).toEqual([]);
    expect(componentAssets(withMap(base, { designComponent: "x" }))).toEqual([]);
  });
});

describe("tokenAssets", () => {
  const tokens = {
    color: { ink: { light: "#111111", dark: "#EEEEEE" }, glow: { light: "linear-gradient(red, blue)", dark: "#000" }, odd: 4 },
    space: { "2": 8, bad: "x" },
    radius: {},
    type: { body: { family: "Inter, sans-serif", size: 14, weight: 400, lineHeight: 20 } },
  } as unknown as Tokens;

  it("lists groups with values for the chosen theme, a swatch only for a plain colour, and leaves empty groups out", () => {
    const light = tokenAssets(tokens, "light");
    expect(light.map((g) => g.id)).toEqual(["color", "space", "type"]);
    const [colour, space, type] = light;
    expect(colour!.tokens.find((t) => t.name === "color/ink")).toMatchObject({ value: "#111111", swatch: "#111111" });
    expect(colour!.tokens.find((t) => t.name === "color/glow")!.swatch).toBeNull();
    expect(colour!.tokens.find((t) => t.name === "color/odd")!.value).toBe("not a usable value");
    expect(space!.tokens.map((t) => t.value)).toEqual(["8", "not a usable value"]);
    expect(type!.tokens[0]!.value).toBe("Inter 400 14/20");
    expect(tokenAssets(tokens, "dark")[0]!.tokens.find((t) => t.name === "color/ink")!.value).toBe("#EEEEEE");
  });

  it("copes with missing or odd token groups", () => {
    expect(tokenAssets({} as Tokens, "light")).toEqual([]);
    expect(tokenAssets({ color: "no", space: [1] } as unknown as Tokens, "light")).toEqual([]);
  });
});

describe("filterByName", () => {
  it("keeps what holds the text, in any case, in order", () => {
    const items = [{ name: "Alpha" }, { name: "beta" }, { name: "ALPINE" }];
    expect(filterByName(items, "alp").map((i) => i.name)).toEqual(["Alpha", "ALPINE"]);
    expect(filterByName(items, "  ").length).toBe(3);
    expect(filterByName(items, "zzz")).toEqual([]);
  });
});

describe("a remembered view", () => {
  const saved = (viewport: unknown) => ({ version: 1, tabs: ["a"], panes: ["a", null], viewports: { a: viewport } });
  it("keeps the auto flag only when it is exactly true", () => {
    expect(parseSaved(saved({ x: 1, y: 2, zoom: 1, auto: true }))?.viewports["a"]).toEqual({ x: 1, y: 2, zoom: 1, auto: true });
    expect(parseSaved(saved({ x: 1, y: 2, zoom: 1, auto: "yes" }))?.viewports["a"]).toEqual({ x: 1, y: 2, zoom: 1 });
    expect(parseSaved(saved({ x: 1, y: 2, zoom: 1 }))?.viewports["a"]).toEqual({ x: 1, y: 2, zoom: 1 });
  });
});

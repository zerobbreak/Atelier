import { describe, expect, it } from "vitest";
import type { Node } from "@atelier/schema";
import { domIdOf, findByDomId, isEmptyRoot, labelFor, locate, selectionFor } from "./selection.ts";

const n = (id: string, children: Node[] = [], extra: Partial<Node> = {}): Node => ({
  id,
  type: "frame",
  name: id,
  size: { w: "hug", h: "hug" },
  style: {},
  children,
  ...extra,
});

const leaf = n("leaf");
const mid = n("mid", [leaf]);
const home = n("home", [mid, n("other")]);
const about = n("about", [n("leaf")]);
const artboards = [home, about];

describe("locate", () => {
  it("finds a node, its artboard, ancestors (artboard first) and parent", () => {
    const at = locate(artboards, { id: "leaf", artboardId: "home", artboardIndex: 0 })!;
    expect(at.node).toBe(leaf);
    expect(at.artboard).toBe(home);
    expect(at.ancestors).toEqual([home, mid]);
    expect(at.parent).toBe(mid);
  });

  it("an artboard has no ancestors and no parent", () => {
    const at = locate(artboards, { id: "home", artboardId: "home", artboardIndex: 0 })!;
    expect(at.ancestors).toEqual([]);
    expect(at.parent).toBeNull();
  });

  it("resolves a repeated id inside the artboard it was chosen in", () => {
    const inAbout = locate(artboards, { id: "leaf", artboardId: "about", artboardIndex: 1 })!;
    expect(inAbout.artboard).toBe(about);
    expect(inAbout.node).toBe(about.children[0]);
  });

  it("follows an artboard that moved to another index, and is null once the node is gone", () => {
    const shifted = [n("new"), home, about];
    expect(locate(shifted, { id: "leaf", artboardId: "home", artboardIndex: 0 })?.artboardIndex).toBe(1);
    expect(locate([n("home"), about], { id: "leaf", artboardId: "home", artboardIndex: 0 })).toBeNull();
    expect(locate(artboards, null)).toBeNull();
  });

  it("is null when a selection's artboard no longer exists", () => {
    expect(locate([about], { id: "mid", artboardId: "home", artboardIndex: 0 })).toBeNull();
  });
});

describe("rendered ids", () => {
  it("matches data-node-id the way the renderer writes it: cut to 200 characters, empty for a non-string", () => {
    const long = "x".repeat(250);
    expect(domIdOf(n(long))).toBe("x".repeat(200));
    expect(domIdOf({ id: 4 })).toBe("");
    expect(findByDomId(n("a", [n(long)]), "x".repeat(200))?.id).toBe(long);
    expect(findByDomId(home, "")).toBeNull();
    expect(findByDomId(home, "nope")).toBeNull();
  });

  it("ids with quotes and brackets are just strings", () => {
    const odd = n('a"]b[');
    expect(findByDomId(n("root", [odd]), 'a"]b[')).toBe(odd);
  });
});

describe("helpers", () => {
  it("selectionFor needs a real artboard and string id", () => {
    expect(selectionFor(artboards, 1, about)).toEqual({ id: "about", artboardId: "about", artboardIndex: 1 });
    expect(selectionFor(artboards, 5, about)).toBeNull();
  });

  it("labelFor falls back to the type so a button always has a name", () => {
    expect(labelFor(n("a", [], { name: "  " }))).toBe("Unnamed frame");
    expect(labelFor(n("a", [], { name: "Hero" }))).toBe("Hero");
    expect(labelFor({ ...n("a"), name: undefined as unknown as string, type: undefined as unknown as "frame" })).toBe("Unnamed node");
  });

  it("isEmptyRoot: nothing inside, no text, not a component", () => {
    expect(isEmptyRoot(n("r"))).toBe(true);
    expect(isEmptyRoot(n("r", [n("c")]))).toBe(false);
    expect(isEmptyRoot(n("r", [], { text: "hi" }))).toBe(false);
    expect(isEmptyRoot(n("r", [], { type: "component" }))).toBe(false);
    expect(isEmptyRoot(null)).toBe(true);
  });
});

describe("a selected state", () => {
  const variant = n("v", [], { states: { hover: {}, focus: {} } });
  const sheet = n("sheet", [variant, n("w")]);

  it("is kept for a variant that has the state and carried into the located part", () => {
    const sel = selectionFor([sheet], 0, variant, "hover")!;
    expect(sel.state).toBe("hover");
    expect(locate([sheet], sel)?.state).toBe("hover");
  });

  it("is dropped when the part no longer has that state, or is not a state at all", () => {
    expect(locate([sheet], { id: "v", artboardId: "sheet", artboardIndex: 0, state: "loading" })?.state).toBeUndefined();
    expect(locate([sheet], { id: "w", artboardId: "sheet", artboardIndex: 0, state: "hover" })?.state).toBeUndefined();
    expect(selectionFor([sheet], 0, variant, "constructor" as never)?.state).toBeUndefined();
    expect(selectionFor([sheet], 0, variant, null)?.state).toBeUndefined();
  });
});

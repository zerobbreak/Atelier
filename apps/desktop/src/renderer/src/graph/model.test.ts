import { describe, expect, it } from "vitest";
import type { Board, BoardKind, BoardLink, Node } from "@atelier/schema";
import { makeProject } from "../test-utils.ts";
import { countOf } from "../workspace/boardCount.ts";
import { boardFacts, broken, buildGraph, componentsUsed, countLine, drawn, linkSentence, takenKinds, thumbBlocks } from "./model.ts";
import { buildComponentIndex } from "@atelier/schema";

const node = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
const board = (id: string, kind: BoardKind, name: string, artboards: Node[] = []): Board => ({ id, kind, name, chatIds: [], root: node("root-" + id, { children: artboards }) });
const art = (id: string, w: unknown = 300, h: unknown = 200) => node(id, { size: { w, h } as never });

describe("buildGraph", () => {
  it("makes a card for every board with the count its tab shows, and names it by position", () => {
    const boards = [board("s", "screens", "Screens", [art("a"), art("b")]), board("f", "flow", "Flows", [art("c")]), board("h", "handoff", "Specs", [art("d")])];
    const g = buildGraph(makeProject({ boards }));
    expect(g.cards.map((c) => c.index)).toEqual([0, 1, 2]);
    expect(g.cards.map((c) => c.count)).toEqual(boards.map(countOf));
    expect(g.cards.map((c) => c.line)).toEqual(["2 screens", "1 flow", "1 frame"]);
  });

  it("is quiet about an empty project and about links that aren't a list", () => {
    expect(buildGraph(makeProject()).cards).toEqual([]);
    const odd = makeProject({ links: "nope" as never, boards: "nope" as never });
    expect(buildGraph(odd)).toEqual({ cards: [], links: [] });
  });

  it("gives a board whose id repeats its own card, and links join the first of them", () => {
    const g = buildGraph(makeProject({ boards: [board("a", "screens", "One"), board("a", "screens", "Two")], links: [{ from: "a", to: "a", kind: "uses" }] }));
    expect(g.cards[0]!.twin).toBe(false);
    expect(g.cards[1]!.twin).toBe(true);
    expect(g.cards[0]!.key).not.toBe(g.cards[1]!.key);
  });

  it("sorts links into drawn and broken: a link to itself, to a missing board, and one copied twice", () => {
    const links: BoardLink[] = [
      { from: "a", to: "b", kind: "uses" },
      { from: "a", to: "b", kind: "uses" },
      { from: "a", to: "a", kind: "references" },
      { from: "a", to: "gone", kind: "exports" },
      { from: "", to: "b", kind: "exports" },
      null as never,
      { from: 3, to: "b", kind: "uses" } as never,
    ];
    const g = buildGraph(makeProject({ boards: [board("a", "screens", "A"), board("b", "flow", "B")], links }));
    expect(drawn(g).map((l) => l.index)).toEqual([0, 1]);
    expect(broken(g).map((l) => [l.index, l.problem])).toEqual([
      [2, "self"],
      [3, "missing"],
      [4, "missing"],
    ]);
    // The entry is kept exactly as the file has it.
    expect(g.links[3]!.link).toBe(links[3]);
  });

  it("takes hostile and very long names as plain text", () => {
    const evil = "<img src=x onerror=alert(1)>".repeat(40);
    const g = buildGraph(makeProject({ boards: [board("__proto__", "screens", evil), board("constructor", "screens", "x")] }));
    expect(g.cards[0]!.title).toContain("<img");
    expect(g.cards).toHaveLength(2);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("copes with a hundred boards and hundreds of links", () => {
    const kinds: BoardKind[] = ["screens", "flow", "research", "components", "handoff"];
    const boards = Array.from({ length: 100 }, (_, i) => board(`b${i}`, kinds[i % 5]!, `B${i}`, [art("x" + i)]));
    const links: BoardLink[] = Array.from({ length: 500 }, (_, i) => ({ from: `b${i % 100}`, to: `b${(i * 3) % 100}`, kind: (["references", "uses", "exports"] as const)[i % 3]! }));
    const g = buildGraph(makeProject({ boards, links }));
    expect(g.cards).toHaveLength(100);
    expect(g.links).toHaveLength(500);
    // No two cards share a place.
    const spots = new Set(g.cards.map((c) => `${c.place.x},${c.place.y}`));
    expect(spots.size).toBe(100);
  });
});

describe("pieces", () => {
  it("counts in the board's own word", () => {
    expect(countLine("research", 1)).toBe("1 cluster");
    expect(countLine("research", 3)).toBe("3 clusters");
    expect(countLine("handoff", 0)).toBe("0 frames");
    expect(countLine("whatever" as never, 2)).toBe("2 screens");
  });

  it("draws one block per artboard (at most five), in its proportions, and none for an empty board", () => {
    expect(thumbBlocks(board("e", "screens", "E"))).toEqual([]);
    const many = thumbBlocks(board("m", "screens", "M", Array.from({ length: 9 }, (_, i) => art("a" + i))));
    expect(many).toHaveLength(5);
    expect(many.reduce((a, b) => a + b, 0) + 8 * 4).toBeLessThanOrEqual(200 + 5);
    const odd = thumbBlocks(board("o", "screens", "O", [art("a", "fill", "hug"), art("b", -1, Number.NaN)]));
    expect(odd.every((w) => Number.isFinite(w) && w > 0)).toBe(true);
  });

  it("says what is already linked between two boards, and a link to a part counts as another link", () => {
    const p = makeProject({
      links: [
        { from: "a", to: "b", kind: "uses" },
        { from: "a", to: "b", kind: "exports", targetNode: "n" },
        { from: "b", to: "a", kind: "references" },
      ],
    });
    expect([...takenKinds(p, "a", "b")]).toEqual(["uses"]);
    expect([...takenKinds(p, "b", "a")]).toEqual(["references"]);
    expect(takenKinds(makeProject({ links: undefined as never }), "a", "b").size).toBe(0);
  });

  it("writes a link as a sentence, and says when a board is missing", () => {
    const p = makeProject({ boards: [board("a", "screens", "A")], links: [{ from: "a", to: "zz", kind: "exports" }] });
    const g = buildGraph(p);
    expect(linkSentence(g, g.links[0]!)).toBe("A exports a board that isn't there (zz)");
  });

  it("gives a board's facts and the components a screens board uses without failing on an empty project", () => {
    const p = makeProject({ boards: [board("s", "screens", "S", [art("a")]), board("r", "research", "R", [art("c")]), board("f", "flow", "F", [art("d")]), board("h", "handoff", "H", [art("e")]), board("c", "components", "C", [art("g")])] });
    const g = buildGraph(p);
    const index = buildComponentIndex(p);
    for (const c of g.cards) expect(boardFacts(p, c, index)).toContain(c.line);
    expect(componentsUsed(p, g.cards[0]!, index)).toEqual([]);
    expect(componentsUsed(p, g.cards[1]!, index)).toEqual([]);
  });
});

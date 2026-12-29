import { describe, expect, it } from "vitest";
import type { Node } from "@atelier/schema";
import { SOURCE_MAX, boardStats, clusterFor, clusterLine, clusterOf, clustersOf, linksOf, linkWords, nextFromSource, noteFor, quoteIds, statsLine } from "./researchView.ts";
import type { Cluster } from "./researchView.ts";
import { locate } from "../canvas/selection.ts";

function n(id: string, extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra };
}
const text = (id: string, words: string): Node => n(id, { type: "text", text: words });
const note = (id: string, quote: string, source: string): Node => n(id, { children: [text(`${id}-q`, quote), text(`${id}-s`, source)] });

/** The shape of a research cluster: a title, an inner frame that holds the notes. */
function cluster(id: string, notes: Node[], holder = true): Node {
  return n(id, { children: [text(`${id}-title`, "Title"), ...(holder ? [n(`${id}-notes`, { children: notes })] : notes)] });
}

describe("clusterOf: the rule", () => {
  it("finds the notes in an inner frame, with quote and source", () => {
    const c = clusterOf(cluster("c1", [note("a", "Said it broke", "P1"), note("b", "Too slow", "P2")]), 0)!;
    expect(c.notes.map((x) => [x.quoteText, x.sourceText])).toEqual([
      ["Said it broke", "P1"],
      ["Too slow", "P2"],
    ]);
    expect(c.notes.map((x) => x.order)).toEqual([0, 1]);
  });

  it("finds notes straight in the artboard too", () => {
    expect(clusterOf(cluster("c1", [note("a", "x", "P1")], false), 0)?.notes).toHaveLength(1);
  });

  it("an artboard with no notes is not a cluster", () => {
    expect(clusterOf(n("empty"), 0)).toBeNull();
    expect(clusterOf(n("title-only", { children: [text("t", "Only a title")] }), 0)).toBeNull();
    // the artboard's own title and caption are not notes
    expect(clusterOf(n("ref", { children: [text("t", "Title"), n("pic", { children: [n("p1"), n("p2")] }), text("cap", "A long caption that goes on and on and on past the limit")] }), 0)).toBeNull();
    // a frame with one text only (a button) is not a note
    expect(clusterOf(n("c", { children: [n("btn", { children: [text("l", "Buy")] })] }), 0)).toBeNull();
  });

  it("a note whose last text is long is not a note", () => {
    const long = "x".repeat(SOURCE_MAX + 1);
    expect(clusterOf(cluster("c1", [note("a", "q", long)]), 0)).toBeNull();
    expect(clusterOf(cluster("c1", [note("a", "q", "x".repeat(SOURCE_MAX))]), 0)?.notes).toHaveLength(1);
    expect(clusterOf(cluster("c1", [note("a", "q", "two\nlines")]), 0)).toBeNull();
  });

  it("an empty quote or an empty source does not stop a note counting", () => {
    const c = clusterOf(cluster("c1", [note("a", "", ""), note("b", "A quote", ""), note("c", "", "P1")]), 0)!;
    expect(c.notes).toHaveLength(3);
    expect(c.unsourced.map((x) => x.frame.id)).toEqual(["a", "b"]);
    expect(c.sources.map((s) => s.name)).toEqual(["P1"]);
  });

  it("a note added empty and then typed into stays one note", () => {
    const before = clusterOf(cluster("c1", [note("a", "", "")]), 0)!;
    const after = clusterOf(cluster("c1", [note("a", "Hello", "P7")]), 0)!;
    expect(before.notes).toHaveLength(1);
    expect(after.notes).toHaveLength(1);
  });

  it("an inner frame that holds notes is the holder, even with two texts of its own", () => {
    const holder = n("h", { children: [text("h1", "Heading"), text("h2", "x"), note("a", "q", "P1")] });
    const c = clusterOf(n("c", { children: [holder] }), 0)!;
    expect(c.notes.map((x) => x.frame.id)).toEqual(["a"]);
  });

  it("uses the quote as the first text and the source as the last when there are three", () => {
    const c = clusterOf(cluster("c1", [n("a", { children: [text("a1", "first"), text("a2", "middle"), text("a3", "P3")] })]), 0)!;
    expect(c.notes[0]!.quoteText).toBe("first");
    expect(c.notes[0]!.sourceText).toBe("P3");
  });

  it("reads the words at the artboard's width", () => {
    const quote = n("a-q", { type: "text", text: "wide", responsive: { sm: { text: "narrow" } } });
    const frame = n("a", { children: [quote, text("a-s", "P1")] });
    const c = clusterOf(n("c", { size: { w: 300, h: "hug" }, children: [n("h", { children: [frame] })] }), 0)!;
    expect(c.notes[0]!.quoteText).toBe("narrow");
  });

  it("groups sources by their words, in the order they first show up, and counts each", () => {
    const c = clusterOf(cluster("c1", [note("a", "1", "P2"), note("b", "2", "P1"), note("c", "3", "P2"), note("d", "4", " P1 ")]), 0)!;
    expect(c.sources.map((s) => [s.name, s.notes.length])).toEqual([
      ["P2", 2],
      ["P1", 2],
    ]);
    expect(clusterLine(c)).toBe("4 notes · 2 sources");
  });
});

describe("clusterOf: odd and hostile trees", () => {
  it("ids like __proto__ and constructor are only data", () => {
    const c = clusterOf(cluster("__proto__", [note("constructor", "q", "__proto__"), note("toString", "r", "constructor"), note("hasOwnProperty", "s", "__proto__")]), 0)!;
    expect(c.notes).toHaveLength(3);
    expect(c.sources.map((s) => [s.name, s.notes.length])).toEqual([
      ["__proto__", 2],
      ["constructor", 1],
    ]);
    expect([...quoteIds([c])].sort()).toEqual(["constructor-q", "hasOwnProperty-q", "toString-q"]);
  });

  it("no texts, no children, wrong types and missing fields never throw", () => {
    const weird = [
      null,
      undefined,
      5,
      "x",
      [],
      {},
      { id: "a" },
      { id: "a", type: "frame" },
      { id: "a", type: "frame", children: "nope" },
      { id: "a", type: "frame", children: [null, 3, { type: "frame", children: [{ type: "text" }, { type: "text", text: 4 }] }] },
      n("a", { children: [n("b", { children: [{ id: "x", type: "text", text: { not: "a string" } } as unknown as Node, { id: "y", type: "text" } as unknown as Node] })] }),
    ];
    for (const w of weird) expect(() => clusterOf(w as Node, 0)).not.toThrow();
    // a text with no words is an empty text: two of them still make a note
    expect(clusterOf(weird[10] as Node, 0)?.notes).toHaveLength(1);
    expect(clusterOf(weird[9] as Node, 0)?.notes).toHaveLength(1);
    expect(clusterOf(weird[8] as Node, 0)).toBeNull();
  });

  it("handles hundreds of notes and very long text", () => {
    const many = Array.from({ length: 600 }, (_, i) => note(`n${i}`, "q".repeat(5000), `P${i % 7}`));
    const c = clusterOf(cluster("big", many), 0)!;
    expect(c.notes).toHaveLength(600);
    expect(c.sources).toHaveLength(7);
    expect(c.sources[0]!.notes.length).toBe(86);
  });

  it("stops reading at a very large number of notes", () => {
    const many = Array.from({ length: 5100 }, (_, i) => note(`n${i}`, "q", "P1"));
    expect(clusterOf(cluster("huge", many), 0)!.notes).toHaveLength(5000);
  });

  it("a repeated id in two notes keeps both notes", () => {
    const c = clusterOf(cluster("c", [note("same", "a", "P1"), note("same", "b", "P2")]), 0)!;
    expect(c.notes).toHaveLength(2);
  });

  it("an artboard that is not a frame is not a cluster", () => {
    expect(clusterOf(n("t", { type: "text", children: [note("a", "q", "P1")] }), 0)).toBeNull();
  });
});

describe("selection helpers", () => {
  const board = [cluster("c1", [note("a", "1", "P1"), note("b", "2", "P2"), note("c", "3", "P1")]), n("ref")];
  const clusters = clustersOf(board);

  it("only clusters are listed, with their artboard position", () => {
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.artboardIndex).toBe(0);
  });

  it("finds the cluster and the note for a selection, also from a text inside a note", () => {
    const inText = locate(board, { id: "b-q", artboardId: "c1", artboardIndex: 0 });
    const cl = clusterFor(clusters, inText)!;
    expect(cl.artboard.id).toBe("c1");
    expect(noteFor(cl, inText)?.frame.id).toBe("b");
    const onFrame = locate(board, { id: "c", artboardId: "c1", artboardIndex: 0 });
    expect(noteFor(cl, onFrame)?.frame.id).toBe("c");
    const onBoard = locate(board, { id: "c1", artboardId: "c1", artboardIndex: 0 });
    expect(noteFor(cl, onBoard)).toBeNull();
    expect(clusterFor(clusters, locate(board, { id: "ref", artboardId: "ref", artboardIndex: 1 }))).toBeNull();
    expect(clusterFor(clusters, null)).toBeNull();
  });

  it("the next note from a source comes round after the last one", () => {
    const c = clusters[0] as Cluster;
    const p1 = c.sources.find((s) => s.name === "P1")!.notes;
    const seen: string[] = [];
    let current = null as ReturnType<typeof noteFor>;
    for (let i = 0; i < 5; i++) {
      current = nextFromSource(c, p1, current);
      seen.push(current!.frame.id);
    }
    expect(seen).toEqual(["a", "c", "a", "c", "a"]);
    // from a note of another source, the next P1 note after it
    expect(nextFromSource(c, p1, c.notes[1]!)?.frame.id).toBe("c");
    expect(nextFromSource(c, [], null)).toBeNull();
  });

  it("counts the board's notes and distinct sources, and says them plainly", () => {
    const stats = boardStats(clustersOf([cluster("c1", [note("a", "1", "P1"), note("b", "2", "P2")]), cluster("c2", [note("c", "3", "P1")])]));
    expect(stats).toEqual({ notes: 3, sources: 2 });
    expect(statsLine(stats)).toBe("2 sources · 3 notes");
    expect(statsLine({ notes: 1, sources: 1 })).toBe("1 source · 1 note");
  });

  it("only quote texts are kept in view by 'quotes only'", () => {
    expect([...quoteIds(clusters)].sort()).toEqual(["a-q", "b-q", "c-q"]);
  });
});

describe("linksOf", () => {
  const project = {
    boards: [
      { id: "r", name: "Research" },
      { id: "f", name: "Flows" },
      { id: "s", name: "Screens" },
    ],
    links: [
      { from: "r", to: "f", kind: "references" },
      { from: "f", to: "s", kind: "uses" },
      { from: "s", to: "r", kind: "exports", targetNode: "x" },
      { from: "r", to: "gone", kind: "uses", targetNode: "t" },
    ],
  } as unknown as Parameters<typeof linksOf>[0];

  it("lists the links of this board only, in both directions, with the board at the other end", () => {
    const rows = linksOf(project, "r");
    expect(rows.map((r) => [r.boardId, r.boardName, r.outgoing, linkWords(r)])).toEqual([
      ["f", "Flows", true, "References"],
      ["s", "Screens", false, "Exported from"],
      ["gone", null, true, "Uses"],
    ]);
    // a target node counts only on the end the link points at from here
    expect(rows.map((r) => r.targetNode)).toEqual([null, null, "t"]);
  });

  it("is empty with no links, and safe with odd ones", () => {
    expect(linksOf({ boards: [], links: [] }, "r")).toEqual([]);
    const odd = { boards: [{ id: "r", name: "R" }], links: [null, 4, {}, { from: "r" }, { from: "r", to: "r", kind: "x" }] } as unknown as Parameters<typeof linksOf>[0];
    expect(linksOf(odd, "r")).toHaveLength(1);
    expect(linksOf({ boards: [], links: "nope" } as unknown as Parameters<typeof linksOf>[0], "r")).toEqual([]);
  });
});

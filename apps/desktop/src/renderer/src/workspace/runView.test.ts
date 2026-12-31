import { describe, expect, it } from "vitest";
import type { Board, Node } from "@atelier/schema";
import { makeProject } from "../test-utils.ts";
import { describeStep, elapsed, placeOf } from "./runView.ts";

const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
const board: Board = { id: "b1", kind: "screens", name: "Screens", chatIds: [], root: n("root", { children: [n("home", { name: "Home", children: [n("t", { type: "text", name: "", text: "x" })] })] }) };
const project = makeProject({ boards: [board] });
const at = "2026-12-01T10:00:00.000Z";

describe("saying where Claude is", () => {
  it("finds a board and part the project has, and nothing else", () => {
    expect(placeOf({ step: "reading", startedAt: at, boardId: "b1", nodeId: "home" }, project)).toEqual({ boardId: "b1", boardName: "Screens", nodeId: "home", partName: "Home" });
    expect(placeOf({ step: "reading", startedAt: at, boardId: "b1" }, project)).toEqual({ boardId: "b1", boardName: "Screens", nodeId: null, partName: null });
    expect(placeOf({ step: "reading", startedAt: at, boardId: "ghost" }, project)).toBeNull();
    expect(placeOf({ step: "reading", startedAt: at, boardId: "b1", nodeId: "ghost" }, project)).toBeNull();
    expect(placeOf({ step: "brand", startedAt: at }, project)).toBeNull();
    expect(placeOf(undefined, project)).toBeNull();
  });

  it("describes every step in plain words", () => {
    const d = (p: Parameters<typeof describeStep>[0]) => describeStep(p, project);
    expect(d({ step: "waiting", startedAt: null })).toBe("Waiting for its turn");
    expect(d({ step: "brand", startedAt: at })).toBe("Reading the brand and rules");
    expect(d({ step: "reading", startedAt: at, boardId: "b1" })).toBe("Reading the Screens board");
    expect(d({ step: "reading", startedAt: at, boardId: "b1", nodeId: "t" })).toBe("Reading Unnamed text");
    expect(d({ step: "suggesting", startedAt: at, title: "Calmer" })).toBe("Writing a suggestion: Calmer");
    expect(d({ step: "suggesting", startedAt: at, boardId: "b1", nodeId: "home" })).toBe("Writing a suggestion for Home");
    expect(d({ step: "finishing", startedAt: at })).toBe("Wrapping up");
  });

  it("counts seconds and minutes, and says nothing before the start", () => {
    const start = Date.parse(at);
    expect(elapsed(null, start)).toBe("");
    expect(elapsed("nonsense", start)).toBe("");
    expect(elapsed(at, start - 5000)).toBe("0 s");
    expect(elapsed(at, start + 12_400)).toBe("12 s");
    expect(elapsed(at, start + 65_000)).toBe("1 min 5 s");
  });
});

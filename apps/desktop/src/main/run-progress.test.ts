import { describe, expect, it } from "vitest";
import { readProgressLine, sameProgress } from "./run-progress.ts";

const call = (name: string, input: Record<string, unknown>) =>
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: `mcp__atelier__${name}`, input }] } });

describe("reading Claude's stream for what it is doing", () => {
  it("names the step from the Atelier tool that was called", () => {
    expect(readProgressLine(call("get_brain", {}))).toEqual({ step: "brand" });
    expect(readProgressLine(call("list_boards", {}))).toEqual({ step: "boards" });
    expect(readProgressLine(call("get_selection", {}))).toEqual({ step: "selection" });
    expect(readProgressLine(call("update_request", { id: "r1", status: "done" }))).toEqual({ step: "finishing" });
  });

  it("says which board and part it is reading or writing about", () => {
    expect(readProgressLine(call("get_board", { boardId: "main-screens", nodeId: "home", detail: "full" }))).toEqual({ step: "reading", boardId: "main-screens", nodeId: "home" });
    expect(readProgressLine(call("get_board", { boardId: "main-screens" }))).toEqual({ step: "reading", boardId: "main-screens" });
    expect(readProgressLine(call("suggest_change", { boardId: "b", nodeId: "n", title: "Make it calmer", reason: "long text", operations: [] }))).toEqual({
      step: "suggesting",
      boardId: "b",
      nodeId: "n",
      title: "Make it calmer",
    });
  });

  it("says nothing about the first two steps of every run, or about other tools", () => {
    expect(readProgressLine(call("list_requests", {}))).toBeNull();
    expect(readProgressLine(call("update_request", { id: "r1", status: "working" }))).toBeNull();
    expect(readProgressLine(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "rm -rf /" } }] } }))).toBeNull();
    expect(readProgressLine(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__other__get_brain", input: {} }] } }))).toBeNull();
  });

  it("uses the last Atelier call when a message makes several", () => {
    const line = JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "text", text: "Looking" }, { type: "tool_use", name: "mcp__atelier__get_brain", input: {} }, { type: "tool_use", name: "mcp__atelier__get_board", input: { boardId: "b" } }] },
    });
    expect(readProgressLine(line)).toEqual({ step: "reading", boardId: "b" });
  });

  it("drops ids that aren't plain, and never passes on model text other than a title", () => {
    const update = readProgressLine(call("get_board", { boardId: "b\u202e<script>", nodeId: "x".repeat(300) }));
    expect(update).toEqual({ step: "reading" });
    const long = readProgressLine(call("suggest_change", { boardId: "b", nodeId: "n", title: "t".repeat(500), reason: "secret", operations: [] }));
    expect(long?.title?.length).toBe(200);
    expect(JSON.stringify(long)).not.toContain("secret");
  });

  it("never throws on anything else", () => {
    for (const line of ["", "not json", "null", "3", "[]", JSON.stringify({ type: "assistant" }), JSON.stringify({ type: "assistant", message: { content: "x" } }), JSON.stringify({ type: "assistant", message: { content: [null, 4, {}] } })]) {
      expect(readProgressLine(line)).toBeNull();
    }
  });

  it("compares progress by what the window shows", () => {
    const a = { step: "reading" as const, startedAt: "t", boardId: "b" };
    expect(sameProgress(a, { ...a })).toBe(true);
    expect(sameProgress(a, { ...a, nodeId: "n" })).toBe(false);
    expect(sameProgress(a, null)).toBe(false);
    expect(sameProgress(null, null)).toBe(true);
  });
});

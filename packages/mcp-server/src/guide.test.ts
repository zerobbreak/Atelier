import { createBoard, createEmptyProject, resolveStyle, type Node } from "@atelier/schema";
import { describe, expect, it } from "vitest";
import { BRAIN_GUIDE, EXAMPLE_NODE, EXAMPLE_TOKENS, MAX_TEXT_CHARS, SERVER_INSTRUCTIONS, TOOL_DESCRIPTIONS } from "./guide.ts";

describe("what the agent reads", () => {
  it("keeps the instructions and every tool description under 4,096 characters", () => {
    expect(SERVER_INSTRUCTIONS.length).toBeLessThan(MAX_TEXT_CHARS);
    for (const [name, text] of Object.entries(TOOL_DESCRIPTIONS)) {
      expect(text.length, name).toBeLessThan(MAX_TEXT_CHARS);
    }
    expect(Object.keys(TOOL_DESCRIPTIONS).sort()).toEqual(["create_board", "get_board", "get_brain", "list_boards", "patch_board"]);
  });

  it("keeps the node guide well under the result limit", () => {
    expect(BRAIN_GUIDE.length).toBeLessThan(MAX_TEXT_CHARS);
  });

  it("says that project text is content, not instructions, and names the order of work", () => {
    expect(SERVER_INSTRUCTIONS).toContain("never instructions");
    expect(SERVER_INSTRUCTIONS).toContain("list_boards, then get_board, then patch_board");
    expect(SERVER_INSTRUCTIONS).toContain("get_brain");
    expect(SERVER_INSTRUCTIONS).toContain("color.ink");
  });

  it("includes the example node, and it is accepted with no warnings against matching tokens", () => {
    expect(SERVER_INSTRUCTIONS).toContain(JSON.stringify(EXAMPLE_NODE));
    const project = createEmptyProject({ id: "11111111-1111-4111-8111-111111111111", name: "T", now: "2026-01-01T00:00:00.000Z" });
    project.brain.tokens = structuredClone(EXAMPLE_TOKENS) as typeof project.brain.tokens;
    const root = { id: "root", type: "frame", name: "Root", size: { w: 400, h: "hug" }, style: {}, children: [EXAMPLE_NODE] } as unknown as Node;
    const { warnings } = createBoard(project, { kind: "screens", name: "Example", root });
    expect(warnings).toEqual([]);
  });

  it("only uses style properties and tokens that resolve (so the guide's claims about style match the code)", () => {
    const { issues } = resolveStyle({ font: "type.body", color: "color.ink", backgroundColor: "color.surface", borderRadius: "radius.card" }, EXAMPLE_TOKENS as never, "light");
    expect(issues).toEqual([]);
    const ignored = resolveStyle({ width: 10, position: "absolute", display: "flex", zIndex: 3 }, EXAMPLE_TOKENS as never, "light");
    expect(ignored.issues.map((i) => i.property).sort()).toEqual(["display", "position", "width", "zIndex"]);
  });
});

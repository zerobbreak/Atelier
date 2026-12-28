import { describe, expect, it } from "vitest";
import {
  addBoardLink,
  applyBoardEdit,
  BoardOpError,
  createBoard,
  removeBoardLink,
  type BoardOperation,
  type Project,
} from "@atelier/schema";
import { explainBoardOpError, GENERAL_REFUSAL } from "./edit-messages.ts";
import { seedProject } from "./edit-test-helpers.ts";

// These feed the table with errors thrown by the real engine, so rewording a message in @atelier/schema fails here.

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (e) {
    if (e instanceof BoardOpError) return e.message;
    throw e;
  }
  throw new Error("expected the engine to refuse");
}

const edit = (project: Project, boardId: string, ...ops: BoardOperation[]) => () => applyBoardEdit(project, boardId, ops);

describe("explainBoardOpError", () => {
  const project = seedProject();
  const linked = addBoardLink(project, { from: "flows", to: "screens", kind: "uses" });

  const cases: Array<[string, () => unknown, RegExp]> = [
    ["a board that is gone", edit(project, "ghost-board", { op: "rename_board", name: "x" }), /doesn't exist/],
    ["a part that is gone", edit(project, "screens", { op: "remove", nodeId: "ghost-part" }), /isn't on this board any more/],
    ["removing the top of a board", edit(project, "screens", { op: "remove", nodeId: "root" }), /top level/],
    ["moving the top of a board", edit(project, "screens", { op: "move", nodeId: "root", parentId: "home" }), /top level/],
    ["moving a part into itself", edit(project, "screens", { op: "move", nodeId: "home", parentId: "title" }), /inside itself/],
    ["an arrow on a board that has none", edit(project, "screens", { op: "add_edge", from: "title", to: "sub" }), /flow boards/],
    ["an arrow to the same step", edit(project, "flows", { op: "add_edge", from: "s1", to: "s1" }), /two different steps/],
    ["an arrow to something that isn't a step", edit(project, "flows", { op: "add_edge", from: "s1", to: "main" }), /two different steps/],
    [
      "a second arrow between the same steps",
      edit(applyBoardEdit(project, "flows", [{ op: "add_edge", from: "s1", to: "s2" }]).project, "flows", { op: "add_edge", from: "s1", to: "s2" }),
      /already joined/,
    ],
    ["a screen from the wrong kind of board", edit(project, "flows", { op: "set_step_screen", nodeId: "s1", screen: { boardId: "notes", nodeId: "page" } }), /Screens board/],
    ["a screen from a board that is gone", edit(project, "flows", { op: "set_step_screen", nodeId: "s1", screen: { boardId: "ghost-board", nodeId: "x" } }), /Screens board/],
    ["a board with a blank name", () => createBoard(project, { kind: "research", name: "   " }), /name of 1 to 120/],
    ["renaming a board to nothing", edit(project, "screens", { op: "rename_board", name: "" }), /name of 1 to 120/],
    ["renaming a board to a very long name", edit(project, "screens", { op: "rename_board", name: "x".repeat(121) }), /name of 1 to 120/],
    ["a style value that isn't allowed", edit(project, "screens", { op: "update", nodeId: "title", set: { style: { color: "url(https://example.com/x)" } } }), /style value isn't allowed/],
    ["a font that isn't one of the project's text styles", edit(project, "screens", { op: "update", nodeId: "title", set: { style: { font: "Arial" } } }), /text styles/],
    [
      "a token whose own value isn't safe",
      edit(
        { ...project, brain: { ...project.brain, tokens: { ...project.brain.tokens, color: { bad: { light: "url(x)", dark: "#000000" } } } } },
        "screens",
        { op: "update", nodeId: "title", set: { style: { color: "color.bad" } } },
      ),
      /token's value/,
    ],
    ["a link to a board that is gone", () => addBoardLink(project, { from: "flows", to: "ghost-board", kind: "uses" }), /doesn't exist/],
    ["a link from a board to itself", () => addBoardLink(project, { from: "flows", to: "flows", kind: "uses" }), /link to itself/],
    ["the same link twice", () => addBoardLink(linked, { from: "flows", to: "screens", kind: "uses" }), /already linked/],
    ["removing a link that isn't there", () => removeBoardLink(project, { from: "flows", to: "screens", kind: "uses" }), /isn't there any more/],
  ];

  it.each(cases)("%s gets a plain sentence", (_name, run, expected) => {
    const original = refusal(run);
    const plain = explainBoardOpError(original);
    expect(plain).toMatch(expected);
    expect(plain).not.toBe(GENERAL_REFUSAL);
    // Nothing of the agent-facing text survives: no operation labels, ids in quotes, or instructions to the person.
    expect(plain).not.toMatch(/Operation \d|ghost-|"|Ask the person|List the boards/);
  });

  it("gives one general sentence to anything it doesn't know, and to malformed operations", () => {
    const invalid = refusal(edit(project, "screens", { op: "update", nodeId: "title", set: { text: 5 as unknown as string } }));
    expect(invalid).toMatch(/invalid/);
    expect(explainBoardOpError(invalid)).toBe(GENERAL_REFUSAL);
    expect(explainBoardOpError("something nobody wrote a rule for: C:\\secret\\atelier.json")).toBe(GENERAL_REFUSAL);
  });
});

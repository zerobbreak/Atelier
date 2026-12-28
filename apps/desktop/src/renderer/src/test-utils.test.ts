import { describe, expect, it } from "vitest";
import type { Board, Project } from "@atelier/schema";
import { installApi, makeOpened, makeProject } from "./test-utils.ts";

// The mocked editing calls must behave like main's: the real engine on a project held in memory.

const screens = (name = "Screens"): Board => ({
  id: "screens",
  kind: "screens",
  name,
  chatIds: [],
  root: {
    id: "root",
    type: "frame",
    name: "Root",
    size: { w: 1280, h: 800 },
    style: {},
    children: [{ id: "home", type: "frame", name: "Home", size: { w: 390, h: "hug" }, style: {}, children: [] }],
  },
});
const rename = (name: string) => ({ projectPath: "C:\\p", edit: { type: "board" as const, boardId: "screens", operations: [{ op: "rename_board" as const, name }] } });

describe("installApi editing mocks", () => {
  it("keeps the old defaults", async () => {
    const mock = installApi();
    expect((await mock.api.projects.watch("C:\\p")).state).toBe("ok");
    const watched = await mock.api.projects.watch("C:\\p");
    expect(watched.state === "ok" && watched.project).toEqual(makeProject());
    expect(await mock.api.projects.history("C:\\p")).toEqual({ undo: null, redo: null });
  });

  it("applies a board edit to the project the mock holds, then undoes and redoes it", async () => {
    const mock = installApi();
    mock.setProject(makeProject({ boards: [screens()] }));
    const done = await mock.api.projects.edit(rename("Renamed"));
    expect(done.project.boards[0]?.name).toBe("Renamed");
    expect(done.history.undo).toMatch(/Renamed/);
    expect(typeof done.seq).toBe("number");

    const undone = await mock.api.projects.undo("C:\\p");
    expect(undone.project.boards[0]?.name).toBe("Screens");
    expect(undone.seq).toBeGreaterThan(done.seq);
    expect(undone.history).toEqual({ undo: null, redo: expect.stringMatching(/Renamed/) });

    const redone = await mock.api.projects.redo("C:\\p");
    expect(redone.project.boards[0]?.name).toBe("Renamed");

    // What `watch` reports now is what the last edit left.
    const watched = await mock.api.projects.watch("C:\\p");
    expect(watched.state === "ok" && watched.project.boards[0]?.name).toBe("Renamed");
  });

  it("follows the project a test opens, and one it emits", async () => {
    const mock = installApi();
    const opened: Project = makeProject({ name: "Opened", boards: [screens("From open")] });
    mock.open.mockResolvedValueOnce(makeOpened(opened));
    await mock.api.projects.open("C:\\p");
    const first = await mock.api.projects.edit(rename("A"));
    expect(first.project.name).toBe("Opened");

    mock.emitChanged({ path: "C:\\p", state: "ok", project: makeProject({ name: "Changed outside", boards: [screens("Outside")] }) });
    const second = await mock.api.projects.edit(rename("B"));
    expect(second.project.name).toBe("Changed outside");

    mock.open.mockResolvedValueOnce(makeOpened(makeProject({ name: "Another", boards: [screens()] })));
    await mock.api.projects.open("C:\\other");
    expect((await mock.api.projects.edit(rename("C"))).project.name).toBe("Another"); // a later open wins
  });

  it("creates boards and links, and refuses what the engine refuses", async () => {
    const mock = installApi();
    mock.setProject(makeProject({ boards: [screens()] }));
    const created = await mock.api.projects.edit({ projectPath: "C:\\p", edit: { type: "create-board", kind: "research", name: "Notes" } });
    expect(created.createdBoardId).toBe("notes");
    await mock.api.projects.edit({ projectPath: "C:\\p", edit: { type: "add-link", link: { from: "notes", to: "screens", kind: "references" } } });
    expect((await mock.api.projects.history("C:\\p")).undo).toMatch(/link/i);

    await expect(mock.api.projects.edit(rename(""))).rejects.toThrow();
    await expect(
      mock.api.projects.edit({ projectPath: "C:\\p", edit: { type: "board", boardId: "nope", operations: [{ op: "rename_board", name: "x" }] } }),
    ).rejects.toThrow(/doesn't exist/);
    await mock.api.projects.undo("C:\\p");
    await mock.api.projects.undo("C:\\p");
    await expect(mock.api.projects.undo("C:\\p")).rejects.toThrow("There's nothing to undo");
  });
});

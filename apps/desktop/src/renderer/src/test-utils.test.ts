import { describe, expect, it } from "vitest";
import { applyBoardEdit, type Board, type EditStep, type Project } from "@atelier/schema";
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

describe("installApi agent mocks", () => {
  // Steps for "rename the screens board", made by the real engine so they match what main would keep.
  const renameSteps = (project: Project, name: string): EditStep[] =>
    applyBoardEdit(project, "screens", [{ op: "rename_board", name }]).steps;
  const suggestion = (project: Project, name = "Renamed") => ({
    id: "s1",
    boardId: "screens",
    nodeId: "root",
    title: "Rename it",
    reason: "A clearer name",
    steps: renameSteps(project, name),
  });
  const ready = () => {
    const mock = installApi();
    const project = makeProject({ boards: [screens()] });
    mock.setProject(project);
    return { mock, project };
  };

  it("starts empty and reports a broken file until reset", async () => {
    const { mock } = ready();
    expect(await mock.api.agent.state("C:\\p")).toEqual({ status: "ok", requests: [], suggestions: [], activity: [] });
    mock.seedAgent({ broken: "The agent file is damaged." });
    expect(await mock.api.agent.state("C:\\p")).toEqual({ status: "broken", message: "The agent file is damaged." });
    await expect(mock.api.agent.ask({ projectPath: "C:\\p", boardId: "screens", nodeId: null, text: "Hi" })).rejects.toThrow();
    expect((await mock.api.agent.reset("C:\\p")).status).toBe("ok");
  });

  it("asks, trims, refuses empty text, and cancels only open requests", async () => {
    const { mock } = ready();
    await expect(mock.api.agent.ask({ projectPath: "C:\\p", boardId: "screens", nodeId: null, text: "   " })).rejects.toThrow();
    await expect(mock.api.agent.ask({ projectPath: "C:\\p", boardId: "nope", nodeId: null, text: "Hi" })).rejects.toThrow(/board/);
    const state = await mock.api.agent.ask({ projectPath: "C:\\p", boardId: "screens", nodeId: "home", text: "  Make it calmer  " });
    expect(state.status === "ok" && state.requests[0]).toMatchObject({ text: "Make it calmer", status: "queued", selection: { nodeId: "home", name: "Home" } });
    const id = state.status === "ok" ? state.requests[0]!.id : "";
    const cancelled = await mock.api.agent.cancelRequest({ projectPath: "C:\\p", id });
    expect(cancelled.status === "ok" && cancelled.requests[0]?.status).toBe("cancelled");
    await expect(mock.api.agent.cancelRequest({ projectPath: "C:\\p", id })).rejects.toThrow(/finished/);
  });

  it("previews without changing the project, and accepting applies, logs and can be undone", async () => {
    const { mock, project } = ready();
    mock.seedAgent({ suggestions: [suggestion(project)] });
    const shown = await mock.api.agent.state("C:\\p");
    expect(shown.status === "ok" && shown.suggestions[0]).toMatchObject({ status: "pending", stale: null });
    expect((await mock.api.agent.preview({ projectPath: "C:\\p", id: "s1" })).board.name).toBe("Renamed");
    expect((await mock.api.projects.watch("C:\\p")).state === "ok" && true).toBe(true);
    expect(mock.edit).not.toHaveBeenCalled();

    const accepted = await mock.api.agent.accept({ projectPath: "C:\\p", id: "s1" });
    expect(accepted.result.project.boards[0]?.name).toBe("Renamed");
    expect(accepted.agent.status === "ok" && accepted.agent.suggestions[0]?.status).toBe("accepted");
    const line = accepted.agent.status === "ok" ? accepted.agent.activity.at(-1) : undefined;
    expect(line).toMatchObject({ via: "suggestion", canRevert: true });
    await expect(mock.api.agent.accept({ projectPath: "C:\\p", id: "s1" })).rejects.toThrow(/already accepted/);

    // Undo takes the change back and marks the line; redo clears the mark.
    await mock.api.projects.undo("C:\\p");
    let after = await mock.api.agent.state("C:\\p");
    expect(after.status === "ok" && after.activity.at(-1)?.revertedAt).toBeDefined();
    await mock.api.projects.redo("C:\\p");
    after = await mock.api.agent.state("C:\\p");
    expect(after.status === "ok" && after.activity.at(-1)?.revertedAt).toBeUndefined();
  });

  it("marks a suggestion stale when the project moves on, and refuses to accept it", async () => {
    const { mock, project } = ready();
    mock.seedAgent({ suggestions: [suggestion(project, "Agent name")] });
    await mock.api.projects.edit(rename("Someone else's name"));
    const state = await mock.api.agent.state("C:\\p");
    expect(state.status === "ok" && state.suggestions[0]?.stale).toEqual(expect.any(String));
    await expect(mock.api.agent.accept({ projectPath: "C:\\p", id: "s1" })).rejects.toThrow();
    const again = await mock.api.agent.state("C:\\p");
    expect(again.status === "ok" && again.suggestions[0]?.status).toBe("pending"); // a conflict leaves it pending
  });

  it("dismisses a suggestion once", async () => {
    const { mock, project } = ready();
    mock.seedAgent({ suggestions: [suggestion(project)] });
    const state = await mock.api.agent.dismiss({ projectPath: "C:\\p", id: "s1" });
    expect(state.status === "ok" && state.suggestions[0]?.status).toBe("dismissed");
    await expect(mock.api.agent.dismiss({ projectPath: "C:\\p", id: "s1" })).rejects.toThrow(/dismissed/);
  });

  it("logs a person's board edit, reverts it from the list, and refuses a second revert", async () => {
    const { mock } = ready();
    await mock.api.projects.edit(rename("Renamed"));
    const logged = await mock.api.agent.state("C:\\p");
    const line = logged.status === "ok" ? logged.activity[0] : undefined;
    expect(line).toMatchObject({ by: { kind: "person" }, via: "edit", canRevert: true });

    const reverted = await mock.api.agent.revert({ projectPath: "C:\\p", id: line!.id });
    expect(reverted.result.project.boards[0]?.name).toBe("Screens");
    expect(reverted.agent.status === "ok" && reverted.agent.activity[0]?.canRevert).toBe(false);
    await expect(mock.api.agent.revert({ projectPath: "C:\\p", id: line!.id })).rejects.toThrow(/already reverted/);

    // Undoing the revert puts the edit back and clears the mark.
    await mock.api.projects.undo("C:\\p");
    const back = await mock.api.agent.state("C:\\p");
    expect(back.status === "ok" && back.activity[0]?.revertedAt).toBeUndefined();
  });

  it("refuses to revert a line that kept no steps", async () => {
    const { mock } = ready();
    mock.seedAgent({ activity: [{ id: "a1", boardId: "screens", summary: "Big change", steps: null }] });
    const state = await mock.api.agent.state("C:\\p");
    expect(state.status === "ok" && state.activity[0]?.canRevert).toBe(false);
    await expect(mock.api.agent.revert({ projectPath: "C:\\p", id: "a1" })).rejects.toThrow(/too large/);
  });

  it("tells subscribers only when asked, and stops after they unsubscribe", async () => {
    const { mock, project } = ready();
    const seen: string[] = [];
    const off = mock.api.agent.onChanged((c) => seen.push(c.projectPath));
    mock.seedAgent({ suggestions: [suggestion(project)] });
    expect(seen).toEqual([]); // seeding and calls are quiet
    mock.emitAgentChanged("C:\\p");
    expect(seen).toEqual(["C:\\p"]);
    off();
    mock.emitAgentChanged("C:\\p");
    expect(seen).toHaveLength(1);
    expect(mock.unsubscribeAgentChanged).toHaveBeenCalledTimes(1);
  });
});

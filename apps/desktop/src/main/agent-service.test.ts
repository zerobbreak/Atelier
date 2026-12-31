import { promises as fs } from "node:fs";
import { join } from "node:path";
import type { RunProgress } from "../shared/progress.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyBoardEdit, type BoardOperation, type EditStep, type Project } from "@atelier/schema";
import { AGENT_FILE, AGENT_LOCK_FILE, SELECTION_FILE, readAgentFile, readProjectSnapshot, readSelection, updateAgentFile, updateProjectFile, type AgentActivity } from "@atelier/project-store";
import type { AgentState } from "../shared/ipc.ts";
import { createAgentService, createActivityHooks, type AgentService } from "./agent-service.ts";
import { createChangeSequence } from "./change-sequence.ts";
import { makeFolder, seedProject, withoutTime } from "./edit-test-helpers.ts";
import { createProjectSessions, type ProjectSessions } from "./project-session.ts";

// Real temp folders, the real store, the real session: a request, a suggestion or an edit goes through both files.

let root: string;
let folder: string;
let file: string;
const sequence = createChangeSequence();
let sessions: ProjectSessions;
let agent: AgentService;

beforeEach(async () => {
  ({ root, folder, file } = await makeFolder());
  sessions = createProjectSessions({ sequence, lockTimeoutMs: 300, activity: createActivityHooks({ lockTimeoutMs: 300 }) });
  agent = createAgentService({ sessions, lockTimeoutMs: 300, selectionDebounceMs: 30 });
});

afterEach(async () => {
  await agent.settled();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const T = "2026-12-01T10:00:00.000Z";
const read = async (): Promise<Project> => (await readProjectSnapshot(folder)).project;
const bytes = (): Promise<Buffer> => fs.readFile(file);
type Part = { id: string; name: string; text?: string; children: Part[] };
const part = (project: Project, id: string, boardId = "screens"): Part | undefined => {
  const stack: Part[] = [project.boards.find((b) => b.id === boardId)!.root as Part];
  while (stack.length > 0) {
    const p = stack.pop()!;
    if (p.id === id) return p;
    stack.push(...p.children);
  }
  return undefined;
};
const textOf = async (id: string): Promise<string | undefined> => part(await read(), id)?.text;
const agentData = async () => {
  const r = await readAgentFile(folder);
  if (r.status !== "ok") throw new Error(`agent file is ${r.status}`);
  return r.data;
};
const ok = (state: AgentState) => {
  if (state.status !== "ok") throw new Error("agent state is broken");
  return state;
};

const setText = (nodeId: string, value: string): BoardOperation[] => [{ op: "update", nodeId, set: { text: value } }];
const stepsFor = (ops: BoardOperation[], project = seedProject()): EditStep[] => applyBoardEdit(project, "screens", ops).steps;
const newPart = (id: string): BoardOperation => ({
  op: "insert",
  parentId: "home",
  node: { id, type: "text", name: `Part ${id}`, text: "hello", size: { w: "hug", h: "hug" }, style: {}, children: [] },
});

let counter = 0;
/** Puts a pending suggestion into the agent file, the way the MCP server would. */
async function suggest(steps: EditStep[], extra: { id?: string; by?: string; title?: string } = {}): Promise<string> {
  const id = extra.id ?? `s${++counter}`;
  await updateAgentFile(folder, (d) => ({
    ...d,
    suggestions: [
      ...d.suggestions,
      { id, boardId: "screens", nodeId: "title", title: extra.title ?? "A change", reason: "because", steps, status: "pending", by: extra.by ?? "Test Agent", createdAt: T },
    ],
  }));
  return id;
}

/** Changes the project the way another program would: through the store, not the session. */
const outside = (change: (p: Project) => Project) => updateProjectFile(folder, change);
const renameNode = (id: string, name: string) => (p: Project): Project => ({
  ...p,
  boards: p.boards.map((b) => (b.id === "screens" ? { ...b, root: JSON.parse(JSON.stringify(b.root).replace(`"name":"${part(p, id)!.name}"`, `"name":"${name}"`)) } : b)),
});
const holdAgentLock = () => fs.writeFile(join(folder, AGENT_LOCK_FILE), JSON.stringify({ pid: process.pid, token: "another-program", time: Date.now() }));
const releaseAgentLock = () => fs.rm(join(folder, AGENT_LOCK_FILE), { force: true });

describe("asking", () => {
  it("queues a request with the text trimmed, and names the selection from the project, not from the caller", async () => {
    const state = ok(await agent.ask({ projectPath: folder, boardId: "screens", nodeId: "title", text: "  Make this friendlier \n" }));
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]).toMatchObject({ boardId: "screens", text: "Make this friendlier", status: "queued", selection: { nodeId: "title", name: "Title" } });
    expect((await agentData()).requests[0]?.selection).toEqual({ nodeId: "title", name: "Title" });
  });

  it("leaves the selection empty for no node or an unknown node, and refuses an unknown board", async () => {
    const none = ok(await agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "Hello" }));
    const gone = ok(await agent.ask({ projectPath: folder, boardId: "screens", nodeId: "nope", text: "Hello again" }));
    expect(none.requests[0]?.selection).toBeNull();
    expect(gone.requests[1]?.selection).toBeNull();
    await expect(agent.ask({ projectPath: folder, boardId: "missing", nodeId: null, text: "Hi" })).rejects.toThrow(/board isn't in the project/);
  });

  it("refuses empty, blank and over-long text, and strips control characters", async () => {
    await expect(agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "   " })).rejects.toThrow(/Write what/);
    await expect(agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "\u202e\u0007" })).rejects.toThrow(/Write what/);
    await expect(agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "x".repeat(2001) })).rejects.toThrow(/too long/);
    const state = ok(await agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "a\u202eb\u0007c\nd" }));
    expect(state.requests[0]?.text).toBe("a b c\nd");
    expect(ok(await agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "x".repeat(2000) })).requests).toHaveLength(2);
  });

  it("refuses to ask while the agent file is broken, and leaves it as it was", async () => {
    await fs.writeFile(join(folder, AGENT_FILE), "{ broken");
    await expect(agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "Hi" })).rejects.toThrow(/can't be used/);
    expect(await fs.readFile(join(folder, AGENT_FILE), "utf8")).toBe("{ broken");
  });

  it("cancels a queued or working request once, and not a finished one", async () => {
    await agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "One" });
    const [first] = (await agentData()).requests;
    const cancelled = ok(await agent.cancelRequest({ projectPath: folder, id: first!.id }));
    expect(cancelled.requests[0]?.status).toBe("cancelled");
    await expect(agent.cancelRequest({ projectPath: folder, id: first!.id })).rejects.toThrow(/already finished/);
    await expect(agent.cancelRequest({ projectPath: folder, id: "nope" })).rejects.toThrow(/isn't in the list/);
    await updateAgentFile(folder, (d) => ({ ...d, requests: d.requests.map((r) => ({ ...r, id: "w", status: "working" as const })) }));
    expect(ok(await agent.cancelRequest({ projectPath: folder, id: "w" })).requests[0]?.status).toBe("cancelled");
  });
});

describe("accepting", () => {
  it("applies the steps, saves, logs the agent's work by the agent's name, marks it accepted and can be undone", async () => {
    const original = await read();
    const id = await suggest(stepsFor(setText("title", "From the agent")), { by: "Claude Code" });
    const before = sequence.lastWrite();
    const { result, agent: state } = await agent.accept({ projectPath: folder, id });

    expect(await textOf("title")).toBe("From the agent");
    expect(result.project).toEqual((await readProjectSnapshot(folder)).project);
    expect(result.seq).toBeGreaterThan(before);
    expect(result.seq).toBe(sequence.lastWrite());
    expect(result.history.undo).toMatch(/text/i);
    expect(result.warnings).toEqual([]);
    const s = ok(state);
    expect(s.suggestions[0]).toMatchObject({ status: "accepted", stale: null });
    expect(s.suggestions[0]?.decidedAt).toBeTruthy();
    expect(s.activity).toHaveLength(1);
    expect(s.activity[0]).toMatchObject({ by: { kind: "agent", name: "Claude Code" }, via: "suggestion", canRevert: true, boardId: "screens", nodeIds: ["title"] });

    await sessions.undo(folder);
    expect(withoutTime(await read())).toEqual(withoutTime(original));
  });

  it("applies a suggestion that was queued while the person kept editing elsewhere", async () => {
    const id = await suggest(stepsFor(setText("title", "From the agent")));
    await sessions.edit(folder, { type: "board", boardId: "screens", operations: setText("price", "99") });
    await agent.accept({ projectPath: folder, id });
    expect(await textOf("title")).toBe("From the agent");
    expect(await textOf("price")).toBe("99");
  });

  it("applies once when accept is pressed twice at the same moment", async () => {
    const id = await suggest(stepsFor([newPart("fresh")]));
    const results = await Promise.allSettled([agent.accept({ projectPath: folder, id }), agent.accept({ projectPath: folder, id })]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(String(failed?.reason)).toMatch(/already accepted/);
    expect(part(await read(), "home")!.children.filter((c) => c.id === "fresh")).toHaveLength(1);
    expect((await agentData()).activity).toHaveLength(1);
    expect((await sessions.history(folder)).undo).toMatch(/added/i);
  });

  it("only marks it accepted when the same change is already in the project, and writes nothing", async () => {
    const id = await suggest(stepsFor(setText("title", "Same")));
    await outside((p) => applyBoardEdit(p, "screens", setText("title", "Same")).project);
    const before = await bytes();
    const { result, agent: state } = await agent.accept({ projectPath: folder, id });
    expect(await bytes()).toEqual(before);
    expect(ok(state).suggestions[0]?.status).toBe("accepted");
    expect(ok(state).activity).toEqual([]);
    expect(result.history).toEqual({ undo: null, redo: null });
    expect(result.revision).toBe((await readProjectSnapshot(folder)).revision);
  });

  it("stays pending with a plain message when the same field changed, and the project is not touched", async () => {
    const id = await suggest(stepsFor(setText("title", "From the agent")));
    await outside((p) => applyBoardEdit(p, "screens", setText("title", "Someone else")).project);
    const before = await bytes();
    await expect(agent.accept({ projectPath: folder, id })).rejects.toThrow(/text of "Title" changed since then/);
    expect(await bytes()).toEqual(before);
    const state = ok(await agent.state(folder));
    expect(state.suggestions[0]).toMatchObject({ status: "pending", stale: expect.stringMatching(/changed since then/) });
    expect((await sessions.history(folder)).undo).toBeNull();
  });

  it("is not blocked by a change to another field of the same part", async () => {
    const id = await suggest(stepsFor(setText("title", "From the agent")));
    await outside(renameNode("title", "Heading"));
    await agent.accept({ projectPath: folder, id });
    expect(part(await read(), "title")).toMatchObject({ name: "Heading", text: "From the agent" });
  });

  it("succeeds with a warning when the project saved but the agent file could not be written, and accepting again only marks it", async () => {
    const id = await suggest(stepsFor([newPart("fresh")]));
    await holdAgentLock(); // a live program holds the lock, so the write times out
    const { result, agent: state } = await agent.accept({ projectPath: folder, id });
    expect(part(await read(), "fresh")).toBeDefined();
    expect(result.warnings).toEqual([{ nodeId: "title", message: expect.stringMatching(/couldn't update the suggestion list/) }]);
    expect(result.history.undo).toMatch(/added/i);
    expect(state.status).toBe("ok");
    await releaseAgentLock();
    expect(ok(await agent.state(folder)).suggestions[0]?.status).toBe("pending"); // the list did not hear about it

    const again = await agent.accept({ projectPath: folder, id });
    expect(ok(again.agent).suggestions[0]?.status).toBe("accepted");
    expect(part(await read(), "home")!.children.filter((c) => c.id === "fresh")).toHaveLength(1);
    expect(again.result.warnings).toEqual([]);
  });

  it("undo of an accepted suggestion marks its line reverted, and redo takes the mark off", async () => {
    const id = await suggest(stepsFor(setText("title", "From the agent")));
    await agent.accept({ projectPath: folder, id });
    await sessions.undo(folder);
    await sessions.settled();
    expect((await agentData()).activity[0]?.revertedAt).toBeTruthy();
    expect(ok(await agent.state(folder)).activity[0]?.canRevert).toBe(false);
    await sessions.redo(folder);
    await sessions.settled();
    expect((await agentData()).activity[0]?.revertedAt).toBeUndefined();
    expect(await textOf("title")).toBe("From the agent");
  });

  it("says what is wrong for a suggestion that is gone, dismissed or already accepted", async () => {
    await expect(agent.accept({ projectPath: folder, id: "nope" })).rejects.toThrow(/isn't in the list/);
    const a = await suggest(stepsFor(setText("title", "A")));
    await agent.dismiss({ projectPath: folder, id: a });
    await expect(agent.accept({ projectPath: folder, id: a })).rejects.toThrow(/dismissed/);
  });

  it("refuses to accept while the agent file is broken", async () => {
    await fs.writeFile(join(folder, AGENT_FILE), JSON.stringify({ version: 2 }));
    await expect(agent.accept({ projectPath: folder, id: "x" })).rejects.toThrow(/newer version of Atelier/);
  });
});

describe("previewing and dismissing", () => {
  it("shows the board as it would be without saving anything", async () => {
    const id = await suggest(stepsFor(setText("title", "Previewed")));
    const before = await bytes();
    const { board } = await agent.preview({ projectPath: folder, id });
    expect(board.id).toBe("screens");
    expect(JSON.stringify(board)).toContain("Previewed");
    expect(await bytes()).toEqual(before);
  });

  it("says why a preview can't be made when the suggestion no longer fits", async () => {
    const id = await suggest(stepsFor(setText("title", "x")));
    await outside((p) => applyBoardEdit(p, "screens", setText("title", "y")).project);
    await expect(agent.preview({ projectPath: folder, id })).rejects.toThrow(/changed since then/);
  });

  it("dismisses a pending suggestion once", async () => {
    const id = await suggest(stepsFor(setText("title", "x")));
    const state = ok(await agent.dismiss({ projectPath: folder, id }));
    expect(state.suggestions[0]).toMatchObject({ status: "dismissed", stale: null });
    await expect(agent.dismiss({ projectPath: folder, id })).rejects.toThrow(/dismissed/);
    await expect(agent.dismiss({ projectPath: folder, id: "nope" })).rejects.toThrow(/isn't in the list/);
  });
});

describe("the person's own edits in the list", () => {
  it("logs a board edit as the person's, with a plain summary and steps that can be reverted", async () => {
    await sessions.edit(folder, { type: "board", boardId: "screens", operations: setText("title", "Mine") });
    const state = ok(await agent.state(folder));
    expect(state.activity).toHaveLength(1);
    expect(state.activity[0]).toMatchObject({ by: { kind: "person" }, via: "edit", canRevert: true, nodeIds: ["title"], summary: expect.stringMatching(/text/i) });
  });

  it("logs nothing for an edit that changes nothing, a new board or a link", async () => {
    await sessions.edit(folder, { type: "board", boardId: "screens", operations: setText("title", "Hello") }); // same text as before
    await sessions.edit(folder, { type: "create-board", kind: "components", name: "Parts" });
    await sessions.edit(folder, { type: "add-link", link: { from: "flows", to: "screens", kind: "uses" } });
    expect(ok(await agent.state(folder)).activity).toEqual([]);
  });

  it("does not fail or wait for the edit when the log can't be written, and leaves a broken file alone", async () => {
    await fs.writeFile(join(folder, AGENT_FILE), "{ broken");
    const result = await sessions.edit(folder, { type: "board", boardId: "screens", operations: setText("title", "Mine") });
    expect(result.history.undo).toMatch(/text/i);
    await sessions.settled();
    expect(await textOf("title")).toBe("Mine");
    expect(await fs.readFile(join(folder, AGENT_FILE), "utf8")).toBe("{ broken");
    await sessions.undo(folder); // undo works too, whatever the sidecar says
    expect(await textOf("title")).toBe("Hello");
  });

  it("marks the line reverted on undo and clears it on redo", async () => {
    await sessions.edit(folder, { type: "board", boardId: "screens", operations: setText("title", "Mine") });
    await sessions.undo(folder);
    await sessions.settled();
    expect((await agentData()).activity[0]?.revertedAt).toBeTruthy();
    await sessions.redo(folder);
    await sessions.settled();
    expect((await agentData()).activity[0]?.revertedAt).toBeUndefined();
  });
});

describe("reverting", () => {
  const edited = async (value = "Edited"): Promise<string> => {
    await sessions.edit(folder, { type: "board", boardId: "screens", operations: setText("title", value) });
    await sessions.settled();
    return (await agentData()).activity.at(-1)!.id;
  };

  it("applies the inverse, marks the line, and puts an entry on the undo stack", async () => {
    const original = await read();
    const id = await edited();
    const { result, agent: state } = await agent.revert({ projectPath: folder, id });
    expect(withoutTime(await read())).toEqual(withoutTime(original));
    expect(result.history.undo).toMatch(/^Reverted: /);
    expect(ok(state).activity[0]).toMatchObject({ canRevert: false, revertedAt: expect.any(String) });
    expect(result.seq).toBe(sequence.lastWrite());
  });

  it("refuses a second revert of the same line", async () => {
    const id = await edited();
    await agent.revert({ projectPath: folder, id });
    const before = await bytes();
    await expect(agent.revert({ projectPath: folder, id })).rejects.toThrow(/already reverted/);
    expect(await bytes()).toEqual(before);
  });

  it("works after an unrelated change, and leaves that change alone", async () => {
    const id = await edited();
    await outside((p) => applyBoardEdit(p, "screens", setText("price", "77")).project);
    await agent.revert({ projectPath: folder, id });
    expect(await textOf("title")).toBe("Hello");
    expect(await textOf("price")).toBe("77");
  });

  it("is refused when the same field changed since, and nothing is written", async () => {
    const id = await edited();
    await outside((p) => applyBoardEdit(p, "screens", setText("title", "Someone else")).project);
    const before = await bytes();
    await expect(agent.revert({ projectPath: folder, id })).rejects.toThrow(/changed since then/);
    expect(await bytes()).toEqual(before);
    expect((await agentData()).activity[0]?.revertedAt).toBeUndefined();
  });

  it("is refused for a line whose steps were too large to keep, and for one that isn't there", async () => {
    const line: AgentActivity = { id: "big", at: T, by: { kind: "person" }, boardId: "screens", nodeIds: [], summary: "Big edit", steps: null, via: "edit" };
    await updateAgentFile(folder, (d) => ({ ...d, activity: [...d.activity, line] }));
    expect(ok(await agent.state(folder)).activity[0]?.canRevert).toBe(false);
    await expect(agent.revert({ projectPath: folder, id: "big" })).rejects.toThrow(/too large to keep/);
    await expect(agent.revert({ projectPath: folder, id: "nope" })).rejects.toThrow(/isn't in the list/);
  });

  it("can be undone and redone, and the line follows", async () => {
    const id = await edited();
    await agent.revert({ projectPath: folder, id });
    expect(await textOf("title")).toBe("Hello");

    await sessions.undo(folder); // undoes the revert: the edit stands again
    await sessions.settled();
    expect(await textOf("title")).toBe("Edited");
    expect((await agentData()).activity[0]?.revertedAt).toBeUndefined();
    expect(ok(await agent.state(folder)).activity[0]?.canRevert).toBe(true);

    await sessions.redo(folder); // redoes the revert
    await sessions.settled();
    expect(await textOf("title")).toBe("Hello");
    expect((await agentData()).activity[0]?.revertedAt).toBeTruthy();
  });

  it("reverts an accepted suggestion from the list", async () => {
    const id = await suggest(stepsFor(setText("title", "From the agent")));
    await agent.accept({ projectPath: folder, id });
    const line = (await agentData()).activity[0]!;
    await agent.revert({ projectPath: folder, id: line.id });
    expect(await textOf("title")).toBe("Hello");
  });
});

describe("the state the window sees", () => {
  it("is empty when there is no file, and says what is wrong when it is broken", async () => {
    expect(await agent.state(folder)).toEqual({ status: "ok", requests: [], suggestions: [], activity: [] });
    await fs.writeFile(join(folder, AGENT_FILE), "{ nope");
    const broken = await agent.state(folder);
    expect(broken).toEqual({ status: "broken", message: expect.stringMatching(/valid JSON/) });
    await fs.writeFile(join(folder, AGENT_FILE), JSON.stringify({ version: 3 }));
    expect(await agent.state(folder)).toEqual({ status: "broken", message: expect.stringMatching(/newer version of Atelier \(version 3\)/) });
  });

  it("gives plain lines for what accepting does, without steps, and clean text", async () => {
    const id = await suggest([...stepsFor([...setText("title", "T"), ...setText("sub", "S"), { op: "update", nodeId: "title", set: { name: "Renamed" } }, newPart("p1")])], { title: "Bi\u202ediTitle" });
    const state = ok(await agent.state(folder));
    const s = state.suggestions.find((x) => x.id === id)!;
    expect(s.title).toBe("Bi diTitle");
    expect(s.changes.length).toBeGreaterThan(1);
    expect(new Set(s.changes).size).toBe(s.changes.length);
    expect(s.changes.every((c) => c.length <= 120)).toBe(true);
    expect(JSON.stringify(state)).not.toContain('"steps"');
    expect(s.stale).toBeNull();
  });

  it("gives at most 12 lines", async () => {
    const steps = Array.from({ length: 20 }, (_, i) => stepsFor([newPart(`p${i}`)])).flat();
    const id = await suggest(steps);
    const s = ok(await agent.state(folder)).suggestions.find((x) => x.id === id)!;
    expect(s.changes).toHaveLength(12);
    expect(s.changes[11]).toMatch(/^And 9 more changes$/);
  });

  it("does not reject for a suggestion about a board that is gone: it says so", async () => {
    const id = await suggest(stepsFor(setText("title", "x")));
    await updateAgentFile(folder, (d) => ({ ...d, suggestions: [...d.suggestions, { ...d.suggestions[0]!, id: "odd", boardId: "gone" }] }));
    const state = ok(await agent.state(folder));
    expect(state.suggestions.find((s) => s.id === id)?.stale).toBeNull();
    expect(state.suggestions.find((s) => s.id === "odd")?.stale).toMatch(/board no longer exists/);
  });

  it("still answers when the project can't be read", async () => {
    await suggest(stepsFor(setText("title", "x")));
    await fs.writeFile(file, "{ not a project");
    const state = ok(await agent.state(folder));
    expect(state.suggestions[0]?.stale).toBeNull();
  });

  it("starts a new file on reset only when the old one is broken", async () => {
    await agent.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "Hi" });
    ok(await agent.reset(folder)); // a good file is not touched
    expect(ok(await agent.state(folder)).requests).toHaveLength(1);
    await fs.writeFile(join(folder, AGENT_FILE), "{ nope");
    expect(await agent.reset(folder)).toEqual({ status: "ok", requests: [], suggestions: [], activity: [] });
    expect((await fs.readdir(folder)).some((n) => n.startsWith("atelier.agent.broken-"))).toBe(true);
  });

  it("does not let a broken agent file get in the way of editing the project", async () => {
    await fs.writeFile(join(folder, AGENT_FILE), "{ nope");
    await sessions.edit(folder, { type: "board", boardId: "screens", operations: setText("title", "Still works") });
    expect(await textOf("title")).toBe("Still works");
  });
});

describe("the selection file", () => {
  const sel = (nodeId: string | null) => ({ projectPath: folder, boardId: "screens", artboardId: "home", nodeId });
  const readSel = () => readSelection(folder);

  it("writes only the latest of several quick changes, naming the node from the project", async () => {
    await agent.setSelection(sel("sub"));
    await agent.setSelection(sel("price"));
    await agent.setSelection(sel("title"));
    expect(await readSel()).toBeNull(); // still waiting out the debounce
    await expect.poll(readSel, { timeout: 5000 }).toMatchObject({ boardId: "screens", artboardId: "home", nodeId: "title", name: "Title" });
    await agent.settled();
    expect(await readSel()).toMatchObject({ nodeId: "title" });
  });

  it("names the artboard when only it is selected, and has no name for something that isn't there", async () => {
    await agent.setSelection({ projectPath: folder, boardId: "screens", artboardId: "home", nodeId: null });
    await expect.poll(readSel, { timeout: 5000 }).toMatchObject({ nodeId: null, name: "Home" });
    await agent.setSelection(sel("ghost"));
    await expect.poll(readSel, { timeout: 5000 }).toMatchObject({ nodeId: "ghost", name: null });
  });

  it("never writes a selection that was cleared while it was still waiting", async () => {
    await agent.setSelection(sel("title"));
    await agent.setSelection({ projectPath: folder, boardId: null });
    await new Promise((done) => setTimeout(done, 200)); // longer than the debounce
    await agent.settled();
    expect(await readSel()).toBeNull();
    await expect(fs.stat(join(folder, SELECTION_FILE))).rejects.toThrow();
  });

  it("removes a written selection when cleared, and can be set again after", async () => {
    await agent.setSelection(sel("title"));
    await expect.poll(readSel, { timeout: 5000 }).not.toBeNull();
    await agent.clearSelection(folder);
    expect(await readSel()).toBeNull();
    await agent.setSelection(sel("sub"));
    await expect.poll(readSel, { timeout: 5000 }).toMatchObject({ nodeId: "sub" });
  });

  it("removes every selection file at once when quitting", async () => {
    await agent.setSelection(sel("title"));
    await expect.poll(readSel, { timeout: 5000 }).not.toBeNull();
    await agent.setSelection(sel("sub")); // another one is waiting
    agent.clearAllSelectionsSync();
    expect(await readSel()).toBeNull();
    await new Promise((done) => setTimeout(done, 200));
    await agent.settled();
    expect(await readSel()).toBeNull();
  });

  it("clears on shutdown after letting the activity lines finish", async () => {
    await sessions.edit(folder, { type: "board", boardId: "screens", operations: setText("title", "Mine") });
    await agent.setSelection(sel("title"));
    await expect.poll(readSel, { timeout: 5000 }).not.toBeNull();
    await agent.shutdown();
    expect(await readSel()).toBeNull();
    expect((await agentData()).activity).toHaveLength(1);
  });
});


describe("running requests with Claude", () => {
  const fakeRunner = () => ({
    start: vi.fn(async (_i: { folder: string; id: string; model?: string | undefined }) => undefined),
    cancel: vi.fn((_folder: string, _id: string) => undefined),
    runningIds: vi.fn((_folder: string): ReadonlySet<string> => new Set()),
    progressOf: vi.fn((_folder: string): ReadonlyMap<string, RunProgress> => new Map()),
  });
  const withRunner = (runner: ReturnType<typeof fakeRunner>) => createAgentService({ sessions, lockTimeoutMs: 300, selectionDebounceMs: 30, runner });
  const ask = (a: AgentService, extra: { model?: "haiku" | "sonnet" | "opus" } = {}) => a.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "Make it calmer", ...extra });

  it("starts a request the moment the person sends it, with the model they picked, and records the model", async () => {
    const runner = fakeRunner();
    const a = withRunner(runner);
    const state = ok(await ask(a, { model: "haiku" }));
    expect(state.requests[0]).toMatchObject({ status: "queued", model: "haiku" });
    const id = (await agentData()).requests[0]!.id;
    expect((await agentData()).requests[0]!.model).toBe("haiku");
    expect(runner.start).toHaveBeenCalledOnce();
    expect(runner.start).toHaveBeenCalledWith({ folder: expect.any(String), id, model: "haiku" });
    await a.settled();
  });

  it("uses Sonnet, never Opus, when no model comes with the request", async () => {
    const runner = fakeRunner();
    const a = withRunner(runner);
    await ask(a);
    expect((await agentData()).requests[0]!.model).toBe("sonnet");
    expect(runner.start.mock.calls[0]![0].model).toBe("sonnet");
    await a.settled();
  });

  it("still saves a request when the runner refuses to start (the runner leaves the note)", async () => {
    const runner = fakeRunner();
    runner.start.mockRejectedValueOnce(new Error("Claude Code isn't installed"));
    const a = withRunner(runner);
    expect(ok(await ask(a, { model: "sonnet" })).requests).toHaveLength(1);
    await a.settled();
  });

  it("without a runner a request only waits, as before, and names no model", async () => {
    const state = ok(await ask(agent, { model: "opus" }));
    expect(state.requests[0]!.model).toBeUndefined();
    expect((await agentData()).requests[0]!.model).toBeUndefined();
    await expect(agent.run({ projectPath: folder, id: state.requests[0]!.id })).rejects.toThrow(/isn't available/);
  });

  it("says which requests Atelier is running, from the runner and not from the file", async () => {
    const runner = fakeRunner();
    const a = withRunner(runner);
    const first = ok(await ask(a, { model: "haiku" })).requests[0]!;
    runner.runningIds.mockReturnValue(new Set([first.id]));
    expect(ok(await a.state(folder)).requests[0]!.running).toBe(true);
    runner.runningIds.mockReturnValue(new Set());
    expect(ok(await a.state(folder)).requests[0]!.running).toBeUndefined();
    await a.settled();
  });

  it("runs a waiting request when asked, and never one it finds by itself", async () => {
    const runner = fakeRunner();
    const a = withRunner(runner);
    await updateAgentFile(folder, (d) => ({ ...d, requests: [{ id: "r1", createdAt: T, updatedAt: T, boardId: "screens", selection: null, text: "x", status: "queued" as const }] }));
    await a.state(folder); // reading the file starts nothing
    expect(runner.start).not.toHaveBeenCalled();
    await a.run({ projectPath: folder, id: "r1", model: "opus" });
    expect(runner.start).toHaveBeenCalledWith({ folder: expect.any(String), id: "r1", model: "opus" });
    await a.settled();
  });

  it("passes a refusal to start on, in plain words", async () => {
    const runner = fakeRunner();
    runner.start.mockRejectedValueOnce(new Error("That request is already being worked on."));
    const a = withRunner(runner);
    await expect(a.run({ projectPath: folder, id: "r1" })).rejects.toThrow(/already being worked on/);
    await a.settled();
  });

  it("shows what Claude is doing only for a request that is running, with the one model-written string cleaned", async () => {
    const runner = fakeRunner();
    const a = withRunner(runner);
    const first = ok(await ask(a)).requests[0]!;
    const second = ok(await a.ask({ projectPath: folder, boardId: "screens", nodeId: null, text: "Another" })).requests[1]!;
    runner.runningIds.mockReturnValue(new Set([first.id]));
    runner.progressOf.mockReturnValue(
      new Map<string, RunProgress>([
        [first.id, { step: "suggesting", startedAt: "2026-12-01T10:00:00.000Z", boardId: "screens", nodeId: "hero", title: "Calmer\u202e title" }],
        [second.id, { step: "reading", startedAt: null }], // not running: must not show
      ]),
    );
    const state = ok(await a.state(folder));
    const byId = new Map(state.requests.map((r) => [r.id, r]));
    const progress = byId.get(first.id)?.progress;
    expect(progress).toMatchObject({ step: "suggesting", startedAt: "2026-12-01T10:00:00.000Z", boardId: "screens", nodeId: "hero" });
    expect(progress?.title).toMatch(/^Calmer\s+title$/);
    expect(progress?.title).not.toContain("\u202e");
    expect(byId.get(second.id)?.progress).toBeUndefined();
    await a.settled();
  });

  it("tells the runner when the person cancels, so Claude stops", async () => {
    const runner = fakeRunner();
    const a = withRunner(runner);
    const { id } = ok(await ask(a, { model: "sonnet" })).requests[0]!;
    await a.cancelRequest({ projectPath: folder, id });
    expect(runner.cancel).toHaveBeenCalledWith(expect.any(String), id);
    expect((await agentData()).requests[0]!.status).toBe("cancelled");
    await a.settled();
  });
});

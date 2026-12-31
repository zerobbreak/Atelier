import { promises as fs } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addBoardLink, applyBoardOperations, type Project } from "@atelier/schema";
import { readProjectSnapshot, updateProjectFile } from "@atelier/project-store";
import type { EditResult, ProjectChange, ProjectEditInput } from "../shared/ipc.ts";
import { createChangeSequence } from "./change-sequence.ts";
import { makeFolder, seedProject, withoutTime } from "./edit-test-helpers.ts";
import { createProjectSessions, MAX_HISTORY, type ProjectSessions } from "./project-session.ts";
import { watchProject, type ProjectWatcherDeps } from "./project-watcher.ts";

// Real temp folders and the real store: every edit is saved to an atelier.json and read back.

let root: string;
let folder: string;
let file: string;
const sequence = createChangeSequence();
let sessions: ProjectSessions;

beforeEach(async () => {
  ({ root, folder, file } = await makeFolder());
  sessions = createProjectSessions({ sequence, lockTimeoutMs: 300 });
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const read = async (): Promise<Project> => (await readProjectSnapshot(folder)).project;
const bytes = (): Promise<Buffer> => fs.readFile(file);
const board = (project: Project, id: string) => project.boards.find((b) => b.id === id)!;
type Part = { id: string; text?: string; children: Part[] };
const textOf = (project: Project, nodeId: string): string | undefined => {
  const stack: Part[] = [board(project, "screens").root as Part];
  while (stack.length > 0) {
    const part = stack.pop()!;
    if (part.id === nodeId) return part.text;
    stack.push(...part.children);
  }
  return undefined;
};

const setText = (nodeId: string, value: string, boardId = "screens"): ProjectEditInput => ({
  type: "board",
  boardId,
  operations: [{ op: "update", nodeId, set: { text: value } }],
});

/** Changes the file the way another program would: through the store, without touching the session. */
const outside = (change: (p: Project) => Project) => updateProjectFile(folder, change);

describe("edit, undo and redo on real folders", () => {
  it("saves a board edit, returns what is on disk, and can undo and redo it", async () => {
    const original = await read();
    const result = await sessions.edit(folder, setText("title", "One"));

    const saved = await readProjectSnapshot(folder);
    expect(result.project).toEqual(saved.project);
    expect(result.revision).toBe(saved.revision);
    expect(textOf(saved.project, "title")).toBe("One");
    expect(result.history).toEqual({ undo: expect.stringMatching(/text/i), redo: null });

    const undone = await sessions.undo(folder);
    expect(withoutTime(await read())).toEqual(withoutTime(original));
    expect(undone.history).toEqual({ undo: null, redo: expect.stringMatching(/text/i) });

    const redone = await sessions.redo(folder);
    expect(textOf(await read(), "title")).toBe("One");
    expect(redone.history.redo).toBeNull();
    expect(redone.revision).toBe((await readProjectSnapshot(folder)).revision);
  });

  it("undoes and redoes every kind of edit, one after another", async () => {
    const edits: ProjectEditInput[] = [
      { type: "board", boardId: "screens", operations: [{ op: "insert", parentId: "home", node: { id: "extra", type: "text", name: "Extra", text: "Hi", size: { w: "hug", h: "hug" }, style: {}, children: [] } }] },
      { type: "board", boardId: "screens", operations: [{ op: "update", nodeId: "title", set: { name: "Heading", text: "Again", size: { w: 200 } } }] },
      { type: "board", boardId: "screens", operations: [{ op: "move", nodeId: "title", parentId: "detail", index: 0 }] },
      { type: "board", boardId: "screens", operations: [{ op: "remove", nodeId: "sub" }] },
      { type: "board", boardId: "screens", operations: [{ op: "set_position", nodeId: "home", position: { x: 10, y: 20 } }] },
      { type: "board", boardId: "screens", operations: [{ op: "rename_board", name: "Renamed screens" }] },
      { type: "board", boardId: "flows", operations: [{ op: "add_edge", id: "e1", from: "s1", to: "s2", label: "Next" }] },
      { type: "board", boardId: "flows", operations: [{ op: "update_edge", id: "e1", label: "Go", kind: "return" }] },
      { type: "board", boardId: "flows", operations: [{ op: "set_step_screen", nodeId: "s1", screen: { boardId: "screens", nodeId: "home" } }] },
      { type: "board", boardId: "flows", operations: [{ op: "remove_edge", id: "e1" }] },
      {
        type: "board",
        boardId: "screens",
        operations: [
          { op: "insert", parentId: "detail", node: { id: "tag", type: "text", name: "Tag", text: "New", size: { w: "hug", h: "hug" }, style: {}, children: [] } },
          { op: "update", nodeId: "tag", set: { text: "Newer" } },
          { op: "move", nodeId: "tag", parentId: "home", index: 0 },
        ],
      },
      { type: "create-board", kind: "components", name: "Parts" },
      { type: "add-link", link: { from: "flows", to: "screens", kind: "uses" } },
      { type: "remove-link", link: { from: "flows", to: "screens", kind: "uses" } },
    ];

    const states: Project[] = [await read()];
    for (const edit of edits) {
      await sessions.edit(folder, edit);
      states.push(await read());
    }
    // Each edit really changed something.
    states.slice(1).forEach((s, i) => expect(withoutTime(s), `edit ${i}`).not.toEqual(withoutTime(states[i]!)));

    for (let i = edits.length; i > 0; i--) {
      await sessions.undo(folder);
      expect(withoutTime(await read()), `undo of edit ${i - 1}`).toEqual(withoutTime(states[i - 1]!));
    }
    for (let i = 1; i <= edits.length; i++) {
      await sessions.redo(folder);
      expect(withoutTime(await read()), `redo of edit ${i - 1}`).toEqual(withoutTime(states[i]!));
    }
    expect((await sessions.history(folder)).redo).toBeNull();
  }, 120_000); // over 40 real saves to disk

  it("starts a new redo trail with every new edit", async () => {
    await sessions.edit(folder, setText("title", "One"));
    await sessions.undo(folder);
    expect((await sessions.history(folder)).redo).not.toBeNull();
    const result = await sessions.edit(folder, setText("title", "Two"));
    expect(result.history.redo).toBeNull();
    await expect(sessions.redo(folder)).rejects.toThrow("There's nothing to redo");
  });

  it("says plainly when there is nothing to undo", async () => {
    await expect(sessions.undo(folder)).rejects.toMatchObject({ name: "UserFacingError", message: "There's nothing to undo" });
    expect(await sessions.history(folder)).toEqual({ undo: null, redo: null });
  });

  it("keeps stacks apart for different projects", async () => {
    const other = await makeFolder();
    try {
      await sessions.edit(folder, setText("title", "One"));
      expect((await sessions.history(other.folder)).undo).toBeNull();
      await expect(sessions.undo(other.folder)).rejects.toThrow("There's nothing to undo");
      expect((await sessions.history(folder)).undo).not.toBeNull();
    } finally {
      await fs.rm(other.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it("keeps the newest 100 steps", async () => {
    for (let i = 0; i < MAX_HISTORY + 3; i++) {
      await sessions.edit(folder, { type: "board", boardId: "screens", operations: [{ op: "rename_board", name: `Name ${i}` }] });
    }
    let undone = 0;
    while ((await sessions.history(folder)).undo !== null) {
      await sessions.undo(folder);
      undone++;
    }
    expect(undone).toBe(MAX_HISTORY);
    expect(board(await read(), "screens").name).toBe("Name 2"); // the three oldest steps fell off the end
  }, 120_000);
});

describe("undo when the file changed from outside", () => {
  it("is not blocked by a change to something else", async () => {
    await sessions.edit(folder, setText("title", "One"));
    await outside((p) => applyBoardOperations(p, "screens", [{ op: "update", nodeId: "price", set: { text: "99" } }]).project);
    await sessions.undo(folder);
    const now = await read();
    expect(textOf(now, "title")).toBe("Hello");
    expect(textOf(now, "price")).toBe("99"); // the outside change is kept
  });

  it("is refused for a change to the same field: plain message, entry dropped, file untouched", async () => {
    await sessions.edit(folder, setText("title", "One"));
    await outside((p) => applyBoardOperations(p, "screens", [{ op: "update", nodeId: "title", set: { text: "Outside" } }]).project);
    const before = await bytes();

    const refused = await sessions.undo(folder).catch((e: unknown) => e);
    expect(refused).toMatchObject({ name: "UserFacingError", message: expect.stringContaining("Title") });
    expect((refused as Error).message).not.toMatch(/atelier\.json|Operation|StepConflict/);
    expect(await bytes()).toEqual(before); // byte for byte
    expect(await sessions.history(folder)).toEqual({ undo: null, redo: null }); // the person is not stuck on it
    await expect(sessions.undo(folder)).rejects.toThrow("There's nothing to undo");
  });

  it("drops a step whose board was deleted from outside", async () => {
    await sessions.edit(folder, { type: "board", boardId: "notes", operations: [{ op: "rename_board", name: "Renamed notes" }] });
    await outside((p) => ({ ...p, boards: p.boards.filter((b) => b.id !== "notes") }));
    await expect(sessions.undo(folder)).rejects.toThrow(/no longer exists/);
    expect((await sessions.history(folder)).undo).toBeNull();
  });

  it("keeps the step when the save fails for another reason", async () => {
    await sessions.edit(folder, setText("title", "One"));
    await fs.writeFile(join(folder, "atelier.json.lock"), JSON.stringify({ pid: process.pid, token: "someone-else", time: Date.now() }));
    await expect(sessions.undo(folder)).rejects.toThrow("Another program is saving this project. Try again in a moment.");
    expect((await sessions.history(folder)).undo).not.toBeNull(); // still there to try again
    await fs.rm(join(folder, "atelier.json.lock"));
    await sessions.undo(folder);
    expect(textOf(await read(), "title")).toBe("Hello");
  });
});

describe("serialising and refusing", () => {
  it("does two undos when undo is pressed twice quickly", async () => {
    const original = await read();
    await sessions.edit(folder, setText("title", "One"));
    await sessions.edit(folder, setText("price", "Two"));
    const [first, second] = await Promise.all([sessions.undo(folder), sessions.undo(folder)]);
    expect(withoutTime(await read())).toEqual(withoutTime(original));
    expect(first.history.undo).not.toBeNull();
    expect(second.history.undo).toBeNull();
    expect(second.seq).toBeGreaterThan(first.seq);
  });

  it("keeps edits in the order they were sent", async () => {
    const results = await Promise.all([
      sessions.edit(folder, setText("title", "A")),
      sessions.edit(folder, setText("title", "B")),
      sessions.edit(folder, setText("title", "C")),
    ]);
    expect(textOf(await read(), "title")).toBe("C");
    expect(results.map((r) => r.seq)).toEqual([...results.map((r) => r.seq)].sort((a, b) => a - b));
    for (let i = 0; i < 3; i++) await sessions.undo(folder);
    expect(textOf(await read(), "title")).toBe("Hello");
  });

  it("gives the store's message when another program holds the lock, and records nothing", async () => {
    const before = await bytes();
    await fs.writeFile(join(folder, "atelier.json.lock"), JSON.stringify({ pid: process.pid, token: "someone-else", time: Date.now() }));
    await expect(sessions.edit(folder, setText("title", "One"))).rejects.toMatchObject({
      name: "UserFacingError",
      message: "Another program is saving this project. Try again in a moment.",
    });
    expect(await bytes()).toEqual(before);
    expect(await sessions.history(folder)).toEqual({ undo: null, redo: null });
    await fs.rm(join(folder, "atelier.json.lock"));
    await sessions.edit(folder, setText("title", "One")); // works again
  });

  it("refuses an edit the engine won't make, in plain words, without touching the file", async () => {
    const before = await bytes();
    const refused = await sessions.edit(folder, setText("ghost-part", "x")).catch((e: unknown) => e);
    expect(refused).toMatchObject({ name: "UserFacingError", message: expect.stringMatching(/isn't on this board any more/) });
    expect((refused as Error).message).not.toMatch(/Operation|ghost-part/);
    expect(await bytes()).toEqual(before);
    expect((await sessions.history(folder)).undo).toBeNull();
  });

  it("refuses a folder path that isn't a full path, and a folder that isn't a project", async () => {
    await expect(sessions.edit("relative/folder", setText("title", "x"))).rejects.toMatchObject({ name: "UserFacingError" });
    await expect(sessions.edit(join(root, "missing"), setText("title", "x"))).rejects.toMatchObject({ name: "UserFacingError" });
    expect(await sessions.history(join(root, "missing"))).toEqual({ undo: null, redo: null });
  });

  it("does not rewrite the file, or lose the redo trail, for an edit that changes nothing", async () => {
    await sessions.edit(folder, setText("title", "One"));
    await sessions.undo(folder);
    const before = await bytes();
    const result = await sessions.edit(folder, setText("title", "Hello")); // already the text
    expect(await bytes()).toEqual(before);
    expect(result.history.redo).not.toBeNull();
    expect(result.revision).toBe((await readProjectSnapshot(folder)).revision);
    // Counted as a write: a watcher read that began earlier may hold a newer outside change and must be treated as overtaken.
    expect(sequence.lastWrite()).toBe(result.seq);
    await sessions.redo(folder);
    expect(textOf(await read(), "title")).toBe("One");
  });
});

describe("boards and links", () => {
  it("creates a board, reports its id, and undoes and redoes it", async () => {
    const created = await sessions.edit(folder, { type: "create-board", kind: "research", name: "Interviews" });
    expect(created.createdBoardId).toBeDefined();
    const added = board(created.project, created.createdBoardId!);
    expect(added).toMatchObject({ name: "Interviews", kind: "research" });
    expect(created.history.undo).toMatch(/Interviews/);

    await sessions.undo(folder);
    expect((await read()).boards.some((b) => b.id === created.createdBoardId)).toBe(false);
    await sessions.redo(folder);
    expect(board(await read(), created.createdBoardId!)).toEqual(added); // the very same board, same id
  });

  it("refuses to undo a created board that changed since, and drops the step", async () => {
    const created = await sessions.edit(folder, { type: "create-board", kind: "research", name: "Interviews" });
    const id = created.createdBoardId!;
    await outside((p) => applyBoardOperations(p, id, [{ op: "rename_board", name: "Changed elsewhere" }]).project);
    await expect(sessions.undo(folder)).rejects.toMatchObject({ name: "UserFacingError", message: expect.stringContaining("Interviews") });
    expect(board(await read(), id).name).toBe("Changed elsewhere");
    expect((await sessions.history(folder)).undo).toBeNull();
  });

  it("takes links that point at an undone board with it, and puts exactly those back on redo", async () => {
    const created = await sessions.edit(folder, { type: "create-board", kind: "components", name: "Parts" });
    const id = created.createdBoardId!;
    await outside((p) => addBoardLink(p, { from: "screens", to: id, kind: "uses" }));
    await outside((p) => addBoardLink(p, { from: "flows", to: "notes", kind: "references" }));

    await sessions.undo(folder);
    const gone = await read();
    expect(gone.links).toEqual([{ from: "flows", to: "notes", kind: "references" }]); // the unrelated link stays

    await sessions.redo(folder);
    const back = await read();
    expect(back.boards.some((b) => b.id === id)).toBe(true);
    expect(back.links).toEqual(expect.arrayContaining([{ from: "screens", to: id, kind: "uses" }, { from: "flows", to: "notes", kind: "references" }]));
    expect(back.links).toHaveLength(2);
  });

  it("adds and removes links, undoing a removal into the same place", async () => {
    const links = [
      { from: "flows", to: "screens", kind: "uses" as const },
      { from: "flows", to: "notes", kind: "references" as const },
      { from: "screens", to: "notes", kind: "references" as const },
    ];
    for (const link of links) await sessions.edit(folder, { type: "add-link", link });
    expect((await read()).links).toEqual(links);

    const removed = await sessions.edit(folder, { type: "remove-link", link: links[0]! });
    expect(removed.project.links).toEqual(links.slice(1));
    expect(removed.history.undo).toMatch(/Removed the link/);

    await sessions.undo(folder);
    expect((await read()).links).toEqual(links); // same order as before
    await sessions.redo(folder);
    expect((await read()).links).toEqual(links.slice(1));
    await sessions.undo(folder);
    await sessions.undo(folder); // the last add
    expect((await read()).links).toEqual(links.slice(0, 2));
  });

  it("explains a refused link in plain words and records nothing", async () => {
    await expect(sessions.edit(folder, { type: "add-link", link: { from: "flows", to: "ghost", kind: "uses" } })).rejects.toThrow("That board doesn't exist in this project any more.");
    await expect(sessions.edit(folder, { type: "remove-link", link: { from: "flows", to: "notes", kind: "uses" } })).rejects.toThrow("That link isn't there any more.");
    expect((await sessions.history(folder)).undo).toBeNull();
  });

  it("drops a link step that no longer fits", async () => {
    const link = { from: "flows", to: "screens", kind: "uses" as const };
    await sessions.edit(folder, { type: "add-link", link });
    await outside((p) => ({ ...p, links: [] })); // someone removed it by hand
    await expect(sessions.undo(folder)).rejects.toThrow(/isn't there any more/);
    expect((await sessions.history(folder)).undo).toBeNull();
  });
});

describe("ordering of results and late watcher reports", () => {
  it("numbers every result above the one before it, and above anything numbered earlier", async () => {
    const earlier = sequence.next();
    const a = await sessions.edit(folder, setText("title", "One"));
    const b = await sessions.undo(folder);
    const c = await sessions.redo(folder);
    expect(a.seq).toBeGreaterThan(earlier);
    expect([a.seq, b.seq, c.seq]).toEqual([a.seq, b.seq, c.seq].sort((x, y) => x - y));
    expect(new Set([a.seq, b.seq, c.seq]).size).toBe(3);
    expect(sequence.lastWrite()).toBe(c.seq);
    const fresh = sequence.next();
    expect(fresh).toBeGreaterThan(c.seq);
  });

  it("never lets a watcher report that began before a save outrank that save's result", async () => {
    // The watcher reads the file, then stalls. Meanwhile an edit saves and finishes. The stalled read must not
    // reach the renderer, and everything that does reach it must carry a higher number than the edit's result.
    let gate: (() => void) | undefined;
    let held = false;
    let reads = 0;
    const readSnapshot: ProjectWatcherDeps["readSnapshot"] = async (p) => {
      const snap = await readProjectSnapshot(p);
      if (++reads === 2) {
        held = true;
        await new Promise<void>((resolve) => (gate = resolve));
      }
      return snap;
    };
    const changes: ProjectChange[] = [];
    const watcher = watchProject(folder, (c) => changes.push(c), { readSnapshot, sequence, debounceMs: 20, retryMs: 30 });
    try {
      await watcher.current(); // read 1
      await outside((p) => applyBoardOperations(p, "screens", [{ op: "update", nodeId: "price", set: { text: "from outside" } }]).project);
      await vi.waitFor(() => expect(held).toBe(true), { timeout: 8000, interval: 15 }); // read 2 has seen the outside change and stalls

      const result: EditResult = await sessions.edit(folder, setText("title", "Edited here"));
      gate?.();

      await vi.waitFor(
        () => expect(changes.at(-1)).toMatchObject({ state: "ok", revision: result.revision }),
        { timeout: 8000, interval: 15 },
      );
      for (const change of changes) expect(change.seq).toBeGreaterThan(result.seq);
      // The stalled read showed the file before the edit; it was never sent.
      for (const change of changes) {
        if (change.state === "ok") expect(textOf(change.project, "title")).toBe("Edited here");
      }
    } finally {
      watcher.close();
    }
  });
});

describe("what the file looks like after saves", () => {
  it("is still a project that opens, with no leftover lock or temp files", async () => {
    await sessions.edit(folder, setText("title", "One"));
    await sessions.undo(folder);
    await sessions.redo(folder);
    expect((await fs.readdir(folder)).sort()).toEqual(["atelier.json"]);
    expect(seedProject().boards).toHaveLength((await read()).boards.length);
  });
});

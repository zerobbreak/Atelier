import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyProject, type Project } from "@atelier/schema";
import { AGENT_FILE, AGENT_LOCK_FILE, SELECTION_FILE, readProjectSnapshot, updateAgentFile } from "@atelier/project-store";
import type { ProjectChange } from "../shared/ipc.ts";
import { createChangeSequence, type ChangeSequence } from "./change-sequence.ts";
import { readProject, UserFacingError } from "./projects.ts";
import { watchProject, type ProjectWatcher, type ProjectWatcherDeps } from "./project-watcher.ts";

// Real folders and the real loader: only the timings are shortened.
// One save can reach fs.watch as several events, further apart than the debounce on a busy machine. The extra read
// is harmless (an unchanged project is never sent twice), so tests check what was sent, not an exact number of reads.
const FAST = { debounceMs: 20, retryMs: 30 };
const WAIT = { timeout: 8000, interval: 15 };
const ID = "0b6a7a34-5d0a-4d0e-9c43-6a0f4c8a2b11";

let root: string;
let folder: string;
const open: ProjectWatcher[] = [];

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "atelier-watch-")));
  folder = join(root, "project");
  await fs.mkdir(folder);
});

afterEach(async () => {
  for (const w of open.splice(0)) w.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function projectNamed(name: string): Project {
  return createEmptyProject({ id: ID, name, now: "2026-12-01T10:00:00.000Z" });
}

const textOf = (name: string): string => JSON.stringify(projectNamed(name), null, 2) + "\n";
const file = (dir = folder): string => join(dir, "atelier.json");

async function overwrite(name: string, dir = folder): Promise<void> {
  await fs.writeFile(file(dir), textOf(name), "utf8");
}

/** The way Atelier saves: a temp file next to the target, renamed over it. */
async function replaceWithRename(name: string, dir = folder): Promise<void> {
  const tmp = join(dir, `atelier.json.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`);
  await fs.writeFile(tmp, textOf(name), "utf8");
  // Windows refuses a rename for a moment while the watcher is reading the file, so retry as the real save does.
  for (let tries = 0; ; tries++) {
    try {
      return await fs.rename(tmp, file(dir));
    } catch (e) {
      if (tries >= 100 || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      await new Promise((done) => setTimeout(done, 20));
    }
  }
}

type StartDeps = {
  /** Replaces the loader (most tests only need to fail or slow it down). The revision is then a hash of the project. */
  readProject?: (p: string) => Promise<Project>;
  readSnapshot?: ProjectWatcherDeps["readSnapshot"];
  sequence?: ChangeSequence;
  debounceMs?: number;
  retryMs?: number;
};

function start(dir = folder, deps: StartDeps = {}) {
  const changes: ProjectChange[] = [];
  const { readProject: custom, readSnapshot: snapshot, sequence = createChangeSequence(), ...timing } = deps;
  const readSnapshot: ProjectWatcherDeps["readSnapshot"] =
    snapshot ??
    (custom
      ? async (p) => {
          const project = await custom(p);
          return { project, revision: createHash("sha256").update(JSON.stringify(project)).digest("hex").slice(0, 16) };
        }
      : readProjectSnapshot);
  const watcher = watchProject(dir, (c) => changes.push(c), { readSnapshot, sequence, ...FAST, ...timing });
  open.push(watcher);
  return { watcher, changes, sequence };
}

const names = (changes: ProjectChange[]): string[] =>
  changes.map((c) => (c.state === "ok" ? c.project.name : `error: ${c.message}`));

describe("watchProject", () => {
  it("current() returns what is on disk now", async () => {
    await overwrite("First");
    const { watcher, changes } = start();
    const now = await watcher.current();
    expect(now).toMatchObject({ path: folder, state: "ok" });
    expect(now.state === "ok" && now.project.name).toBe("First");
    expect(changes).toEqual([]); // returned, not sent
  });

  it("current() reports a missing atelier.json as a plain error", async () => {
    const { watcher } = start();
    const now = await watcher.current();
    expect(now).toMatchObject({ path: folder, state: "error", message: "This folder isn't an Atelier project (no atelier.json)" });
  });

  it("sends the new project after a plain overwrite", async () => {
    await overwrite("Before");
    const { watcher, changes } = start();
    await watcher.current();
    await overwrite("After");
    await vi.waitFor(() => expect(names(changes)).toEqual(["After"]), WAIT);
  });

  it("sends the new project after a temp file is renamed over atelier.json, again and again", async () => {
    await overwrite("v0");
    const { watcher, changes } = start();
    await watcher.current();
    for (const name of ["v1", "v2", "v3"]) {
      await replaceWithRename(name);
      await vi.waitFor(() => expect(names(changes).at(-1)).toBe(name), WAIT);
    }
    expect(names(changes)).toEqual(["v1", "v2", "v3"]);
  });

  it("ends on the final state after several rapid writes", async () => {
    await overwrite("start");
    const { watcher, changes } = start();
    await watcher.current();
    for (let i = 1; i <= 12; i++) await (i % 2 ? overwrite(`rapid-${i}`) : replaceWithRename(`rapid-${i}`));
    await vi.waitFor(() => expect(names(changes).at(-1)).toBe("rapid-12"), WAIT);
    // A few in-between states may be seen, never more than were written, and never twice in a row.
    expect(changes.length).toBeLessThanOrEqual(12);
    const list = names(changes);
    list.forEach((n, i) => expect(n).not.toBe(list[i - 1]));
  });

  it("reports invalid JSON as a plain error, then the project once the file is fixed", async () => {
    await overwrite("Good");
    const { watcher, changes } = start();
    await watcher.current();
    await fs.writeFile(file(), "{ not json", "utf8");
    await vi.waitFor(() => expect(changes.at(-1)?.state).toBe("error"), WAIT);
    const err = changes.at(-1);
    expect(err?.state === "error" && err.message.length).toBeGreaterThan(0);
    expect(JSON.stringify(err)).not.toContain(root); // no raw folder path
    await overwrite("Fixed");
    await vi.waitFor(() => expect(names(changes).at(-1)).toBe("Fixed"), WAIT);
  });

  it("reports a file that fails validation, and a deleted file, as errors", async () => {
    await overwrite("Good");
    const { watcher, changes } = start();
    await watcher.current();
    await fs.writeFile(file(), JSON.stringify({ schemaVersion: 1, name: 5 }), "utf8");
    await vi.waitFor(() => expect(changes.at(-1)?.state).toBe("error"), WAIT);
    await overwrite("Back");
    await vi.waitFor(() => expect(names(changes).at(-1)).toBe("Back"), WAIT);
    await fs.rm(file());
    await vi.waitFor(() => expect(changes.at(-1)).toMatchObject({ state: "error", message: expect.stringContaining("atelier.json") }), WAIT);
  });

  it("ignores other files in the folder", async () => {
    await overwrite("Same");
    const reads = vi.fn(readProject);
    const { watcher, changes } = start(folder, { readProject: reads });
    await watcher.current();
    await new Promise((r) => setTimeout(r, 150)); // late events from the first save, if any, are read by now
    const before = reads.mock.calls.length;
    await fs.writeFile(join(folder, "notes.txt"), "hello", "utf8");
    await fs.writeFile(join(folder, "atelier.json.bak"), "x", "utf8");
    await fs.mkdir(join(folder, "assets"));
    await fs.writeFile(join(folder, "assets", "atelier.json"), "nested", "utf8");
    await new Promise((r) => setTimeout(r, 300)); // well past the debounce: a watcher that cared would have read by now
    expect(reads).toHaveBeenCalledTimes(before);
    // Prove the watcher is alive: the real change is the first thing it sends.
    await overwrite("Changed");
    await vi.waitFor(() => expect(names(changes)).toEqual(["Changed"]), WAIT);
  });

  it("does not re-send content that has not changed", async () => {
    await overwrite("Same");
    const { watcher, changes } = start();
    await watcher.current();
    await overwrite("Same"); // identical bytes
    await replaceWithRename("Same");
    await overwrite("Next");
    await vi.waitFor(() => expect(names(changes)).toEqual(["Next"]), WAIT);
  });

  it("sends an identical error only once", async () => {
    await overwrite("Good");
    let broken = false;
    const failing = async (p: string): Promise<Project> => {
      if (broken) throw new UserFacingError("It is broken");
      return readProject(p);
    };
    const { watcher, changes } = start(folder, { readProject: failing });
    await watcher.current();
    broken = true;
    await overwrite("A");
    await vi.waitFor(() => expect(names(changes)).toEqual(["error: It is broken"]), WAIT);
    await overwrite("B");
    await overwrite("C");
    broken = false;
    await overwrite("D");
    await vi.waitFor(() => expect(names(changes).at(-1)).toBe("D"), WAIT);
    expect(names(changes).filter((n) => n.startsWith("error"))).toHaveLength(1);
  });

  it("retries a failed read once before reporting it", async () => {
    await overwrite("Good");
    let calls = 0;
    const flaky = async (p: string): Promise<Project> => {
      calls++;
      if (calls === 2) throw new UserFacingError("half written"); // the first read after the change fails
      return readProject(p);
    };
    const { watcher, changes } = start(folder, { readProject: flaky });
    await watcher.current(); // call 1
    await overwrite("Second");
    await vi.waitFor(() => expect(names(changes)).toEqual(["Second"]), WAIT); // call 2 fails, the retry succeeds
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it("passes UserFacingError messages through and hides everything else", async () => {
    const reads: (() => Promise<Project>)[] = [
      async () => {
        throw new UserFacingError("Plain words");
      },
      async () => {
        throw new Error("EPERM: operation not permitted, open 'C:\\secret\\atelier.json'");
      },
    ];
    const { watcher } = start(folder, { readProject: async () => reads[0]!() });
    expect(await watcher.current()).toMatchObject({ path: folder, state: "error", message: "Plain words" });
    const other = start(folder, { readProject: async () => reads[1]!() });
    expect(await other.watcher.current()).toMatchObject({ path: folder, state: "error", message: "Couldn't read atelier.json" });
  });

  it("never runs two reads at once, and reads once more if something changed during a read", async () => {
    await overwrite("start");
    let running = 0;
    let maxRunning = 0;
    let started = 0;
    let release: (() => void) | undefined;
    const slow = async (p: string): Promise<Project> => {
      started++;
      running++;
      maxRunning = Math.max(maxRunning, running);
      try {
        if (started === 2) await new Promise<void>((resolve) => (release = resolve)); // hold the first change's read
        return await readProject(p);
      } finally {
        running--;
      }
    };
    const { watcher, changes } = start(folder, { readProject: slow });
    await watcher.current(); // read 1
    await overwrite("one");
    await vi.waitFor(() => expect(release).toBeDefined(), WAIT); // read 2 is now blocked
    await overwrite("two");
    await overwrite("three");
    await new Promise((r) => setTimeout(r, 120)); // let the debounce fire while read 2 is blocked
    expect(started).toBe(2); // not started in parallel
    release?.();
    await vi.waitFor(() => expect(names(changes).at(-1)).toBe("three"), WAIT);
    expect(maxRunning).toBe(1);
    // One read covers both writes. A late file event may add one more, never one per event that came in while blocked.
    expect(started).toBeGreaterThanOrEqual(3);
  });

  it("sends nothing after close()", async () => {
    await overwrite("start");
    const closed = start();
    await closed.watcher.current();
    const reference = start(); // a second, open watcher proves the change really happened
    await reference.watcher.current();
    closed.watcher.close();
    await overwrite("after close");
    await vi.waitFor(() => expect(names(reference.changes)).toEqual(["after close"]), WAIT);
    await new Promise((r) => setTimeout(r, 100));
    expect(closed.changes).toEqual([]);
    closed.watcher.close(); // closing twice is fine
  });

  it("sends nothing from a read that is already running when close() is called", async () => {
    await overwrite("start");
    let release: (() => void) | undefined;
    let inRead = false;
    let calls = 0;
    const blocked = async (p: string): Promise<Project> => {
      if (++calls === 1) return readProject(p);
      inRead = true;
      await new Promise<void>((resolve) => (release = resolve));
      return readProject(p);
    };
    const { watcher, changes } = start(folder, { readProject: blocked });
    await watcher.current();
    await overwrite("late");
    await vi.waitFor(() => expect(inRead).toBe(true), WAIT);
    watcher.close();
    release?.();
    await new Promise((r) => setTimeout(r, 100));
    expect(changes).toEqual([]);
  });

  it("does not retry or send after close() even when the read fails", async () => {
    let calls = 0;
    const failing = async (): Promise<Project> => {
      calls++;
      throw new UserFacingError("nope");
    };
    const { watcher, changes } = start(folder, { readProject: failing });
    await overwrite("x");
    await vi.waitFor(() => expect(calls).toBeGreaterThan(0), WAIT);
    watcher.close();
    const seen = calls;
    await new Promise((r) => setTimeout(r, 120));
    expect(changes).toEqual([]);
    expect(calls).toBeLessThanOrEqual(seen + 1);
  });

  it("reports one plain error and closes when the folder does not exist", async () => {
    const missing = join(root, "nope");
    const { changes, watcher } = start(missing);
    await vi.waitFor(() => expect(changes).toHaveLength(1), WAIT);
    expect(changes[0]).toMatchObject({ path: missing, state: "error", message: "Atelier can't watch this project folder for changes" });
    expect(JSON.stringify(changes)).not.toContain("ENOENT");
    await expect(watcher.current()).resolves.toMatchObject({ state: "error" }); // still safe to call
    watcher.close();
    expect(changes).toHaveLength(1);
  });

  it("reports an error, and never throws, when the folder is removed while watching", async () => {
    const doomed = join(root, "doomed");
    await fs.mkdir(doomed);
    await overwrite("Alive", doomed);
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown): void => void unhandled.push(e);
    process.on("uncaughtException", onUnhandled);
    process.on("unhandledRejection", onUnhandled);
    try {
      const { watcher, changes } = start(doomed);
      await watcher.current();
      await fs.rm(doomed, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0), WAIT);
      expect(changes.every((c) => c.state === "error")).toBe(true);
      expect(JSON.stringify(changes)).not.toContain(root);
      watcher.close();
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      process.off("uncaughtException", onUnhandled);
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });

  it("starts watching before the first read, so a change right after watchProject is not lost", async () => {
    await overwrite("Before");
    const { changes } = start(); // no current() yet
    await overwrite("During");
    await vi.waitFor(() => expect(names(changes).at(-1)).toBe("During"), WAIT);
  });

  describe("ordering against the app's own saves", () => {
    it("numbers every report, later ones higher, and names the file contents", async () => {
      await overwrite("v0");
      const { watcher, changes } = start();
      const first = await watcher.current();
      await overwrite("v1");
      await vi.waitFor(() => expect(names(changes)).toEqual(["v1"]), WAIT);
      await overwrite("v2");
      await vi.waitFor(() => expect(names(changes)).toEqual(["v1", "v2"]), WAIT);
      const seqs = [first, ...changes].map((c) => c.seq);
      expect(seqs.every((n) => typeof n === "number")).toBe(true);
      expect(seqs).toEqual([...seqs].sort((a, b) => (a as number) - (b as number)));
      expect(new Set(seqs).size).toBe(seqs.length);
      const onDisk = await readProjectSnapshot(folder);
      expect(changes.at(-1)).toMatchObject({ state: "ok", revision: onDisk.revision });
    });

    it("does not send a read that began before the app's own save, and reports the saved file instead", async () => {
      await overwrite("old");
      let gate: (() => void) | undefined;
      let held = false;
      let calls = 0;
      const readSnapshot: ProjectWatcherDeps["readSnapshot"] = async (p) => {
        const snap = await readProjectSnapshot(p);
        if (++calls === 2) {
          held = true; // this read has seen the file as it was; now it stalls
          await new Promise<void>((resolve) => (gate = resolve));
        }
        return snap;
      };
      const { watcher, changes, sequence } = start(folder, { readSnapshot });
      await watcher.current(); // read 1
      await overwrite("seen by the slow read");
      await vi.waitFor(() => expect(held).toBe(true), WAIT);

      await overwrite("saved by the app");
      const saved = sequence.write(); // what a finished edit does
      gate?.();

      await vi.waitFor(() => expect(names(changes).at(-1)).toBe("saved by the app"), WAIT);
      expect(names(changes)).not.toContain("seen by the slow read");
      // Everything that was sent outranks the save, so the renderer (which drops lower numbers) shows it.
      for (const change of changes) expect(change.seq).toBeGreaterThan(saved);
    });

    it("answers current() with a number but does not count a read overtaken by a save as sent", async () => {
      await overwrite("same");
      let gate: (() => void) | undefined;
      let calls = 0;
      const readSnapshot: ProjectWatcherDeps["readSnapshot"] = async (p) => {
        const snap = await readProjectSnapshot(p);
        if (++calls === 1) await new Promise<void>((resolve) => (gate = resolve));
        return snap;
      };
      const { watcher, changes, sequence } = start(folder, { readSnapshot });
      const pending = watcher.current();
      await vi.waitFor(() => expect(gate).toBeDefined(), WAIT);
      const saved = sequence.write();
      gate?.();
      const answer = await pending;
      expect(answer).toMatchObject({ state: "ok" });
      expect(answer.seq).toBeLessThan(saved); // the renderer will see it is older than the save
      // Not remembered as sent: the same file read again is reported, with a number above the save.
      await overwrite("same"); // a file event, same bytes
      await vi.waitFor(() => expect(changes).toHaveLength(1), WAIT);
      expect(changes[0]!.seq).toBeGreaterThan(saved);
    });
  });
});

describe("the agent file", () => {
  // Reports are about what was sent, never how many file events there were: a quiet wait stands in for "nothing came".
  const QUIET_MS = 400;
  const quiet = () => new Promise<void>((done) => setTimeout(done, QUIET_MS));

  function startWithAgent(dir = folder) {
    const agentChanges: number[] = [];
    const changes: ProjectChange[] = [];
    const watcher = watchProject(dir, (c) => changes.push(c), {
      readSnapshot: readProjectSnapshot,
      sequence: createChangeSequence(),
      onAgentChange: () => agentChanges.push(Date.now()),
      ...FAST,
    });
    open.push(watcher);
    return { watcher, changes, agentChanges };
  }

  const addRequest = (id: string) =>
    updateAgentFile(folder, (d) => ({
      ...d,
      requests: [...d.requests, { id, createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", boardId: "b", selection: null, text: "hi", status: "queued" as const }],
    }));

  it("reports a change to atelier.agent.json, and sends no project change for it", async () => {
    await overwrite("Project");
    const { watcher, changes, agentChanges } = startWithAgent();
    await watcher.current();
    await addRequest("r1");
    await vi.waitFor(() => expect(agentChanges.length).toBeGreaterThan(0), WAIT);
    await quiet();
    expect(changes).toEqual([]);
  });

  it("reports each different state of the file, and not the same contents twice", async () => {
    await overwrite("Project");
    const { watcher, agentChanges } = startWithAgent();
    await watcher.current();
    await addRequest("r1");
    await vi.waitFor(() => expect(agentChanges.length).toBeGreaterThan(0), WAIT);
    await quiet();
    const seen = agentChanges.length;
    // The same bytes written again: a file event, but nothing new to say.
    const same = await fs.readFile(join(folder, AGENT_FILE));
    await fs.writeFile(join(folder, AGENT_FILE), same);
    await quiet();
    expect(agentChanges.length).toBe(seen);
    await addRequest("r2");
    await vi.waitFor(() => expect(agentChanges.length).toBeGreaterThan(seen), WAIT);
  });

  it("reports a file that becomes broken, and again when it is fixed", async () => {
    await overwrite("Project");
    const { watcher, agentChanges } = startWithAgent();
    await watcher.current();
    await fs.writeFile(join(folder, AGENT_FILE), "{ nope");
    await vi.waitFor(() => expect(agentChanges.length).toBeGreaterThan(0), WAIT);
    await quiet();
    const seen = agentChanges.length;
    await fs.rm(join(folder, AGENT_FILE));
    await vi.waitFor(() => expect(agentChanges.length).toBeGreaterThan(seen), WAIT);
  });

  it("sends no agent report for a change to atelier.json", async () => {
    await overwrite("Before");
    const { watcher, changes, agentChanges } = startWithAgent();
    await watcher.current();
    await replaceWithRename("After");
    await vi.waitFor(() => expect(names(changes)).toEqual(["After"]), WAIT);
    await quiet();
    expect(agentChanges).toEqual([]);
  });

  it("ignores lock, temp, set-aside and selection files, for both reports", async () => {
    await overwrite("Project");
    const { watcher, changes, agentChanges } = startWithAgent();
    await watcher.current();
    const stray = [AGENT_LOCK_FILE, `${AGENT_FILE}.1234.abcd.tmp`, "atelier.agent.broken-2026-12-01T10-00-00-000Z.json", SELECTION_FILE, "atelier.json.lock", "atelier.json.1234.abcd.tmp"];
    for (const name of stray) await fs.writeFile(join(folder, name), "{}");
    for (const name of stray) await fs.writeFile(join(folder, name), "{ changed }");
    await quiet();
    expect(agentChanges).toEqual([]);
    expect(changes).toEqual([]);
  });

  it("says nothing more after it is closed", async () => {
    await overwrite("Project");
    const { watcher, agentChanges } = startWithAgent();
    await watcher.current();
    watcher.close();
    await addRequest("r1");
    await quiet();
    expect(agentChanges).toEqual([]);
  });

  it("works without an agent callback", async () => {
    await overwrite("Project");
    const { watcher, changes } = start();
    await watcher.current();
    await addRequest("r1");
    await quiet();
    expect(changes).toEqual([]);
  });
});

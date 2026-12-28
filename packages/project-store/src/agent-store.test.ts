import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import type { EditStep } from "@atelier/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AgentFileError,
  AGENT_FILE,
  AGENT_LIMITS,
  AGENT_LOCK_FILE,
  SELECTION_FILE,
  cleanAgentName,
  emptyAgentFile,
  logActivity,
  readAgentFile,
  readSelection,
  resetAgentFile,
  updateAgentFile,
  writeSelection,
  type AgentActivity,
  type AgentFile,
  type AgentRequest,
  type AgentSuggestion,
} from "./index.ts";
import { makeProjectFolder } from "./test-helpers.ts";

const WORKER = join(import.meta.dirname, "agent-test-worker.ts");
const T = "2026-12-01T10:00:00.000Z";

let root: string;
let folder: string;
let file: string;

beforeEach(async () => {
  ({ root, folder } = await makeProjectFolder());
  file = join(folder, AGENT_FILE);
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const request = (id: string, status: AgentRequest["status"] = "queued"): AgentRequest => ({
  id,
  createdAt: T,
  updatedAt: T,
  boardId: "b",
  selection: null,
  text: `text of ${id}`,
  status,
});

/** A step of `size` bytes or so: it changes a text field to a long string. */
const bigStep = (size: number): EditStep => ({ t: "set", nodeId: "n", field: "text", after: "x".repeat(size) });
const smallStep: EditStep = { t: "set", nodeId: "n", field: "text", before: "a", after: "b" };

const suggestion = (id: string, status: AgentSuggestion["status"] = "pending", steps: EditStep[] = [smallStep]): AgentSuggestion => ({
  id,
  boardId: "b",
  nodeId: "n",
  title: `title ${id}`,
  reason: "because",
  steps,
  status,
  by: "Claude Code",
  createdAt: T,
});

const activity = (id: string, steps: EditStep[] | null = [smallStep]): AgentActivity => ({
  id,
  at: T,
  by: { kind: "person" },
  boardId: "b",
  nodeIds: ["n"],
  summary: `did ${id}`,
  steps,
  via: "edit",
});

const write = (data: unknown) => fs.writeFile(file, typeof data === "string" ? data : JSON.stringify(data), "utf8");
const ids = (list: { id: string }[]) => list.map((e) => e.id);

async function expectBroken(pattern: RegExp): Promise<string> {
  const read = await readAgentFile(folder);
  expect(read.status).toBe("broken");
  const message = read.status === "broken" ? read.message : "";
  expect(message).toMatch(pattern);
  return message;
}

describe("reading and creating the agent file", () => {
  it("says missing when there is no file, and creates one on the first update", async () => {
    expect(await readAgentFile(folder)).toEqual({ status: "missing" });
    const data = await updateAgentFile(folder, (d) => ({ ...d, requests: [request("r1")] }));
    expect(ids(data.requests)).toEqual(["r1"]);
    const read = await readAgentFile(folder);
    expect(read.status === "ok" && read.data).toEqual(data);
    expect(read.status === "ok" && read.revision).toMatch(/^[0-9a-f]{16}$/);
    expect((await fs.readdir(folder)).sort()).toEqual([AGENT_FILE, "atelier.json"]); // no lock or temp file left
  });

  it("changes the revision when the bytes change and keeps it when they don't", async () => {
    await updateAgentFile(folder, (d) => ({ ...d, requests: [request("r1")] }));
    const a = await readAgentFile(folder);
    const b = await readAgentFile(folder);
    await updateAgentFile(folder, (d) => ({ ...d, requests: [...d.requests, request("r2")] }));
    const c = await readAgentFile(folder);
    expect(a).toEqual(b);
    expect(c.status === "ok" && c.revision).not.toBe(a.status === "ok" && a.revision);
  });

  it("writes nothing when the change leaves the data as it was", async () => {
    const pretty = JSON.stringify(emptyAgentFile(), null, 4); // not the way Atelier writes it
    await write(pretty);
    await updateAgentFile(folder, (d) => d);
    expect(await fs.readFile(file, "utf8")).toBe(pretty);
  });

  it("refuses a file with a key it doesn't know, a wrong type or a bad value, without echoing what the file said", async () => {
    const planted = "PLANTED-VALUE-123";
    await write({ ...emptyAgentFile(), extra: planted });
    expect(await expectBroken(/extra/)).not.toContain(planted);
    await write({ ...emptyAgentFile(), requests: [{ ...request("r"), text: 5 }] });
    await expectBroken(/requests\.0\.text/);
    await write({ ...emptyAgentFile(), requests: [{ ...request("r"), status: planted }] });
    expect(await expectBroken(/requests\.0\.status/)).not.toContain(planted);
    await write({ ...emptyAgentFile(), suggestions: [{ ...suggestion("s"), steps: [{ t: "set", nodeId: "n", field: "id", after: "x" }] }] });
    await expectBroken(/suggestions\.0\.steps\.0/);
    await write("{ not json");
    await expectBroken(/valid JSON/);
    await write("[]");
    await expectBroken(/object/);
  });

  it("refuses a request without text and strings past their caps", async () => {
    await write({ ...emptyAgentFile(), requests: [{ ...request("r"), text: "" }] });
    await expectBroken(/requests\.0\.text/);
    await write({ ...emptyAgentFile(), requests: [{ ...request("r"), text: "x".repeat(AGENT_LIMITS.requestText + 1) }] });
    await expectBroken(/too long/);
    await write({ ...emptyAgentFile(), activity: [{ ...activity("a"), nodeIds: Array.from({ length: AGENT_LIMITS.nodeIds + 1 }, () => "n") }] });
    await expectBroken(/too many/);
  });

  it("refuses more entries than the caps allow when they are planted", async () => {
    await write({ ...emptyAgentFile(), requests: Array.from({ length: AGENT_LIMITS.requests + 1 }, (_, i) => request(`r${i}`)) });
    await expectBroken(/too many/);
  });

  it("says a newer version made the file, leaves it alone and refuses to change it", async () => {
    const newer = JSON.stringify({ version: 2, somethingNew: [1, 2, 3] });
    await write(newer);
    await expectBroken(/newer version of Atelier \(version 2\)/);
    await expect(updateAgentFile(folder, (d) => ({ ...d, requests: [request("r")] }))).rejects.toBeInstanceOf(AgentFileError);
    expect(await logActivity(folder, activity("a"))).toBe(false);
    expect(await fs.readFile(file, "utf8")).toBe(newer);
  });

  it("refuses an oversized file without parsing it", async () => {
    await write(" ".repeat(AGENT_LIMITS.fileBytes + 10) + "{}");
    await expectBroken(/over 4 MB/);
  });

  it("refuses a file nested too deep, however it is shaped", async () => {
    await write(`{"version":1,"requests":[],"suggestions":[],"activity":[],"x":${"[".repeat(400)}${"]".repeat(400)}}`);
    await expectBroken(/too deeply/);
  });

  it("refuses edit steps whose node is nested too deep", async () => {
    let node: Record<string, unknown> = { id: "leaf", type: "frame", name: "Leaf", size: { w: 1, h: 1 }, style: {}, children: [] };
    for (let i = 0; i < 120; i++) node = { id: `n${i}`, type: "frame", name: "N", size: { w: 1, h: 1 }, style: {}, children: [node] };
    await write({ ...emptyAgentFile(), suggestions: [suggestion("s", "pending", [{ t: "insert", parentId: "p", index: 0, node } as unknown as EditStep])] });
    await expectBroken(/suggestions\.0\.steps\.0/);
  });

  it("refuses a link and leaves what it points at alone", async () => {
    // Windows only lets a program make a file link with Developer Mode, but a junction (a folder link, which Node
    // also reports as a symbolic link) needs nothing.
    const windows = process.platform === "win32";
    const target = join(root, windows ? "elsewhere" : "elsewhere.json");
    if (windows) await fs.mkdir(target);
    else await fs.writeFile(target, JSON.stringify(emptyAgentFile()));
    await fs.symlink(target, file, windows ? "junction" : "file");
    await expectBroken(/link/);
    await expect(updateAgentFile(folder, (d) => ({ ...d, requests: [request("r")] }))).rejects.toBeInstanceOf(AgentFileError);
    expect(await logActivity(folder, activity("a"))).toBe(false);
    expect(windows ? await fs.readdir(target) : JSON.parse(await fs.readFile(target, "utf8"))).toEqual(windows ? [] : emptyAgentFile());
    // Starting over moves the link itself, not what it points at.
    await resetAgentFile(folder);
    expect((await readAgentFile(folder)).status).toBe("ok");
    expect(windows ? await fs.readdir(target) : JSON.parse(await fs.readFile(target, "utf8"))).toEqual(windows ? [] : emptyAgentFile());
  });

  it("reads a linked selection file as nothing", async () => {
    const windows = process.platform === "win32";
    const target = join(root, "sel-target");
    if (windows) await fs.mkdir(target);
    else await fs.writeFile(target, JSON.stringify({ boardId: "b", artboardId: null, nodeId: null, name: null, updatedAt: T }));
    await fs.symlink(target, join(folder, SELECTION_FILE), windows ? "junction" : "file");
    expect(await readSelection(folder)).toBeNull();
  });

  it("refuses a folder in the place of the file", async () => {
    await fs.mkdir(file);
    await expectBroken(/regular file/);
  });
});

describe("caps and trimming", () => {
  it("drops the oldest finished requests first, and keeps queued and working ones", async () => {
    const first = [request("q1", "queued"), request("w1", "working"), ...Array.from({ length: 98 }, (_, i) => request(`d${i}`, "done"))];
    await updateAgentFile(folder, (d) => ({ ...d, requests: first }));
    const data = await updateAgentFile(folder, (d) => ({ ...d, requests: [...d.requests, request("new1"), request("new2")] }));
    expect(data.requests).toHaveLength(AGENT_LIMITS.requests);
    expect(ids(data.requests)).toContain("q1");
    expect(ids(data.requests)).toContain("w1");
    expect(ids(data.requests)).not.toContain("d0");
    expect(ids(data.requests)).not.toContain("d1");
    expect(ids(data.requests).slice(-2)).toEqual(["new1", "new2"]);
  });

  it("drops unfinished requests only when nothing finished is left to drop", async () => {
    const all = Array.from({ length: AGENT_LIMITS.requests + 1 }, (_, i) => request(`q${i}`, "queued"));
    const data = await updateAgentFile(folder, (d) => ({ ...d, requests: all }));
    expect(data.requests).toHaveLength(AGENT_LIMITS.requests);
    expect(ids(data.requests)[0]).toBe("q1");
  });

  it("drops accepted and dismissed suggestions before pending ones", async () => {
    const list = [suggestion("p1"), suggestion("a1", "accepted"), ...Array.from({ length: 98 }, (_, i) => suggestion(`p${i + 2}`)), suggestion("x1", "dismissed")];
    const data = await updateAgentFile(folder, (d) => ({ ...d, suggestions: list }));
    expect(data.suggestions).toHaveLength(AGENT_LIMITS.suggestions);
    expect(ids(data.suggestions)).toContain("p1");
    expect(ids(data.suggestions)).not.toContain("a1"); // the oldest finished one made room
    expect(ids(data.suggestions)).toContain("x1");
  });

  it("keeps the newest 200 activity entries", async () => {
    const list = Array.from({ length: AGENT_LIMITS.activity + 5 }, (_, i) => activity(`a${i}`));
    const data = await updateAgentFile(folder, (d) => ({ ...d, activity: list }));
    expect(data.activity).toHaveLength(AGENT_LIMITS.activity);
    expect(ids(data.activity)[0]).toBe("a5");
    expect(ids(data.activity).at(-1)).toBe(`a${AGENT_LIMITS.activity + 4}`);
  });

  it("stays under 4 MB by dropping finished suggestions first, then the oldest, and never the one just added", async () => {
    // 80 of these are a little over the limit; once the oldest accepted one goes they fit, so nothing pending is dropped.
    const near = Math.floor(AGENT_LIMITS.fileBytes / 79.5) - 150;
    const many = Array.from({ length: 80 }, (_, i) => suggestion(`s${i}`, i === 40 || i === 41 ? "accepted" : "pending", [bigStep(near)]));
    const data = await updateAgentFile(folder, (d) => ({ ...d, suggestions: many }));
    const bytes = (await fs.stat(file)).size;
    expect(bytes).toBeLessThanOrEqual(AGENT_LIMITS.fileBytes);
    expect(ids(data.suggestions).at(-1)).toBe("s79");
    expect(ids(data.suggestions)).toContain("s0"); // pending and old: kept as long as finished ones can go
    expect(ids(data.suggestions)).not.toContain("s40");
    expect((await readAgentFile(folder)).status).toBe("ok");
  });

  it("drops the oldest pending suggestions too when finished ones are not enough, but never the newest", async () => {
    const near = AGENT_LIMITS.stepsBytes - 2000;
    const many = Array.from({ length: 90 }, (_, i) => suggestion(`s${i}`, "pending", [bigStep(near)]));
    const data = await updateAgentFile(folder, (d) => ({ ...d, suggestions: many }));
    expect((await fs.stat(file)).size).toBeLessThanOrEqual(AGENT_LIMITS.fileBytes);
    expect(ids(data.suggestions).at(-1)).toBe("s89");
    expect(ids(data.suggestions)).not.toContain("s0");
  });

  it("drops activity before suggestions when the file is too big", async () => {
    const near = AGENT_LIMITS.stepsBytes - 2000;
    const suggestions = Array.from({ length: 60 }, (_, i) => suggestion(`s${i}`, "pending", [bigStep(near)]));
    const acts = Array.from({ length: 30 }, (_, i) => activity(`a${i}`, [bigStep(near)]));
    const data = await updateAgentFile(folder, (d) => ({ ...d, suggestions, activity: acts }));
    expect(data.suggestions).toHaveLength(60);
    expect(data.activity.length).toBeLessThan(30);
    expect(ids(data.activity).at(-1)).toBe("a29");
  });

  it("keeps an activity entry whose steps are too big, without its steps", async () => {
    const data = await updateAgentFile(folder, (d) => ({ ...d, activity: [activity("big", [bigStep(AGENT_LIMITS.stepsBytes + 1)]), activity("ok")] }));
    expect(data.activity[0]?.steps).toBeNull();
    expect(data.activity[1]?.steps).not.toBeNull();
  });

  it("refuses a suggestion whose steps are too big, and writes nothing", async () => {
    await expect(
      updateAgentFile(folder, (d) => ({ ...d, suggestions: [suggestion("big", "pending", [bigStep(AGENT_LIMITS.stepsBytes + 1)])] })),
    ).rejects.toMatchObject({ kind: "too-large" });
    expect((await readAgentFile(folder)).status).toBe("missing");
  });

  it("shortens long titles, reasons and notes, and refuses text that can't be shortened", async () => {
    const long = { ...suggestion("s"), title: "t".repeat(500), reason: "r".repeat(5000) };
    const data = await updateAgentFile(folder, (d) => ({ ...d, suggestions: [long], requests: [{ ...request("r"), note: "n".repeat(5000) }] }));
    expect(data.suggestions[0]?.title.length).toBeLessThanOrEqual(AGENT_LIMITS.title);
    expect(data.suggestions[0]?.reason.length).toBeLessThanOrEqual(AGENT_LIMITS.reason);
    expect(data.requests[0]?.note?.length).toBeLessThanOrEqual(AGENT_LIMITS.note);
    await expect(updateAgentFile(folder, (d) => ({ ...d, requests: [{ ...request("r2"), text: "" }] }))).rejects.toMatchObject({ kind: "invalid" });
  });

  it("cleans agent names when they are written and when they are read", async () => {
    const dirty = "  Claude\u202e Code\u0007   \n  tool  ";
    const data = await updateAgentFile(folder, (d) => ({
      ...d,
      suggestions: [{ ...suggestion("s"), by: dirty }],
      requests: [{ ...request("r"), by: dirty }],
      activity: [{ ...activity("a"), by: { kind: "agent", name: dirty } }],
    }));
    expect(data.suggestions[0]?.by).toBe("Claude Code tool");
    expect(data.requests[0]?.by).toBe("Claude Code tool");
    expect(data.activity[0]?.by).toEqual({ kind: "agent", name: "Claude Code tool" });
    // A planted file with an unclean name is read clean.
    const planted: AgentFile = { ...emptyAgentFile(), suggestions: [{ ...suggestion("s"), by: "\u202eevil\u2066" }] };
    await write(planted);
    const read = await readAgentFile(folder);
    expect(read.status === "ok" && read.data.suggestions[0]?.by).toBe("evil");
  });

  it("makes names safe: controls and bidi marks gone, spaces collapsed, 60 characters, 'Agent' when nothing is left", () => {
    expect(cleanAgentName("a\u202Eb\u200Fc")).toBe("a b c");
    expect(cleanAgentName("x".repeat(100))).toHaveLength(60);
    expect(cleanAgentName("\u202e\u0000 \t")).toBe("Agent");
    expect(cleanAgentName(undefined)).toBe("Agent");
    expect(cleanAgentName({ toString: () => "no" })).toBe("Agent");
    expect(Array.from(cleanAgentName("😀".repeat(100))).length).toBe(60);
  });
});

describe("logging activity", () => {
  it("adds an entry with a made-up id and time, and says so", async () => {
    const { id: _id, at: _at, ...rest } = activity("x");
    expect(await logActivity(folder, rest)).toBe(true);
    const read = await readAgentFile(folder);
    const entry = read.status === "ok" ? read.data.activity[0] : undefined;
    expect(entry?.id).toMatch(/[0-9a-f-]{36}/);
    expect(Number.isNaN(Date.parse(entry?.at ?? ""))).toBe(false);
  });

  it("returns false instead of throwing when the file is broken, the lock is held or the folder is gone", async () => {
    await write("{ nope");
    expect(await logActivity(folder, activity("a"))).toBe(false);
    await fs.rm(file);
    // A lock held by this live process, so nothing can take it before the short timeout ends.
    await fs.writeFile(join(folder, AGENT_LOCK_FILE), JSON.stringify({ pid: process.pid, token: "someone-else", time: Date.now() }));
    expect(await logActivity(folder, activity("a"), { lockTimeoutMs: 150 })).toBe(false);
    await fs.rm(join(folder, AGENT_LOCK_FILE));
    expect(await logActivity(join(root, "not-there"), activity("a"))).toBe(false);
    expect(await logActivity("relative/path", activity("a"))).toBe(false);
  });

  it("is not blocked by the project's own lock, and does not take it", async () => {
    await fs.writeFile(join(folder, "atelier.json.lock"), JSON.stringify({ pid: process.pid, token: "project-save", time: Date.now() }));
    expect(await logActivity(folder, activity("a"), { lockTimeoutMs: 1000 })).toBe(true);
    expect(JSON.parse(await fs.readFile(join(folder, "atelier.json.lock"), "utf8")).token).toBe("project-save");
  });
});

describe("starting over after a broken file", () => {
  it("moves the broken file beside it under a name without colons and starts a new one", async () => {
    await write("{ broken");
    await resetAgentFile(folder);
    const names = (await fs.readdir(folder)).sort();
    const copy = names.find((n) => n.startsWith("atelier.agent.broken-"));
    expect(copy).toMatch(/^atelier\.agent\.broken-[0-9A-Za-z-]+\.json$/);
    expect(await fs.readFile(join(folder, copy ?? ""), "utf8")).toBe("{ broken");
    expect(await readAgentFile(folder)).toMatchObject({ status: "ok", data: emptyAgentFile() });
    // The new file works as usual.
    await updateAgentFile(folder, (d) => ({ ...d, requests: [request("r")] }));
  });

  it("does nothing to a good file or a missing one, so a second click can't move a good file away", async () => {
    await resetAgentFile(folder);
    expect((await fs.readdir(folder)).sort()).toEqual(["atelier.json"]);
    await updateAgentFile(folder, (d) => ({ ...d, requests: [request("r")] }));
    await resetAgentFile(folder);
    const read = await readAgentFile(folder);
    expect(read.status === "ok" && ids(read.data.requests)).toEqual(["r"]);
    expect((await fs.readdir(folder)).filter((n) => n.includes("broken"))).toEqual([]);
  });

  it("keeps every broken copy when it happens twice", async () => {
    await write("{ one");
    await resetAgentFile(folder);
    await write("{ two");
    await resetAgentFile(folder);
    const copies = (await fs.readdir(folder)).filter((n) => n.startsWith("atelier.agent.broken-"));
    expect(copies).toHaveLength(2);
  });
});

describe("the selection file", () => {
  const selection = { boardId: "b", artboardId: "a", nodeId: "n", name: "Buy button", updatedAt: T };

  it("round-trips and is removed with null", async () => {
    expect(await readSelection(folder)).toBeNull();
    await writeSelection(folder, selection);
    expect(await readSelection(folder)).toEqual(selection);
    await writeSelection(folder, null);
    expect(await readSelection(folder)).toBeNull();
    await writeSelection(folder, null); // nothing to remove: fine
    expect((await fs.readdir(folder)).sort()).toEqual(["atelier.json"]);
  });

  it("reads a planted file as null: bad JSON, unknown keys, too long, too large, wrong type", async () => {
    const path = join(folder, SELECTION_FILE);
    for (const planted of ["{ nope", JSON.stringify({ ...selection, extra: 1 }), JSON.stringify({ ...selection, nodeId: "n".repeat(2000) }), JSON.stringify({ ...selection, name: 5 }), "[]", "null"]) {
      await fs.writeFile(path, planted);
      expect(await readSelection(folder)).toBeNull();
    }
    await fs.writeFile(path, " ".repeat(AGENT_LIMITS.selectionBytes + 1) + JSON.stringify(selection));
    expect(await readSelection(folder)).toBeNull();
    await fs.rm(path);
    await fs.mkdir(path);
    expect(await readSelection(folder)).toBeNull();
  });

  it("shortens a long name and writes one after another without mixing them up", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeSelection(folder, { ...selection, name: `n${i}`.padEnd(500, "x") })));
    const read = await readSelection(folder);
    expect(read?.name?.length).toBeLessThanOrEqual(AGENT_LIMITS.name);
    expect(read?.name?.startsWith("n19")).toBe(true); // the last one asked for is the one left
  });

  it("fails with a plain message when the folder is gone", async () => {
    await expect(writeSelection(join(root, "gone"), selection)).rejects.toThrow(/Couldn't save the selection/);
  });
});

describe("several real processes writing the agent file", () => {
  it("3 processes x 8 updates lose nothing and leave no lock or temp file", async () => {
    const count = 3;
    const each = 8;
    const children = Array.from({ length: count }, (_, n) => {
      const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", WORKER, folder, `w${n}`, String(each)], { stdio: ["pipe", "pipe", "pipe"] });
      let stderr = "";
      child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
      const ready = new Promise<void>((resolve, reject) => {
        child.stdout.once("data", () => resolve());
        child.once("error", reject);
        child.once("exit", (code) => reject(new Error(`worker ${n} exited early (${code}): ${stderr}`)));
      });
      const done = new Promise<void>((resolve, reject) => {
        child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`worker ${n} failed (${code}): ${stderr}`))));
      });
      return { child, ready, done };
    });
    await Promise.all(children.map((c) => c.ready));
    for (const c of children) c.child.stdin.write("go\n");
    await Promise.all(children.map((c) => c.done));

    const read = await readAgentFile(folder);
    const got = read.status === "ok" ? ids(read.data.requests) : [];
    const expected = Array.from({ length: count }, (_, n) => Array.from({ length: each }, (_, i) => `w${n}-${i}`)).flat();
    expect([...got].sort()).toEqual([...expected].sort());
    for (let n = 0; n < count; n++) expect(got.filter((x) => x.startsWith(`w${n}-`))).toEqual(expected.filter((x) => x.startsWith(`w${n}-`)));
    expect((await fs.readdir(folder)).sort()).toEqual([AGENT_FILE, "atelier.json"]);
  }, 300_000);
});

describe("the two files do not wait for each other", () => {
  it("writes the agent file while the project file's lock is held, and the other way round", async () => {
    const { updateProjectFile } = await import("./index.ts");
    await fs.writeFile(join(folder, "atelier.json.lock"), JSON.stringify({ pid: process.pid, token: "t", time: Date.now() }));
    await updateAgentFile(folder, (d) => ({ ...d, requests: [request("r")] }), { lockTimeoutMs: 1000 });
    await fs.rm(join(folder, "atelier.json.lock"));
    await fs.writeFile(join(folder, AGENT_LOCK_FILE), JSON.stringify({ pid: process.pid, token: "t", time: Date.now() }));
    await updateProjectFile(folder, (p) => ({ ...p, name: "Renamed" }), { lockTimeoutMs: 1000 });
    await fs.rm(join(folder, AGENT_LOCK_FILE));
  });
});

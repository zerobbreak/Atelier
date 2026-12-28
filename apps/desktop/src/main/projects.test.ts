import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseProjectJson } from "@atelier/schema";
import type { OpenedProject } from "../shared/ipc.ts";
import { createProject, listRecent, openProject, UserFacingError } from "./projects.ts";

let root: string;
let parentDir: string;
let userData: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "atelier-projects-")));
  parentDir = join(root, "parent");
  userData = join(root, "userData");
  await fs.mkdir(parentDir);
  await fs.mkdir(userData);
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

async function rejection(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected rejection");
}

describe("createProject", () => {
  it("writes an atelier.json that parseProjectJson accepts and returns the project", async () => {
    const { project, path } = await createProject({ name: "Northwind Checkout", parentDir }, userData);
    const folder = join(parentDir, "northwind-checkout");
    expect(path).toBe(await fs.realpath(folder)); // the new folder, not parentDir
    const text = await fs.readFile(join(folder, "atelier.json"), "utf8");
    expect(text.endsWith("\n")).toBe(true);
    const parsed = parseProjectJson(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.project).toEqual(project);
    expect(project.name).toBe("Northwind Checkout");
    expect(project.boards).toEqual([]);
    // no tmp file left behind
    expect(await fs.readdir(folder)).toEqual(["atelier.json"]);
  });

  it("uses the Windows-safe folder names from the schema", async () => {
    await createProject({ name: "con", parentDir }, userData);
    await createProject({ name: "デザイン", parentDir }, userData);
    const names = await fs.readdir(parentDir);
    expect(names).toContain("con-project");
    expect(names.some((n) => /^project-[0-9a-f]{8}$/.test(n))).toBe(true);
  });

  it("refuses an existing folder and does not touch what is inside", async () => {
    const folder = join(parentDir, "northwind-checkout");
    await fs.mkdir(folder);
    await fs.writeFile(join(folder, "sentinel.txt"), "keep me");
    const err = await rejection(createProject({ name: "Northwind Checkout", parentDir }, userData));
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err.name).toBe("UserFacingError");
    expect(err.message).toBe('A folder named "northwind-checkout" already exists here');
    expect(await fs.readFile(join(folder, "sentinel.txt"), "utf8")).toBe("keep me");
    expect(await fs.readdir(folder)).toEqual(["sentinel.txt"]);
  });

  it("refuses a parent folder that does not exist or is a file", async () => {
    const missing = await rejection(createProject({ name: "A", parentDir: join(root, "nope") }, userData));
    expect(missing).toBeInstanceOf(UserFacingError);
    expect(missing.message).toBe("That folder doesn't exist");
    const file = join(root, "afile");
    await fs.writeFile(file, "x");
    const notDir = await rejection(createProject({ name: "A", parentDir: file }, userData));
    expect(notDir.message).toBe("That folder doesn't exist");
  });

  it("defends in depth against bad names and paths", async () => {
    expect((await rejection(createProject({ name: "   ", parentDir }, userData))).message).toMatch(/name/);
    expect(await rejection(createProject({ name: "A", parentDir: "relative/dir" }, userData))).toBeInstanceOf(
      UserFacingError,
    );
    expect(await rejection(createProject({ name: "A", parentDir: `${parentDir}/../parent` }, userData))).toBeInstanceOf(
      UserFacingError,
    );
    expect(await fs.readdir(parentDir)).toEqual([]);
  });

  it("lets exactly one of two concurrent same-name creates win", async () => {
    const results = await Promise.allSettled([
      createProject({ name: "Race", parentDir }, userData),
      createProject({ name: "Race", parentDir }, userData),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason).toBeInstanceOf(UserFacingError);
    expect((bad[0]!.reason as Error).message).toBe('A folder named "race" already exists here');
    const winner = (ok[0] as PromiseFulfilledResult<OpenedProject>).value.project;
    const onDisk = parseProjectJson(await fs.readFile(join(parentDir, "race", "atelier.json"), "utf8"));
    expect(onDisk.ok && onDisk.project.id).toBe(winner.id);
  });

  it("removes the folder it made (and its tmp file) if writing fails", async () => {
    const spy = vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "EACCES" }));
    try {
      const err = await rejection(createProject({ name: "Will Fail", parentDir }, userData));
      expect(err).toBeInstanceOf(UserFacingError);
      expect(err.message).toBe("Couldn't save the project (permission denied)");
    } finally {
      spy.mockRestore();
    }
    expect(await fs.readdir(parentDir)).toEqual([]);
    expect(await listRecent(userData)).toEqual([]);
  });

  it("never leaks raw error codes or paths", async () => {
    const spy = vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error(`weird at ${parentDir}`), { code: "EWEIRD" }));
    try {
      const err = await rejection(createProject({ name: "Leak", parentDir }, userData));
      expect(err.message).toBe("Couldn't save the project (unexpected error)");
    } finally {
      spy.mockRestore();
    }
  });

  it.runIf(process.platform === "win32")("refuses a parent folder ending in a space or dot (Windows)", async () => {
    for (const bad of [`${parentDir} `, `${parentDir}.`, `${parentDir} ${"\\"}sub`]) {
      const err = await rejection(createProject({ name: "A", parentDir: bad }, userData));
      expect(err.message).toBe("Folder names can't end with a space or dot");
    }
    expect(await fs.readdir(parentDir)).toEqual([]);
  });

  it("adds the project to the recent list", async () => {
    await createProject({ name: "Listed", parentDir }, userData);
    const recent = await listRecent(userData);
    expect(recent).toHaveLength(1);
    expect(recent[0]!.name).toBe("Listed");
    expect(recent[0]!.path).toBe(join(parentDir, "listed"));
  });
});

describe("openProject", () => {
  it("opens a valid project and records it as recent", async () => {
    const created = await createProject({ name: "Open Me", parentDir }, userData);
    await fs.rm(join(userData, "recent-projects.json"));
    const opened = await openProject(join(parentDir, "open-me"), userData);
    expect(opened.project).toEqual(created.project);
    expect(opened.path).toBe(created.path);
    expect((await listRecent(userData)).map((r) => r.name)).toEqual(["Open Me"]);
  });

  it("returns the canonical path main stores in the recent list, not the path it was given", async () => {
    await createProject({ name: "Canon Path", parentDir }, userData);
    const folder = join(parentDir, "canon-path");
    const opened = await openProject(`${folder}${sep}.`, userData);
    expect(opened.path).toBe(await fs.realpath(folder));
    expect((await listRecent(userData))[0]!.path).toBe(opened.path);
    // and main accepts it straight back
    expect((await openProject(opened.path, userData)).path).toBe(opened.path);
  });

  it("returns the drive-letter path, as stored, when realpath resolves to a UNC path", async () => {
    await createProject({ name: "Unc Path", parentDir }, userData);
    const folder = join(parentDir, "unc-path");
    const spy = vi.spyOn(fs, "realpath").mockResolvedValue("\\\\server\\share\\unc-path" as never);
    try {
      const opened = await openProject(folder, userData);
      expect(opened.path).toBe(resolve(folder));
      expect((await listRecent(userData))[0]!.path).toBe(opened.path);
    } finally {
      spy.mockRestore();
    }
  });

  it("explains a folder with no atelier.json", async () => {
    const empty = join(parentDir, "empty");
    await fs.mkdir(empty);
    const err = await rejection(openProject(empty, userData));
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err.message).toBe("This folder isn't an Atelier project (no atelier.json)");
  });

  it("explains a folder that does not exist", async () => {
    const err = await rejection(openProject(join(parentDir, "ghost"), userData));
    expect(err.message).toBe("That folder doesn't exist");
  });

  it("gives a clear message for corrupt JSON and for schema violations", async () => {
    const dir = join(parentDir, "corrupt");
    await fs.mkdir(dir);
    await fs.writeFile(join(dir, "atelier.json"), "{ not json");
    const err = await rejection(openProject(dir, userData));
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err.message).toMatch(/atelier\.json is not valid JSON/);

    await fs.writeFile(join(dir, "atelier.json"), JSON.stringify({ schemaVersion: 2 }));
    const err2 = await rejection(openProject(dir, userData));
    expect(err2.message).toMatch(/atelier\.json is invalid/);
    expect(await listRecent(userData)).toEqual([]);
  });

  it("refuses an 11 MB atelier.json", async () => {
    const dir = join(parentDir, "huge");
    await fs.mkdir(dir);
    await fs.writeFile(join(dir, "atelier.json"), Buffer.alloc(11 * 1024 * 1024, 0x20));
    const err = await rejection(openProject(dir, userData));
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err.message).toMatch(/too large/);
  });

  it("refuses an atelier.json that is a folder", async () => {
    const dir = join(parentDir, "weird");
    await fs.mkdir(join(dir, "atelier.json"), { recursive: true });
    const err = await rejection(openProject(dir, userData));
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err.message).toBe("atelier.json isn't a regular file");
    expect(err.message).not.toContain(dir);
  });

  it("caps the JSON parse message at 200 characters", async () => {
    const dir = join(parentDir, "longerr");
    await fs.mkdir(dir);
    await fs.writeFile(join(dir, "atelier.json"), JSON.stringify({ schemaVersion: 1, extra1: 1, ...Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}_${"x".repeat(30)}`, 1])) }));
    const err = await rejection(openProject(dir, userData));
    expect(err.message.length).toBeLessThanOrEqual(200);
  });

  it("rejects relative paths and .. segments", async () => {
    expect(await rejection(openProject("relative", userData))).toBeInstanceOf(UserFacingError);
    expect(await rejection(openProject(`${parentDir}/../parent`, userData))).toBeInstanceOf(UserFacingError);
  });
});

describe("recent projects", () => {
  async function makeProjects(n: number): Promise<string[]> {
    const paths: string[] = [];
    for (let i = 0; i < n; i++) {
      await createProject({ name: `P${i}`, parentDir }, userData);
      paths.push(join(parentDir, `p${i}`));
    }
    return paths;
  }

  it("caps at 10, newest first", async () => {
    await makeProjects(12);
    const recent = await listRecent(userData);
    expect(recent).toHaveLength(10);
    expect(recent[0]!.name).toBe("P11");
    expect(recent[9]!.name).toBe("P2");
  });

  it("dedupes by path and moves a reopened project to the top", async () => {
    const paths = await makeProjects(3);
    await openProject(paths[0]!, userData);
    await openProject(paths[0]!, userData);
    const recent = await listRecent(userData);
    expect(recent.map((r) => r.name)).toEqual(["P0", "P2", "P1"]);
  });

  it.runIf(process.platform === "win32")("dedupes paths that differ only by case on Windows", async () => {
    const [p] = await makeProjects(1);
    await openProject(p!.toUpperCase().replace(/^([A-Z]):/, (_m, d: string) => d.toLowerCase() + ":"), userData);
    expect(await listRecent(userData)).toHaveLength(1);
  });

  it("returns [] for a corrupt recent file", async () => {
    await fs.writeFile(join(userData, "recent-projects.json"), "{{{ nope");
    expect(await listRecent(userData)).toEqual([]);
    // and the next add recovers it
    await createProject({ name: "After", parentDir }, userData);
    expect((await listRecent(userData)).map((r) => r.name)).toEqual(["After"]);
  });

  it("returns [] when the recent file holds an object instead of an array", async () => {
    await fs.writeFile(join(userData, "recent-projects.json"), JSON.stringify({ name: "x", path: "/x", openedAt: "now" }));
    expect(await listRecent(userData)).toEqual([]);
  });

  it("returns [] when entries have the wrong shape, and when the file is missing", async () => {
    await fs.writeFile(join(userData, "recent-projects.json"), JSON.stringify([{ name: 1 }]));
    expect(await listRecent(userData)).toEqual([]);
    expect(await listRecent(join(root, "does-not-exist"))).toEqual([]);
  });

  it("keeps the good entries when some are bad, and tolerates extra keys", async () => {
    const good = (n: number) => ({ name: `G${n}`, path: join(parentDir, `g${n}`), openedAt: "2026-01-01T00:00:00.000Z" });
    await fs.writeFile(
      join(userData, "recent-projects.json"),
      JSON.stringify([good(1), { name: 5 }, good(2), null, "x", { ...good(3), futureField: true }]),
    );
    const list = await listRecent(userData);
    expect(list.map((r) => r.name)).toEqual(["G1", "G2", "G3"]);
    expect(list[2]).toEqual(good(3)); // unknown key dropped
    // a later add keeps them
    await createProject({ name: "New", parentDir }, userData);
    expect((await listRecent(userData)).map((r) => r.name)).toEqual(["New", "G1", "G2", "G3"]);
  });

  it("stores the canonical path even when opened with different casing (Windows)", async () => {
    if (process.platform !== "win32") return;
    await createProject({ name: "Canon", parentDir }, userData);
    const odd = join(parentDir, "canon").toUpperCase();
    await openProject(odd, userData);
    const list = await listRecent(userData);
    expect(list).toHaveLength(1);
    expect(list[0]!.path).toBe(join(parentDir, "canon"));
  });

  it("keeps the drive-letter path when realpath resolves to a UNC path", async () => {
    await createProject({ name: "Mapped", parentDir }, userData);
    const folder = join(parentDir, "mapped");
    const spy = vi.spyOn(fs, "realpath").mockResolvedValue("\\\\server\\share\\mapped" as never);
    try {
      await openProject(folder, userData);
    } finally {
      spy.mockRestore();
    }
    const list = await listRecent(userData);
    expect(list).toHaveLength(1);
    expect(list[0]!.path).toBe(folder);
  });

  it("logs, but does not fail, when the recent list cannot be written", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const blocker = join(root, "blocker");
    await fs.writeFile(blocker, "i am a file"); // userData "dir" is a file, so mkdir/write fails
    try {
      const { project, path } = await createProject({ name: "NoRecent", parentDir }, blocker);
      expect(path).toBe(await fs.realpath(join(parentDir, "norecent")));
      expect(project.name).toBe("NoRecent");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain("recent projects");
    } finally {
      warn.mockRestore();
    }
  });

  it("creates userDataDir if it is missing", async () => {
    const fresh = join(root, "fresh", "deeper");
    await createProject({ name: "Fresh", parentDir }, fresh);
    expect(await listRecent(fresh)).toHaveLength(1);
  });

  it("keeps the file valid when many writes happen in parallel", async () => {
    const names = Array.from({ length: 8 }, (_, i) => `Par${i}`);
    await Promise.all(names.map((name) => createProject({ name, parentDir }, userData)));
    const raw = await fs.readFile(join(userData, "recent-projects.json"), "utf8");
    const parsed = JSON.parse(raw) as Array<{ name: string }>;
    expect(parsed).toHaveLength(8);
    expect(new Set(parsed.map((r) => r.name))).toEqual(new Set(names));
    expect(await fs.readdir(userData)).toEqual(["recent-projects.json"]);
  });
});

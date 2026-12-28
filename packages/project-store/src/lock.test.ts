import { promises as fs, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acquireLock, LOCK_FILE } from "./lock.ts";
import { sleep } from "./fs-helpers.ts";
import { makeProjectFolder } from "./test-helpers.ts";

let root: string;
let folder: string;
let lockPath: string;

beforeEach(async () => {
  ({ root, folder } = await makeProjectFolder());
  lockPath = join(folder, LOCK_FILE);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

describe("release", () => {
  it("removes the lock even if reading it fails for a moment (EBUSY)", async () => {
    const lock = await acquireLock(folder, 1000);
    const real = fs.readFile.bind(fs);
    const spy = vi
      .spyOn(fs, "readFile")
      .mockRejectedValueOnce(Object.assign(new Error("busy"), { code: "EBUSY" }))
      .mockImplementation(real as never);
    await lock.release();
    expect(spy).toHaveBeenCalled();
    expect(await fs.readdir(folder)).toEqual(["atelier.json"]);
  });

  it("removes the lock when a mistaken takeover moves it away and puts it back during the release", async () => {
    const lock = await acquireLock(folder, 1000);
    const aside = `${lockPath}.aside`;
    await fs.rename(lockPath, aside);
    const releasing = lock.release();
    await sleep(100);
    await fs.rename(aside, lockPath);
    await releasing;
    expect(await fs.readdir(folder)).toEqual(["atelier.json"]);
  });

  it("leaves a lock that belongs to someone else", async () => {
    const lock = await acquireLock(folder, 1000);
    const theirs = JSON.stringify({ pid: process.pid, token: "theirs", time: Date.now() });
    writeFileSync(lockPath, theirs);
    await lock.release();
    expect(readFileSync(lockPath, "utf8")).toBe(theirs);
  });

  it("gives up quietly if the lock never comes back", async () => {
    const lock = await acquireLock(folder, 1000);
    await fs.rm(lockPath);
    await expect(lock.release()).resolves.toBeUndefined();
  });
});

describe("acquireLock", () => {
  it("stamps the lock with the time it was taken, not the time the wait began", async () => {
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: "busy", time: Date.now() }));
    const waiting = acquireLock(folder, 10_000);
    await sleep(400);
    const freedAt = Date.now();
    await fs.rm(lockPath);
    const lock = await waiting;
    const written = JSON.parse(readFileSync(lockPath, "utf8")) as { time: number; pid: number };
    expect(written.time).toBeGreaterThanOrEqual(freedAt);
    expect(written.pid).toBe(process.pid);
    expect(await lock.stillMine()).toBe(true);
    await lock.release();
    expect(await fs.readdir(folder)).toEqual(["atelier.json"]);
  });
});

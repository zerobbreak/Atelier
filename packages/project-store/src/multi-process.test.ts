import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LOCK_FILE } from "./lock.ts";
import { readProjectSnapshot } from "./store.ts";
import { deadPid, makeProjectFolder } from "./test-helpers.ts";

const WORKER = join(import.meta.dirname, "test-worker.ts");
const PROCESSES = 3;
const UPDATES_EACH = 25;

let root: string;
let folder: string;

beforeEach(async () => {
  ({ root, folder } = await makeProjectFolder());
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** Starts `count` real Node processes, releases them together, and resolves when all have exited. */
async function runWorkers(count: number, updatesEach: number): Promise<void> {
  const children = Array.from({ length: count }, (_, n) => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", WORKER, folder, `w${n}`, String(updatesEach)], {
      stdio: ["pipe", "pipe", "pipe"],
    });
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
  // Every process is loaded and waiting; now they all start at once so the lock is really contended.
  await Promise.all(children.map((c) => c.ready));
  for (const c of children) c.child.stdin.write("go\n");
  await Promise.all(children.map((c) => c.done));
}

async function expectNothingLostAndNothingLeft(count: number, updatesEach: number): Promise<void> {
  const { project } = await readProjectSnapshot(folder);
  const names = project.skills.map((s) => s.name);
  const expected = Array.from({ length: count }, (_, n) => Array.from({ length: updatesEach }, (_, i) => `w${n}-${i}`)).flat();
  expect([...names].sort()).toEqual([...expected].sort()); // every update present exactly once
  for (let n = 0; n < count; n++) {
    // one worker's own updates stay in the order it made them
    expect(names.filter((x) => x.startsWith(`w${n}-`))).toEqual(expected.filter((x) => x.startsWith(`w${n}-`)));
  }
  // no lock, temp or takeover file left behind
  expect(await fs.readdir(folder)).toEqual(["atelier.json"]);
}

describe("several real processes saving the same project", () => {
  it(`${PROCESSES} processes x ${UPDATES_EACH} updates lose nothing and leave no lock or temp file`, async () => {
    await runWorkers(PROCESSES, UPDATES_EACH);
    await expectNothingLostAndNothingLeft(PROCESSES, UPDATES_EACH);
  }, 300_000);

  it("processes that all start against a dead process's lock take it over exactly once and lose nothing", async () => {
    const stale = JSON.stringify({ pid: await deadPid(), token: "left-by-a-crash", time: Date.now() });
    await fs.writeFile(join(folder, LOCK_FILE), stale);
    await runWorkers(PROCESSES, 5);
    await expectNothingLostAndNothingLeft(PROCESSES, 5);
  }, 300_000);
});

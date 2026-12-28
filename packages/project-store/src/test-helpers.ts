import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEmptyProject, type Project } from "@atelier/schema";

export const PROJECT_ID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";

export function sampleProject(): Project {
  return createEmptyProject({ id: PROJECT_ID, name: "Store Test", now: "2026-01-01T00:00:00.000Z" });
}

/** A real temp folder with a valid atelier.json in it. */
export async function makeProjectFolder(): Promise<{ root: string; folder: string; file: string }> {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "atelier-store-")));
  const folder = join(root, "project");
  await fs.mkdir(folder);
  const file = join(folder, "atelier.json");
  await fs.writeFile(file, JSON.stringify(sampleProject(), null, 2) + "\n");
  return { root, folder, file };
}

/** The pid of a process that has just ended, so nothing is running under it. */
export async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  const pid = child.pid;
  await new Promise((done) => child.once("exit", done));
  if (pid === undefined) throw new Error("no pid");
  return pid;
}

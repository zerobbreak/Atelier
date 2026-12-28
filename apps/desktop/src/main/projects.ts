import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { createEmptyProject, ProjectName, projectFolderName, type Project } from "@atelier/schema";
import {
  assertSafeAbsolutePath,
  canonicalPath,
  errCode,
  fsReason,
  pathKey,
  PROJECT_FILE,
  readProjectSnapshot,
  updateProjectFile,
  UserFacingError,
  writeFileAtomic,
} from "@atelier/project-store";
import type { CreateProjectInput, OpenedProject, RecentProject } from "../shared/ipc.ts";

// The loader, the lock, the revision and the atomic write live in @atelier/project-store, which the MCP server shares.
export { UserFacingError };

const RECENT_FILE = "recent-projects.json";
const MAX_RECENT = 10;

// Not strict on purpose: unknown keys from a newer version are dropped, not fatal.
const recentEntrySchema = z.object({ name: z.string(), path: z.string(), openedAt: z.string() });

// ---- recent projects ----

async function readRecent(userDataDir: string): Promise<RecentProject[]> {
  try {
    const raw: unknown = JSON.parse(await fs.readFile(join(userDataDir, RECENT_FILE), "utf8"));
    if (!Array.isArray(raw)) return [];
    const good: RecentProject[] = [];
    for (const item of raw) {
      const r = recentEntrySchema.safeParse(item);
      if (r.success) good.push(r.data); // zod strips unknown keys
    }
    return good.slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

// Serialises every recent-list read-modify-write in this process so concurrent adds can't lose entries or corrupt the file.
let recentQueue: Promise<unknown> = Promise.resolve();

function enqueueRecent<T>(task: () => Promise<T>): Promise<T> {
  const run = recentQueue.then(task, task);
  recentQueue = run.catch(() => undefined);
  return run;
}

/** Awaited by callers, but a failure is logged (main-process console only) and never fails creating or opening. */
async function addRecent(userDataDir: string, entry: { name: string; path: string }): Promise<void> {
  try {
    await enqueueRecent(async () => {
      const path = resolve(entry.path);
      const key = pathKey(path);
      const rest = (await readRecent(userDataDir)).filter((r) => pathKey(r.path) !== key);
      const next: RecentProject[] = [{ name: entry.name, path, openedAt: new Date().toISOString() }, ...rest].slice(
        0,
        MAX_RECENT,
      );
      await fs.mkdir(userDataDir, { recursive: true });
      await writeFileAtomic(join(userDataDir, RECENT_FILE), JSON.stringify(next, null, 2) + "\n");
    });
  } catch (e) {
    console.warn(`[projects] couldn't update the recent projects list in ${userDataDir}: ${errCode(e) ?? "unknown error"}`);
  }
}

export async function listRecent(userDataDir: string): Promise<RecentProject[]> {
  // Wait for any in-flight write so a list right after create/open sees it.
  await recentQueue;
  return readRecent(userDataDir);
}

// ---- create ----

export async function createProject(input: CreateProjectInput, userDataDir: string): Promise<OpenedProject> {
  const nameResult = ProjectName.safeParse(input?.name);
  if (!nameResult.success) throw new UserFacingError("Give the project a name (1 to 80 characters)");
  const parentDir = assertSafeAbsolutePath(input.parentDir, "The folder");

  try {
    const st = await fs.stat(parentDir);
    if (!st.isDirectory()) throw new UserFacingError("That folder doesn't exist");
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") throw new UserFacingError("That folder doesn't exist");
    throw new UserFacingError(`Couldn't use that folder (${fsReason(e)})`);
  }

  const id = randomUUID();
  const project = createEmptyProject({ id, name: nameResult.data, now: new Date().toISOString() });
  const folderName = projectFolderName(project.name, id);
  const folder = join(parentDir, folderName);

  try {
    await fs.mkdir(folder); // not recursive: EEXIST is the "never overwrite" guarantee and makes concurrent creates race-safe
  } catch (e) {
    if (errCode(e) === "EEXIST") throw new UserFacingError(`A folder named "${folderName}" already exists here`);
    throw new UserFacingError(`Couldn't create the project folder (${fsReason(e)})`);
  }

  try {
    await writeFileAtomic(join(folder, PROJECT_FILE), JSON.stringify(project, null, 2) + "\n");
  } catch (e) {
    // writeFileAtomic already removed its tmp file; rmdir (non-recursive) only succeeds if the folder is empty.
    await fs.rmdir(folder).catch(() => undefined);
    throw new UserFacingError(`Couldn't save the project (${fsReason(e)})`);
  }

  const path = await canonicalPath(folder);
  await addRecent(userDataDir, { name: project.name, path });
  return { project, path };
}

// ---- open ----

/** Reads and validates `<folder>/atelier.json`. Read-only: it never touches the recent list. */
export async function readProject(folderPath: string): Promise<Project> {
  return (await readProjectSnapshot(folderPath)).project;
}

export async function openProject(folderPath: string, userDataDir: string): Promise<OpenedProject> {
  const { project, folder } = await readProjectSnapshot(folderPath);
  const path = await canonicalPath(folder);
  await addRecent(userDataDir, { name: project.name, path });
  return { project, path };
}

/**
 * Read atelier.json, apply `change`, validate the result and write it back atomically, bumping `updatedAt`.
 * `change` may throw a UserFacingError to refuse (nothing is written). Returns the saved project.
 */
export async function updateProject(folderPath: string, change: (project: Project) => Project): Promise<Project> {
  return (await updateProjectFile(folderPath, change)).project;
}

/** Replace the person-edited part of the brain. The component map is kept as it is (design-to-code fills it). */
export function saveBrain(
  folderPath: string,
  brain: Omit<Project["brain"], "componentMap">,
): Promise<Project> {
  return updateProject(folderPath, (project) => ({
    ...project,
    brain: { ...brain, componentMap: project.brain.componentMap },
  }));
}

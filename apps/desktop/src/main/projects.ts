import { randomBytes, randomUUID } from "node:crypto";
import { constants as fsConstants, promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import {
  createEmptyProject,
  parseProjectJson,
  Project as ProjectSchema,
  ProjectName,
  projectFolderName,
  type Project,
} from "@atelier/schema";
import type { CreateProjectInput, OpenedProject, RecentProject } from "../shared/ipc.ts";

/**
 * An error whose message is safe and meant to be shown to the person as-is.
 * Because `name` is set, Electron's ipcMain.handle rejection reaches the renderer as
 *   Error invoking remote method '<channel>': UserFacingError: <message>
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

const PROJECT_FILE = "atelier.json";
const RECENT_FILE = "recent-projects.json";
const MAX_RECENT = 10;
const MAX_PROJECT_FILE_BYTES = 10 * 1024 * 1024;

// Not strict on purpose: unknown keys from a newer version are dropped, not fatal.
const recentEntrySchema = z.object({ name: z.string(), path: z.string(), openedAt: z.string() });
const MAX_PARSE_ERROR_CHARS = 200;

function errCode(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : undefined;
}

/** Plain words for an fs failure. Never includes e.message or a raw path; unknown codes are "unexpected error". */
function fsReason(e: unknown): string {
  switch (errCode(e)) {
    case "ENOENT":
      return "it doesn't exist";
    case "ENAMETOOLONG":
      return "the path is too long";
    case "EBUSY":
      return "it's in use by another program";
    case "ENOTDIR":
      return "part of the path isn't a folder";
    case "EISDIR":
      return "that's a folder, not a file";
    case "EACCES":
    case "EPERM":
      return "permission denied";
    case "ENOSPC":
      return "the disk is full";
    default:
      return "unexpected error";
  }
}

function assertSafeAbsolutePath(p: string, what: string): string {
  if (typeof p !== "string" || p.length === 0 || p.includes("\u0000") || !isAbsolute(p)) {
    throw new UserFacingError(`${what} must be a full path`);
  }
  const segments = p.split(/[\\/]/);
  if (segments.includes("..")) throw new UserFacingError(`${what} must not contain ".."`);
  // Windows silently strips a trailing space or dot, so "C:\\x " would really be "C:\\x". Refuse instead of guessing.
  if (process.platform === "win32" && segments.some((seg) => seg !== "." && /[ .]$/.test(seg))) {
    throw new UserFacingError("Folder names can't end with a space or dot");
  }
  return resolve(p);
}

/** Canonical form (real casing, no symlinks/short names) so the same folder always has one recent-list path. */
async function canonicalPath(folder: string): Promise<string> {
  const resolved = resolve(folder);
  try {
    const real = await fs.realpath(resolved);
    // A mapped drive (Z:\) can resolve to \\server\share\...; UNC paths are refused on open, so keep the drive-letter path.
    return /^[\\/]{2}/.test(real) ? resolved : real;
  } catch {
    return resolved;
  }
}

/** Write `text` to a unique `<target>.<pid>.<random>.tmp` then rename over `target`, so readers never see a half-written file. */
async function writeFileAtomic(target: string, text: string): Promise<void> {
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, text, { encoding: "utf8", flag: "w" });
    await fs.rename(tmp, target);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

// ---- recent projects ----

const pathKey = (p: string): string => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));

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
  return (await loadProject(folderPath)).project;
}

export async function openProject(folderPath: string, userDataDir: string): Promise<OpenedProject> {
  const { project, folder } = await loadProject(folderPath);
  const path = await canonicalPath(folder);
  await addRecent(userDataDir, { name: project.name, path });
  return { project, path };
}

async function loadProject(folderPath: string): Promise<{ project: Project; folder: string }> {
  const folder = assertSafeAbsolutePath(folderPath, "The project folder");

  try {
    const st = await fs.stat(folder);
    if (!st.isDirectory()) throw new UserFacingError("That isn't a folder");
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") throw new UserFacingError("That folder doesn't exist");
    throw new UserFacingError(`Couldn't open that folder (${fsReason(e)})`);
  }

  const file = join(folder, PROJECT_FILE);
  const notProject = new UserFacingError("This folder isn't an Atelier project (no atelier.json)");
  const tooLarge = new UserFacingError("atelier.json is too large to open (over 10 MB)");
  let text: string;
  let fh: FileHandle | undefined;
  try {
    // O_NONBLOCK so opening a FIFO can't hang (it is undefined, i.e. 0, on Windows).
    fh = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0));
    const st = await fh.stat(); // stat the open handle, not the path, so a swap after this point can't matter
    if (!st.isFile()) throw new UserFacingError("atelier.json isn't a regular file");
    if (st.size > MAX_PROJECT_FILE_BYTES) throw tooLarge;
    // Never read more than the limit + 1 bytes, even if the file grows after the stat.
    const buf = Buffer.alloc(Math.min(st.size + 1, MAX_PROJECT_FILE_BYTES + 1));
    let total = 0;
    while (total < buf.length) {
      const { bytesRead } = await fh.read(buf, total, buf.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total > MAX_PROJECT_FILE_BYTES) throw tooLarge;
    text = buf.toString("utf8", 0, total);
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") throw notProject;
    throw new UserFacingError(`Couldn't read atelier.json (${fsReason(e)})`);
  } finally {
    await fh?.close().catch(() => undefined);
  }

  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // tolerate a BOM added by an editor
  const result = parseProjectJson(text);
  if (!result.ok) {
    // Includes Node's JSON fragment from the person's own file; keep it but cap the length.
    const msg = result.error.length > MAX_PARSE_ERROR_CHARS ? `${result.error.slice(0, MAX_PARSE_ERROR_CHARS - 1)}…` : result.error;
    throw new UserFacingError(msg);
  }

  return { project: result.project, folder };
}

// ---- update ----

// One queue per project folder, so two saves to the same atelier.json never interleave their read-modify-write.
const updateQueues = new Map<string, Promise<unknown>>();

/**
 * Read atelier.json, apply `change`, validate the result and write it back atomically, bumping `updatedAt`.
 * `change` may throw a UserFacingError to refuse (nothing is written). Returns the saved project.
 */
export async function updateProject(folderPath: string, change: (project: Project) => Project): Promise<Project> {
  const folder = assertSafeAbsolutePath(folderPath, "The project folder");
  const key = pathKey(folder);
  const task = async (): Promise<Project> => {
    const { project } = await loadProject(folder);
    const changed = change(structuredClone(project));
    const parsed = ProjectSchema.safeParse({ ...changed, id: project.id, updatedAt: new Date().toISOString() });
    if (!parsed.success) throw new UserFacingError("Couldn't save the project (the change isn't valid)");
    try {
      await writeFileAtomic(join(folder, PROJECT_FILE), JSON.stringify(parsed.data, null, 2) + "\n");
    } catch (e) {
      throw new UserFacingError(`Couldn't save the project (${fsReason(e)})`);
    }
    return parsed.data;
  };
  const previous = updateQueues.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const settled = run.catch(() => undefined);
  updateQueues.set(key, settled);
  void settled.then(() => {
    if (updateQueues.get(key) === settled) updateQueues.delete(key);
  });
  return run;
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

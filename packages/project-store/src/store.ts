import { promises as fs } from "node:fs";
import { join } from "node:path";
import { MAX_NODE_DEPTH, parseProjectJson, Project as ProjectSchema, type Project } from "@atelier/schema";
import { UserFacingError } from "./errors.ts";
import { assertSafeAbsolutePath, errCode, fsReason, pathKey } from "./fs-helpers.ts";
import { LOCK_FILE } from "./lock.ts";
import { saveLocked } from "./locked-save.ts";
import { enqueue } from "./queue.ts";
import { readBoundedBytes } from "./read-bytes.ts";
import { revisionOf } from "./revision.ts";

export const PROJECT_FILE = "atelier.json";
export const MAX_PROJECT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PARSE_ERROR_CHARS = 200;
const DEFAULT_LOCK_TIMEOUT_MS = 5000;

export type ProjectSnapshot = { project: Project; folder: string; revision: string };

async function assertFolder(folder: string): Promise<void> {
  try {
    const st = await fs.stat(folder);
    if (!st.isDirectory()) throw new UserFacingError("That isn't a folder");
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") throw new UserFacingError("That folder doesn't exist");
    throw new UserFacingError(`Couldn't open that folder (${fsReason(e)})`);
  }
}

/** The exact bytes of `<folder>/atelier.json`, with every size and file-type check the loader has always made. */
async function readProjectBytes(folder: string): Promise<Buffer> {
  const read = await readBoundedBytes(join(folder, PROJECT_FILE), MAX_PROJECT_FILE_BYTES);
  switch (read.status) {
    case "ok":
      return read.bytes;
    case "missing":
      throw new UserFacingError("This folder isn't an Atelier project (no atelier.json)");
    case "too-large":
      throw new UserFacingError("atelier.json is too large to open (over 10 MB)");
    case "unreadable":
      throw new UserFacingError(`Couldn't read atelier.json (${read.reason})`);
    case "not-file":
    case "link":
      throw new UserFacingError("atelier.json isn't a regular file");
  }
}

async function loadSnapshot(folder: string): Promise<ProjectSnapshot> {
  await assertFolder(folder);
  const bytes = await readProjectBytes(folder);
  let text = bytes.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // tolerate a BOM added by an editor
  const result = parseProjectJson(text);
  if (!result.ok) {
    // Includes Node's JSON fragment from the person's own file; keep it but cap the length.
    const msg = result.error.length > MAX_PARSE_ERROR_CHARS ? `${result.error.slice(0, MAX_PARSE_ERROR_CHARS - 1)}…` : result.error;
    throw new UserFacingError(msg);
  }
  return { project: result.project, folder, revision: revisionOf(bytes) };
}

/** Reads and validates `<folder>/atelier.json`. Never needs the lock: saves replace the file in one step. */
export async function readProjectSnapshot(folderPath: string): Promise<ProjectSnapshot> {
  return loadSnapshot(assertSafeAbsolutePath(folderPath, "The project folder"));
}

/** Applies `change` to a copy and returns the text to write, or throws a UserFacingError saying why not. */
function buildNextText(current: Project, change: (project: Project) => Project): { text: string; project: Project } {
  const changed = change(structuredClone(current)); // may throw to refuse; that error reaches the caller as it is
  const notValid = new UserFacingError("Couldn't save the project (the change isn't valid)");
  try {
    const parsed = ProjectSchema.safeParse({ ...changed, id: current.id, updatedAt: new Date().toISOString() });
    if (!parsed.success) throw notValid;
    const text = JSON.stringify(parsed.data, null, 2) + "\n";
    if (Buffer.byteLength(text, "utf8") > MAX_PROJECT_FILE_BYTES) {
      throw new UserFacingError("Couldn't save the project (it would be over 10 MB)");
    }
    // The same check a reader makes, on the exact text: it catches nesting that is too deep.
    const again = parseProjectJson(text);
    if (!again.ok) {
      throw again.error.includes("too deeply nested")
        ? new UserFacingError(`Couldn't save the project (a board has more than ${MAX_NODE_DEPTH} levels of nodes)`)
        : notValid;
    }
    return { text, project: parsed.data };
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    throw notValid; // e.g. a RangeError from an absurdly deep value
  }
}

/**
 * Read atelier.json, apply `change`, validate the result and write it back atomically, bumping `updatedAt`.
 * `change` may throw a UserFacingError to refuse (nothing is written). It may run more than once, so it must
 * have no side effects. With `expectedRevision`, a file that differs from it is refused with StaleRevisionError.
 */
export async function updateProjectFile(
  folderPath: string,
  change: (project: Project) => Project,
  options: { expectedRevision?: string; lockTimeoutMs?: number } = {},
): Promise<ProjectSnapshot> {
  const folder = assertSafeAbsolutePath(folderPath, "The project folder");
  return enqueue(pathKey(folder), () => saveWithLock(folder, change, options));
}

async function saveWithLock(
  folder: string,
  change: (project: Project) => Project,
  options: { expectedRevision?: string; lockTimeoutMs?: number },
): Promise<ProjectSnapshot> {
  const file = join(folder, PROJECT_FILE);
  // Before the lock, so a missing folder says so instead of failing to create a lock file.
  await assertFolder(folder);
  const saved = await saveLocked<Project, Project>({
    folder,
    file,
    lockFile: LOCK_FILE,
    what: "the project",
    lockTimeoutMs: options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS,
    expectedRevision: options.expectedRevision,
    load: async () => {
      const snap = await loadSnapshot(folder);
      return { revision: snap.revision, state: snap.project };
    },
    peek: async () => revisionOf(await readProjectBytes(folder)),
    build: (project) => {
      const next = buildNextText(project, change);
      return { text: next.text, result: next.project };
    },
  });
  return { project: saved.result, folder, revision: saved.revision! }; // a project is always written, so there is a revision
}

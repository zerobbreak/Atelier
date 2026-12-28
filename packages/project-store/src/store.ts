import { createHash } from "node:crypto";
import { constants as fsConstants, promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { MAX_NODE_DEPTH, parseProjectJson, Project as ProjectSchema, type Project } from "@atelier/schema";
import { writeFileAtomicChecked } from "./atomic-write.ts";
import { StaleRevisionError, UserFacingError } from "./errors.ts";
import { assertSafeAbsolutePath, errCode, fsReason, pathKey, retryTransient } from "./fs-helpers.ts";
import { acquireLock, type ProjectLock } from "./lock.ts";

export const PROJECT_FILE = "atelier.json";
export const MAX_PROJECT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PARSE_ERROR_CHARS = 200;
const DEFAULT_LOCK_TIMEOUT_MS = 5000;
const MAX_RETRIES = 3;
const OPEN_RETRY_MS = 500;

export type ProjectSnapshot = { project: Project; folder: string; revision: string };

/** The first 16 hex characters of SHA-256 over the file's exact bytes (BOM and all). */
const revisionOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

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
  const file = join(folder, PROJECT_FILE);
  const notProject = new UserFacingError("This folder isn't an Atelier project (no atelier.json)");
  const tooLarge = new UserFacingError("atelier.json is too large to open (over 10 MB)");
  let fh: FileHandle | undefined;
  try {
    // O_NONBLOCK so opening a FIFO can't hang (it is undefined, i.e. 0, on Windows).
    // Readers take no lock, so on Windows an open can fail for a moment while a save is renaming over the file.
    fh = await retryTransient(() => fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0)), OPEN_RETRY_MS);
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
    return buf.subarray(0, total);
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") throw notProject;
    throw new UserFacingError(`Couldn't read atelier.json (${fsReason(e)})`);
  } finally {
    await fh?.close().catch(() => undefined);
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

// One queue per project folder, so two saves to the same atelier.json from this process never interleave.
const updateQueues = new Map<string, Promise<unknown>>();

function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = updateQueues.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const settled = run.catch(() => undefined);
  updateQueues.set(key, settled);
  void settled.then(() => {
    if (updateQueues.get(key) === settled) updateQueues.delete(key);
  });
  return run;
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
  const { expectedRevision } = options;
  const file = join(folder, PROJECT_FILE);
  // Before the lock, so a missing folder says so instead of failing to create a lock file.
  await assertFolder(folder);

  let lock: ProjectLock | undefined;
  try {
    for (let retries = 0; ; retries++) {
      lock ??= await acquireLock(folder, options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS);
      const held = lock;
      const before = await loadSnapshot(folder);
      if (expectedRevision !== undefined && expectedRevision !== before.revision) {
        throw new StaleRevisionError(before.revision);
      }
      const next = buildNextText(before.project, change);

      const why: { lockLost: boolean; seenRevision: string | undefined } = { lockLost: false, seenRevision: undefined };
      let wrote: boolean;
      try {
        wrote = await writeFileAtomicChecked(file, next.text, async () => {
          // Bytes first, lock last: the lock check is the one closest to the rename.
          try {
            why.seenRevision = revisionOf(await readProjectBytes(folder));
          } catch {
            why.seenRevision = undefined; // gone or unreadable: the next read reports it plainly
            return false;
          }
          if (why.seenRevision !== before.revision) return false;
          if (!(await held.stillMine())) {
            why.lockLost = true;
            return false;
          }
          return true;
        });
      } catch (e) {
        if (e instanceof UserFacingError) throw e;
        throw new UserFacingError(`Couldn't save the project (${fsReason(e)})`);
      }
      if (wrote) return { project: next.project, folder, revision: revisionOf(Buffer.from(next.text, "utf8")) };

      // Nothing was written: the file changed, or the lock stopped being ours.
      if (expectedRevision !== undefined) {
        throw new StaleRevisionError(why.seenRevision ?? (await loadSnapshot(folder)).revision);
      }
      if (retries >= MAX_RETRIES) {
        throw new UserFacingError("Couldn't save the project (it kept changing while it was being saved). Try again in a moment.");
      }
      if (why.lockLost) {
        await held.release(); // does nothing if the lock now belongs to someone else
        lock = undefined; // take it again from the top
      }
    }
  } finally {
    await lock?.release();
  }
}

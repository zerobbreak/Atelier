import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { UserFacingError } from "./errors.ts";
import { errCode, fsReason, isTransient, retryTransient, sleep } from "./fs-helpers.ts";

export const LOCK_FILE = "atelier.json.lock";

/** A live process that holds a lock this long is assumed to be a reused pid, not a real holder. */
export const LOCK_MAX_AGE_MS = 10 * 60_000;
/** An empty or unreadable lock may just be mid-write, so give its writer time before calling it abandoned. */
export const UNREADABLE_LOCK_MAX_AGE_MS = 30_000;
const TRANSIENT_GIVE_UP_MS = 1000;

type LockInfo = { pid: number; token: string; time: number };

export interface ProjectLock {
  /** True if the lock file on disk still carries this holder's token. */
  stillMine(): Promise<boolean>;
  /** Removes the lock if it is still ours. Never throws. */
  release(): Promise<void>;
}

function parseLock(raw: string): LockInfo | undefined {
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return undefined;
    const { pid, token, time } = v as Record<string, unknown>;
    // pid 0 would make process.kill(0, 0) "succeed" (it signals our own process group), so it must be positive.
    if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
    if (typeof token !== "string" || token.length === 0) return undefined;
    if (typeof time !== "number" || !Number.isFinite(time)) return undefined;
    return { pid, token, time };
  } catch {
    return undefined;
  }
}

function processIsRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errCode(e) !== "ESRCH"; // EPERM means it runs but isn't ours
  }
}

const saveFailed = (e: unknown, what: string): UserFacingError => new UserFacingError(`Couldn't save ${what} (${fsReason(e)})`);

/** Which lock file, and what to call the thing being saved in an error ("the project" unless said otherwise). */
export type LockOptions = { lockFile?: string; what?: string };

/**
 * Takes `<folder>/atelier.json.lock` (or `options.lockFile`) with an exclusive create. Waits up to `timeoutMs` for
 * another holder, and recovers a lock whose owner crashed. Callers must `release()` in a finally block.
 */
export async function acquireLock(folder: string, timeoutMs: number, options: LockOptions = {}): Promise<ProjectLock> {
  const what = options.what ?? "the project";
  const lockPath = join(folder, options.lockFile ?? LOCK_FILE);
  const token = randomBytes(16).toString("hex");
  const deadline = Date.now() + timeoutMs;
  let transientSince: number | undefined;

  for (;;) {
    // Built fresh each time: `time` must say when the lock was taken, not when the wait began.
    const content = JSON.stringify({ pid: process.pid, token, time: Date.now() } satisfies LockInfo);
    const created = await tryCreate(lockPath, content, what);
    if (created === "created") return makeLock(lockPath, token);
    if (created === "transient") {
      // Usually the old lock is still being deleted. If it never clears, it's a real permission problem.
      transientSince ??= Date.now();
      if (Date.now() - transientSince > TRANSIENT_GIVE_UP_MS) throw saveFailed({ code: "EACCES" }, what);
    } else {
      transientSince = undefined;
      if (await recoverIfAbandoned(lockPath)) continue; // removed a dead holder's lock: try to create at once
    }
    if (Date.now() >= deadline) throw new UserFacingError("Another program is saving this project. Try again in a moment.");
    await sleep(20 + Math.random() * 60);
  }
}

async function tryCreate(lockPath: string, content: string, what: string): Promise<"created" | "exists" | "transient"> {
  let fh;
  try {
    fh = await fs.open(lockPath, "wx");
  } catch (e) {
    if (errCode(e) === "EEXIST") return "exists";
    if (isTransient(e)) return "transient";
    throw saveFailed(e, what);
  }
  try {
    await fh.writeFile(content, "utf8");
  } catch (e) {
    await fh.close().catch(() => undefined);
    await fs.rm(lockPath, { force: true }).catch(() => undefined); // we created it, so it is ours to remove
    throw saveFailed(e, what);
  }
  await fh.close().catch(() => undefined);
  return "created";
}

/** Reads the lock. `undefined` = the file isn't there; `null` = it couldn't be read right now (wait and look again). */
async function readLock(path: string): Promise<{ raw: string; mtimeMs: number } | undefined | null> {
  try {
    const [raw, st] = await Promise.all([fs.readFile(path, "utf8"), fs.stat(path)]);
    return { raw, mtimeMs: st.mtimeMs };
  } catch (e) {
    return errCode(e) === "ENOENT" ? undefined : null;
  }
}

function isAbandoned(info: LockInfo | undefined, mtimeMs: number): boolean {
  if (info) return !processIsRunning(info.pid) || Date.now() - info.time > LOCK_MAX_AGE_MS;
  return Date.now() - mtimeMs > UNREADABLE_LOCK_MAX_AGE_MS;
}

/**
 * If the lock on disk is abandoned, removes it and returns true. Two processes may judge it at the same time, so it
 * is moved aside by a rename (only one succeeds), checked, and only then deleted. A lock that turns out not to be
 * the one judged (a fresh lock took its place) is put back without overwriting anything.
 */
async function recoverIfAbandoned(lockPath: string): Promise<boolean> {
  const seen = await readLock(lockPath);
  if (seen === undefined) return true; // gone already
  if (seen === null) return false;
  const judged = parseLock(seen.raw);
  if (!isAbandoned(judged, seen.mtimeMs)) return false;

  const aside = `${lockPath}.stale.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    await fs.rename(lockPath, aside);
  } catch (e) {
    return errCode(e) === "ENOENT"; // someone else moved it first, or it was released
  }

  const moved = await readLock(aside);
  // Same lock if the token matches. A lock with no token (empty or garbage) is judged again on the file we hold:
  // renaming keeps the modified time, so a writer that had only just created it is not old enough.
  const sameLock = moved
    ? judged
      ? parseLock(moved.raw)?.token === judged.token
      : parseLock(moved.raw) === undefined && isAbandoned(undefined, moved.mtimeMs)
    : false;

  if (sameLock) {
    await retryTransient(() => fs.rm(aside, { force: true })).catch(() => undefined);
    return true;
  }
  // Not what we judged (or unreadable): it isn't ours to remove. Put it back with a hard link, which never overwrites.
  try {
    await fs.link(aside, lockPath);
  } catch (e) {
    if (errCode(e) !== "EEXIST" && moved) await fs.writeFile(lockPath, moved.raw, { flag: "wx" }).catch(() => undefined);
  }
  await retryTransient(() => fs.rm(aside, { force: true })).catch(() => undefined);
  return false;
}

function makeLock(lockPath: string, token: string): ProjectLock {
  const isMine = async (): Promise<boolean | null> => {
    const seen = await readLock(lockPath);
    if (seen === null) return null;
    return seen !== undefined && parseLock(seen.raw)?.token === token;
  };

  return {
    async stillMine() {
      const deadline = Date.now() + TRANSIENT_GIVE_UP_MS;
      for (;;) {
        const mine = await isMine();
        if (mine !== null) return mine;
        if (Date.now() >= deadline) return false; // can't tell: don't write
        await sleep(10 + Math.random() * 40);
      }
    },

    async release() {
      try {
        const started = Date.now();
        for (;;) {
          const seen = await readLock(lockPath);
          if (seen) {
            // Ours: remove it. Anyone else's (or unreadable text): not ours to touch.
            if (parseLock(seen.raw)?.token === token) await retryTransient(() => fs.rm(lockPath, { force: true }));
            return;
          }
          // Missing: a mistaken takeover may be putting our lock back right now, so look again briefly.
          // Unreadable for a moment (EBUSY from OneDrive or antivirus): give it a little longer.
          if (Date.now() - started >= (seen === undefined ? 300 : TRANSIENT_GIVE_UP_MS)) return;
          await sleep(50);
        }
      } catch {
        // A save that worked must not turn into an error because cleanup failed. A leftover lock of ours
        // is recovered later: our process ending makes it abandoned.
      }
    },
  };
}

import { writeFileAtomicChecked } from "./atomic-write.ts";
import { StaleRevisionError, UserFacingError } from "./errors.ts";
import { fsReason } from "./fs-helpers.ts";
import { acquireLock, type ProjectLock } from "./lock.ts";
import { revisionOf } from "./revision.ts";

const MAX_RETRIES = 3;

export type LockedSave<S, R> = {
  folder: string;
  /** The file being replaced. */
  file: string;
  lockFile: string;
  /** What an error calls it: "the project", "the agent notes". */
  what: string;
  lockTimeoutMs: number;
  expectedRevision?: string | undefined;
  /** Reads the file as it is now. `revision` is null when there is no file. Throws to refuse (nothing is written). */
  load(): Promise<{ revision: string | null; state: S }>;
  /** The revision of the bytes on disk right now (null = no file). Throws when they can't be read: nothing is written then. */
  peek(): Promise<string | null>;
  /** The text to write, or null to leave the file alone. May throw to refuse. Runs again if the file changes under it. */
  build(state: S): { text: string | null; result: R };
};

/**
 * The one save loop for every file that lives next to atelier.json and is changed by more than one program:
 * take the lock, read, build the next text, and rename it over the file only if the bytes (and the lock) are still
 * what they were. The project file and the agent file both run through this, each with its own lock file.
 */
export async function saveLocked<S, R>(o: LockedSave<S, R>): Promise<{ wrote: boolean; result: R; revision: string | null }> {
  let lock: ProjectLock | undefined;
  try {
    for (let retries = 0; ; retries++) {
      lock ??= await acquireLock(o.folder, o.lockTimeoutMs, { lockFile: o.lockFile, what: o.what });
      const held = lock;
      const before = await o.load();
      if (o.expectedRevision !== undefined && o.expectedRevision !== before.revision) {
        throw new StaleRevisionError(before.revision ?? "");
      }
      const next = o.build(before.state);
      if (next.text === null) return { wrote: false, result: next.result, revision: before.revision };
      const text = next.text;

      const why: { lockLost: boolean; seenRevision: string | null | undefined } = { lockLost: false, seenRevision: undefined };
      let wrote: boolean;
      try {
        wrote = await writeFileAtomicChecked(o.file, text, async () => {
          // Bytes first, lock last: the lock check is the one closest to the rename.
          try {
            why.seenRevision = await o.peek();
          } catch {
            why.seenRevision = undefined; // unreadable: the next read reports it plainly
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
        throw new UserFacingError(`Couldn't save ${o.what} (${fsReason(e)})`);
      }
      if (wrote) return { wrote: true, result: next.result, revision: revisionOf(Buffer.from(text, "utf8")) };

      // Nothing was written: the file changed, or the lock stopped being ours.
      if (o.expectedRevision !== undefined) {
        throw new StaleRevisionError(why.seenRevision ?? (await o.load()).revision ?? "");
      }
      if (retries >= MAX_RETRIES) {
        throw new UserFacingError(`Couldn't save ${o.what} (it kept changing while it was being saved). Try again in a moment.`);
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

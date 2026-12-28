import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import { isTransient, sleep } from "./fs-helpers.ts";

/** How long a save keeps retrying a rename that Windows refuses for a moment. */
export const RENAME_RETRY_MS = 1000;

/**
 * Write `text` to a unique `<target>.<pid>.<random>.tmp`, then rename it over `target`, so readers never see a
 * half-written file. If `beforeRename` is given it runs right before every rename attempt; when it returns false
 * nothing is renamed, the temp file is removed and this returns false. Errors it throws pass through unchanged.
 * A rename that fails with EPERM, EACCES or EBUSY is retried for `renameRetryMs` (OneDrive, antivirus or a reader
 * can have the old file open for a moment).
 */
export async function writeFileAtomicChecked(
  target: string,
  text: string,
  beforeRename?: () => Promise<boolean>,
  renameRetryMs = RENAME_RETRY_MS,
): Promise<boolean> {
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    const fh = await fs.open(tmp, "w");
    try {
      await fh.writeFile(text, "utf8");
      await fh.sync(); // reach the disk before the rename makes it the real file
    } finally {
      await fh.close();
    }
    const deadline = Date.now() + renameRetryMs;
    for (;;) {
      // Checked on every attempt: after a retry delay an earlier check would be out of date.
      if (beforeRename && !(await beforeRename())) {
        await fs.rm(tmp, { force: true }).catch(() => undefined);
        return false;
      }
      try {
        await fs.rename(tmp, target);
        return true;
      } catch (e) {
        if (!isTransient(e) || Date.now() >= deadline) throw e;
        await sleep(10 + Math.random() * 40);
      }
    }
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/** For files nobody else holds open (a new project file, the recent list): a failed rename is reported at once. */
export async function writeFileAtomic(target: string, text: string): Promise<void> {
  await writeFileAtomicChecked(target, text, undefined, 0);
}

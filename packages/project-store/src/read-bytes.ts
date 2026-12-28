import { constants as fsConstants, promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { errCode, fsReason, retryTransient } from "./fs-helpers.ts";

export type BytesResult =
  | { status: "ok"; bytes: Buffer }
  | { status: "missing" }
  | { status: "too-large" }
  | { status: "not-file" }
  | { status: "link" } // only when links are refused
  | { status: "unreadable"; reason: string };

const OPEN_RETRY_MS = 500;

/**
 * The exact bytes of one file, never more than `maxBytes` of them, with every file-type check the project loader
 * has always made. Takes no lock: files are replaced in one step. With `refuseLinks`, a symbolic link is reported
 * as "link" and not followed (for files that anyone sharing the folder could have planted).
 */
export async function readBoundedBytes(file: string, maxBytes: number, options: { refuseLinks?: boolean } = {}): Promise<BytesResult> {
  let fh: FileHandle | undefined;
  try {
    if (options.refuseLinks) {
      try {
        const linkStat = await retryTransient(() => fs.lstat(file), OPEN_RETRY_MS);
        if (linkStat.isSymbolicLink()) return { status: "link" };
      } catch (e) {
        if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") return { status: "missing" };
        throw e;
      }
    }
    // O_NONBLOCK so opening a FIFO can't hang (it is undefined, i.e. 0, on Windows).
    // Readers take no lock, so on Windows an open can fail for a moment while a save is renaming over the file.
    fh = await retryTransient(() => fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0)), OPEN_RETRY_MS);
    const st = await fh.stat(); // stat the open handle, not the path, so a swap after this point can't matter
    if (!st.isFile()) return { status: "not-file" };
    if (st.size > maxBytes) return { status: "too-large" };
    // Never read more than the limit + 1 bytes, even if the file grows after the stat.
    const buf = Buffer.alloc(Math.min(st.size + 1, maxBytes + 1));
    let total = 0;
    while (total < buf.length) {
      const { bytesRead } = await fh.read(buf, total, buf.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total > maxBytes) return { status: "too-large" };
    return { status: "ok", bytes: buf.subarray(0, total) };
  } catch (e) {
    if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") return { status: "missing" };
    return { status: "unreadable", reason: fsReason(e) };
  } finally {
    await fh?.close().catch(() => undefined);
  }
}

import { promises as fs } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { UserFacingError } from "./errors.ts";

export function errCode(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : undefined;
}

/** Plain words for an fs failure. Never includes e.message or a raw path; unknown codes are "unexpected error". */
export function fsReason(e: unknown): string {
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

export function assertSafeAbsolutePath(p: string, what: string): string {
  if (typeof p !== "string" || p.length === 0 || p.includes("\u0000") || !isAbsolute(p)) {
    throw new UserFacingError(`${what} must be a full path`);
  }
  const segments = p.split(/[\\/]/);
  if (segments.includes("..")) throw new UserFacingError(`${what} must not contain ".."`);
  if (process.platform === "win32") {
    // The desktop app already refuses these in its IPC layer; other callers (the MCP server) don't go through it.
    if (/^[\\/]{2}/.test(p)) throw new UserFacingError(`${what} must be on a local drive, not a network or device path`);
    // Windows silently strips a trailing space or dot, so "C:\\x " would really be "C:\\x". Refuse instead of guessing.
    if (segments.some((seg) => seg !== "." && /[ .]$/.test(seg))) {
      throw new UserFacingError("Folder names can't end with a space or dot");
    }
  }
  return resolve(p);
}

/** Canonical form (real casing, no symlinks/short names) so the same folder always has one recent-list path. */
export async function canonicalPath(folder: string): Promise<string> {
  const resolved = resolve(folder);
  try {
    const real = await fs.realpath(resolved);
    // A mapped drive (Z:\) can resolve to \\server\share\...; UNC paths are refused on open, so keep the drive-letter path.
    return /^[\\/]{2}/.test(real) ? resolved : real;
  } catch {
    return resolved;
  }
}

export const pathKey = (p: string): string => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Codes Windows gives for a moment while OneDrive, antivirus or a reader has the file open. */
const TRANSIENT_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
export const isTransient = (e: unknown): boolean => TRANSIENT_CODES.has(errCode(e) ?? "");

/** Runs `fn`, retrying for about `totalMs` while it fails with a transient code. Any other error is thrown at once. */
export async function retryTransient<T>(fn: () => Promise<T>, totalMs = 1000): Promise<T> {
  const deadline = Date.now() + totalMs;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (!isTransient(e) || Date.now() >= deadline) throw e;
      await sleep(10 + Math.random() * 40);
    }
  }
}

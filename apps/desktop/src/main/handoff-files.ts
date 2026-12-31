import { promises as fs } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { UserFacingError, errCode } from "@atelier/project-store";

// Writes a handoff package into <project folder>/handoff/<slug>/ and nothing anywhere else.
//
//  - Nothing is written through a link: the folders (handoff, the slug, images, images/components) and every file are
//    checked with lstat, and a symbolic link or junction (Node reports both as symbolic links) is refused.
//  - Making a package again replaces only files this feature wrote before. They are listed by bare name in a small
//    manifest, `.atelier-handoff.json`, that is read as untrusted input. A file that exists but isn't on that list is never
//    overwritten: the package is refused before the first byte is written.

export const MANIFEST = ".atelier-handoff.json";
const MANIFEST_MAX_BYTES = 64 * 1024;
const MAX_LISTED = 2000;
/** One bare file name of ours: letters, digits and hyphens, then ".png" (or the two fixed names). */
const PNG_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.png$/;

export type PackageFile = { /** "PROMPT.md", "design.json", "images/01-x.png" or "images/components/x.png". */ path: string; data: Buffer | string };

type Listed = { root: string[]; images: string[]; components: string[] };

const LINK_REFUSED = "Atelier won't write into a linked folder. Remove the link, or move the handoff folder, and try again.";

async function lstatOrNull(path: string): Promise<import("node:fs").Stats | null> {
  try {
    return await fs.lstat(path);
  } catch (e) {
    if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") return null;
    throw new UserFacingError("Atelier couldn't look at the handoff folder.");
  }
}

/** A folder that is there (made if it isn't) and is a real folder: not a link, not a file. */
async function ensureFolder(path: string): Promise<void> {
  const st = await lstatOrNull(path);
  if (st === null) {
    try {
      await fs.mkdir(path);
    } catch (e) {
      if (errCode(e) !== "EEXIST") throw new UserFacingError("Atelier couldn't make the handoff folder.");
    }
    const again = await lstatOrNull(path);
    if (again === null || again.isSymbolicLink() || !again.isDirectory()) throw new UserFacingError(LINK_REFUSED);
    return;
  }
  if (st.isSymbolicLink()) throw new UserFacingError(LINK_REFUSED);
  if (!st.isDirectory()) throw new UserFacingError("A file is in the way of the handoff folder. Move it and try again.");
}

function validName(value: unknown, test: (s: string) => boolean): string[] {
  if (!Array.isArray(value) || value.length > MAX_LISTED) return [];
  return value.filter((v): v is string => typeof v === "string" && v.length <= 80 && test(v));
}

/** What the manifest says we wrote. Anything odd in it is ignored: a file that isn't validly listed is not ours. */
export async function readManifest(folder: string): Promise<Listed> {
  const none: Listed = { root: [], images: [], components: [] };
  const path = join(folder, MANIFEST);
  const st = await lstatOrNull(path);
  if (st === null || st.isSymbolicLink() || !st.isFile() || st.size > MANIFEST_MAX_BYTES) return none;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(path, "utf8"));
  } catch {
    return none;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return none;
  const m = parsed as Record<string, unknown>;
  if (m["version"] !== 1) return none;
  return {
    root: validName(m["files"], (s) => s === "PROMPT.md" || s === "design.json"),
    images: validName(m["images"], (s) => PNG_NAME.test(s)),
    components: validName(m["components"], (s) => PNG_NAME.test(s)),
  };
}

function split(path: string): { dir: "root" | "images" | "components"; name: string } {
  if (path.startsWith("images/components/")) return { dir: "components", name: path.slice("images/components/".length) };
  if (path.startsWith("images/")) return { dir: "images", name: path.slice("images/".length) };
  return { dir: "root", name: path };
}

const dirOf = (pkg: string, dir: "root" | "images" | "components"): string => (dir === "root" ? pkg : dir === "images" ? join(pkg, "images") : join(pkg, "images", "components"));

async function writeNew(target: string, data: Buffer | string): Promise<void> {
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, data, { flag: "wx" });
    await fs.rename(tmp, target);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

export type WrittenPackage = { folder: string; written: number };

/**
 * Writes the files into `<project>/handoff/<slug>/`. `slug` must already be a safe name (handoffSlug). Throws a
 * UserFacingError with a plain message, having changed nothing, when a link or a foreign file is in the way.
 */
export async function writePackage(projectFolder: string, slug: string, files: readonly PackageFile[]): Promise<WrittenPackage> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 60) throw new UserFacingError("That package name isn't allowed.");
  const base = join(projectFolder, "handoff");
  const pkg = join(base, slug);
  try {
    await ensureFolder(base);
    await ensureFolder(pkg);
    const hasImages = files.some((f) => f.path.startsWith("images/"));
    const hasComponents = files.some((f) => f.path.startsWith("images/components/"));
    if (hasImages) await ensureFolder(join(pkg, "images"));
    if (hasComponents) await ensureFolder(join(pkg, "images", "components"));
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    throw new UserFacingError("Atelier couldn't make the handoff folder.");
  }

  const manifest = join(pkg, MANIFEST);
  const mst = await lstatOrNull(manifest);
  if (mst !== null && (mst.isSymbolicLink() || !mst.isFile())) throw new UserFacingError(LINK_REFUSED);
  const old = await readManifest(pkg);
  const ours = (path: string): boolean => {
    const { dir, name } = split(path);
    return (dir === "root" ? old.root : dir === "images" ? old.images : old.components).includes(name);
  };

  // Look at every target first: a link or a file we didn't write stops the whole package before anything is written.
  for (const f of files) {
    const { dir, name } = split(f.path);
    const st = await lstatOrNull(join(dirOf(pkg, dir), name));
    if (st === null) continue;
    if (st.isSymbolicLink()) throw new UserFacingError(LINK_REFUSED);
    if (!st.isFile() || !ours(f.path)) throw new UserFacingError(`The folder handoff/${slug} already has "${name}", which Atelier didn't write. Move or rename it, then try again.`);
  }

  const next: Listed = { root: [], images: [], components: [] };
  for (const f of files) {
    const { dir, name } = split(f.path);
    await writeNew(join(dirOf(pkg, dir), name), f.data);
    next[dir].push(name);
  }

  // Files from an earlier package that this one doesn't hold any more.
  for (const dir of ["root", "images", "components"] as const) {
    for (const name of old[dir]) {
      if (next[dir].includes(name)) continue;
      const target = join(dirOf(pkg, dir), name);
      const st = await lstatOrNull(target);
      if (st !== null && st.isFile() && !st.isSymbolicLink()) await fs.rm(target, { force: true }).catch(() => undefined);
    }
  }
  await writeNew(manifest, JSON.stringify({ version: 1, files: next.root, images: next.images, components: next.components }, null, 2) + "\n");
  return { folder: pkg, written: files.length };
}

/** True when `path` is a real folder (not a link, not a file). For Open folder. */
export async function isRealFolder(path: string): Promise<boolean> {
  const st = await lstatOrNull(path);
  return st !== null && st.isDirectory() && !st.isSymbolicLink();
}

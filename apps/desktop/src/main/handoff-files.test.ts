import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MANIFEST, isRealFolder, readManifest, writePackage } from "./handoff-files.ts";

let root: string;
let project: string;
let outside: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atelier-handoff-test-"));
  project = join(root, "project");
  outside = join(root, "outside");
  mkdirSync(project);
  mkdirSync(outside);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const png = (n: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, n]);
const files = (...extra: { path: string; data: Buffer | string }[]) => [{ path: "PROMPT.md", data: "# prompt\n" }, { path: "design.json", data: "{}\n" }, ...extra];

/** A link to a folder: a junction on Windows (no special permission needed), a symbolic link elsewhere. */
const link = (target: string, at: string) => symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");

describe("writePackage", () => {
  it("writes the files and a manifest of bare names, under handoff/<slug>", async () => {
    const out = await writePackage(project, "login", files({ path: "images/01-login.png", data: png(1) }, { path: "images/components/button.png", data: png(2) }));
    expect(out.folder).toBe(join(project, "handoff", "login"));
    expect(readFileSync(join(out.folder, "PROMPT.md"), "utf8")).toBe("# prompt\n");
    expect(readFileSync(join(out.folder, "images", "01-login.png"))).toEqual(png(1));
    expect(readFileSync(join(out.folder, "images", "components", "button.png"))).toEqual(png(2));
    expect(JSON.parse(readFileSync(join(out.folder, MANIFEST), "utf8"))).toEqual({ version: 1, files: ["PROMPT.md", "design.json"], images: ["01-login.png"], components: ["button.png"] });
    expect(readdirSync(out.folder).some((n) => n.endsWith(".tmp"))).toBe(false);
  });

  it("making it again replaces its own files, removes the ones it doesn't hold any more, and leaves other files alone", async () => {
    const pkg = join(project, "handoff", "login");
    await writePackage(project, "login", files({ path: "images/01-login.png", data: png(1) }, { path: "images/02-old.png", data: png(9) }));
    writeFileSync(join(pkg, "notes.txt"), "mine");
    writeFileSync(join(pkg, "images", "my-own.png"), "mine");
    await writePackage(project, "login", files({ path: "images/01-login.png", data: png(3) }));
    expect(readFileSync(join(pkg, "images", "01-login.png"))).toEqual(png(3));
    expect(existsSync(join(pkg, "images", "02-old.png"))).toBe(false);
    expect(readFileSync(join(pkg, "notes.txt"), "utf8")).toBe("mine");
    expect(readFileSync(join(pkg, "images", "my-own.png"), "utf8")).toBe("mine");
  });

  it("refuses to overwrite a file it didn't write, before writing anything", async () => {
    const pkg = join(project, "handoff", "login");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, "PROMPT.md"), "someone else's");
    await expect(writePackage(project, "login", files())).rejects.toThrow(/already has "PROMPT\.md"/);
    expect(readFileSync(join(pkg, "PROMPT.md"), "utf8")).toBe("someone else's");
    expect(existsSync(join(pkg, "design.json"))).toBe(false);
    expect(existsSync(join(pkg, MANIFEST))).toBe(false);
  });

  it("treats a missing, broken, oversized or odd manifest as 'we wrote nothing'", async () => {
    const pkg = join(project, "handoff", "login");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, "PROMPT.md"), "x");
    for (const bad of ["not json", "[]", JSON.stringify({ version: 2, files: ["PROMPT.md"] }), JSON.stringify({ version: 1, files: "PROMPT.md" }), JSON.stringify({ version: 1, files: ["../PROMPT.md", "notes.txt"], images: ["a/b.png", "x.exe", 7] }), "x".repeat(70_000)]) {
      writeFileSync(join(pkg, MANIFEST), bad);
      expect(await readManifest(pkg)).toEqual({ root: [], images: [], components: [] });
      await expect(writePackage(project, "login", files())).rejects.toThrow(/didn't write/);
    }
  });

  it("never deletes through a manifest that names a path: only bare names that pass the check are used", async () => {
    const pkg = join(project, "handoff", "login");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(outside, "victim.png"), "keep");
    writeFileSync(join(pkg, MANIFEST), JSON.stringify({ version: 1, files: [], images: ["../../../outside/victim.png", "..\\..\\..\\outside\\victim.png"], components: [] }));
    await writePackage(project, "login", files());
    expect(readFileSync(join(outside, "victim.png"), "utf8")).toBe("keep");
  });

  it("refuses a handoff folder, a package folder, an images folder or a target file that is a link", async () => {
    // handoff -> elsewhere
    link(outside, join(project, "handoff"));
    await expect(writePackage(project, "login", files())).rejects.toThrow(/linked folder/);
    expect(readdirSync(outside)).toEqual([]);
    rmSync(join(project, "handoff"), { recursive: true, force: true });

    // handoff/login -> elsewhere
    mkdirSync(join(project, "handoff"));
    link(outside, join(project, "handoff", "login"));
    await expect(writePackage(project, "login", files())).rejects.toThrow(/linked folder/);
    expect(readdirSync(outside)).toEqual([]);
    rmSync(join(project, "handoff", "login"), { recursive: true, force: true });

    // images -> elsewhere
    mkdirSync(join(project, "handoff", "login"));
    link(outside, join(project, "handoff", "login", "images"));
    await expect(writePackage(project, "login", files({ path: "images/01-a.png", data: png(1) }))).rejects.toThrow(/linked folder/);
    expect(readdirSync(outside)).toEqual([]);
    rmSync(join(project, "handoff", "login", "images"), { recursive: true, force: true });

    // a file that is a link to a file
    writeFileSync(join(outside, "target.md"), "keep");
    try {
      symlinkSync(join(outside, "target.md"), join(project, "handoff", "login", "PROMPT.md"), "file");
    } catch {
      return; // a file link needs a privilege on Windows; the folder cases above already ran
    }
    await expect(writePackage(project, "login", files())).rejects.toThrow();
    expect(readFileSync(join(outside, "target.md"), "utf8")).toBe("keep");
  });

  it("refuses a file where a folder should be, and a name that isn't a plain slug", async () => {
    writeFileSync(join(project, "handoff"), "a file");
    await expect(writePackage(project, "login", files())).rejects.toThrow(/in the way/);
    for (const bad of ["", "..", "a/b", "A", "x".repeat(61), "con.", "-a", "a b"]) {
      await expect(writePackage(project, bad, files())).rejects.toThrow(/isn't allowed/);
    }
  });
});

describe("isRealFolder", () => {
  it("is true for a folder and false for a file, a link or nothing", async () => {
    writeFileSync(join(root, "f"), "x");
    link(outside, join(root, "l"));
    expect(await isRealFolder(project)).toBe(true);
    expect(await isRealFolder(join(root, "f"))).toBe(false);
    expect(await isRealFolder(join(root, "l"))).toBe(false);
    expect(await isRealFolder(join(root, "nope"))).toBe(false);
  });
});

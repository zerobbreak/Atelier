import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseArgs, resolveStart } from "./args.ts";
import { makeTempDir, removeTempDirs, writeSmallProject } from "./test-helpers.ts";

afterAll(removeTempDirs);

describe("parseArgs", () => {
  it("takes one --project, in either form", () => {
    expect(parseArgs(["--project", "C:\\x"])).toEqual({ ok: true, folder: "C:\\x" });
    expect(parseArgs(["--project=C:\\x"])).toEqual({ ok: true, folder: "C:\\x" });
  });

  it.each([
    [[], "Missing --project"],
    [["--project"], "needs the full path"],
    [["--project="], "needs the full path"],
    [["--project", ""], "needs the full path"],
    [["--other"], "Unknown argument"],
    [["--project", "C:\\a", "extra"], "Unknown argument"],
    [["--project", "C:\\a", "--project", "C:\\b"], "once"],
  ])("refuses %j with one plain sentence", (argv, part) => {
    const result = parseArgs(argv);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain(part);
      expect(result.message).not.toContain("\n");
    }
  });

  it("never echoes what was typed", () => {
    const result = parseArgs(["--secret-token-123"]);
    expect(result.ok === false && result.message).not.toContain("secret-token-123");
  });
});

describe("resolveStart", () => {
  it("accepts a folder with an atelier.json, even one that isn't valid right now", async () => {
    const folder = makeTempDir();
    writeFileSync(join(folder, "atelier.json"), "{ not json");
    expect(await resolveStart(["--project", folder])).toEqual({ ok: true, folder });
  });

  it("accepts a folder with spaces and non-English letters", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "Atelier prøve – 设计 folder"));
    expect(await resolveStart(["--project", folder])).toEqual({ ok: true, folder });
  });

  it("refuses a relative path, a missing folder, a file, and a folder without atelier.json", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "a-file.txt"), "x");
    mkdirSync(join(dir, "empty"));
    const cases: Array<[string, string]> = [
      ["relative\\folder", "full path"],
      [join(dir, "nope"), "doesn't exist"],
      [join(dir, "a-file.txt"), "isn't a folder"],
      [join(dir, "empty"), "no atelier.json"],
    ];
    for (const [folder, part] of cases) {
      const result = await resolveStart(["--project", folder]);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message).toContain(part);
        expect(result.message).not.toContain("\n");
        expect(result.message).not.toContain(dir); // no paths
      }
    }
  });

  it("refuses an atelier.json that is a folder", async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "atelier.json"));
    const result = await resolveStart(["--project", dir]);
    expect(result.ok === false && result.message).toContain("regular file");
  });
});

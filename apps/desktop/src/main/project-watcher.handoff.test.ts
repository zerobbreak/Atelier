import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@atelier/schema";
import { watchProject } from "./project-watcher.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "atelier-handoff-watch-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the project watcher and handoff packages", () => {
  it("does not report the files of a package (handoff/<slug>/...) as a change to the project", async () => {
    const readSnapshot = vi.fn(async () => ({ project: { name: "x" } as Project, revision: "r1" }));
    const onChange = vi.fn();
    const watcher = watchProject(dir, onChange, { readSnapshot, sequence: { next: () => 1, lastWrite: () => 0 }, debounceMs: 20 });
    try {
      mkdirSync(join(dir, "handoff", "login", "images"), { recursive: true });
      writeFileSync(join(dir, "handoff", "login", "PROMPT.md"), "x");
      writeFileSync(join(dir, "handoff", "login", "images", "01-login.png"), "x");
      writeFileSync(join(dir, "handoff", "login", ".atelier-handoff.json"), "{}");
      await wait(500);
      expect(readSnapshot).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      watcher.close();
    }
  });
});

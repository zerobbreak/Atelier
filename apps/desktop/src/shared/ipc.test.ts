import { describe, expect, it } from "vitest";
import {
  CHANNELS,
  INVOKE_CHANNELS,
  artifactsAddInputSchema,
  artifactsListInputSchema,
  artifactsRemoveInputSchema,
  artifactUrlSchema,
  createProjectInputSchema,
  openExternalInputSchema,
  openProjectInputSchema,
  parseClaudeArtifactUrl,
} from "./ipc.ts";

describe("openProjectInputSchema", () => {
  it.each([
    "../../",
    "relative/dir",
    "",
    "C:\\a\\..\\b",
    "/a/../b",
    "/a\u0000b",
    "/" + "x".repeat(1024),
    "\\\\server\\share\\p",
    "//server/share/p",
    "\\\\?\\C:\\x",
    "\\\\.\\pipe\\x",
    "/\\server\\share",
  ])("rejects %j", (bad) => {
    expect(openProjectInputSchema.safeParse(bad).success).toBe(false);
  });

  it.each(["C:\\Users\\José\\My Designs", "C:/Users/me/x", "/home/me/My Designs/日本"])(
    "accepts %j (spaces and non-ASCII are fine)",
    (ok) => {
      expect(openProjectInputSchema.safeParse(ok).success).toBe(true);
    },
  );
});

describe("createProjectInputSchema", () => {
  const ok = { name: "Acme", parentDir: "C:\\Users\\José\\My Designs" };
  it("accepts a valid input and trims the name", () => {
    expect(createProjectInputSchema.parse({ ...ok, name: "  Acme " }).name).toBe("Acme");
  });
  it.each([
    ["relative parentDir", { ...ok, parentDir: "projects" }],
    ["parentDir with ..", { ...ok, parentDir: "../../" }],
    ["extra key", { ...ok, extra: 1 }],
    ["200-char name", { ...ok, name: "a".repeat(200) }],
    ["empty name", { ...ok, name: "   " }],
    ["numeric name", { ...ok, name: 5 }],
  ])("rejects %s", (_label, input) => {
    expect(createProjectInputSchema.safeParse(input).success).toBe(false);
  });
});

describe("openExternalInputSchema", () => {
  it.each([
    "https://user:pass@evil.com",
    "https://claude.ai@evil.com/x",
    "https:evil.com",
    "https://127.0.0.1:8080/",
    "https://[::1]/",
    "https://localhost/",
    "https://app.localhost/",
    "https://intranet/",
    "http://claude.com/",
    "javascript:alert(1)",
    "file:///c:/",
    "not a url",
  ])("rejects %j", (bad) => {
    expect(openExternalInputSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts a plain https URL and returns the normalised href", () => {
    expect(openExternalInputSchema.parse("https://claude.com/claude-code")).toBe("https://claude.com/claude-code");
    expect(openExternalInputSchema.parse("HTTPS://Claude.com")).toBe("https://claude.com/");
  });

  it("documents what URL does with https:evil.com", () => {
    expect(new URL("https:evil.com").href).toBe("https://evil.com/");
  });
});

describe("parseClaudeArtifactUrl", () => {
  it.each([
    ["https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C", "BxcXRdgsPuZtBD1L5L9Q5C"],
    ["https://claude.ai/artifact/abcdefgh", "abcdefgh"],
    ["https://claude.ai/artifact/abcd-efgh-1234?x=1#frag", "abcd-efgh-1234"],
    ["https://claude.ai/artifact/" + "a".repeat(64), "a".repeat(64)],
  ])("accepts %j and rebuilds the canonical URL", (raw, id) => {
    expect(parseClaudeArtifactUrl(raw)).toEqual({ claudeId: id, url: `https://claude.ai/artifact/${id}` });
  });

  it.each([
    "HTTPS://Claude.AI/artifact/abcdefgh",
    "https://claude.ai.evil.com/artifact/abcdefgh",
    "https://evil.com/claude.ai/artifact/abcdefgh",
    "https://evilclaude.ai/artifact/abcdefgh",
    "https://www.claude.ai/artifact/abcdefgh",
    "http://claude.ai/artifact/abcdefgh",
    "https://u:p@claude.ai/artifact/abcdefgh",
    "https://claude.ai@evil.com/artifact/abcdefgh",
    "https://claude.ai:444/artifact/abcdefgh",
    "https://claude.ai:443/artifact/abcdefgh",
    "https:claude.ai/artifact/abcdefgh",
    "https:/claude.ai/artifact/abcdefgh",
    "https:///claude.ai/artifact/abcdefgh",
    "https://claude.ai/artifact/abcdefg", // 7 chars: too short
    "https://claude.ai/artifact/" + "a".repeat(65),
    "https://claude.ai/artifact/abcdefgh/",
    "https://claude.ai/artifact/abcdefgh/extra",
    "https://claude.ai/artifact/../artifact/abcdefgh",
    "https://claude.ai/artifact/abc%2Fdefgh",
    "https://claude.ai/artifact/abcd_efgh",
    "https://claude.ai/other/abcdefgh",
    "https://claude.ai/artifact/",
    "https://claude.ai\\artifact\\abcdefgh",
    "javascript:alert(1)//https://claude.ai/artifact/abcdefgh",
    " https://claude.ai/artifact/abcdefgh",
    "https://claude.ai/artifact/abcdefgh\n/x",
    "",
  ])("rejects %j", (bad) => {
    expect(parseClaudeArtifactUrl(bad)).toBeNull();
  });
});

describe("artifacts input schemas", () => {
  const projectPath = "C:\\Users\\me\\Acme";
  const artifactId = "6f1c2b0e-2f61-4a8c-9a53-0d7c1f4b9e21";

  it("artifactUrlSchema trims, canonicalises and caps the length", () => {
    expect(artifactUrlSchema.parse("  https://claude.ai/artifact/abcdefgh?x=1 ")).toBe("https://claude.ai/artifact/abcdefgh");
    expect(artifactUrlSchema.safeParse("https://claude.ai/artifact/abcdefgh?" + "q".repeat(2100)).success).toBe(false);
    expect(artifactUrlSchema.safeParse(5).success).toBe(false);
  });

  it("add accepts a project path, a link and an optional title, trimming the title", () => {
    const ok = artifactsAddInputSchema.parse({ projectPath, url: "https://claude.ai/artifact/abcdefgh", title: "  Hero  " });
    expect(ok).toEqual({ projectPath, url: "https://claude.ai/artifact/abcdefgh", title: "Hero" });
    expect(artifactsAddInputSchema.parse({ projectPath, url: "https://claude.ai/artifact/abcdefgh", title: "   " }).title).toBeUndefined();
    expect(artifactsAddInputSchema.parse({ projectPath, url: "https://claude.ai/artifact/abcdefgh" }).title).toBeUndefined();
  });

  it.each([
    ["relative path", { projectPath: "rel/dir", url: "https://claude.ai/artifact/abcdefgh" }],
    ["UNC path", { projectPath: "\\\\host\\share", url: "https://claude.ai/artifact/abcdefgh" }],
    ["bad url", { projectPath, url: "https://evil.com/artifact/abcdefgh" }],
    ["201-char title", { projectPath, url: "https://claude.ai/artifact/abcdefgh", title: "t".repeat(201) }],
    ["a project id from the renderer", { projectPath, url: "https://claude.ai/artifact/abcdefgh", projectId: artifactId }],
    ["numeric title", { projectPath, url: "https://claude.ai/artifact/abcdefgh", title: 5 }],
    ["title with a newline", { projectPath, url: "https://claude.ai/artifact/abcdefgh", title: "a\nb" }],
    ["title with a bidi override", { projectPath, url: "https://claude.ai/artifact/abcdefgh", title: "a\u202eb" }],
  ])("add rejects %s", (_label, input) => {
    expect(artifactsAddInputSchema.safeParse(input).success).toBe(false);
  });

  it("list takes only an absolute path", () => {
    expect(artifactsListInputSchema.safeParse(projectPath).success).toBe(true);
    expect(artifactsListInputSchema.safeParse("rel").success).toBe(false);
    expect(artifactsListInputSchema.safeParse({ projectPath }).success).toBe(false);
  });

  it("remove needs a path and a UUID and nothing else", () => {
    expect(artifactsRemoveInputSchema.safeParse({ projectPath, artifactId }).success).toBe(true);
    expect(artifactsRemoveInputSchema.safeParse({ projectPath, artifactId: "1" }).success).toBe(false);
    expect(artifactsRemoveInputSchema.safeParse({ projectPath, artifactId: "../x" }).success).toBe(false);
    expect(artifactsRemoveInputSchema.safeParse({ projectPath, artifactId, extra: 1 }).success).toBe(false);
  });
});

describe("project watch channels", () => {
  it("names the watch channels and keeps the event out of the invoke list", () => {
    expect(CHANNELS.projectsWatch).toBe("projects:watch");
    expect(CHANNELS.projectsUnwatch).toBe("projects:unwatch");
    expect(CHANNELS.projectsChanged).toBe("projects:changed");
    expect(INVOKE_CHANNELS).toContain(CHANNELS.projectsWatch);
    expect(INVOKE_CHANNELS).toContain(CHANNELS.projectsUnwatch);
    expect(INVOKE_CHANNELS).not.toContain(CHANNELS.projectsChanged);
  });

  it("every channel name is unique", () => {
    const values = Object.values(CHANNELS);
    expect(new Set(values).size).toBe(values.length);
  });

  it("watch uses the same path rules as open", () => {
    expect(openProjectInputSchema.safeParse("\\\\server\\share\\p").success).toBe(false);
    expect(openProjectInputSchema.safeParse("C:\\Users\\me\\p").success).toBe(true);
  });
});

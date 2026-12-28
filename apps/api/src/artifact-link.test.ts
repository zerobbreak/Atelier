import { describe, expect, it } from "vitest";
import { normalizeTitle, parseClaudeArtifactUrl } from "./artifact-link.ts";

describe("parseClaudeArtifactUrl", () => {
  it("accepts the canonical link and rebuilds the stored url", () => {
    expect(parseClaudeArtifactUrl("https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C")).toEqual({
      claudeId: "BxcXRdgsPuZtBD1L5L9Q5C",
      url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C",
    });
  });
  it("ignores query and hash and trims whitespace", () => {
    expect(parseClaudeArtifactUrl("  https://claude.ai/artifact/abc-12345?x=1#frag \n")?.url).toBe("https://claude.ai/artifact/abc-12345");
    expect(parseClaudeArtifactUrl("https://claude.ai/artifact/abc-12345#y")?.claudeId).toBe("abc-12345");
  });
  it.each([
    "http://claude.ai/artifact/abc-12345",
    "HTTPS://claude.ai/artifact/abc-12345",
    "https://www.claude.ai/artifact/abc-12345",
    "https://claude.ai.evil.com/artifact/abc-12345",
    "https://claude.ai@evil.com/artifact/abc-12345",
    "https://user:pw@claude.ai/artifact/abc-12345",
    "https://claude.ai:443/artifact/abc-12345",
    "https://claude.ai\\@evil.com/artifact/abc-12345",
    "https://claude.ai/artifact/short",
    "https://claude.ai/artifact/" + "a".repeat(65),
    "https://claude.ai/artifact/abc_12345",
    "https://claude.ai/artifact/abc-12345/extra",
    "https://claude.ai/artifact/abc-12345/",
    "https://claude.ai/artifacts/abc-12345",
    "https://claude.ai/artifact/abc-12345\nhttps://evil.com",
    "https://claude.ai/artifact/" + "a".repeat(2100),
    "",
    "javascript:alert(1)",
  ])("rejects %j", (input) => {
    expect(parseClaudeArtifactUrl(input)).toBeNull();
  });
  it("rejects non-strings", () => {
    expect(parseClaudeArtifactUrl(undefined)).toBeNull();
    expect(parseClaudeArtifactUrl(42)).toBeNull();
  });
});

describe("normalizeTitle", () => {
  it("trims, and maps missing or empty to null", () => {
    expect(normalizeTitle("  Hi  ")).toBe("Hi");
    expect(normalizeTitle(undefined)).toBeNull();
    expect(normalizeTitle(null)).toBeNull();
    expect(normalizeTitle("   ")).toBeNull();
  });
  it("flags invalid titles with undefined", () => {
    expect(normalizeTitle("a".repeat(201))).toBeUndefined();
    expect(normalizeTitle("a".repeat(200))).toBe("a".repeat(200));
    expect(normalizeTitle(5)).toBeUndefined();
    expect(normalizeTitle("bad\u0000title")).toBeUndefined();
  });
});

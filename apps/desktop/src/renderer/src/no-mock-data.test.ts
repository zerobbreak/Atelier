import { describe, expect, it } from "vitest";

const sources = import.meta.glob(["./**/*.{ts,tsx,css}", "../index.html"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const FORBIDDEN: [string, RegExp][] = [
  ["the mockup project name", /northwind/i],
  ["mockup collaborator initials", /\b(?:TM|AK|JR)\b/],
  ["a fake agent count", /agents? running/i],
  ["a fake version label", /\bv14\b/i],
  ["the mockup account initial", /\[Y\]/],
  ["the mockup plan placeholder", /\[Plan\]/],
  ["the mockup project title", /Studio site redesign/],
  ["the mockup folder path", /C:\\{1,2}Users\\{1,2}you/i],
];

// Fixtures in tests may use these; shipped sources may not.
const FORBIDDEN_IN_SHIPPED: [string, RegExp][] = [
  ["an example.com address", /@example\./],
  ["a real-looking Claude artifact link", /claude\.ai\/artifact\/[A-Za-z0-9-]{8,}/],
];

const isTestFile = (path: string) => path.includes(".test.") || path.includes("test-utils");

describe("no mockup data ships in the renderer", () => {
  const files = Object.entries(sources).filter(([path]) => !path.endsWith("no-mock-data.test.ts"));

  it("scans the renderer sources", () => {
    expect(files.length).toBeGreaterThan(15);
  });

  it.each(FORBIDDEN)("contains no trace of %s", (_label, pattern) => {
    const hits = files.filter(([, text]) => pattern.test(text)).map(([path]) => path);
    expect(hits).toEqual([]);
  });

  const shipped = files.filter(([path]) => !isTestFile(path));

  it("still scans more than 15 shipped files", () => {
    expect(shipped.length).toBeGreaterThan(15);
  });

  it.each(FORBIDDEN_IN_SHIPPED)("shipped sources contain no trace of %s", (_label, pattern) => {
    const hits = shipped.filter(([, text]) => pattern.test(text)).map(([path]) => path);
    expect(hits).toEqual([]);
  });
});

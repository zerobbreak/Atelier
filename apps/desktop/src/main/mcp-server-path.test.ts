import { describe, expect, it } from "vitest";
import { locateMcpServer } from "./mcp-server-path.ts";

describe("finding the built helper", () => {
  const app = "C:/repo/apps/desktop";
  it("looks next to the desktop app, in the repo's packages folder", () => {
    const seen: string[] = [];
    const found = locateMcpServer({ appPath: app, exists: (p) => (seen.push(p), true) });
    expect(found).toMatch(/^[A-Za-z]:\/.*\/packages\/mcp-server\/dist\/atelier-mcp\.mjs$/);
    expect(found).not.toContain("..");
    expect(found).not.toContain("\\"); // the path goes into a JSON file another program reads
    expect(seen).toHaveLength(1);
  });

  it("prefers the path the person set", () => {
    const found = locateMcpServer({ appPath: app, envPath: "C:/elsewhere/atelier-mcp.mjs", exists: () => true });
    expect(found).toMatch(/elsewhere\/atelier-mcp\.mjs$/);
  });

  it("falls back to the repo when the set path has nothing in it, and says null when nothing is built", () => {
    expect(locateMcpServer({ appPath: app, envPath: "C:/nope.mjs", exists: (p) => p.includes("packages") })).toMatch(/packages\/mcp-server/);
    expect(locateMcpServer({ appPath: app, exists: () => false })).toBeNull();
    expect(locateMcpServer({ appPath: app, envPath: "", exists: () => false })).toBeNull();
  });
});

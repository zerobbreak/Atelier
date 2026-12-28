import { describe, expect, it } from "vitest";
import { formatPlan } from "./formatPlan.ts";
import { boardsLabel, countTokens, formatDate } from "./project.ts";
import { userMessage } from "./userMessage.ts";

describe("userMessage", () => {
  it("extracts a UserFacingError message", () => {
    const err = new Error("Error invoking remote method 'projects:create': UserFacingError: That folder already exists.");
    expect(userMessage(err)).toBe("That folder already exists.");
  });

  it("keeps multi-line messages", () => {
    const err = new Error("Error invoking remote method 'x': UserFacingError: line one\nline two");
    expect(userMessage(err)).toBe("line one\nline two");
  });

  it("hides every other error", () => {
    const generic = "Something went wrong. Try again.";
    expect(userMessage(new Error("Error invoking remote method 'x': Error: ENOENT C:\\secret"))).toBe(generic);
    expect(userMessage(new Error("boom"))).toBe(generic);
    expect(userMessage(new Error("Error invoking remote method 'x': UserFacingError:    "))).toBe(generic);
    expect(userMessage("a string")).toBe(generic);
    expect(userMessage(undefined)).toBe(generic);
  });
});

describe("formatPlan", () => {
  it("capitalises", () => {
    expect(formatPlan("pro")).toBe("Pro");
    expect(formatPlan("max_5x")).toBe("Max 5x");
    expect(formatPlan("TEAM")).toBe("TEAM");
  });
  it("tolerates missing values", () => {
    expect(formatPlan(null)).toBeNull();
    expect(formatPlan("")).toBeNull();
    expect(formatPlan("  _ ")).toBeNull();
  });
});

describe("project helpers", () => {
  it("counts every token entry", () => {
    expect(
      countTokens({
        color: { a: { light: "#fff", dark: "#000" }, b: { light: "#fff", dark: "#000" } },
        space: { "1": 4 },
        radius: {},
        type: { body: { family: "Inter", size: 14, weight: 400, lineHeight: 22 } },
      }),
    ).toBe(4);
  });
  it("formats dates and rejects invalid ones", () => {
    expect(formatDate("not a date")).toBeNull();
    expect(formatDate("2026-12-01T10:00:00.000Z")).toMatch(/2026/);
  });
  it("pluralises boards", () => {
    expect(boardsLabel(0)).toBe("0 boards");
    expect(boardsLabel(1)).toBe("1 board");
  });
});

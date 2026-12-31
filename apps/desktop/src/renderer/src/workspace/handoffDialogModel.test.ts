import { describe, expect, it } from "vitest";
import { buildComponentIndex, handoffRows } from "@atelier/schema";
import { HANDOFF_TASK_MAX } from "../../../shared/handoff-ipc.ts";
import { makeHandoffProject } from "../test-utils.ts";
import { clampTask, contentsOf, defaultTask, picturesLine, rowsFor } from "./handoffDialogModel.ts";

const project = makeHandoffProject();
const rows = handoffRows(project);

describe("rowsFor", () => {
  it("one screen gives the chosen row, and nothing for a key that isn't there", () => {
    expect(rowsFor("one", rows, rows[0]!.key).map((r) => r.key)).toEqual([rows[0]!.key]);
    expect(rowsFor("one", rows, "nope")).toEqual([]);
  });
  it("all screens keeps only those with something on them", () => {
    const got = rowsFor("all", rows, rows[0]!.key);
    expect(got.length).toBe(rows.filter((r) => r.hasContent).length);
    expect(got.every((r) => r.hasContent)).toBe(true);
    expect(got.length).toBeLessThan(rows.length); // the blank screen is left out
  });
});

describe("defaultTask", () => {
  it("names one screen, counts several, and has a fallback", () => {
    expect(defaultTask([rows[0]!])).toContain(`"${rows[0]!.name}"`);
    expect(defaultTask(rows.slice(0, 3))).toContain("these 3 screens");
    expect(defaultTask([])).toMatch(/^Build the screens/);
  });
});

describe("clampTask", () => {
  it("cuts at the limit and leaves shorter text alone", () => {
    expect(clampTask("x".repeat(HANDOFF_TASK_MAX + 10)).length).toBe(HANDOFF_TASK_MAX);
    expect(clampTask("short")).toBe("short");
  });
});

describe("contentsOf and picturesLine", () => {
  it("counts the screen pictures and the components they use", () => {
    const pay = rows.filter((r) => r.name === "Pay");
    const c = contentsOf(project, pay, buildComponentIndex(project));
    expect(c.screens).toBe(1);
    expect(c.components).toBe(1);
    expect(picturesLine(c)).toBe("1 screen picture and 1 component picture");
  });
  it("uses plural words", () => {
    expect(picturesLine({ screens: 2, components: 0 })).toBe("2 screen pictures and 0 component pictures");
  });
});

import { describe, expect, it } from "vitest";
import { SeqGate } from "./ordering.ts";

describe("SeqGate", () => {
  const path = "C:\\project";

  it("applies a report that is newer, or the same, and drops one that is older", () => {
    const gate = new SeqGate();
    gate.reset(path);
    expect(gate.accept(path, 5)).toBe(true);
    expect(gate.accept(path, 7)).toBe(true);
    expect(gate.accept(path, 6)).toBe(false);
    expect(gate.accept(path, 7)).toBe(true);
  });

  it("always applies a report that has no number", () => {
    const gate = new SeqGate();
    gate.reset(path);
    gate.accept(path, 9);
    expect(gate.accept(path, undefined)).toBe(true);
    expect(gate.accept(path, 8)).toBe(false);
  });

  it("ignores another project, and starts again when a project is opened", () => {
    const gate = new SeqGate();
    expect(gate.accept(path, 1)).toBe(false);
    gate.reset(path);
    gate.accept(path, 10);
    expect(gate.accept("C:\\other", 11)).toBe(false);
    gate.reset("C:\\other");
    expect(gate.accept("C:\\other", 1)).toBe(true);
    expect(gate.accept(path, 12)).toBe(false);
  });

  it("refuses a number that is not a real one", () => {
    const gate = new SeqGate();
    gate.reset(path);
    expect(gate.accept(path, Number.NaN)).toBe(false);
  });
});

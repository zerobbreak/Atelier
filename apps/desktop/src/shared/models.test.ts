import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL, MODELS, MODEL_IDS, isModelId, modelInfo } from "./models.ts";

describe("the model catalog", () => {
  it("describes every model id once, in order", () => {
    expect(MODELS.map((m) => m.id)).toEqual([...MODEL_IDS]);
  });

  it("never makes the heaviest model the default", () => {
    expect(DEFAULT_MODEL).toBe("sonnet");
    expect(DEFAULT_MODEL).not.toBe("opus");
  });

  it("explains every model and gives it a cap that survives the strict argument check", () => {
    for (const m of MODELS) {
      expect(m.label.length).toBeGreaterThan(0);
      expect(m.hint.length).toBeGreaterThan(10);
      expect(m.budgetUsd).toMatch(/^[A-Za-z0-9._=-]+$/);
      expect(Number(m.budgetUsd)).toBeGreaterThan(0);
    }
    expect(modelInfo("opus").hint).toMatch(/limit/);
    // The heavier the model, the larger the cap.
    expect(Number(modelInfo("haiku").budgetUsd)).toBeLessThan(Number(modelInfo("sonnet").budgetUsd));
    expect(Number(modelInfo("sonnet").budgetUsd)).toBeLessThan(Number(modelInfo("opus").budgetUsd));
  });

  it("only knows the three aliases", () => {
    expect(isModelId("haiku") && isModelId("sonnet") && isModelId("opus")).toBe(true);
    for (const bad of ["", "Haiku", "claude-opus-5-6", "opus --x", null, undefined, 3]) expect(isModelId(bad)).toBe(false);
  });
});

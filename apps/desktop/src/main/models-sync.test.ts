import { AGENT_MODELS } from "@atelier/project-store";
import { describe, expect, it } from "vitest";
import { MODEL_IDS } from "../shared/models.ts";

describe("model catalog and project file", () => {
  it("accept exactly the same models", () => {
    expect([...MODEL_IDS]).toEqual([...AGENT_MODELS]);
  });
});

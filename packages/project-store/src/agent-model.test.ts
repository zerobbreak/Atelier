import { describe, expect, it } from "vitest";
import { parseAgentData } from "./agent-validate.ts";

const request = (extra: Record<string, unknown> = {}) => ({
  id: "r1",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  boardId: "b",
  selection: null,
  text: "Make it calmer",
  status: "queued",
  ...extra,
});
const file = (r: unknown) => ({ version: 1, requests: [r], suggestions: [], activity: [] });

describe("the model on a request", () => {
  it("is optional, so files from before the picker still open", () => {
    const parsed = parseAgentData(file(request()));
    expect(parsed.ok && parsed.value.requests[0]!.model).toBeUndefined();
  });

  it.each(["haiku", "sonnet", "opus"])("accepts %s", (model) => {
    const parsed = parseAgentData(file(request({ model })));
    expect(parsed.ok && parsed.value.requests[0]!.model).toBe(model);
  });

  it.each(["gpt-5", "Opus", "opus --dangerously-skip-permissions", "", 3, null])("refuses %j, naming the place and not the value", (model) => {
    const parsed = parseAgentData(file(request({ model })));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.message).toMatch(/requests\.0\.model/);
      expect(parsed.message).not.toMatch(/dangerously|gpt/);
    }
  });
});

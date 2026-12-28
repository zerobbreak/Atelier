import { StaleRevisionError, UserFacingError } from "@atelier/project-store";
import { BoardOpError } from "@atelier/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ERROR_CHARS, STALE_MESSAGE, UNEXPECTED_MESSAGE, describeFault, guarded, toFailure } from "./results.ts";

afterEach(() => vi.restoreAllMocks());

describe("toFailure", () => {
  it("passes the message of an error written for people", () => {
    expect(toFailure("t", new UserFacingError("Board is missing.")).content[0]?.text).toBe("Board is missing.");
    expect(toFailure("t", new BoardOpError("Operation 0 (insert): no.", 0)).isError).toBe(true);
  });

  it("tells the agent to read again after a stale revision, without handing over the new revision", () => {
    const result = toFailure("t", new StaleRevisionError("abcdef0123456789"));
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe(STALE_MESSAGE);
    expect(result.content[0]?.text).toContain("get_board");
    expect(result.content[0]?.text).not.toContain("abcdef0123456789");
  });

  it("caps a long message", () => {
    const result = toFailure("t", new UserFacingError("x".repeat(50_000)));
    expect(result.content[0]!.text.length).toBeLessThanOrEqual(MAX_ERROR_CHARS);
  });

  it("turns anything unexpected into one general sentence and logs only the error's name and frames", async () => {
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const secret = new Error("C:\\Users\\someone\\Secret project\\atelier.json: the headline says Launch day");
    const result = await guarded("patch_board", async () => {
      throw secret;
    });
    expect(result).toEqual({ content: [{ type: "text", text: UNEXPECTED_MESSAGE }], isError: true });
    const logged = write.mock.calls.map((c) => String(c[0])).join("");
    expect(logged).toContain("patch_board failed: Error");
    expect(logged).not.toContain("Secret project");
    expect(logged).not.toContain("Launch day");
    expect(logged.trim().split("\n")).toHaveLength(1);
  });

  it("describes a non-error by its type only", () => {
    expect(describeFault("a string with content")).toBe("string");
  });
});

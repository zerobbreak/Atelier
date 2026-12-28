import { describe, expect, it } from "vitest";
import { retryTransient } from "./fs-helpers.ts";

const coded = (code: string): Error => Object.assign(new Error(code), { code });

describe("retryTransient", () => {
  it("retries EPERM, EACCES and EBUSY until the call works", async () => {
    let calls = 0;
    const result = await retryTransient(async () => {
      if (++calls <= 3) throw coded(["EPERM", "EACCES", "EBUSY"][calls - 1]!);
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(4);
  });

  it("gives up after the time allowed and throws the last error", async () => {
    let calls = 0;
    await expect(retryTransient(async () => { calls++; throw coded("EPERM"); }, 100)).rejects.toMatchObject({ code: "EPERM" });
    expect(calls).toBeGreaterThan(1);
  });

  it("does not retry any other error", async () => {
    let calls = 0;
    await expect(retryTransient(async () => { calls++; throw coded("ENOENT"); })).rejects.toMatchObject({ code: "ENOENT" });
    expect(calls).toBe(1);
  });
});

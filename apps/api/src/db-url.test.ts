import { describe, expect, it } from "vitest";
import { withVerifiedTls } from "./db-url.ts";

describe("withVerifiedTls", () => {
  it("pins sslmode=verify-full for require/prefer/verify-ca", () => {
    for (const mode of ["require", "prefer", "verify-ca"]) {
      const out = new URL(withVerifiedTls(`postgresql://u:p@ep-x-pooler.example.com/db?sslmode=${mode}&channel_binding=require`));
      expect(out.searchParams.get("sslmode")).toBe("verify-full");
      expect(out.searchParams.get("channel_binding")).toBe("require");
      expect(out.password).toBe("p");
    }
  });

  it("leaves other modes and unparsable strings alone", () => {
    expect(withVerifiedTls("postgresql://u:p@h/db?sslmode=disable")).toContain("sslmode=disable");
    expect(withVerifiedTls("not a url")).toBe("not a url");
  });
});

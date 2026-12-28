import { describe, expect, it, vi } from "vitest";
import { assertDirectUrl, MIGRATION_LOCK_KEY, orderMigrationNames, runMigrations } from "./migrate.ts";

describe("assertDirectUrl", () => {
  it("accepts a direct host and refuses missing, invalid and pooler URLs without echoing them", () => {
    const direct = "postgresql://u:secretpw@ep-cool-name-123.us-east-2.aws.neon.tech/neondb";
    expect(assertDirectUrl(direct)).toBe(direct);
    expect(() => assertDirectUrl(undefined)).toThrow(/required/);
    expect(() => assertDirectUrl("not a url")).toThrow(/not a valid URL/);
    try {
      assertDirectUrl("postgresql://u:secretpw@ep-cool-name-123-pooler.us-east-2.aws.neon.tech/neondb");
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toMatch(/pooler/);
      expect((e as Error).message).not.toMatch(/secretpw|ep-cool/);
    }
  });
});

describe("orderMigrationNames", () => {
  it("keeps only .sql files in name order", () => {
    expect(orderMigrationNames(["0010_b.sql", "README.md", "0002_a.sql", "0001_x.sql"])).toEqual(["0001_x.sql", "0002_a.sql", "0010_b.sql"]);
  });
});

function fakeClient(applied: string[] = [], failOn?: string) {
  const log: string[] = [];
  const query = vi.fn(async (text: string, values?: unknown[]) => {
    log.push(text.split(/\s+/).slice(0, 2).join(" "));
    if (failOn && text === failOn) throw Object.assign(new Error("boom"), { code: "42P07" });
    if (text.startsWith("select name from schema_migrations")) {
      return { rows: applied.includes(String(values?.[0])) ? [{ name: values?.[0] }] : [] };
    }
    return { rows: [] };
  });
  return { query, log };
}

describe("runMigrations", () => {
  it("applies files in name order, each in its own locked transaction", async () => {
    const { query, log } = fakeClient();
    const done = await runMigrations({ query }, [
      { name: "0002_b.sql", sql: "SQL-B" },
      { name: "0001_a.sql", sql: "SQL-A" },
    ]);
    expect(done).toEqual(["0001_a.sql", "0002_b.sql"]);
    const ddl = query.mock.calls.map((c) => c[0]).filter((t) => t.startsWith("SQL-"));
    expect(ddl).toEqual(["SQL-A", "SQL-B"]);
    expect(log.filter((l) => l === "begin")).toHaveLength(2);
    expect(log.filter((l) => l === "commit")).toHaveLength(2);
    expect(query).toHaveBeenCalledWith("select pg_advisory_xact_lock($1)", [MIGRATION_LOCK_KEY]);
    expect(query).toHaveBeenCalledWith("insert into schema_migrations (name) values ($1)", ["0001_a.sql"]);
  });

  it("does nothing for already applied files", async () => {
    const { query } = fakeClient(["0001_a.sql"]);
    expect(await runMigrations({ query }, [{ name: "0001_a.sql", sql: "SQL-A" }])).toEqual([]);
    expect(query.mock.calls.map((c) => c[0])).not.toContain("SQL-A");
  });

  it("rolls back and stops at the first failure", async () => {
    const { query, log } = fakeClient([], "SQL-A");
    await expect(
      runMigrations({ query }, [{ name: "0001_a.sql", sql: "SQL-A" }, { name: "0002_b.sql", sql: "SQL-B" }]),
    ).rejects.toMatchObject({ code: "42P07" });
    expect(log).toContain("rollback");
    expect(log).not.toContain("commit");
    expect(query.mock.calls.map((c) => c[0])).not.toContain("SQL-B");
  });
});

import { describe, expect, it, vi } from "vitest";
import { createStore, SQL } from "./store.ts";

function fake(result: { rows?: Record<string, unknown>[]; rowCount?: number | null } = {}) {
  const query = vi.fn(async (_t: string, _v: unknown[]) => ({ rows: result.rows ?? [], rowCount: result.rowCount ?? 0 }));
  return { query, store: createStore({ query }) };
}
const project = { id: "11111111-1111-4111-8111-111111111111", name: "Demo", createdAt: "2026-01-02T03:04:05.000Z" };

describe("store SQL", () => {
  it("scopes every statement to owner_id = $1 and never selects *", () => {
    for (const text of Object.values(SQL)) {
      expect(text).not.toMatch(/\*/);
      expect(text).toMatch(/owner_id\s*(=\s*\$1|,)/);
    }
    expect(SQL.listArtifacts).toMatch(/owner_id = \$1 and project_id = \$2/);
    expect(SQL.removeArtifact).toMatch(/owner_id = \$1 and project_id = \$2 and id = \$3/);
  });

  it("upsertProject passes owner first and never rewrites created_at", async () => {
    const { query, store } = fake();
    await store.upsertProject("u1", project);
    expect(query).toHaveBeenCalledWith(SQL.upsertProject, ["u1", project.id, "Demo", project.createdAt]);
    expect(SQL.upsertProject).not.toMatch(/created_at\s*=/);
    expect(SQL.addArtifact).not.toMatch(/created_at\s*=/);
  });

  it("listArtifacts maps rows to items, newest first from SQL", async () => {
    const { query, store } = fake({
      rows: [{ id: "a", claude_id: "abc-12345", url: "https://claude.ai/artifact/abc-12345", title: null, added_at: new Date("2026-02-03T00:00:00Z") }],
    });
    expect(await store.listArtifacts("u1", project.id)).toEqual([
      { id: "a", claudeId: "abc-12345", url: "https://claude.ai/artifact/abc-12345", title: null, addedAt: "2026-02-03T00:00:00.000Z" },
    ]);
    expect(query).toHaveBeenCalledWith(SQL.listArtifacts, ["u1", project.id]);
    expect(SQL.listArtifacts).toMatch(/order by added_at desc\s+limit 100/);
  });

  it("addArtifact sends owner, project, then artifact fields in one statement", async () => {
    const { query, store } = fake({
      rows: [{ id: "a", claude_id: "abc-12345", url: "u", title: "T", added_at: "2026-02-03T00:00:00Z" }],
    });
    const item = await store.addArtifact("u1", project, { claudeId: "abc-12345", url: "u", title: "T" });
    expect(query).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledWith(SQL.addArtifact, ["u1", project.id, "Demo", project.createdAt, "abc-12345", "u", "T"]);
    expect(item.title).toBe("T");
  });

  it("removeArtifact reports whether a row matched", async () => {
    const hit = fake({ rowCount: 1 });
    expect(await hit.store.removeArtifact("u1", project.id, "aid")).toBe(true);
    expect(hit.query).toHaveBeenCalledWith(SQL.removeArtifact, ["u1", project.id, "aid"]);
    expect(await fake({ rowCount: 0 }).store.removeArtifact("u1", project.id, "aid")).toBe(false);
  });
});

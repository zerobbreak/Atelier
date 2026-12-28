/**
 * Postgres access for projects and artifacts. Pure functions over a `Queryable`, so tests can assert on
 * the SQL and parameters. Every statement is parameterised, names its columns, and is scoped by
 * owner_id taken from the verified JWT (always $1).
 */

export interface Queryable {
  query(text: string, values: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export type ProjectInput = { id: string; name: string; createdAt: string };
export type ArtifactItem = { id: string; claudeId: string; url: string; title: string | null; addedAt: string };
export type NewArtifact = { claudeId: string; url: string; title: string | null };

export interface Store {
  upsertProject(ownerId: string, project: ProjectInput): Promise<void>;
  listArtifacts(ownerId: string, projectId: string): Promise<ArtifactItem[]>;
  /** Upserts the project and inserts the artifact atomically. Throws the pg error (23505 when already linked). */
  addArtifact(ownerId: string, project: ProjectInput, artifact: NewArtifact): Promise<ArtifactItem>;
  /** True when a row owned by `ownerId` was deleted. */
  removeArtifact(ownerId: string, projectId: string, artifactId: string): Promise<boolean>;
}

export const SQL = {
  upsertProject: `insert into projects (owner_id, id, name, created_at)
values ($1, $2, $3, $4)
on conflict (owner_id, id) do update set name = excluded.name, updated_at = now()`,

  listArtifacts: `select id, claude_id, url, title, added_at
from artifacts
where owner_id = $1 and project_id = $2
order by added_at desc
limit 100`,

  // One statement, so the project upsert and the artifact insert commit or fail together.
  addArtifact: `with project as (
  insert into projects (owner_id, id, name, created_at)
  values ($1, $2, $3, $4)
  on conflict (owner_id, id) do update set name = excluded.name, updated_at = now()
  returning owner_id, id
)
insert into artifacts (owner_id, project_id, claude_id, url, title)
select owner_id, id, $5, $6, $7 from project
returning id, claude_id, url, title, added_at`,

  removeArtifact: `delete from artifacts
where owner_id = $1 and project_id = $2 and id = $3`,
} as const;

function toIso(value: unknown): string {
  const date = value instanceof Date ? value : new Date(String(value));
  return date.toISOString();
}

function toItem(row: Record<string, unknown> | undefined): ArtifactItem {
  if (!row) throw new Error("no rows");
  return {
    id: String(row["id"]),
    claudeId: String(row["claude_id"]),
    url: String(row["url"]),
    title: typeof row["title"] === "string" ? row["title"] : null,
    addedAt: toIso(row["added_at"]),
  };
}

export function createStore(db: Queryable): Store {
  return {
    async upsertProject(ownerId, p) {
      await db.query(SQL.upsertProject, [ownerId, p.id, p.name, p.createdAt]);
    },
    async listArtifacts(ownerId, projectId) {
      const { rows } = await db.query(SQL.listArtifacts, [ownerId, projectId]);
      return rows.map(toItem);
    },
    async addArtifact(ownerId, p, a) {
      const { rows } = await db.query(SQL.addArtifact, [ownerId, p.id, p.name, p.createdAt, a.claudeId, a.url, a.title]);
      return toItem(rows[0]);
    },
    async removeArtifact(ownerId, projectId, artifactId) {
      const { rowCount } = await db.query(SQL.removeArtifact, [ownerId, projectId, artifactId]);
      return (rowCount ?? 0) > 0;
    },
  };
}

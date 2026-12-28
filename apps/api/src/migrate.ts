/**
 * Migration runner core. No filesystem or network access here: the CLI in scripts/migrate.ts supplies a
 * connected client and the file contents, so ordering, locking and the pooler refusal are unit testable.
 */

export interface MigrationClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}
export type MigrationFile = { name: string; sql: string };

/** Constant key for pg_advisory_xact_lock; only the migrate script takes it ("ATLR"). */
export const MIGRATION_LOCK_KEY = 0x41544c52;

/** Throws unless the URL is usable for DDL: parseable and not a PgBouncer pooler host. Never echoes the URL. */
export function assertDirectUrl(connectionString: string | undefined): string {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED is required");
  let host: string;
  try {
    host = new URL(connectionString).hostname;
  } catch {
    throw new Error("DATABASE_URL_UNPOOLED is not a valid URL");
  }
  if (host.includes("-pooler")) throw new Error("DATABASE_URL_UNPOOLED points at a pooler host; use the direct connection");
  return connectionString;
}

/** `.sql` files in plain code-unit order, so 0001_ sorts before 0002_ regardless of locale. */
export function orderMigrationNames(names: readonly string[]): string[] {
  return names.filter((n) => n.endsWith(".sql")).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Applies each unapplied file in the given order, each in its own transaction under an advisory lock.
 * Returns the names applied. Rolls back and rethrows on the first failure.
 */
export async function runMigrations(client: MigrationClient, files: readonly MigrationFile[]): Promise<string[]> {
  const ordered = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const applied: string[] = [];
  for (const file of ordered) {
    await client.query("begin");
    try {
      await client.query("select pg_advisory_xact_lock($1)", [MIGRATION_LOCK_KEY]);
      await client.query(
        "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
      );
      const { rows } = await client.query("select name from schema_migrations where name = $1", [file.name]);
      if (rows.length === 0) {
        await client.query(file.sql);
        await client.query("insert into schema_migrations (name) values ($1)", [file.name]);
        applied.push(file.name);
      }
      await client.query("commit");
    } catch (e) {
      await client.query("rollback").catch(() => undefined);
      throw e;
    }
  }
  return applied;
}

/**
 * pnpm --filter @atelier/api migrate
 * Applies apps/api/migrations/*.sql over DATABASE_URL_UNPOOLED. Never run at Function startup.
 * Prints migration names and SQLSTATE codes only, never connection strings or values.
 */
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { withVerifiedTls } from "../src/db-url.ts";
import { assertDirectUrl, orderMigrationNames, runMigrations } from "../src/migrate.ts";

async function main(): Promise<void> {
  if (!process.env["DATABASE_URL_UNPOOLED"]) {
    try {
      process.loadEnvFile(fileURLToPath(new URL("../../../.env.local", import.meta.url)));
    } catch {
      // No .env.local: fall through to the required-variable error below.
    }
  }
  const url = assertDirectUrl(process.env["DATABASE_URL_UNPOOLED"]);

  const dir = new URL("../migrations/", import.meta.url);
  const names = orderMigrationNames(await readdir(dir));
  const files = await Promise.all(names.map(async (name) => ({ name, sql: await readFile(new URL(name, dir), "utf8") })));

  const client = new pg.Client({ connectionString: withVerifiedTls(url) });
  await client.connect();
  try {
    const applied = await runMigrations(client, files);
    console.log(applied.length ? `applied: ${applied.join(", ")}` : "up to date");
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch((e: unknown) => {
  const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : null;
  const known = e instanceof Error && /^DATABASE_URL_UNPOOLED/.test(e.message) ? e.message : null;
  console.error(`migrate failed${code ? ` (${code})` : ""}${known ? `: ${known}` : ""}`);
  process.exitCode = 1;
});

import { attachDatabasePool } from "@neon/functions";
import pg from "pg";
import { createApp } from "./app.ts";
import { verifierFromEnv } from "./auth.ts";
import { withVerifiedTls } from "./db-url.ts";
import { createStore } from "./store.ts";

// Neon injects DATABASE_URL (pooled), NEON_AUTH_BASE_URL and NEON_AUTH_JWKS_URL at runtime.
const connectionString = process.env["DATABASE_URL"];
if (!connectionString) throw new Error("DATABASE_URL is required");

// Module scope: one small pool per isolate, reused across requests.
const pool = new pg.Pool({ connectionString: withVerifiedTls(connectionString), max: 5 });
attachDatabasePool(pool);

export default createApp({
  verify: verifierFromEnv(process.env),
  dbInfo: async () => {
    const { rows } = await pool.query<{ database: string; version: string }>(
      "select current_database() as database, current_setting('server_version') as version",
    );
    const row = rows[0];
    if (!row) throw new Error("no rows");
    return { database: row.database, serverVersion: row.version };
  },
  now: () => performance.now(),
  store: createStore({ query: (text, values) => pool.query(text, values) }),
});

/**
 * Atelier API routes. Pure request -> response so tests can drive it with fakes.
 *
 * The URL is public, so every route except OPTIONS-less 404s authenticates first and returns 401
 * before touching Postgres. Only the desktop app's main process calls this, so there is no CORS.
 */

import { normalizeTitle, parseClaudeArtifactUrl } from "./artifact-link.ts";
import type { ProjectInput, Store } from "./store.ts";

export type Caller = { userId: string; email: string | null; name: string | null };

export interface AppDeps {
  /** Verify a Neon Auth JWT. Resolve null for any invalid, expired or foreign token; never throw. */
  verify(token: string): Promise<Caller | null>;
  /** One round trip to Postgres. */
  dbInfo(): Promise<{ database: string; serverVersion: string }>;
  now(): number;
  store: Store;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const unauthorized = (): Response =>
  new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "content-type": "application/json; charset=utf-8", "www-authenticate": "Bearer" },
  });

const MAX_TOKEN_CHARS = 4096;

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer ([A-Za-z0-9._~+/=-]+)$/i.exec(header.trim());
  const token = match?.[1];
  return token && token.length <= MAX_TOKEN_CHARS ? token : null;
}

const MAX_BODY_BYTES = 4096;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// C0/C1 controls, bidi overrides and isolates, line/paragraph separators. Same rule as apps/desktop shared/ipc.ts.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
// /projects/:id, /projects/:id/artifacts, /projects/:id/artifacts/:artifactId
const PROJECT_ROUTE = /^\/projects\/([^/]+)(?:\/(artifacts)(?:\/([^/]+))?)?$/;

class BodyError extends Error {
  constructor(readonly status: 400 | 413) {
    super("bad body");
  }
}

/** Read a JSON object body, refusing more than 4 KB without buffering the rest. */
async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new BodyError(413);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new BodyError(413);
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new BodyError(400);
    return parsed as Record<string, unknown>;
  } catch (e) {
    throw e instanceof BodyError ? e : new BodyError(400);
  }
}

function sqlState(e: unknown): string | null {
  return typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : null;
}

/** A project as sent by the desktop app. Returns null when any field is out of range. */
function parseProject(id: string, name: unknown, createdAt: unknown): ProjectInput | null {
  if (typeof name !== "string" || typeof createdAt !== "string" || createdAt.length > 40) return null;
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 80 || CONTROL.test(trimmed)) return null;
  // Strict ISO 8601 with Z or an offset; Date.parse alone accepts "0" in local time.
  if (!ISO_DATETIME.test(createdAt)) return null;
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms)) return null;
  const year = new Date(ms).getUTCFullYear();
  if (year < 1970 || year > 9999) return null;
  return { id, name: trimmed, createdAt: new Date(ms).toISOString() };
}

export function createApp(deps: AppDeps): (request: Request) => Promise<Response> {
  const dbUnavailable = (route: string, e: unknown): Response => {
    const code = sqlState(e);
    console.error(`[api] ${route} database error${code ? ` (${code})` : ""}`);
    return json({ error: "database unavailable" }, 503);
  };

  async function projectRoute(request: Request, caller: Caller, pathname: string): Promise<Response> {
    const match = PROJECT_ROUTE.exec(pathname);
    const [, rawId, section, rawArtifactId] = match ?? [];
    const id = rawId?.toLowerCase();
    const method = request.method;
    const kind =
      !section && method === "PUT" ? "put"
      : section && !rawArtifactId && method === "GET" ? "list"
      : section && !rawArtifactId && method === "POST" ? "add"
      : section && rawArtifactId && method === "DELETE" ? "remove"
      : null;
    if (!kind || !id || !UUID.test(id)) return json({ error: "not found" }, 404);
    const route = `${method} /projects/:id${section ? "/artifacts" : ""}${rawArtifactId ? "/:artifactId" : ""}`;

    try {
      if (kind === "list") return json({ items: await deps.store.listArtifacts(caller.userId, id) });

      if (kind === "remove") {
        const artifactId = rawArtifactId?.toLowerCase() ?? "";
        if (!UUID.test(artifactId)) return json({ error: "not found" }, 404);
        const removed = await deps.store.removeArtifact(caller.userId, id, artifactId);
        return removed ? new Response(null, { status: 204, headers: { "cache-control": "no-store" } }) : json({ error: "not found" }, 404);
      }

      let body: Record<string, unknown>;
      try {
        body = await readJsonObject(request);
      } catch (e) {
        const status = e instanceof BodyError ? e.status : 400;
        return json({ error: status === 413 ? "body too large" : "invalid json" }, status);
      }

      if (kind === "put") {
        const project = parseProject(id, body["name"], body["createdAt"]);
        if (!project) return json({ error: "invalid project" }, 400);
        await deps.store.upsertProject(caller.userId, project);
        return json({ id: project.id, name: project.name });
      }

      const project = parseProject(id, body["projectName"], body["projectCreatedAt"]);
      if (!project) return json({ error: "invalid project" }, 400);
      const link = parseClaudeArtifactUrl(body["url"]);
      const title = normalizeTitle(body["title"]);
      if (!link || title === undefined) return json({ error: "invalid link" }, 400);
      try {
        const item = await deps.store.addArtifact(caller.userId, project, { claudeId: link.claudeId, url: link.url, title });
        return json(item, 201);
      } catch (e) {
        if (sqlState(e) === "23505") return json({ error: "already linked" }, 409);
        throw e;
      }
    } catch (e) {
      return dbUnavailable(route, e);
    }
  }

  return async (request) => {
    const { pathname: rawPath } = new URL(request.url);
    const pathname = rawPath.replace(/\/+$/, "") || "/";
    const route = `${request.method} ${pathname}`;
    const isProjectRoute = PROJECT_ROUTE.test(pathname);
    if (route !== "GET /health" && route !== "GET /me" && !isProjectRoute) return json({ error: "not found" }, 404);

    const token = bearerToken(request);
    const caller = token ? await deps.verify(token) : null;
    if (!caller) return unauthorized();

    if (route === "GET /me") return json({ userId: caller.userId, email: caller.email, name: caller.name });
    if (isProjectRoute) return projectRoute(request, caller, pathname);

    const started = deps.now();
    try {
      const info = await deps.dbInfo();
      return json({ ok: true, userId: caller.userId, ...info, latencyMs: Math.round(deps.now() - started) });
    } catch (e) {
      const code = sqlState(e);
      console.error(`[api] /health database error${code ? ` (${code})` : ""}`);
      return json({ ok: false, error: "database unavailable" }, 503);
    }
  };
}

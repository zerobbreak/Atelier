import { z } from "zod";
import { parseClaudeArtifactUrl, type ApiHealth, type ArtifactsList, type LinkedArtifact } from "../shared/ipc.ts";
import { NotSignedInError, type Account } from "./account.ts";
import { UserFacingError } from "./projects.ts";

/**
 * Calls Atelier's Neon Function. The Function holds the database credentials; this side only ever
 * holds a short-lived Neon Auth JWT, so a packaged install carries no database secret.
 */

const REQUEST_TIMEOUT_MS = 20_000;

const healthSchema = z.looseObject({
  ok: z.literal(true),
  userId: z.string(),
  database: z.string(),
  serverVersion: z.string(),
  latencyMs: z.number(),
});

/** What main knows about a project, read from its atelier.json. The renderer never supplies these. */
export type ProjectRef = { id: string; name: string; createdAt: string };

/**
 * Not used by the app today: artifact links are stored in the project folder (see local-artifacts.ts).
 * Kept for a later, optional cloud sync, which adds the account states to the local result.
 */
export type CloudArtifactsList = ArtifactsList | { state: "not-configured" } | { state: "signed-out" };

/** The only error text that reaches the renderer from the artifact routes. Never raw HTTP, URLs or tokens. */
export const ARTIFACT_MESSAGES = {
  invalidLink: "Paste a claude.ai artifact link, like https://claude.ai/artifact/…",
  alreadyLinked: "That artifact is already linked to this project",
  signedOut: "Sign in to your Atelier account to link artifacts",
  notConfigured: "Atelier accounts aren't set up in this build",
  unreachable: "Couldn't reach Atelier's server",
  alreadyRemoved: "That artifact was already removed",
  unexpected: "Atelier's server sent an unexpected response",
  invalidProject: "This project's name can't be saved to your account. Rename the project and try again.",
} as const;

const artifactItemSchema = z.looseObject({
  id: z.uuid(),
  claudeId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  // The renderer opens this link, so a server that returns anything else is not trusted.
  url: z.string().max(2048).refine((u) => parseClaudeArtifactUrl(u) !== null),
  title: z.string().max(200).nullable(),
  addedAt: z.string().max(64),
});
const artifactListSchema = z.looseObject({ items: z.array(artifactItemSchema).max(1000) });

const pickArtifact = (a: z.infer<typeof artifactItemSchema>): LinkedArtifact => ({
  id: a.id,
  claudeId: a.claudeId,
  url: parseClaudeArtifactUrl(a.url)!.url,
  title: a.title,
  addedAt: a.addedAt,
});

/** Turns anything thrown while calling the Function into a message that is safe to show. */
function toUserFacing(e: unknown): UserFacingError {
  if (e instanceof NotSignedInError) return new UserFacingError(ARTIFACT_MESSAGES.signedOut);
  if (e instanceof UserFacingError) return e;
  return new UserFacingError(ARTIFACT_MESSAGES.unreachable);
}

export interface ApiClientDeps {
  /** Function base URL, e.g. https://br-x-api.compute....neon.tech. Null = not configured. */
  apiBaseUrl: string | null;
  account: Pick<Account, "getJwt">;
  fetch: typeof fetch;
}

export function createApiClient(deps: ApiClientDeps) {
  const base = deps.apiBaseUrl?.replace(/\/+$/, "") ?? null;

  /** Request with the caller's JWT. On a 401, fetch a fresh JWT once and retry. */
  async function send(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<Response> {
    if (!base) throw new Error("not configured");
    let res: Response | null = null;
    for (const forceRefresh of [false, true]) {
      const token = await deps.account.getJwt({ forceRefresh });
      res = await deps.fetch(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.status !== 401) return res;
    }
    return res!;
  }

  const artifactsPath = (project: ProjectRef): string => `/projects/${encodeURIComponent(project.id)}/artifacts`;

  return {
    async health(): Promise<ApiHealth> {
      if (!base) return { state: "not-configured" };
      try {
        const res = await send("GET", "/health");
        if (res.status === 401) return { state: "signed-out" };
        if (!res.ok) return { state: "error", message: `Atelier's server had a problem (${res.status})` };
        const parsed = healthSchema.safeParse(await res.json().catch(() => null));
        if (!parsed.success) return { state: "error", message: "Unexpected response from Atelier's server" };
        const { userId, database, serverVersion, latencyMs } = parsed.data;
        return { state: "ok", userId, database, serverVersion, latencyMs };
      } catch (e) {
        if (e instanceof NotSignedInError) return { state: "signed-out" };
        if (e instanceof Error && e.name === "UserFacingError") return { state: "error", message: e.message };
        return { state: "error", message: "Couldn't reach Atelier's server" };
      }
    },

    /**
     * Best-effort copy of the project into Neon so artifacts can hang off it. Skipped when not configured or
     * signed out. Never rejects, never logs: callers must not depend on it.
     */
    async mirrorProject(project: ProjectRef): Promise<void> {
      if (!base) return;
      try {
        const res = await send("PUT", `/projects/${encodeURIComponent(project.id)}`, {
          name: project.name,
          createdAt: project.createdAt,
        });
        await res.body?.cancel().catch(() => undefined);
      } catch {
        // Offline, signed out, bad response: the project still works locally.
      }
    },

    artifacts: {
      async list(project: ProjectRef): Promise<CloudArtifactsList> {
        if (!base) return { state: "not-configured" };
        let res: Response;
        try {
          res = await send("GET", artifactsPath(project));
        } catch (e) {
          if (e instanceof NotSignedInError) return { state: "signed-out" };
          return { state: "error", message: toUserFacing(e).message };
        }
        if (res.status === 401) return { state: "signed-out" };
        if (!res.ok) return { state: "error", message: ARTIFACT_MESSAGES.unreachable };
        const parsed = artifactListSchema.safeParse(await res.json().catch(() => null));
        if (!parsed.success) return { state: "error", message: ARTIFACT_MESSAGES.unexpected };
        return { state: "ok", items: parsed.data.items.map(pickArtifact) };
      },

      async add(project: ProjectRef, input: { url: string; title?: string | undefined }): Promise<LinkedArtifact> {
        if (!base) throw new UserFacingError(ARTIFACT_MESSAGES.notConfigured);
        let res: Response;
        try {
          res = await send("POST", artifactsPath(project), {
            projectName: project.name,
            projectCreatedAt: project.createdAt,
            url: input.url,
            ...(input.title ? { title: input.title } : {}),
          });
        } catch (e) {
          throw toUserFacing(e);
        }
        switch (res.status) {
          case 201: {
            const parsed = artifactItemSchema.safeParse(await res.json().catch(() => null));
            if (!parsed.success) throw new UserFacingError(ARTIFACT_MESSAGES.unexpected);
            return pickArtifact(parsed.data);
          }
          case 409:
            throw new UserFacingError(ARTIFACT_MESSAGES.alreadyLinked);
          case 400: {
            const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
            throw new UserFacingError(
              body?.error === "invalid project" ? ARTIFACT_MESSAGES.invalidProject : ARTIFACT_MESSAGES.invalidLink,
            );
          }
          case 401:
            throw new UserFacingError(ARTIFACT_MESSAGES.signedOut);
          default: // 404, 413, 429, 5xx...
            throw new UserFacingError(ARTIFACT_MESSAGES.unreachable);
        }
      },

      async remove(project: ProjectRef, artifactId: string): Promise<void> {
        if (!base) throw new UserFacingError(ARTIFACT_MESSAGES.notConfigured);
        let res: Response;
        try {
          res = await send("DELETE", `${artifactsPath(project)}/${encodeURIComponent(artifactId)}`);
        } catch (e) {
          throw toUserFacing(e);
        }
        switch (res.status) {
          case 204:
            return;
          case 404:
            throw new UserFacingError(ARTIFACT_MESSAGES.alreadyRemoved);
          case 401:
            throw new UserFacingError(ARTIFACT_MESSAGES.signedOut);
          default:
            throw new UserFacingError(ARTIFACT_MESSAGES.unreachable);
        }
      },
    },
  };
}

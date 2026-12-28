import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Caller } from "./app.ts";

/**
 * Neon Auth (Managed Better Auth) JWTs: EdDSA, 15 minute expiry, iss and aud both equal the Auth URL's
 * origin (checked against the live service on 2026-12-18). Pin all three.
 */
export function createVerifier(opts: { jwks: JWTVerifyGetKey; issuer: string }): (token: string) => Promise<Caller | null> {
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, opts.jwks, {
        issuer: opts.issuer,
        audience: opts.issuer,
        algorithms: ["EdDSA"],
        requiredClaims: ["sub", "exp"],
      });
      // owner_id is capped at 128 characters in the schema; a longer sub would fail every write.
      if (typeof payload.sub !== "string" || payload.sub.length === 0 || payload.sub.length > 128) return null;
      return {
        userId: payload.sub,
        email: typeof payload["email"] === "string" ? payload["email"] : null,
        name: typeof payload["name"] === "string" ? payload["name"] : null,
      };
    } catch {
      return null;
    }
  };
}

/** Verifier from the env Neon injects into Functions when Auth is enabled. */
export function verifierFromEnv(env: NodeJS.ProcessEnv): (token: string) => Promise<Caller | null> {
  const jwksUrl = env["NEON_AUTH_JWKS_URL"];
  const baseUrl = env["NEON_AUTH_BASE_URL"];
  if (!jwksUrl || !baseUrl) throw new Error("NEON_AUTH_JWKS_URL and NEON_AUTH_BASE_URL are required");
  return createVerifier({ jwks: createRemoteJWKSet(new URL(jwksUrl)), issuer: new URL(baseUrl).origin });
}

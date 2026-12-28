import { promises as fs } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { AccountStatus, AccountUser, SignInInput, SignUpInput } from "../shared/ipc.ts";
import { UserFacingError } from "./projects.ts";

/**
 * Atelier account = Neon Auth (Managed Better Auth), driven from the main process over its REST API.
 *
 * - The session credential is Better Auth's `__Secure-neon-auth.session_token` cookie. It never reaches
 *   the renderer. On disk it is only ever stored encrypted with Electron safeStorage (OS keychain /
 *   DPAPI); if encryption is unavailable it lives in memory for this run only.
 * - The 15 minute JWT the Function needs comes from GET /token and is kept in memory only.
 * - Neon Auth refuses sign-in/up/out without a trusted Origin (null, file:// and custom schemes are
 *   rejected; localhost is pre-approved). The main process isn't a browser, so it sends AUTH_ORIGIN
 *   itself, as Neon's troubleshooting guide shows for server code. For production, register an https
 *   origin you own with `neon neon-auth domain add` and set it at build time.
 */

export const SESSION_COOKIE = "__Secure-neon-auth.session_token";
const SESSION_FILE = "neon-session.bin";
const JWT_REFRESH_MARGIN_MS = 60_000;
const REQUEST_TIMEOUT_MS = 20_000;

/** OS-backed encryption (Electron safeStorage's async API). */
export interface SecretBox {
  /** False when there's no real OS keystore (e.g. Linux "basic_text"): the session then isn't persisted. */
  isAvailable(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  /** shouldReEncrypt: the OS key rotated, so write the value back with the current key. */
  decrypt(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface AccountDeps {
  /** Neon Auth base URL including its path, e.g. https://ep-x.neonauth.../neondb/auth. Null = not configured. */
  authBaseUrl: string | null;
  authOrigin: string;
  userDataDir: string;
  secretBox: SecretBox;
  fetch: typeof fetch;
  now(): number;
}

const userSchema = z.looseObject({
  id: z.string().min(1),
  email: z.string(),
  name: z.string().catch(""),
  emailVerified: z.boolean().catch(false),
});
const sessionSchema = z.looseObject({ user: userSchema }).nullable();
const tokenSchema = z.looseObject({ token: z.string().min(20) });
const authErrorSchema = z.looseObject({ code: z.string().optional() });

const pickUser = (u: z.infer<typeof userSchema>): AccountUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  emailVerified: u.emailVerified,
});

/** Messages for Neon Auth error codes seen on the live service. Anything else gets a generic message. */
function messageFor(code: string | undefined, fallback: string): string {
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Wrong email or password";
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "An account with that email already exists";
    case "PASSWORD_TOO_SHORT":
      return "Password must be at least 8 characters";
    case "PASSWORD_TOO_LONG":
      return "Password must be at most 128 characters";
    case "INVALID_EMAIL":
    case "VALIDATION_ERROR":
      return "Enter a valid email address";
    default:
      return fallback;
  }
}

/** The session cookie value from a response's Set-Cookie headers, or null. */
export function sessionCookieFrom(res: Response): string | null {
  for (const line of res.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq > 0 && pair.slice(0, eq).trim() === SESSION_COOKIE) {
      const value = pair.slice(eq + 1).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

function jwtExpiryMs(token: string): number | null {
  try {
    const [, payload] = token.split(".");
    if (!payload) return null;
    const exp: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).exp;
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export class NotSignedInError extends Error {
  constructor() {
    super("Not signed in to an Atelier account");
    this.name = "NotSignedInError";
  }
}

export function createAccount(deps: AccountDeps) {
  const base = deps.authBaseUrl?.replace(/\/+$/, "") ?? null;
  const sessionPath = join(deps.userDataDir, SESSION_FILE);
  let session: string | null | undefined; // undefined = not loaded from disk yet
  let jwt: { token: string; expiresAt: number } | null = null;

  async function loadSession(): Promise<string | null> {
    if (session !== undefined) return session;
    session = null;
    if (!(await deps.secretBox.isAvailable())) return session;
    try {
      const { result, shouldReEncrypt } = await deps.secretBox.decrypt(await fs.readFile(sessionPath));
      session = result || null;
      if (session && shouldReEncrypt) await saveSession(session);
    } catch (e) {
      // Missing, or unreadable on this machine/user: treat as signed out. Never log the contents.
      const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : null;
      if (code !== "ENOENT") console.warn(`[account] couldn't restore the saved session: ${e instanceof Error ? e.name : "unknown error"}${code ? ` (${code})` : ""}`);
      session = null;
    }
    return session;
  }

  async function saveSession(value: string | null): Promise<void> {
    session = value;
    jwt = null;
    if (value === null) {
      await fs.rm(sessionPath, { force: true }).catch(() => undefined);
      return;
    }
    // Never write the credential in plaintext. Without OS encryption it stays in memory for this run.
    if (!(await deps.secretBox.isAvailable())) return;
    await fs.mkdir(deps.userDataDir, { recursive: true });
    await fs.writeFile(sessionPath, await deps.secretBox.encrypt(value), { mode: 0o600 });
  }

  async function call(path: string, init: { method?: "GET" | "POST"; body?: unknown; withSession?: boolean } = {}) {
    if (!base) throw new Error("not configured");
    const headers: Record<string, string> = { accept: "application/json" };
    if (init.method === "POST") {
      headers["content-type"] = "application/json";
      headers["origin"] = deps.authOrigin;
    }
    if (init.withSession) {
      const s = await loadSession();
      if (!s) throw new NotSignedInError();
      headers["cookie"] = `${SESSION_COOKIE}=${s}`;
    }
    try {
      return await deps.fetch(`${base}${path}`, {
        method: init.method ?? "GET",
        headers,
        ...(init.method === "POST" ? { body: JSON.stringify(init.body ?? {}) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      if (e instanceof NotSignedInError) throw e;
      throw new UserFacingError("Couldn't reach Atelier's account service");
    }
  }

  async function signInLike(path: "/sign-up/email" | "/sign-in/email", body: object, fallback: string): Promise<AccountStatus> {
    if (!base) return { state: "not-configured" };
    const res = await call(path, { method: "POST", body });
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const parsed = authErrorSchema.safeParse(data);
      throw new UserFacingError(messageFor(parsed.success ? parsed.data.code : undefined, fallback));
    }
    const cookie = sessionCookieFrom(res);
    const user = z.looseObject({ user: userSchema }).safeParse(data);
    if (!cookie || !user.success) throw new UserFacingError("Unexpected response from Atelier's account service");
    await saveSession(cookie);
    return { state: "signed-in", user: pickUser(user.data.user) };
  }

  return {
    async status(): Promise<AccountStatus> {
      if (!base) return { state: "not-configured" };
      if (!(await loadSession())) return { state: "signed-out" };
      let res: Response;
      try {
        res = await call("/get-session", { withSession: true });
      } catch (e) {
        if (e instanceof UserFacingError) return { state: "error", message: e.message };
        return { state: "signed-out" };
      }
      if (!res.ok) return { state: "error", message: "Atelier's account service had a problem" };
      const parsed = sessionSchema.safeParse(await res.json().catch(() => undefined));
      if (!parsed.success) return { state: "error", message: "Unexpected response from Atelier's account service" };
      if (parsed.data === null) {
        await saveSession(null); // expired or revoked on the server
        return { state: "signed-out" };
      }
      return { state: "signed-in", user: pickUser(parsed.data.user) };
    },

    signUp: (input: SignUpInput) => signInLike("/sign-up/email", input, "Couldn't create the account"),
    signIn: (input: SignInInput) => signInLike("/sign-in/email", input, "Couldn't sign in"),

    async signOut(): Promise<AccountStatus> {
      if (base && (await loadSession())) {
        // Best effort: end the session server-side. Local sign-out happens regardless.
        await call("/sign-out", { method: "POST", withSession: true }).catch(() => undefined);
      }
      await saveSession(null);
      return base ? { state: "signed-out" } : { state: "not-configured" };
    },

    /** A JWT for the Function, refreshed shortly before it expires. Throws NotSignedInError if there's no session. */
    async getJwt(opts: { forceRefresh?: boolean } = {}): Promise<string> {
      if (!opts.forceRefresh && jwt && jwt.expiresAt - JWT_REFRESH_MARGIN_MS > deps.now()) return jwt.token;
      const res = await call("/token", { withSession: true });
      if (res.status === 401) {
        await saveSession(null);
        throw new NotSignedInError();
      }
      const parsed = tokenSchema.safeParse(await res.json().catch(() => null));
      if (!res.ok || !parsed.success) throw new UserFacingError("Couldn't get a token from Atelier's account service");
      const expiresAt = jwtExpiryMs(parsed.data.token) ?? deps.now() + 5 * 60_000;
      jwt = { token: parsed.data.token, expiresAt };
      return jwt.token;
    },
  };
}

export type Account = ReturnType<typeof createAccount>;

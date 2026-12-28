import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAccount, NotSignedInError, SESSION_COOKIE, type SecretBox } from "./account.ts";

const BASE = "https://ep-x.neonauth.example/neondb/auth";
const USER = { id: "u1", email: "a@b.co", name: "Ada", emailVerified: false, role: "user", image: null };
const COOKIE_VALUE = "sess.signature%2B";
const jwtWithExp = (expSec: number) =>
  `h.${Buffer.from(JSON.stringify({ sub: "u1", exp: expSec })).toString("base64url")}.sig-${expSec}-padpadpad`;

const json = (body: unknown, status = 200, setCookie?: string) => {
  const headers = new Headers({ "content-type": "application/json" });
  if (setCookie) headers.append("set-cookie", setCookie);
  return new Response(JSON.stringify(body), { status, headers });
};

const box = (available = true): SecretBox => ({
  isAvailable: async () => available,
  encrypt: async (s) => Buffer.from(`enc:${Buffer.from(s).toString("base64")}`),
  decrypt: async (b) => {
    const t = b.toString();
    if (!t.startsWith("enc:")) throw new Error("bad");
    return { result: Buffer.from(t.slice(4), "base64").toString(), shouldReEncrypt: false };
  },
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "atelier-account-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function setup(opts: { available?: boolean; now?: number } = {}) {
  const now = { t: opts.now ?? 1_000_000_000_000 };
  const fetch = vi.fn<typeof globalThis.fetch>();
  const make = () =>
    createAccount({
      authBaseUrl: `${BASE}/`,
      authOrigin: "http://localhost",
      userDataDir: dir,
      secretBox: box(opts.available ?? true),
      fetch,
      now: () => now.t,
    });
  return { fetch, account: make(), make, now };
}
const signedIn = () => json({ token: "raw", user: USER }, 200, `${SESSION_COOKIE}=${COOKIE_VALUE}; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`);
const headersOf = (init: RequestInit | undefined) => new Headers(init?.headers);

describe("account", () => {
  it("is not-configured without an Auth URL", async () => {
    const account = createAccount({ authBaseUrl: null, authOrigin: "x", userDataDir: dir, secretBox: box(), fetch: vi.fn(), now: Date.now });
    expect(await account.status()).toEqual({ state: "not-configured" });
    expect(await account.signIn({ email: "a@b.co", password: "x" })).toEqual({ state: "not-configured" });
  });

  it("signs in with an Origin, stores the session cookie encrypted, and restores it in a new process", async () => {
    const { fetch, account, make } = setup();
    fetch.mockResolvedValueOnce(signedIn());
    expect(await account.signIn({ email: "a@b.co", password: "pw" })).toEqual({
      state: "signed-in",
      user: { id: "u1", email: "a@b.co", name: "Ada", emailVerified: false },
    });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`${BASE}/sign-in/email`);
    expect(headersOf(init).get("origin")).toBe("http://localhost");
    expect(init?.redirect).toBe("error");

    const onDisk = await readFile(join(dir, "neon-session.bin"), "utf8");
    expect(onDisk).not.toContain(COOKIE_VALUE);
    if (process.platform !== "win32") expect((await stat(join(dir, "neon-session.bin"))).mode & 0o077).toBe(0);

    // "Restart": a fresh account instance reads the encrypted file and sends the cookie back.
    const restarted = make();
    fetch.mockResolvedValueOnce(json({ session: { id: "s" }, user: USER }));
    expect(await restarted.status()).toMatchObject({ state: "signed-in" });
    expect(headersOf(fetch.mock.calls[1]![1]).get("cookie")).toBe(`${SESSION_COOKIE}=${COOKIE_VALUE}`);
  });

  it("never writes the session to disk when OS encryption is unavailable", async () => {
    const { fetch, account, make } = setup({ available: false });
    fetch.mockResolvedValueOnce(signedIn());
    await account.signIn({ email: "a@b.co", password: "pw" });
    await expect(stat(join(dir, "neon-session.bin"))).rejects.toThrow();
    expect(await make().status()).toEqual({ state: "signed-out" });
  });

  it.each([
    [401, "INVALID_EMAIL_OR_PASSWORD", "Wrong email or password"],
    [422, "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", "An account with that email already exists"],
    [400, "PASSWORD_TOO_SHORT", "Password must be at least 8 characters"],
    [500, "SOMETHING_NEW", "Couldn't create the account"],
  ])("maps a %i %s to a user-facing message", async (status, code, message) => {
    const { fetch, account } = setup();
    fetch.mockResolvedValueOnce(json({ code, message: "raw server text" }, status));
    await expect(account.signUp({ name: "A", email: "a@b.co", password: "pw" })).rejects.toMatchObject({ name: "UserFacingError", message });
  });

  it("reports offline as a user-facing error and keeps the saved session", async () => {
    const { fetch, account } = setup();
    fetch.mockResolvedValueOnce(signedIn());
    await account.signIn({ email: "a@b.co", password: "pw" });
    fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await account.status()).toEqual({ state: "error", message: "Couldn't reach Atelier's account service" });
    fetch.mockResolvedValueOnce(json({ session: {}, user: USER }));
    expect(await account.status()).toMatchObject({ state: "signed-in" });
  });

  it("drops a session the server no longer knows", async () => {
    const { fetch, account } = setup();
    fetch.mockResolvedValueOnce(signedIn());
    await account.signIn({ email: "a@b.co", password: "pw" });
    fetch.mockResolvedValueOnce(json(null));
    expect(await account.status()).toEqual({ state: "signed-out" });
    await expect(stat(join(dir, "neon-session.bin"))).rejects.toThrow();
  });

  it("caches the JWT until a minute before it expires", async () => {
    const { fetch, account, now } = setup();
    fetch.mockResolvedValueOnce(signedIn());
    await account.signIn({ email: "a@b.co", password: "pw" });
    const exp = Math.floor(now.t / 1000) + 900;
    fetch.mockResolvedValueOnce(json({ token: jwtWithExp(exp) }));
    expect(await account.getJwt()).toBe(jwtWithExp(exp));
    expect(await account.getJwt()).toBe(jwtWithExp(exp));
    expect(fetch).toHaveBeenCalledTimes(2);

    now.t += 841_000; // within the refresh margin
    fetch.mockResolvedValueOnce(json({ token: jwtWithExp(exp + 900) }));
    expect(await account.getJwt()).toBe(jwtWithExp(exp + 900));
    expect(fetch.mock.calls[2]![0]).toBe(`${BASE}/token`);
  });

  it("getJwt throws NotSignedInError without a session, and clears it on a 401", async () => {
    const { fetch, account } = setup();
    await expect(account.getJwt()).rejects.toBeInstanceOf(NotSignedInError);
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(signedIn());
    await account.signIn({ email: "a@b.co", password: "pw" });
    fetch.mockResolvedValueOnce(json({}, 401));
    await expect(account.getJwt()).rejects.toBeInstanceOf(NotSignedInError);
    expect(await account.status()).toEqual({ state: "signed-out" });
  });

  it("signs out on the server and locally, even when offline", async () => {
    const { fetch, account } = setup();
    fetch.mockResolvedValueOnce(signedIn());
    await account.signIn({ email: "a@b.co", password: "pw" });
    fetch.mockRejectedValueOnce(new TypeError("offline"));
    expect(await account.signOut()).toEqual({ state: "signed-out" });
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe(`${BASE}/sign-out`);
    expect(headersOf(init).get("cookie")).toContain(SESSION_COOKIE);
    await expect(stat(join(dir, "neon-session.bin"))).rejects.toThrow();
    expect(await account.status()).toEqual({ state: "signed-out" });
  });
});

import { describe, expect, it, vi } from "vitest";
import { createApp, type AppDeps } from "./app.ts";

function setup(over: Partial<AppDeps> = {}) {
  const deps = {
    verify: vi.fn(async (t: string) => (t === "good" ? { userId: "u1", email: "a@b.co", name: "A" } : null)),
    dbInfo: vi.fn(async () => ({ database: "neondb", serverVersion: "18.7" })),
    now: vi.fn(() => 0),
    store: {
      upsertProject: vi.fn(async () => undefined),
      listArtifacts: vi.fn(async () => []),
      addArtifact: vi.fn(async () => Promise.reject(new Error("unused"))),
      removeArtifact: vi.fn(async () => false),
    },
    ...over,
  } satisfies AppDeps;
  const app = createApp(deps);
  const call = (path: string, init: RequestInit = {}) => app(new Request(`https://fn.example${path}`, init));
  return { deps, call };
}
const bearer = (t: string) => ({ headers: { authorization: `Bearer ${t}` } });

describe("api routes", () => {
  it.each([
    ["no header", {}],
    ["bad token", bearer("forged")],
    ["wrong scheme", { headers: { authorization: "Basic good" } }],
    ["oversized token", bearer("a".repeat(5000))],
  ])("returns 401 for %s without touching Postgres", async (_l, init) => {
    const { call, deps } = setup();
    const res = await call("/health", init);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
    expect(deps.dbInfo).not.toHaveBeenCalled();
  });

  it("GET /health runs one query for a verified caller", async () => {
    const { call, deps } = setup();
    const res = await call("/health", bearer("good"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, userId: "u1", database: "neondb", serverVersion: "18.7", latencyMs: 0 });
    expect(deps.dbInfo).toHaveBeenCalledOnce();
  });

  it("GET /me returns the caller from the token only", async () => {
    const { call, deps } = setup();
    const res = await call("/me?userId=someone-else", bearer("good"));
    expect(await res.json()).toEqual({ userId: "u1", email: "a@b.co", name: "A" });
    expect(deps.dbInfo).not.toHaveBeenCalled();
  });

  it("returns 503 with no detail when the database fails", async () => {
    const err = Object.assign(new Error("password authentication failed for npg_secret"), { code: "28P01" });
    const { call } = setup({ dbInfo: vi.fn(async () => Promise.reject(err)) });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await call("/health", bearer("good"));
    expect(res.status).toBe(503);
    expect(await res.text()).not.toMatch(/npg_|password/);
  });

  it("404s unknown routes and methods before auth", async () => {
    const { call, deps } = setup();
    expect((await call("/")).status).toBe(404);
    expect((await call("/health", { method: "POST", ...bearer("good") })).status).toBe(404);
    expect(deps.verify).not.toHaveBeenCalled();
  });
});

describe("project and artifact routes", () => {
  const PID = "11111111-1111-4111-8111-111111111111";
  const AID = "22222222-2222-4222-8222-222222222222";
  const item = { id: AID, claudeId: "abc-12345", url: "https://claude.ai/artifact/abc-12345", title: "T", addedAt: "2026-02-03T00:00:00.000Z" };
  const json = (method: string, body: unknown) => ({
    method,
    headers: { authorization: "Bearer good", "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const authed = (method: string) => ({ method, headers: { authorization: "Bearer good" } });
  const project = { name: "Demo", createdAt: "2026-01-02T03:04:05Z" };
  const link = { projectName: "Demo", projectCreatedAt: "2026-01-02T03:04:05Z", url: "https://claude.ai/artifact/abc-12345?x=1", title: " T " };

  it.each([
    ["PUT", `/projects/${PID}`],
    ["GET", `/projects/${PID}/artifacts`],
    ["POST", `/projects/${PID}/artifacts`],
    ["DELETE", `/projects/${PID}/artifacts/${AID}`],
    ["PUT", "/projects/not-a-uuid"],
  ])("%s %s returns 401 before any store call", async (method, path) => {
    const { call, deps } = setup();
    const res = await call(path, { method, headers: { authorization: "Bearer forged" }, body: method === "PUT" || method === "POST" ? "{}" : undefined });
    expect(res.status).toBe(401);
    for (const fn of Object.values(deps.store)) expect(fn).not.toHaveBeenCalled();
  });

  it("PUT upserts under the token's user, trimming the name and ignoring owner fields in the body", async () => {
    const { call, deps } = setup();
    const res = await call(`/projects/${PID.toUpperCase()}`, json("PUT", { ...project, name: "  Demo ", ownerId: "evil", owner_id: "evil" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: PID, name: "Demo" });
    expect(deps.store.upsertProject).toHaveBeenCalledWith("u1", { id: PID, name: "Demo", createdAt: "2026-01-02T03:04:05.000Z" });
  });

  it.each([
    ["empty name", { name: "  ", createdAt: "2026-01-02T03:04:05Z" }],
    ["long name", { name: "a".repeat(81), createdAt: "2026-01-02T03:04:05Z" }],
    ["control char", { name: "a\u0000b", createdAt: "2026-01-02T03:04:05Z" }],
    ["bad date", { name: "ok", createdAt: "yesterday" }],
    ["bare number date", { name: "ok", createdAt: "0" }],
    ["date without zone", { name: "ok", createdAt: "2026-01-02T03:04:05" }],
    ["year before 1970", { name: "ok", createdAt: "0000-01-01T00:00:00Z" }],
    ["bidi override", { name: "a\u202Eb", createdAt: "2026-01-02T03:04:05Z" }],
    ["C1 control", { name: "a\u0085b", createdAt: "2026-01-02T03:04:05Z" }],
    ["non-string date", { name: "ok", createdAt: 5 }],
    ["missing", {}],
  ])("PUT rejects %s with 400", async (_l, body) => {
    const { call, deps } = setup();
    const res = await call(`/projects/${PID}`, json("PUT", body));
    expect(res.status).toBe(400);
    expect(deps.store.upsertProject).not.toHaveBeenCalled();
  });

  it("returns 404 for a bad uuid or artifact id after authenticating", async () => {
    const { call, deps } = setup();
    expect((await call("/projects/nope", json("PUT", project))).status).toBe(404);
    expect((await call("/projects/nope/artifacts", authed("GET"))).status).toBe(404);
    expect((await call(`/projects/${PID}/artifacts/nope`, authed("DELETE"))).status).toBe(404);
    expect(deps.verify).toHaveBeenCalledTimes(3);
    for (const fn of Object.values(deps.store)) expect(fn).not.toHaveBeenCalled();
  });

  it("404s a known path with the wrong method", async () => {
    const { call } = setup();
    expect((await call(`/projects/${PID}`, authed("GET"))).status).toBe(404);
    expect((await call(`/projects/${PID}/artifacts`, authed("DELETE"))).status).toBe(404);
  });

  it("GET lists the caller's items", async () => {
    const { call, deps } = setup({ store: { ...setup().deps.store, listArtifacts: vi.fn(async () => [item]) } });
    const res = await call(`/projects/${PID}/artifacts`, authed("GET"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [item] });
    expect(deps.store.listArtifacts).toHaveBeenCalledWith("u1", PID);
  });

  it("GET returns an empty list for an unmirrored project", async () => {
    const { call } = setup();
    expect(await (await call(`/projects/${PID}/artifacts`, authed("GET"))).json()).toEqual({ items: [] });
  });

  it("POST adds a normalised link and answers 201 with the item", async () => {
    const { call, deps } = setup({ store: { ...setup().deps.store, addArtifact: vi.fn(async () => item) } });
    const res = await call(`/projects/${PID}/artifacts`, json("POST", link));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(item);
    expect(deps.store.addArtifact).toHaveBeenCalledWith(
      "u1",
      { id: PID, name: "Demo", createdAt: "2026-01-02T03:04:05.000Z" },
      { claudeId: "abc-12345", url: "https://claude.ai/artifact/abc-12345", title: "T" },
    );
  });

  it.each([
    ["foreign host", { url: "https://evil.com/artifact/abc-12345" }],
    ["http", { url: "http://claude.ai/artifact/abc-12345" }],
    ["missing url", { url: undefined }],
    ["long title", { title: "a".repeat(201) }],
  ])("POST rejects %s with 400 invalid link", async (_l, patch) => {
    const { call, deps } = setup();
    const res = await call(`/projects/${PID}/artifacts`, json("POST", { ...link, ...patch }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid link" });
    expect(deps.store.addArtifact).not.toHaveBeenCalled();
  });

  it("POST rejects a bad project block and an empty title becomes null", async () => {
    const { call, deps } = setup({ store: { ...setup().deps.store, addArtifact: vi.fn(async () => item) } });
    expect((await call(`/projects/${PID}/artifacts`, json("POST", { ...link, projectName: "" }))).status).toBe(400);
    await call(`/projects/${PID}/artifacts`, json("POST", { ...link, title: "   " }));
    expect(vi.mocked(deps.store.addArtifact).mock.calls[0]?.[2].title).toBeNull();
  });

  it("POST answers 409 on a unique violation", async () => {
    const dup = Object.assign(new Error("duplicate key value"), { code: "23505" });
    const { call } = setup({ store: { ...setup().deps.store, addArtifact: vi.fn(async () => Promise.reject(dup)) } });
    const res = await call(`/projects/${PID}/artifacts`, json("POST", link));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already linked" });
  });

  it("enforces the 4 KB body cap and JSON parsing", async () => {
    const { call, deps } = setup();
    const big = await call(`/projects/${PID}`, json("PUT", JSON.stringify({ ...project, pad: "x".repeat(5000) })));
    expect(big.status).toBe(413);
    const declared = await call(`/projects/${PID}`, { ...json("PUT", "{}"), headers: { authorization: "Bearer good", "content-length": "99999" } });
    expect(declared.status).toBe(413);
    expect((await call(`/projects/${PID}`, json("PUT", "{not json"))).status).toBe(400);
    expect((await call(`/projects/${PID}`, json("PUT", "[1]"))).status).toBe(400);
    expect((await call(`/projects/${PID}`, { method: "PUT", headers: { authorization: "Bearer good" } })).status).toBe(400);
    expect(deps.store.upsertProject).not.toHaveBeenCalled();
  });

  it("DELETE answers 204, or 404 when no row matched this owner", async () => {
    const { call, deps } = setup({ store: { ...setup().deps.store, removeArtifact: vi.fn(async () => true) } });
    const ok = await call(`/projects/${PID}/artifacts/${AID}`, authed("DELETE"));
    expect(ok.status).toBe(204);
    expect(await ok.text()).toBe("");
    expect(deps.store.removeArtifact).toHaveBeenCalledWith("u1", PID, AID);
    const miss = setup();
    expect((await miss.call(`/projects/${PID}/artifacts/${AID}`, authed("DELETE"))).status).toBe(404);
  });

  it("maps database errors to 503 and logs only the SQLSTATE", async () => {
    const err = Object.assign(new Error("password for npg_secret failed"), { code: "28P01" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { call } = setup({ store: { ...setup().deps.store, listArtifacts: vi.fn(async () => Promise.reject(err)) } });
    const res = await call(`/projects/${PID}/artifacts`, authed("GET"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "database unavailable" });
    const logged = spy.mock.calls.flat().join(" ");
    expect(logged).toContain("28P01");
    expect(logged).not.toMatch(/npg_|password/);
    spy.mockRestore();
  });
});

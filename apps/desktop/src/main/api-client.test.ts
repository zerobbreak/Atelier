import { describe, expect, it, vi } from "vitest";
import { NotSignedInError } from "./account.ts";
import { ARTIFACT_MESSAGES, createApiClient, type ProjectRef } from "./api-client.ts";
import { UserFacingError } from "./projects.ts";

const ok = { ok: true, userId: "u1", database: "neondb", serverVersion: "18.7", latencyMs: 4 };
const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const getJwt = vi.fn(async ({ forceRefresh = false }: { forceRefresh?: boolean } = {}) => (forceRefresh ? "fresh" : "cached"));
  return { fetch, getJwt, client: createApiClient({ apiBaseUrl: "https://fn.example/", account: { getJwt }, fetch }) };
}

describe("api client", () => {
  it("is not-configured without a Function URL", async () => {
    const client = createApiClient({ apiBaseUrl: null, account: { getJwt: vi.fn() }, fetch: vi.fn() });
    expect(await client.health()).toEqual({ state: "not-configured" });
  });

  it("sends the JWT as a bearer token", async () => {
    const { fetch, client } = setup();
    fetch.mockResolvedValueOnce(res(ok));
    expect(await client.health()).toEqual({ state: "ok", userId: "u1", database: "neondb", serverVersion: "18.7", latencyMs: 4 });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://fn.example/health");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer cached");
  });

  it("refreshes the JWT once on a 401, then reports signed-out", async () => {
    const { fetch, getJwt, client } = setup();
    fetch.mockResolvedValueOnce(res({}, 401)).mockResolvedValueOnce(res(ok));
    expect(await client.health()).toMatchObject({ state: "ok" });
    expect(getJwt).toHaveBeenLastCalledWith({ forceRefresh: true });

    fetch.mockResolvedValue(res({}, 401));
    expect(await client.health()).toEqual({ state: "signed-out" });
  });

  it("maps no session, server errors and network errors", async () => {
    const { fetch, getJwt, client } = setup();
    getJwt.mockRejectedValueOnce(new NotSignedInError());
    expect(await client.health()).toEqual({ state: "signed-out" });
    fetch.mockResolvedValueOnce(res({ ok: false }, 503));
    expect(await client.health()).toEqual({ state: "error", message: "Atelier's server had a problem (503)" });
    fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await client.health()).toEqual({ state: "error", message: "Couldn't reach Atelier's server" });
  });
});

const project: ProjectRef = { id: "0b6a7a34-5d0a-4d0e-9c43-6a0f4c8a2b11", name: "Harbor", createdAt: "2026-12-01T10:00:00.000Z" };
const artifactId = "6f1c2b0e-2f61-4a8c-9a53-0d7c1f4b9e21";
const item = {
  id: artifactId,
  claudeId: "BxcXRdgsPuZtBD1L5L9Q5C",
  url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C",
  title: null,
  addedAt: "2026-12-18T10:00:00.000Z",
};

describe("api client: send", () => {
  it("sends the method, a JSON body and the bearer token, and retries a 401 once with the same body", async () => {
    const { fetch, getJwt, client } = setup();
    fetch.mockResolvedValueOnce(res({}, 401)).mockResolvedValueOnce(res({ id: project.id, name: project.name }));
    await client.mirrorProject(project);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(getJwt).toHaveBeenLastCalledWith({ forceRefresh: true });
    for (const [url, init] of fetch.mock.calls) {
      expect(url).toBe(`https://fn.example/projects/${project.id}`);
      expect(init?.method).toBe("PUT");
      expect(init?.redirect).toBe("error");
      expect(JSON.parse(String(init?.body))).toEqual({ name: "Harbor", createdAt: project.createdAt });
      expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
    }
    expect(new Headers(fetch.mock.calls[1]![1]?.headers).get("authorization")).toBe("Bearer fresh");
  });
});

describe("api client: mirrorProject", () => {
  it("does nothing when not configured or signed out, and never rejects", async () => {
    const getJwt = vi.fn();
    const fetch = vi.fn();
    await createApiClient({ apiBaseUrl: null, account: { getJwt }, fetch }).mirrorProject(project);
    expect(getJwt).not.toHaveBeenCalled();

    const s = setup();
    s.getJwt.mockRejectedValue(new NotSignedInError());
    await expect(s.client.mirrorProject(project)).resolves.toBeUndefined();
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("swallows network errors and error statuses", async () => {
    const { fetch, client } = setup();
    fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(client.mirrorProject(project)).resolves.toBeUndefined();
    fetch.mockResolvedValueOnce(res({ error: "database unavailable" }, 503));
    await expect(client.mirrorProject(project)).resolves.toBeUndefined();
  });
});

describe("api client: artifacts.list", () => {
  it("is not-configured without a URL", async () => {
    const client = createApiClient({ apiBaseUrl: null, account: { getJwt: vi.fn() }, fetch: vi.fn() });
    expect(await client.artifacts.list(project)).toEqual({ state: "not-configured" });
  });

  it("returns the items as {id, claudeId, url, title, addedAt} only", async () => {
    const { fetch, client } = setup();
    fetch.mockResolvedValueOnce(res({ items: [{ ...item, ownerId: "secret" }, { ...item, title: "Hero" }] }));
    const out = await client.artifacts.list(project);
    expect(out).toEqual({ state: "ok", items: [item, { ...item, title: "Hero" }] });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://fn.example/projects/${project.id}/artifacts`);
    expect(init?.method).toBe("GET");
  });

  it("maps no session and a repeated 401 to signed-out", async () => {
    const { fetch, getJwt, client } = setup();
    getJwt.mockRejectedValueOnce(new NotSignedInError());
    expect(await client.artifacts.list(project)).toEqual({ state: "signed-out" });
    fetch.mockResolvedValue(res({}, 401));
    expect(await client.artifacts.list(project)).toEqual({ state: "signed-out" });
  });

  it("maps 5xx, network errors and malformed bodies to safe messages", async () => {
    const { fetch, client } = setup();
    fetch.mockResolvedValueOnce(res({ error: "database unavailable" }, 503));
    expect(await client.artifacts.list(project)).toEqual({ state: "error", message: ARTIFACT_MESSAGES.unreachable });
    fetch.mockRejectedValueOnce(new TypeError("connect ECONNREFUSED https://fn.example"));
    expect(await client.artifacts.list(project)).toEqual({ state: "error", message: ARTIFACT_MESSAGES.unreachable });
    fetch.mockResolvedValueOnce(res({ nope: true }));
    expect(await client.artifacts.list(project)).toEqual({ state: "error", message: ARTIFACT_MESSAGES.unexpected });
    fetch.mockResolvedValueOnce(res({ items: [{ ...item, url: "https://evil.com/artifact/abcdefgh" }] }));
    expect(await client.artifacts.list(project)).toEqual({ state: "error", message: ARTIFACT_MESSAGES.unexpected });
  });
});

describe("api client: artifacts.add", () => {
  const add = (client: ReturnType<typeof setup>["client"]) =>
    client.artifacts.add(project, { url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C", title: "Hero" });

  it("posts the project details from main plus the link and returns the item", async () => {
    const { fetch, client } = setup();
    fetch.mockResolvedValueOnce(res({ ...item, title: "Hero" }, 201));
    expect(await add(client)).toEqual({ ...item, title: "Hero" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://fn.example/projects/${project.id}/artifacts`);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      projectName: "Harbor",
      projectCreatedAt: project.createdAt,
      url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C",
      title: "Hero",
    });
  });

  it("omits the title when there is none", async () => {
    const { fetch, client } = setup();
    fetch.mockResolvedValueOnce(res(item, 201));
    await client.artifacts.add(project, { url: item.url });
    expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).not.toHaveProperty("title");
  });

  it.each([
    [409, ARTIFACT_MESSAGES.alreadyLinked],
    [400, ARTIFACT_MESSAGES.invalidLink],
    [401, ARTIFACT_MESSAGES.signedOut],
    [404, ARTIFACT_MESSAGES.unreachable],
    [413, ARTIFACT_MESSAGES.unreachable],
    [503, ARTIFACT_MESSAGES.unreachable],
    [500, ARTIFACT_MESSAGES.unreachable],
  ])("maps HTTP %i to a UserFacingError", async (status, message) => {
    const { fetch, client } = setup();
    fetch.mockResolvedValue(res({ error: "raw server text https://fn.example" }, status));
    const err = await add(client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    expect((err as Error).message).toBe(message);
  });

  it("maps a 400 'invalid project' to its own message, not the link message", async () => {
    const { fetch, client } = setup();
    fetch.mockResolvedValue(res({ error: "invalid project" }, 400));
    const err = await add(client).catch((e: unknown) => e);
    expect((err as Error).message).toBe(ARTIFACT_MESSAGES.invalidProject);
  });

  it("maps no session, network errors, not-configured and malformed 201 bodies", async () => {
    const { fetch, getJwt, client } = setup();
    getJwt.mockRejectedValueOnce(new NotSignedInError());
    await expect(add(client)).rejects.toThrow(ARTIFACT_MESSAGES.signedOut);
    fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(add(client)).rejects.toThrow(ARTIFACT_MESSAGES.unreachable);
    fetch.mockResolvedValueOnce(res({ id: "x" }, 201));
    await expect(add(client)).rejects.toThrow(ARTIFACT_MESSAGES.unexpected);

    const off = createApiClient({ apiBaseUrl: null, account: { getJwt: vi.fn() }, fetch: vi.fn() });
    await expect(add(off)).rejects.toThrow(ARTIFACT_MESSAGES.notConfigured);
  });
});

describe("api client: artifacts.remove", () => {
  it("sends DELETE and resolves on 204", async () => {
    const { fetch, client } = setup();
    fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(client.artifacts.remove(project, artifactId)).resolves.toBeUndefined();
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://fn.example/projects/${project.id}/artifacts/${artifactId}`);
    expect(init?.method).toBe("DELETE");
  });

  it.each([
    [404, ARTIFACT_MESSAGES.alreadyRemoved],
    [401, ARTIFACT_MESSAGES.signedOut],
    [503, ARTIFACT_MESSAGES.unreachable],
  ])("maps HTTP %i", async (status, message) => {
    const { fetch, client } = setup();
    fetch.mockResolvedValue(res({}, status));
    const err = await client.artifacts.remove(project, artifactId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    expect((err as Error).message).toBe(message);
  });

  it("maps not-configured and network errors", async () => {
    const off = createApiClient({ apiBaseUrl: null, account: { getJwt: vi.fn() }, fetch: vi.fn() });
    await expect(off.artifacts.remove(project, artifactId)).rejects.toThrow(ARTIFACT_MESSAGES.notConfigured);
    const { fetch, client } = setup();
    fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(client.artifacts.remove(project, artifactId)).rejects.toThrow(ARTIFACT_MESSAGES.unreachable);
  });
});

import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ runClaude: vi.fn(), spawnClaude: vi.fn(), killProcessTree: vi.fn(), resolveClaudePath: vi.fn() }));
const PATH = "C:\\bin\\claude.exe";
vi.mock("./claude-cli.ts", () => m);

import { cancelLogin, getAuthStatus, login } from "./auth.ts";

const run = (code: number | null, stdout: string, extra: object = {}) =>
  m.runClaude.mockResolvedValue({ code, stdout, stderr: "", timedOut: false, missing: false, ...extra });

const REAL = {
  loggedIn: true,
  authMethod: "claude.ai",
  apiProvider: "firstParty",
  analyticsDisabled: false,
  projectsDirectory: "C:\\p",
  configDirectory: "C:\\c",
  loginExpiresAt: "2026-12-30T15:42:57.422Z",
  consoleProfileSignInOffered: true,
  email: "uno@example.com",
  orgId: "ORG-ID-SECRET",
  orgName: "ORG-NAME-SECRET",
  subscriptionType: "pro",
  storedClaudeAiLogin: true,
  planTier: "max",
  storedLoginOrganizationUuid: "UUID-SECRET",
};

describe("getAuthStatus", () => {
  beforeEach(() => vi.resetAllMocks());

  it("maps signed-in to exactly the allowed keys (no org fields, planTier wins)", async () => {
    run(0, JSON.stringify(REAL));
    const s = await getAuthStatus();
    expect(s).toEqual({ state: "signed-in", email: "uno@example.com", plan: "max", expiresAt: "2026-12-30T15:42:57.422Z" });
    expect(Object.keys(s).sort()).toEqual(["email", "expiresAt", "plan", "state"]);
    expect(JSON.stringify(s)).not.toMatch(/ORG-|UUID-|orgId|orgName/);
  });

  it("falls back to subscriptionType and nulls", async () => {
    run(0, JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }));
    expect(await getAuthStatus()).toEqual({ state: "signed-in", email: null, plan: "pro", expiresAt: null });
  });

  it("tolerates unknown extra fields", async () => {
    run(0, JSON.stringify({ ...REAL, brandNewField: { nested: [1, 2] } }));
    const s = await getAuthStatus();
    expect(s.state).toBe("signed-in");
    expect(JSON.stringify(s)).not.toContain("brandNewField");
  });

  it("maps loggedIn:false to signed-out", async () => {
    run(0, JSON.stringify({ loggedIn: false }));
    expect(await getAuthStatus()).toEqual({ state: "signed-out" });
  });

  it("maps loggedIn:false with a non-zero exit to signed-out", async () => {
    run(1, JSON.stringify({ loggedIn: false }));
    expect(await getAuthStatus()).toEqual({ state: "signed-out" });
  });

  it("maps a non-zero exit saying not logged in to signed-out", async () => {
    m.runClaude.mockResolvedValue({ code: 1, stdout: "", stderr: "Not logged in. Run claude auth login", timedOut: false, missing: false });
    expect(await getAuthStatus()).toEqual({ state: "signed-out" });
  });

  it("maps console method to wrong-method", async () => {
    run(0, JSON.stringify({ ...REAL, authMethod: "console" }));
    expect(await getAuthStatus()).toEqual({ state: "wrong-method", authMethod: "console" });
  });

  it("maps a missing binary to cli-missing", async () => {
    run(null, "", { missing: true });
    expect(await getAuthStatus()).toEqual({ state: "cli-missing" });
  });

  it("maps a timeout to error", async () => {
    run(null, "", { timedOut: true });
    expect(await getAuthStatus()).toEqual({ state: "error", message: expect.any(String) });
  });

  it("maps malformed JSON to error without leaking stdout", async () => {
    run(0, "SECRET-TOKEN-xyz {not json");
    const s = await getAuthStatus();
    expect(s.state).toBe("error");
    expect(JSON.stringify(s)).not.toContain("SECRET");
  });

  it("maps an unrecognised non-zero exit to error without leaking stdout", async () => {
    run(2, "SECRET-OUT");
    const s = await getAuthStatus();
    expect(s).toEqual({ state: "error", message: "Claude Code exited with code 2" });
  });

  it("maps JSON of the wrong shape to error", async () => {
    run(0, JSON.stringify({ loggedIn: "yes", orgId: "SECRET" }));
    const s = await getAuthStatus();
    expect(s.state).toBe("error");
    expect(JSON.stringify(s)).not.toContain("SECRET");
  });
});

// ---- login ----
class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = { write: vi.fn() };
  pid = 777;
  say(text: string, stream: "stdout" | "stderr" = "stdout") {
    this[stream].write(text);
  }
}

const signedIn = { code: 0, stdout: JSON.stringify(REAL), stderr: "", timedOut: false, missing: false };
const signedOut = { code: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: "", timedOut: false, missing: false };

/** Let queued microtasks and stream events run, without advancing fake timers. */
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
};

describe("login", () => {
  let child: FakeChild;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    child = new FakeChild();
    m.resolveClaudePath.mockResolvedValue(PATH);
    m.spawnClaude.mockResolvedValue(child);
    m.runClaude.mockResolvedValue(signedOut);
  });
  afterEach(async () => {
    cancelLogin();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("spawns claude auth login --claudeai", async () => {
    const p = login(() => {});
    await flush();
    expect(m.spawnClaude).toHaveBeenCalledWith(["auth", "login", "--claudeai"], PATH);
    cancelLogin();
    await p;
  });

  it("forwards a claude.ai URL once even if printed twice (and across streams)", async () => {
    const onUrl = vi.fn();
    const p = login(onUrl);
    await flush();
    child.say("Open https://claude.ai/oauth/authorize?code=true&x=1 to sign in\n");
    child.say("If it didn't open: https://claude.ai/oauth/authorize?code=true&x=1\n", "stderr");
    await flush();
    expect(onUrl).toHaveBeenCalledTimes(1);
    expect(onUrl).toHaveBeenCalledWith("https://claude.ai/oauth/authorize?code=true&x=1");
    cancelLogin();
    await p;
  });

  it("reassembles a URL split across chunks and strips ANSI and trailing punctuation", async () => {
    const onUrl = vi.fn();
    const p = login(onUrl);
    await flush();
    child.say("\u001b[1mVisit https://console.anthropic.com/oa");
    await flush();
    expect(onUrl).not.toHaveBeenCalled();
    child.say("uth?a=b.\u001b[0m\n");
    await flush();
    expect(onUrl).toHaveBeenCalledWith("https://console.anthropic.com/oauth?a=b");
    cancelLogin();
    await p;
  });

  it("does not forward non-allowlisted, look-alike or non-https URLs", async () => {
    const onUrl = vi.fn();
    const p = login(onUrl);
    await flush();
    child.say(
      "https://evil.com/x\nhttps://claude.ai.evil.com/x\nhttps://notclaude.ai/x\nhttp://claude.ai/x\nhttps://user:pw@claude.ai/x\nhttps://evil.com/?u=https://claude.ai/y\n",
    );
    await flush();
    expect(onUrl).not.toHaveBeenCalled();
    cancelLogin();
    await p;
  });

  describe("URL extraction", () => {
    const E = String.fromCharCode(27);
    const BEL = String.fromCharCode(7);
    const cases: Array<[string, string, string | null]> = [
      ["ANSI reset directly followed by text", `${E}[36mhttps://claude.ai/a?b=1${E}[0mtext after\n`, "https://claude.ai/a?b=1"],
      ["double-quoted", 'open "https://claude.ai/q" now\n', "https://claude.ai/q"],
      ["single-quoted", "open 'https://claude.ai/q' now\n", "https://claude.ai/q"],
      ["angle-bracketed", "open <https://claude.ai/ang> now\n", "https://claude.ai/ang"],
      ["backticked", "open `https://claude.ai/bt` now\n", "https://claude.ai/bt"],
      ["trailing punctuation", "(see https://claude.ai/p).\nand https://claude.ai/q?!\n", "https://claude.ai/p"],
      ["OSC 8 hyperlink, BEL terminated", `${E}]8;;https://claude.ai/osc${BEL}click here${E}]8;;${BEL}\n`, "https://claude.ai/osc"],
      ["OSC 8 hyperlink, ST terminated", `${E}]8;;https://claude.ai/osc${E}\click here${E}]8;;${E}\\n`, "https://claude.ai/osc"],
      ["explicit port", "https://claude.ai:4444/x\n", null],
      ["http scheme", "http://claude.ai/x\n", null],
    ];
    it.each(cases)("%s", async (_name, output, expected) => {
      const onUrl = vi.fn();
      const p = login(onUrl);
      await flush();
      child.say(output);
      await flush();
      if (expected === null) expect(onUrl).not.toHaveBeenCalled();
      else expect(onUrl).toHaveBeenNthCalledWith(1, expected);
      cancelLogin();
      await p;
    });

    it("OSC 8 with the same target as its visible text is forwarded once", async () => {
      const onUrl = vi.fn();
      const p = login(onUrl);
      await flush();
      child.say(`${E}]8;;https://claude.ai/same${BEL}https://claude.ai/same${E}]8;;${BEL}\n`);
      await flush();
      expect(onUrl).toHaveBeenCalledTimes(1);
      cancelLogin();
      await p;
    });

    it("a lone allowed URL is forwarded even when the other stream prints junk", async () => {
      const onUrl = vi.fn();
      const p = login(onUrl);
      await flush();
      child.say(`${E}[2K${E}[1Gwaiting...\n`, "stderr");
      child.say("https://console.anthropic.com/x\n");
      await flush();
      expect(onUrl).toHaveBeenCalledWith("https://console.anthropic.com/x");
      cancelLogin();
      await p;
    });
  });

  it("flushes an unterminated final URL when the stream ends", async () => {
    const onUrl = vi.fn();
    const p = login(onUrl);
    await flush();
    child.say("go to https://claude.com/login");
    child.stdout.end();
    await flush();
    expect(onUrl).toHaveBeenCalledWith("https://claude.com/login");
    cancelLogin();
    await p;
  });

  it("after 3 polls sees signed-in, waits for the child to exit by itself (no kill) and leaves no timers", async () => {
    m.runClaude.mockResolvedValueOnce(signedOut).mockResolvedValueOnce(signedOut).mockResolvedValue(signedIn);
    let settled = false;
    const p = login(() => {}).then((r) => ((settled = true), r));
    await flush();
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.runClaude).toHaveBeenCalledTimes(3);
    expect(settled).toBe(false); // still inside the grace window
    expect(m.killProcessTree).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4000);
    expect(m.killProcessTree).not.toHaveBeenCalled();
    child.emit("exit", 0);
    expect(await p).toMatchObject({ state: "signed-in", plan: "max" });
    expect(m.killProcessTree).not.toHaveBeenCalled();
    expect(m.runClaude).toHaveBeenCalledTimes(3); // polling stopped
    expect(vi.getTimerCount()).toBe(0);
  });

  it("kills the tree 5s after signed-in if the child has not exited", async () => {
    m.runClaude.mockResolvedValue(signedIn);
    const p = login(() => {});
    await flush();
    await vi.advanceTimersByTimeAsync(2000); // poll sees signed-in
    expect(m.killProcessTree).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4999);
    expect(m.killProcessTree).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toMatchObject({ state: "signed-in" });
    expect(m.killProcessTree).toHaveBeenCalledTimes(1);
    expect(m.killProcessTree).toHaveBeenCalledWith(child);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out after 5 minutes, kills the child and leaves no timers", async () => {
    const p = login(() => {});
    await flush();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(await p).toEqual({ state: "error", message: "Sign-in timed out" });
    expect(m.killProcessTree).toHaveBeenCalledWith(child);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancelLogin kills the child and resolves with the current status", async () => {
    const p = login(() => {});
    await flush();
    cancelLogin();
    expect(m.killProcessTree).toHaveBeenCalledWith(child);
    expect(await p).toEqual({ state: "signed-out" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("concurrent login() calls share one child and one promise; late callers get replayed URLs", async () => {
    const a = vi.fn();
    const b = vi.fn();
    const p1 = login(a);
    await flush();
    child.say("https://claude.ai/x\n");
    await flush();
    const p2 = login(b);
    expect(p2).toBe(p1);
    expect(m.spawnClaude).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledWith("https://claude.ai/x");
    cancelLogin();
    await p1;
  });

  it("allows a new login after the previous one settled", async () => {
    const p1 = login(() => {});
    await flush();
    cancelLogin();
    await p1;
    m.spawnClaude.mockResolvedValue(new FakeChild());
    const p2 = login(() => {});
    await flush();
    expect(m.spawnClaude).toHaveBeenCalledTimes(2);
    cancelLogin();
    await p2;
  });

  it("does a final status check when the child exits on its own", async () => {
    const p = login(() => {});
    await flush();
    m.runClaude.mockResolvedValue(signedIn);
    child.emit("exit", 0);
    expect(await p).toMatchObject({ state: "signed-in" });
    expect(m.runClaude).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a non-zero early exit while still signed out resolves a clear error", async () => {
    const p = login(() => {});
    await flush();
    child.emit("exit", 1);
    expect(await p).toEqual({ state: "error", message: "Claude Code sign-in stopped (exit 1)" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a zero exit that is still signed out resolves signed-out", async () => {
    const p = login(() => {});
    await flush();
    child.emit("exit", 0);
    expect(await p).toEqual({ state: "signed-out" });
  });

  it("a non-zero exit that nevertheless left the user signed in resolves signed-in", async () => {
    const p = login(() => {});
    await flush();
    m.runClaude.mockResolvedValue(signedIn);
    child.emit("exit", 1);
    expect(await p).toMatchObject({ state: "signed-in" });
  });

  it("resolves the path once and reuses it for the spawn and every poll", async () => {
    const p = login(() => {});
    await flush();
    await vi.advanceTimersByTimeAsync(6000);
    expect(m.resolveClaudePath).toHaveBeenCalledTimes(1);
    expect(m.runClaude).toHaveBeenCalledTimes(3);
    for (const call of m.runClaude.mock.calls) expect(call[1]).toEqual({ path: PATH });
    cancelLogin();
    await p;
  });

  it("cancel then an immediate login() starts a fresh child with a new promise and no replayed URLs", async () => {
    const first = vi.fn();
    const p1 = login(first);
    await flush();
    child.say("https://claude.ai/old\n");
    await flush();
    expect(first).toHaveBeenCalledTimes(1);
    cancelLogin();
    const second = vi.fn();
    const child2 = new FakeChild();
    m.spawnClaude.mockResolvedValue(child2);
    const p2 = login(second);
    expect(p2).not.toBe(p1);
    await flush();
    expect(m.spawnClaude).toHaveBeenCalledTimes(2);
    expect(second).not.toHaveBeenCalled();
    child.say("https://claude.ai/late-from-cancelled\n"); // the old child must not leak into the new login
    child2.say("https://claude.ai/new\n");
    await flush();
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith("https://claude.ai/new");
    expect(first).toHaveBeenCalledTimes(1);
    await p1; // the cancelled one still settles
    expect(m.killProcessTree).toHaveBeenCalledWith(child);
    cancelLogin();
    await p2;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resolves cli-missing when there is no binary, and error when spawn throws", async () => {
    m.resolveClaudePath.mockResolvedValueOnce(null);
    expect(await login(() => {})).toEqual({ state: "cli-missing" });
    m.resolveClaudePath.mockResolvedValue(PATH);
    m.spawnClaude.mockRejectedValueOnce(new Error("boom SECRET"));
    const s = await login(() => {});
    expect(s.state).toBe("error");
    expect(JSON.stringify(s)).not.toContain("SECRET");
  });

  it("resolves error on a child 'error' event", async () => {
    const p = login(() => {});
    await flush();
    child.emit("error", new Error("spawn EACCES"));
    expect((await p).state).toBe("error");
  });

  it("never writes to stdin", async () => {
    const p = login(() => {});
    await flush();
    cancelLogin();
    await p;
    expect(child.stdin.write).not.toHaveBeenCalled();
  });
});

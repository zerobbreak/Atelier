import type { ChildProcess } from "node:child_process";
import { z } from "zod";
import type { AuthStatus } from "../shared/ipc.ts";
import { killProcessTree, resolveClaudePath, runClaude, spawnClaude } from "./claude-cli.ts";

const POLL_MS = 2_000;
const LOGIN_TIMEOUT_MS = 5 * 60_000;
const KILL_GRACE_MS = 5_000;
const ALLOWED_HOSTS = ["claude.ai", "claude.com", "anthropic.com"];

// Unknown keys are tolerated (the CLI may add fields) but never copied out: the result is built by
// picking the allowed fields only. orgId/orgName/etc. are deliberately not even declared here.
const statusSchema = z.looseObject({
  loggedIn: z.boolean(),
  authMethod: z.string().nullish().catch(undefined),
  subscriptionType: z.string().nullish().catch(undefined),
  planTier: z.string().nullish().catch(undefined),
  loginExpiresAt: z.string().nullish().catch(undefined),
  email: z.string().nullish().catch(undefined),
});

const NOT_LOGGED_IN = /not (?:currently )?(?:logged|signed) in|no active (?:login|session)|please (?:log|sign) in/i;

/** Maps `claude auth status --json` to an AuthStatus. Never includes raw output in the result. */
export async function getAuthStatus(opts: { path?: string } = {}): Promise<AuthStatus> {
  const r = await runClaude(["auth", "status", "--json"], opts.path ? { path: opts.path } : {});
  if (r.missing) return { state: "cli-missing" };
  if (r.timedOut) return { state: "error", message: "Checking sign-in status timed out" };

  let parsed: z.infer<typeof statusSchema> | null = null;
  try {
    const result = statusSchema.safeParse(JSON.parse(r.stdout));
    if (result.success) parsed = result.data;
  } catch {
    // not JSON
  }

  if (parsed) {
    if (!parsed.loggedIn) return { state: "signed-out" };
    if (!parsed.authMethod) return { state: "error", message: "Unexpected sign-in details from Claude Code" };
    if (parsed.authMethod !== "claude.ai") {
      return { state: "wrong-method", authMethod: parsed.authMethod.slice(0, 64) };
    }
    return {
      state: "signed-in",
      email: parsed.email ?? null,
      plan: parsed.planTier ?? parsed.subscriptionType ?? null,
      expiresAt: parsed.loginExpiresAt ?? null,
    };
  }

  if (r.code !== 0) {
    if (NOT_LOGGED_IN.test(`${r.stdout}\n${r.stderr}`)) return { state: "signed-out" };
    if (r.code === null) return { state: "error", message: "Could not run Claude Code" };
    return { state: "error", message: `Claude Code exited with code ${r.code}` };
  }
  return { state: "error", message: "Unexpected output from Claude Code" };
}

/** Returns the normalised href for a port-less https URL on the allowlist, else null. */
function allowedUrl(raw: string): string | null {
  try {
    const u = new URL(raw.replace(/[.,;:!?)\]}]+$/, ""));
    if (u.protocol !== "https:" || u.username || u.password || u.port !== "") return null;
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) return null;
    return u.href;
  } catch {
    return null;
  }
}

/* eslint-disable no-control-regex */
// OSC 8 hyperlink: keep its target as plain text (so it is scanned), drop the escape framing.
const OSC8 = /\u001b\]8;[^;\u0007\u001b]*;([^\u0007\u001b]*)(?:\u0007|\u001b\\)/g;
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const CSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
// A URL ends at whitespace, a quote, <, >, a backtick or any control char (including ESC).
const URL_RE = /https:\/\/[^\s"'<>`\u0000-\u001f\u007f]+(?=[\s"'<>`\u0000-\u001f\u007f])/g;
/* eslint-enable no-control-regex */
const MAX_BUFFER = 64 * 1024;

/** Escape sequences become a space, never nothing: "url<ESC>[0mtext" must not fuse into one token. */
function stripAnsi(text: string): string {
  return text.replace(OSC8, " $1 ").replace(OSC, " ").replace(CSI, " ");
}

interface Pending {
  promise: Promise<AuthStatus>;
  listeners: Set<(url: string) => void>;
  seen: Set<string>;
  cancel: () => void;
}

let current: Pending | null = null;

export function login(onUrl: (url: string) => void): Promise<AuthStatus> {
  if (current) {
    // Share the in-flight login; replay URLs already seen so a late caller still gets the fallback link.
    current.listeners.add(onUrl);
    for (const u of current.seen) onUrl(u);
    return current.promise;
  }

  const listeners = new Set<(url: string) => void>([onUrl]);
  const seen = new Set<string>();
  let cancelFn: () => void = () => {};

  const promise = new Promise<AuthStatus>((resolve) => {
    let finished = false; // no more work should start (settling, cancelled, or child exited)
    let resolved = false;
    let child: ChildProcess | null = null;
    let childExited = false;
    let claudePath: string | undefined;
    let poll: ReturnType<typeof setInterval> | null = null;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let grace: ReturnType<typeof setTimeout> | null = null;
    let polling = false;
    let onGraceExit: (() => void) | null = null;
    let detachers: Array<() => void> = [];

    const clearTimers = () => {
      if (poll) clearInterval(poll);
      if (timeout) clearTimeout(timeout);
      if (grace) clearTimeout(grace);
      poll = timeout = grace = null;
    };
    const cleanup = () => {
      clearTimers();
      for (const d of detachers) d();
      detachers = [];
    };
    const kill = () => {
      if (child && !childExited) killProcessTree(child);
    };
    const finalize = (status: AuthStatus) => {
      if (resolved) return;
      resolved = true;
      finished = true;
      cleanup();
      resolve(status);
    };
    /** Stop everything now: kill the child, then resolve. */
    const settle = (status: AuthStatus) => {
      finished = true;
      kill();
      finalize(status);
    };

    const emitUrl = (raw: string) => {
      if (finished) return;
      const url = allowedUrl(raw);
      if (!url || seen.has(url)) return;
      seen.add(url);
      for (const l of listeners) {
        try {
          l(url);
        } catch {
          // a listener must not break the login
        }
      }
    };

    const attach = (stream: NodeJS.ReadableStream | null): (() => void) => {
      if (!stream) return () => {};
      let buf = "";
      const scan = (final: boolean) => {
        const text = stripAnsi(final ? `${buf}\n` : buf);
        let last = 0;
        for (const m of text.matchAll(URL_RE)) {
          emitUrl(m[0]);
          last = (m.index ?? 0) + m[0].length;
        }
        // Keep only the unterminated tail: a URL may be split across chunks.
        buf = final ? "" : text.slice(last).slice(-MAX_BUFFER);
      };
      const onData = (chunk: Buffer | string) => {
        buf += chunk.toString();
        scan(false);
      };
      const onEnd = () => scan(true);
      stream.on("data", onData);
      stream.on("end", onEnd);
      return () => {
        stream.removeListener("data", onData);
        stream.removeListener("end", onEnd);
      };
    };

    /** Signed in: give the CLI a moment to finish writing its own state and exit, then kill the tree. */
    const settleSignedIn = (status: AuthStatus) => {
      finished = true;
      clearTimers();
      if (!child || childExited) return finalize(status);
      const done = (killIt: boolean) => {
        onGraceExit = null;
        if (killIt) kill();
        finalize(status);
      };
      onGraceExit = () => done(false);
      grace = setTimeout(() => done(true), KILL_GRACE_MS);
    };

    cancelFn = () => {
      if (finished) return;
      finished = true;
      // Detach first so a new login() starts fresh instead of reusing this one.
      if (current === pending) current = null;
      seen.clear();
      listeners.clear();
      cleanup();
      kill();
      void getAuthStatus({ path: claudePath }).then(finalize, () =>
        finalize({ state: "error", message: "Could not check sign-in status" }),
      );
    };

    void (async () => {
      let path: string | null;
      try {
        path = await resolveClaudePath(); // resolved once; reused by the spawn and every poll
      } catch {
        path = null;
      }
      if (finished) return;
      if (!path) return settle({ state: "cli-missing" });
      claudePath = path;

      let c: ChildProcess | null;
      try {
        c = await spawnClaude(["auth", "login", "--claudeai"], path);
      } catch {
        return settle({ state: "error", message: "Could not start Claude Code sign-in" });
      }
      if (finished) {
        if (c) killProcessTree(c); // cancelled while spawning
        return;
      }
      if (!c) return settle({ state: "cli-missing" });
      child = c;

      detachers.push(attach(c.stdout), attach(c.stderr));

      c.on("error", () => {}); // permanent: an unhandled 'error' event would throw
      const onError = () => {
        if (!finished) settle({ state: "error", message: "Could not run Claude Code sign-in" });
      };
      const onExit = (code: number | null) => {
        childExited = true;
        if (onGraceExit) return onGraceExit();
        if (finished) return;
        finished = true;
        clearTimers();
        void getAuthStatus({ path }).then(
          (s) =>
            finalize(
              s.state !== "signed-in" && code !== 0
                ? { state: "error", message: `Claude Code sign-in stopped (exit ${code ?? "unknown"})` }
                : s,
            ),
          () => finalize({ state: "error", message: "Could not check sign-in status" }),
        );
      };
      c.on("error", onError);
      c.on("exit", onExit);
      detachers.push(() => {
        c.removeListener("error", onError);
        c.removeListener("exit", onExit);
      });

      poll = setInterval(() => {
        if (polling || finished) return;
        polling = true;
        getAuthStatus({ path })
          .then((s) => {
            if (!finished && s.state === "signed-in") settleSignedIn(s);
          })
          .catch(() => {})
          .finally(() => {
            polling = false;
          });
      }, POLL_MS);
      timeout = setTimeout(
        () => {
          if (!finished) settle({ state: "error", message: "Sign-in timed out" });
        },
        LOGIN_TIMEOUT_MS,
      );
    })();
  });

  const pending: Pending = {
    promise: promise.finally(() => {
      if (current === pending) current = null;
    }),
    listeners,
    seen,
    cancel: () => cancelFn(),
  };
  current = pending;
  return pending.promise;
}

export function cancelLogin(): void {
  current?.cancel();
}

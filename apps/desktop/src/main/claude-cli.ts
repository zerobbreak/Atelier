import { execFile, spawn, type ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Resolves and runs the person's installed `claude` binary. Never uses a shell with user input.
//
// .cmd decision: Node refuses to execFile a .cmd/.bat directly on Windows (EINVAL), and
// `shell: true` is banned. When the only binary found is a .cmd (an npm-style shim), we run it via
// `cmd.exe /d /s /c "<path> <args>"` with `windowsVerbatimArguments`. This is allowed ONLY when the
// path has no cmd metacharacters and every argument matches a strict allowlist
// (letters, digits, `.`, `_`, `=`, `-`). Anything else throws before spawning. Atelier only ever
// passes fixed arguments (`auth status --json`, `auth login --claudeai`), never user input.
// The .exe path (the native installer, and what this machine has) never goes through cmd.exe.

const DEFAULT_TIMEOUT_MS = 10_000;
const LOOKUP_TIMEOUT_MS = 5_000;
const MAX_BUFFER = 1024 * 1024;

export interface RunResult {
  /** Exit code, or null when the process did not exit normally (timeout, spawn failure). */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** True when no claude binary could be resolved. */
  missing: boolean;
  /** Short, safe description when the process could not be run at all. Never contains output. */
  error?: string;
}

export function isWindows(): boolean {
  return process.platform === "win32";
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Candidate paths from where/which, best first. Callers must still check each with isFile:
 *  `where` can print a garbled path for non-ASCII profile names. */
function lookupOnPath(): Promise<string[]> {
  return new Promise((resolve) => {
    const win = isWindows();
    execFile(
      win ? "where" : "which",
      ["claude"],
      { windowsHide: true, timeout: LOOKUP_TIMEOUT_MS, shell: false },
      (err, stdout) => {
        if (err) return resolve([]);
        const lines = String(stdout)
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (!win) return resolve(lines);
        resolve([
          ...lines.filter((l) => /\.exe$/i.test(l)),
          ...lines.filter((l) => /\.cmd$/i.test(l)),
        ]);
      },
    );
  });
}

export async function resolveClaudePath(): Promise<string | null> {
  const override = process.env.ATELIER_CLAUDE_PATH;
  if (override && isFile(override)) return override;

  for (const candidate of await lookupOnPath()) {
    if (isFile(candidate)) return candidate;
  }

  const fallback = join(homedir(), ".local", "bin", isWindows() ? "claude.exe" : "claude");
  return isFile(fallback) ? fallback : null;
}

export interface Invocation {
  file: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

const UNSAFE_PATH = /[&|<>^%"!\r\n\u0000]/;
const SAFE_ARG = /^[A-Za-z0-9._=-]+$/;

export function buildInvocation(path: string, args: string[]): Invocation {
  if (isWindows() && /\.(cmd|bat)$/i.test(path)) {
    if (UNSAFE_PATH.test(path)) throw new Error("Claude path contains unsafe characters");
    if (!args.every((a) => SAFE_ARG.test(a))) throw new Error("Unsafe argument for cmd.exe launch");
    const system = process.env.SystemRoot ?? "C:\\Windows";
    return {
      file: join(system, "System32", "cmd.exe"),
      args: ["/d", "/s", "/c", `""${path}" ${args.join(" ")}"`],
      windowsVerbatimArguments: true,
    };
  }
  return { file: path, args };
}

export async function runClaude(
  args: string[],
  opts: { timeoutMs?: number; path?: string } = {},
): Promise<RunResult> {
  const path = opts.path ?? (await resolveClaudePath());
  if (!path) return { code: null, stdout: "", stderr: "", timedOut: false, missing: true };

  let inv: Invocation;
  try {
    inv = buildInvocation(path, args);
  } catch (e) {
    return {
      code: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      missing: false,
      error: e instanceof Error ? e.message : "Could not build command",
    };
  }

  // spawn + our own timer (not execFile's timeout) so a timeout kills the whole tree: execFile
  // would only kill cmd.exe and orphan the real `claude` when launched through a .cmd shim.
  return new Promise((resolve) => {
    let done = false;
    let stdout = "";
    let stderr = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (r: RunResult) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve(r);
    };

    let child: ChildProcess;
    try {
      child = spawn(inv.file, inv.args, {
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        windowsVerbatimArguments: inv.windowsVerbatimArguments,
      });
    } catch {
      return finish({ code: null, stdout: "", stderr: "", timedOut: false, missing: false, error: "Could not run Claude Code" });
    }

    timer = setTimeout(() => {
      if (done) return;
      killProcessTree(child);
      finish({ code: null, stdout: "", stderr: "", timedOut: true, missing: false, error: "Timed out" });
    }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    child.stdout?.setEncoding?.("utf8");
    child.stderr?.setEncoding?.("utf8");
    child.stdout?.on("data", (c: string | Buffer) => {
      if (stdout.length < MAX_BUFFER) stdout += c.toString();
    });
    child.stderr?.on("data", (c: string | Buffer) => {
      if (stderr.length < MAX_BUFFER) stderr += c.toString();
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      finish({
        code: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        missing: e.code === "ENOENT",
        error: typeof e.code === "string" ? e.code : "Could not run Claude Code",
      });
    });
    child.on("close", (code: number | null) => {
      finish({ code, stdout, stderr, timedOut: false, missing: false, ...(code === null ? { error: "Terminated" } : {}) });
    });
    // Never leave the CLI waiting on stdin.
    child.stdin?.end();
  });
}

export interface SpawnOptions {
  /** The folder claude starts in. Atelier's request runs pass an empty private one, never the project. */
  cwd?: string;
  /** The whole environment of the child, not a patch. Leave out to inherit this process's. */
  env?: NodeJS.ProcessEnv;
}

/** Spawns claude with piped stdio and stdin left open. Returns null when the binary is missing.
 *  Pass `path` (from resolveClaudePath) to skip a second lookup. */
export async function spawnClaude(args: string[], path?: string, opts: SpawnOptions = {}): Promise<ChildProcess | null> {
  const resolved = path ?? (await resolveClaudePath());
  if (!resolved) return null;
  const inv = buildInvocation(resolved, args);
  return spawn(inv.file, inv.args, {
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    windowsVerbatimArguments: inv.windowsVerbatimArguments,
    ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
    ...(opts.env !== undefined ? { env: opts.env } : {}),
  });
}

/** Kills the child and, on Windows, its whole process tree. Falls back to child.kill() if taskkill
 *  fails. Best effort, never throws. */
export function killProcessTree(child: ChildProcess): void {
  const plain = () => {
    try {
      child.kill();
    } catch {
      // already gone
    }
  };
  try {
    if (isWindows() && child.pid !== undefined) {
      execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, (err) => {
        if (err) plain();
      });
    } else {
      plain();
    }
  } catch {
    plain();
  }
}

import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HandoffAgentId, HandoffAgentInfo, HandoffLaunchResult } from "../shared/handoff-ipc.ts";
import { runEnvironment } from "./agent-runner.ts";
import type { Launcher } from "./handoff-service.ts";

// Opens Claude Code or Codex in a visible terminal window of its own, in the person's code folder, with a short first
// message that points at the package. Atelier reads nothing back and never says the agent is "working" or "done".
//
// What was checked on this computer (Windows 11, `claude` 2.1.358, `codex-cli` 0.180.0), with a stand-in program, no agent:
//  - A program started from a process with no console (Electron's main process has none) gets NUL for its standard
//    handles with every combination of `detached` and `stdio: "ignore"` or "inherit", so `isTTY` is false. A terminal
//    program such as Claude Code would stop at once ("not a terminal"). Starting `conhost.exe <program>` does nothing.
//  - Started through Windows Terminal (`wt.exe -w -1 -d <folder> <program> <args>`, no shell), it gets a real terminal and
//    every argument arrives as one piece, spaces included. So on Windows the agent is opened through `wt.exe`, and when
//    that isn't there Atelier shows the command to copy instead of opening a window that wouldn't work.
//
// Arguments are a fixed list: the first message, then `--add-dir <package>` for Claude, or `-C <code folder>` and the
// picture files after `-i` for Codex. No flag that skips approvals, picks a permission mode or changes the sandbox is
// ever passed. Codex's `--add-dir` makes the folder *writable*, so it is left out (Codex can read outside its workspace).

export type AgentSpec = { id: HandoffAgentId; name: string; exe: string; macName: string };
export const AGENTS: readonly AgentSpec[] = [
  { id: "claude", name: "Claude Code", exe: "claude", macName: "claude" },
  { id: "codex", name: "Codex", exe: "codex", macName: "codex" },
];

/** The most pictures Codex is handed on its command line. */
export const MAX_CODEX_IMAGES = 8;
const LAUNCH_WAIT_MS = 4000;

/** Text that may sit inside one argument of a program started by Windows Terminal: no quote, semicolon or control character. */
const SAFE_TEXT = /^[^"';\u0000-\u001f\u007f-\u009f\u2028\u2029]{1,1024}$/;
export const isSafeArgument = (s: string): boolean => SAFE_TEXT.test(s);

/** The first message: fixed words and two paths. One line, nothing from the design. */
export function firstMessage(packageFolder: string): string {
  return `Build the screens from the Atelier handoff package in ${packageFolder}. Read PROMPT.md there first, look at the PNG pictures in its images folder, then do the task it describes.`;
}

export type AgentCommand = { file: string; args: string[] };

/**
 * The program and exact argument list for an agent. Throws when a path holds a character that can't be passed safely, so
 * the caller can show the copyable command instead.
 */
export function agentCommand(agent: HandoffAgentId, exe: string, input: { codeFolder: string; packageFolder: string; images: readonly string[] }): AgentCommand {
  for (const p of [exe, input.codeFolder, input.packageFolder]) if (!isSafeArgument(p)) throw new Error("unsafe path");
  const prompt = firstMessage(input.packageFolder);
  if (agent === "claude") return { file: exe, args: [prompt, "--add-dir", input.packageFolder] };
  // Codex takes the prompt first so the picture list after -i can't swallow it. A picture whose path holds a comma is left
  // out, because -i may split its values at commas.
  const pictures = input.images
    .map((rel) => join(input.packageFolder, ...rel.split("/")))
    .filter((p) => !p.includes(",") && isSafeArgument(p))
    .slice(0, MAX_CODEX_IMAGES);
  return { file: exe, args: [prompt, "-C", input.codeFolder, ...(pictures.length > 0 ? ["-i", ...pictures] : [])] };
}

/** The command as one line to paste, quoted for this system (PowerShell on Windows, a POSIX shell elsewhere). */
export function copyableCommand(cmd: AgentCommand, codeFolder: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") {
    const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
    return `Set-Location -LiteralPath ${q(codeFolder)}; & ${q(cmd.file)} ${cmd.args.map(q).join(" ")}`;
  }
  const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
  return `cd ${q(codeFolder)} && ${q(cmd.file)} ${cmd.args.map(q).join(" ")}`;
}

// ---- finding the programs ----

export interface FinderDeps {
  platform: NodeJS.Platform;
  /** All the places `where` / `which` names for a program, in order. */
  lookup(name: string): Promise<string[]>;
  isFile(path: string): boolean;
  home: string;
  localAppData: string | undefined;
  /** Names in a folder, or [] */
  list(dir: string): string[];
}

function lookupOnPath(name: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(process.platform === "win32" ? "where" : "which", process.platform === "win32" ? [name] : ["-a", name], { windowsHide: true, timeout: 5000, shell: false }, (err, stdout) => {
      if (err) return resolve([]);
      resolve(String(stdout).split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    });
  });
}

const realFinderDeps = (): FinderDeps => ({
  platform: process.platform,
  lookup: lookupOnPath,
  isFile: (p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  },
  home: homedir(),
  localAppData: process.env["LOCALAPPDATA"],
  list: (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
});

export type Found = { exe: string } | { exe: null; why: string };

/**
 * Looks at every place the program may be and prefers a real executable. On Windows only a `.exe` is accepted: a `.cmd`
 * shim would need a shell to start, and Atelier starts none. (`resolveClaudePath` returns the first match on PATH, which
 * can be a `.cmd` while a real `.exe` sits in ~/.local/bin, so it isn't used here.)
 */
export async function findAgent(spec: AgentSpec, deps: FinderDeps = realFinderDeps()): Promise<Found> {
  const win = deps.platform === "win32";
  const candidates: string[] = [...(await deps.lookup(spec.exe))];
  candidates.push(join(deps.home, ".local", "bin", win ? `${spec.exe}.exe` : spec.exe));
  if (spec.id === "codex" && win && deps.localAppData !== undefined) candidates.push(join(deps.localAppData, "Programs", "OpenAI", "Codex", "bin", "codex.exe"));
  const files = candidates.filter((c) => deps.isFile(c));
  if (!win) return files[0] !== undefined ? { exe: files[0] } : { exe: null, why: `${spec.name} isn't installed, or isn't on your PATH.` };
  const exe = files.find((f) => /\.exe$/i.test(f));
  if (exe !== undefined) return { exe };
  if (files.length > 0) return { exe: null, why: `Only a script for ${spec.name} was found. Atelier starts only the real ${spec.exe}.exe, because starting a script needs a shell.` };
  return { exe: null, why: `${spec.name} isn't installed, or isn't on your PATH.` };
}

/** Windows Terminal's launcher, if this computer has it. It is an app alias, so it is found by name in WindowsApps. */
export function findTerminal(deps: Pick<FinderDeps, "localAppData" | "list">): string | null {
  if (deps.localAppData === undefined) return null;
  const dir = join(deps.localAppData, "Microsoft", "WindowsApps");
  return deps.list(dir).some((n) => n.toLowerCase() === "wt.exe") ? join(dir, "wt.exe") : null;
}

// ---- the launcher ----

export interface LauncherDeps {
  finder?: FinderDeps;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  spawn?: (file: string, args: string[], opts: SpawnOptions) => ChildProcess;
  findTerminal?: () => string | null;
  waitMs?: number;
}

export function createLauncher(deps: LauncherDeps = {}): Launcher {
  const platform = deps.platform ?? process.platform;
  const finder = (): FinderDeps => ({ ...(deps.finder ?? realFinderDeps()), platform });
  const spawnFn = deps.spawn ?? ((f, a, o) => spawn(f, a, o));
  const terminal = deps.findTerminal ?? ((): string | null => findTerminal(finder()));

  return {
    async agents(): Promise<HandoffAgentInfo[]> {
      return Promise.all(
        AGENTS.map(async (spec) => {
          const found = await findAgent(spec, finder());
          return { id: spec.id, name: spec.name, available: found.exe !== null, why: found.exe === null ? found.why : null };
        }),
      );
    },

    async launch(agent, input): Promise<HandoffLaunchResult> {
      const spec = AGENTS.find((a) => a.id === agent);
      if (spec === undefined) return { state: "failed", message: "That agent isn't one Atelier can open." };
      const found = await findAgent(spec, finder());
      if (found.exe === null) return { state: "failed", message: found.why };
      let cmd: AgentCommand;
      try {
        cmd = agentCommand(agent, found.exe, input);
      } catch {
        return { state: "failed", message: "A folder name has a character Atelier can't pass to a program safely (a quote or a semicolon). Rename the folder and try again." };
      }
      const command = copyableCommand(cmd, input.codeFolder, platform);
      if (platform !== "win32") return { state: "copy", message: `Atelier doesn't open a terminal on this system. Run this command in a terminal to start ${spec.name}:`, command };
      const wt = terminal();
      if (wt === null) {
        return { state: "copy", message: `Atelier couldn't find Windows Terminal, so it can't open a window that ${spec.name} would work in. Run this command in a terminal (PowerShell) to start it:`, command };
      }
      const args = ["-w", "-1", "-d", input.codeFolder, cmd.file, ...cmd.args];
      return new Promise<HandoffLaunchResult>((resolve) => {
        let settled = false;
        const finish = (r: HandoffLaunchResult): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(r);
        };
        let child: ChildProcess;
        try {
          // No shell. The terminal gets the agent's own environment, without markers of another Claude session.
          child = spawnFn(wt, args, { shell: false, detached: true, stdio: "ignore", windowsHide: false, env: runEnvironment(deps.env ?? process.env) });
        } catch {
          return resolve({ state: "failed", message: `Atelier couldn't open a terminal window for ${spec.name}.` });
        }
        const timer = setTimeout(() => finish({ state: "failed", message: `The terminal window for ${spec.name} didn't start.` }), deps.waitMs ?? LAUNCH_WAIT_MS);
        child.once("error", () => finish({ state: "failed", message: `Atelier couldn't open a terminal window for ${spec.name}.` }));
        child.once("spawn", () => {
          child.unref();
          finish({ state: "opened", message: `Opened in ${spec.name}` });
        });
      });
    },
  };
}

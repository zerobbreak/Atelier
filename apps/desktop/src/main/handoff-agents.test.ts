import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { ChildProcess } from "node:child_process";
import { AGENTS, MAX_CODEX_IMAGES, agentCommand, copyableCommand, createLauncher, findAgent, findTerminal, firstMessage, isSafeArgument, type FinderDeps } from "./handoff-agents.ts";

const PKG = "C:\\proj\\handoff\\login";
const CODE = "C:\\code";
const CLAUDE = "C:\\Users\\me\\.local\\bin\\claude.exe";
const CODEX = "C:\\Users\\me\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe";
const IMAGES = ["images/01-login.png", "images/02-cart.png"];

const FLAGS_NEVER = /dangerously|bypass|skip|yolo|full-auto|--sandbox|-s\b|--ask-for-approval|-a\b|--permission|--approval|--add-dir.*codex/i;

describe("agentCommand", () => {
  it("gives Claude Code the first message, then --add-dir and the package folder, and nothing else", () => {
    const c = agentCommand("claude", CLAUDE, { codeFolder: CODE, packageFolder: PKG, images: IMAGES });
    expect(c).toEqual({ file: CLAUDE, args: [firstMessage(PKG), "--add-dir", PKG] });
    expect(c.args[0]).toContain("PROMPT.md");
    expect(c.args[0]).toContain(PKG);
  });

  it("gives Codex the first message, then -C and the code folder, then -i and the pictures: no --add-dir (it would make the folder writable)", () => {
    const c = agentCommand("codex", CODEX, { codeFolder: CODE, packageFolder: PKG, images: IMAGES });
    expect(c).toEqual({ file: CODEX, args: [firstMessage(PKG), "-C", CODE, "-i", `${PKG}\\images\\01-login.png`, `${PKG}\\images\\02-cart.png`] });
    expect(c.args).not.toContain("--add-dir");
  });

  it("puts the message first, so a variadic option can't swallow it, and keeps it to one line without quotes or semicolons", () => {
    for (const agent of ["claude", "codex"] as const) {
      const c = agentCommand(agent, agent === "claude" ? CLAUDE : CODEX, { codeFolder: CODE, packageFolder: PKG, images: IMAGES });
      expect(c.args[0]).toBe(firstMessage(PKG));
      expect(c.args[0]).not.toMatch(/["';\r\n]/);
      expect(c.args.slice(1).every((a) => !a.startsWith(firstMessage(PKG)))).toBe(true);
    }
  });

  it("never passes a flag that skips approvals, widens the sandbox or picks a permission mode", () => {
    for (const agent of ["claude", "codex"] as const) {
      const c = agentCommand(agent, agent === "claude" ? CLAUDE : CODEX, { codeFolder: CODE, packageFolder: PKG, images: IMAGES });
      const flags = c.args.filter((a) => a.startsWith("-"));
      expect(flags.join(" ")).not.toMatch(FLAGS_NEVER);
      expect(flags).toEqual(agent === "claude" ? ["--add-dir"] : ["-C", "-i"]);
    }
  });

  it("leaves out a picture whose path has a comma, caps the pictures, and drops -i when none are left", () => {
    const commaPkg = "C:\\proj, one\\handoff\\login";
    const c = agentCommand("codex", CODEX, { codeFolder: CODE, packageFolder: commaPkg, images: IMAGES });
    expect(c.args).not.toContain("-i");
    const many = Array.from({ length: 20 }, (_, i) => `images/${String(i + 1).padStart(2, "0")}-a.png`);
    const m = agentCommand("codex", CODEX, { codeFolder: CODE, packageFolder: PKG, images: many });
    expect(m.args.slice(m.args.indexOf("-i") + 1)).toHaveLength(MAX_CODEX_IMAGES);
  });

  it("refuses a path with a quote, a semicolon or a control character", () => {
    for (const bad of ['C:\\a"b', "C:\\a;b", "C:\\a'b", "C:\\a\nb", ""]) {
      expect(isSafeArgument(bad)).toBe(false);
      expect(() => agentCommand("claude", CLAUDE, { codeFolder: bad, packageFolder: PKG, images: [] })).toThrow();
      expect(() => agentCommand("claude", CLAUDE, { codeFolder: CODE, packageFolder: bad, images: [] })).toThrow();
    }
    expect(isSafeArgument("C:\\Users\\Ünï cödé (1)\\x")).toBe(true);
  });
});

describe("copyableCommand", () => {
  it("quotes for PowerShell on Windows, doubling a single quote, and for a POSIX shell elsewhere", () => {
    const c = { file: "C:\\x\\claude.exe", args: ["it is", "--add-dir", "C:\\a b"] };
    expect(copyableCommand(c, "C:\\code folder", "win32")).toBe("Set-Location -LiteralPath 'C:\\code folder'; & 'C:\\x\\claude.exe' 'it is' '--add-dir' 'C:\\a b'");
    expect(copyableCommand({ file: "/bin/c", args: ["it's"] }, "/home/a b", "linux")).toBe("cd '/home/a b' && '/bin/c' 'it'\\''s'");
  });
});

const finder = (over: Partial<FinderDeps> & { files?: string[]; path?: Record<string, string[]> } = {}): FinderDeps => ({
  platform: "win32",
  lookup: async (name) => over.path?.[name] ?? [],
  isFile: (p) => (over.files ?? []).includes(p),
  home: "C:\\Users\\me",
  localAppData: "C:\\Users\\me\\AppData\\Local",
  list: () => [],
  ...(over.platform ? { platform: over.platform } : {}),
});

describe("findAgent", () => {
  const claude = AGENTS[0]!;
  const codex = AGENTS[1]!;
  it("prefers an .exe over a .cmd that comes first on PATH, and checks ~/.local/bin and the Codex install folder", async () => {
    const f = finder({ path: { claude: ["C:\\npm\\claude.cmd"] }, files: ["C:\\npm\\claude.cmd", CLAUDE] });
    expect(await findAgent(claude, f)).toEqual({ exe: CLAUDE });
    expect(await findAgent(codex, finder({ files: [CODEX] }))).toEqual({ exe: CODEX });
    expect(await findAgent(codex, finder({ path: { codex: [CODEX] }, files: [CODEX] }))).toEqual({ exe: CODEX });
  });
  it("says why when only a script is found, or nothing", async () => {
    const script = await findAgent(claude, finder({ path: { claude: ["C:\\npm\\claude.cmd"] }, files: ["C:\\npm\\claude.cmd"] }));
    expect(script.exe).toBeNull();
    expect(script).toMatchObject({ why: expect.stringContaining("needs a shell") });
    expect(await findAgent(codex, finder())).toMatchObject({ exe: null, why: expect.stringContaining("isn't installed") });
  });
  it("accepts any file on PATH off Windows", async () => {
    expect(await findAgent(claude, finder({ platform: "linux", path: { claude: ["/usr/bin/claude"] }, files: ["/usr/bin/claude"] }))).toEqual({ exe: "/usr/bin/claude" });
  });
});

describe("findTerminal", () => {
  it("finds wt.exe by name in WindowsApps", () => {
    expect(findTerminal({ localAppData: "C:\\L", list: () => ["Foo", "WT.exe"] })).toBe("C:\\L\\Microsoft\\WindowsApps\\wt.exe");
    expect(findTerminal({ localAppData: "C:\\L", list: () => [] })).toBeNull();
    expect(findTerminal({ localAppData: undefined, list: () => ["wt.exe"] })).toBeNull();
  });
});

function fakeChild(event: "spawn" | "error" | "none"): ChildProcess {
  const e = new EventEmitter() as ChildProcess;
  (e as { unref: () => void }).unref = vi.fn();
  if (event !== "none") queueMicrotask(() => (event === "spawn" ? e.emit("spawn") : e.emit("error", Object.assign(new Error("nope"), { code: "ENOENT" }))));
  return e;
}

const input = { codeFolder: CODE, packageFolder: PKG, promptFile: "PROMPT.md", images: IMAGES };

describe("createLauncher", () => {
  const launcher = (over: { spawn?: ReturnType<typeof vi.fn>; platform?: NodeJS.Platform; wt?: string | null; files?: string[]; waitMs?: number; env?: NodeJS.ProcessEnv } = {}) => {
    const spawn = over.spawn ?? vi.fn(() => fakeChild("spawn"));
    return {
      spawn,
      launcher: createLauncher({
        platform: over.platform ?? "win32",
        finder: finder({ files: over.files ?? [CLAUDE, CODEX] }),
        spawn: spawn as never,
        findTerminal: () => (over.wt === undefined ? "C:\\wt.exe" : over.wt),
        env: over.env ?? { PATH: "x", ANTHROPIC_API_KEY: "secret", CLAUDECODE: "1" },
        waitMs: over.waitMs ?? 200,
      }),
    };
  };

  it("lists which agents are installed, with the reason for one that isn't", async () => {
    const { launcher: l } = launcher({ files: [CLAUDE] });
    const list = await l.agents();
    expect(list.map((a) => [a.id, a.available])).toEqual([["claude", true], ["codex", false]]);
    expect(list[1]!.why).toContain("isn't installed");
    expect(list[0]!.why).toBeNull();
  });

  it("opens Claude Code through Windows Terminal with an exact argument list, no shell, detached, its own window", async () => {
    const { launcher: l, spawn } = launcher();
    const result = await l.launch("claude", input);
    expect(result).toEqual({ state: "opened", message: "Opened in Claude Code" });
    expect(spawn).toHaveBeenCalledTimes(1);
    const [file, args, opts] = spawn.mock.calls[0]! as [string, string[], Record<string, unknown>];
    expect(file).toBe("C:\\wt.exe");
    expect(args).toEqual(["-w", "-1", "-d", CODE, CLAUDE, firstMessage(PKG), "--add-dir", PKG]);
    expect(opts).toMatchObject({ shell: false, detached: true, stdio: "ignore", windowsHide: false });
    // no marker of another Claude session and no API key reach the terminal
    expect(opts["env"]).toEqual({ PATH: "x" });
    expect(args.join(" ")).not.toMatch(FLAGS_NEVER);
  });

  it("opens Codex with -C and the pictures", async () => {
    const { launcher: l, spawn } = launcher();
    const result = await l.launch("codex", input);
    expect(result).toEqual({ state: "opened", message: "Opened in Codex" });
    expect(spawn.mock.calls[0]![1]).toEqual(["-w", "-1", "-d", CODE, CODEX, firstMessage(PKG), "-C", CODE, "-i", `${PKG}\\images\\01-login.png`, `${PKG}\\images\\02-cart.png`]);
  });

  it("starts nothing and shows the command to copy when Windows Terminal is missing, or off Windows", async () => {
    const noWt = launcher({ wt: null });
    const a = await noWt.launcher.launch("claude", input);
    expect(a).toMatchObject({ state: "copy", command: expect.stringContaining("Set-Location -LiteralPath 'C:\\code'") });
    expect(noWt.spawn).not.toHaveBeenCalled();
    const linux = launcher({ platform: "linux", files: [] });
    const lin = createLauncher({ platform: "linux", finder: finder({ platform: "linux", path: { claude: ["/usr/bin/claude"] }, files: ["/usr/bin/claude"] }), spawn: linux.spawn as never });
    const b = await lin.launch("claude", { ...input, codeFolder: "/home/a", packageFolder: "/home/a/handoff/x" });
    expect(b).toMatchObject({ state: "copy", command: expect.stringContaining("cd '/home/a' && '/usr/bin/claude'") });
    expect(linux.spawn).not.toHaveBeenCalled();
  });

  it("says why when the agent isn't installed or a folder name can't be passed safely, and starts nothing", async () => {
    const none = launcher({ files: [] });
    expect(await none.launcher.launch("codex", input)).toMatchObject({ state: "failed", message: expect.stringContaining("isn't installed") });
    const bad = launcher();
    expect(await bad.launcher.launch("claude", { ...input, codeFolder: 'C:\\a"b' })).toMatchObject({ state: "failed", message: expect.stringContaining("Rename the folder") });
    expect(none.spawn).not.toHaveBeenCalled();
    expect(bad.spawn).not.toHaveBeenCalled();
    expect(await bad.launcher.launch("nope" as never, input)).toMatchObject({ state: "failed" });
  });

  it("only says 'Opened' after the process started, and reports a start that fails or never happens", async () => {
    const failing = launcher({ spawn: vi.fn(() => fakeChild("error")) });
    expect(await failing.launcher.launch("claude", input)).toMatchObject({ state: "failed" });
    const throwing = launcher({ spawn: vi.fn(() => { throw new Error("x"); }) });
    expect(await throwing.launcher.launch("claude", input)).toMatchObject({ state: "failed" });
    const silent = launcher({ spawn: vi.fn(() => fakeChild("none")), waitMs: 20 });
    expect(await silent.launcher.launch("claude", input)).toMatchObject({ state: "failed", message: expect.stringContaining("didn't start") });
  });
});

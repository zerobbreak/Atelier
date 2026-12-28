import { EventEmitter } from "node:events";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { homedir } from "node:os";
import { join } from "node:path";

const m = vi.hoisted(() => ({ execFile: vi.fn(), spawn: vi.fn(), statSync: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile: m.execFile, spawn: m.spawn }));
vi.mock("node:fs", () => ({ statSync: m.statSync }));

import { buildInvocation, killProcessTree, resolveClaudePath, runClaude, spawnClaude } from "./claude-cli.ts";

const realPlatform = process.platform;
const setPlatform = (p: string) => Object.defineProperty(process, "platform", { value: p });

type Cb = (err: unknown, stdout: string, stderr: string) => void;
/** Make execFile answer calls by command name. */
function fakeExec(handlers: Record<string, (args: string[]) => [unknown, string, string]>) {
  m.execFile.mockImplementation((file: string, args: string[], _o: unknown, cb: Cb) => {
    const h = handlers[file.split(/[\\/]/).pop()!];
    const [err, out, errOut] = h ? h(args) : [Object.assign(new Error("nope"), { code: "ENOENT" }), "", ""];
    queueMicrotask(() => cb(err, out, errOut));
    return { stdin: { end: vi.fn() } };
  });
}
const files = (...present: string[]) =>
  m.statSync.mockImplementation((p: string) => {
    if (!present.includes(p)) throw new Error("ENOENT");
    return { isFile: () => true };
  });

class FakeChild extends EventEmitter {
  stdout = Object.assign(new EventEmitter(), { setEncoding: vi.fn() });
  stderr = Object.assign(new EventEmitter(), { setEncoding: vi.fn() });
  stdin = { end: vi.fn() };
  pid = 55;
  kill = vi.fn();
}

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.ATELIER_CLAUDE_PATH;
  setPlatform("win32");
});
afterEach(() => {
  setPlatform(realPlatform);
  vi.useRealTimers();
});

describe("resolveClaudePath", () => {
  it("prefers ATELIER_CLAUDE_PATH when the file exists", async () => {
    process.env.ATELIER_CLAUDE_PATH = "C:\\custom\\claude.exe";
    files("C:\\custom\\claude.exe");
    expect(await resolveClaudePath()).toBe("C:\\custom\\claude.exe");
    expect(m.execFile).not.toHaveBeenCalled();
  });

  it("ignores the env override when the file is missing", async () => {
    process.env.ATELIER_CLAUDE_PATH = "C:\\gone\\claude.exe";
    files("C:\\bin\\claude.exe");
    fakeExec({ where: () => [null, "C:\\bin\\claude.exe\r\n", ""] });
    expect(await resolveClaudePath()).toBe("C:\\bin\\claude.exe");
  });

  it("picks the .exe from multi-line where output, skipping the extensionless shim and .cmd", async () => {
    files("C:\\npm\\claude", "C:\\npm\\claude.cmd", "C:\\Users\\u\\.local\\bin\\claude.exe");
    fakeExec({
      where: () => [null, "C:\\npm\\claude\r\nC:\\npm\\claude.cmd\r\nC:\\Users\\u\\.local\\bin\\claude.exe\r\n", ""],
    });
    expect(await resolveClaudePath()).toBe("C:\\Users\\u\\.local\\bin\\claude.exe");
    const [file, args, opts] = m.execFile.mock.calls[0]!;
    expect(file).toBe("where");
    expect(args).toEqual(["claude"]);
    expect(opts).toMatchObject({ windowsHide: true, shell: false });
  });

  it("falls back to .cmd when there is no .exe, and ignores a lone extensionless shim", async () => {
    files("C:\\npm\\claude", "C:\\npm\\claude.cmd");
    fakeExec({ where: () => [null, "C:\\npm\\claude\r\nC:\\npm\\claude.cmd\r\n", ""] });
    expect(await resolveClaudePath()).toBe("C:\\npm\\claude.cmd");
    fakeExec({ where: () => [null, "C:\\npm\\claude\r\n", ""] });
    expect(await resolveClaudePath()).toBeNull();
  });

  it("skips a garbled non-ASCII where result that is not a real file and uses the ~/.local/bin fallback", async () => {
    const fallback = join(homedir(), ".local", "bin", "claude.exe");
    files(fallback); // the garbled path does not exist
    fakeExec({ where: () => [null, "C:\\Users\\Zo\uFFFD\\.local\\bin\\claude.exe\r\n", ""] });
    expect(await resolveClaudePath()).toBe(fallback);
  });

  it("keeps a later valid candidate when an earlier one is garbled", async () => {
    files("C:\\npm\\claude.cmd");
    fakeExec({ where: () => [null, "C:\\Users\\Zo\uFFFD\\claude.exe\r\nC:\\npm\\claude.cmd\r\n", ""] });
    expect(await resolveClaudePath()).toBe("C:\\npm\\claude.cmd");
  });

  it("uses which on non-windows", async () => {
    setPlatform("linux");
    files("/usr/local/bin/claude");
    fakeExec({ which: () => [null, "/usr/local/bin/claude\n", ""] });
    expect(await resolveClaudePath()).toBe("/usr/local/bin/claude");
    expect(m.execFile.mock.calls[0]![0]).toBe("which");
  });

  it("falls back to ~/.local/bin/claude.exe when where finds nothing", async () => {
    const fallback = join(homedir(), ".local", "bin", "claude.exe");
    fakeExec({ where: () => [Object.assign(new Error("not found"), { code: 1 }), "", ""] });
    files(fallback);
    expect(await resolveClaudePath()).toBe(fallback);
  });

  it("uses the extensionless fallback on non-windows", async () => {
    setPlatform("linux");
    const fallback = join(homedir(), ".local", "bin", "claude");
    fakeExec({ which: () => [Object.assign(new Error("x"), { code: 1 }), "", ""] });
    files(fallback);
    expect(await resolveClaudePath()).toBe(fallback);
  });

  it("returns null when nothing is found", async () => {
    fakeExec({ where: () => [Object.assign(new Error("x"), { code: 1 }), "", ""] });
    files();
    expect(await resolveClaudePath()).toBeNull();
  });
});

describe("runClaude", () => {
  const exe = "C:\\bin\\claude.exe";
  let child: FakeChild;
  beforeEach(() => {
    process.env.ATELIER_CLAUDE_PATH = exe;
    files(exe);
    child = new FakeChild();
    m.spawn.mockReturnValue(child);
  });

  it("returns stdout on success with shell:false, windowsHide and closes stdin", async () => {
    const p = runClaude(["auth", "status", "--json"]);
    await vi.waitFor(() => expect(m.spawn).toHaveBeenCalled());
    child.stdout.emit("data", '{"ok":1}');
    child.emit("close", 0);
    expect(await p).toMatchObject({ code: 0, stdout: '{"ok":1}', timedOut: false, missing: false });
    const [file, args, opts] = m.spawn.mock.calls[0]!;
    expect(file).toBe(exe);
    expect(args).toEqual(["auth", "status", "--json"]);
    expect(opts).toMatchObject({ shell: false, windowsHide: true });
    expect(child.stdin.end).toHaveBeenCalled();
  });

  it("reports the exit code and output of a non-zero exit", async () => {
    const p = runClaude(["x"]);
    await vi.waitFor(() => expect(m.spawn).toHaveBeenCalled());
    child.stdout.emit("data", "out");
    child.stderr.emit("data", "err");
    child.emit("close", 1);
    expect(await p).toMatchObject({ code: 1, stdout: "out", stderr: "err" });
  });

  it("uses an explicit path without resolving again", async () => {
    delete process.env.ATELIER_CLAUDE_PATH;
    const p = runClaude(["x"], { path: "C:\\given\\claude.exe" });
    await vi.waitFor(() => expect(m.spawn).toHaveBeenCalled());
    child.emit("close", 0);
    await p;
    expect(m.spawn.mock.calls[0]![0]).toBe("C:\\given\\claude.exe");
    expect(m.execFile).not.toHaveBeenCalled();
  });

  it("times out after the default 10s, kills the tree and clears its timer", async () => {
    vi.useFakeTimers();
    fakeExec({ taskkill: () => [null, "", ""] });
    const p = runClaude(["x"]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(m.execFile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toMatchObject({ code: null, timedOut: true });
    expect(m.execFile).toHaveBeenCalledWith("taskkill", ["/pid", "55", "/T", "/F"], { windowsHide: true }, expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("on timeout of a .cmd launched via cmd.exe, kills the whole tree (no orphaned claude)", async () => {
    vi.useFakeTimers();
    fakeExec({ taskkill: () => [null, "", ""] });
    process.env.ATELIER_CLAUDE_PATH = "C:\\npm\\claude.cmd";
    files("C:\\npm\\claude.cmd");
    const p = runClaude(["auth", "status", "--json"], { timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(0);
    expect(m.spawn.mock.calls[0]![0].toLowerCase()).toMatch(/cmd\.exe$/);
    await vi.advanceTimersByTimeAsync(50);
    expect((await p).timedOut).toBe(true);
    expect(m.execFile).toHaveBeenCalledWith("taskkill", ["/pid", "55", "/T", "/F"], { windowsHide: true }, expect.any(Function));
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("reports missing on ENOENT and when no binary resolves", async () => {
    const p = runClaude(["x"]);
    await vi.waitFor(() => expect(m.spawn).toHaveBeenCalled());
    child.emit("error", Object.assign(new Error("x"), { code: "ENOENT" }));
    expect(await p).toMatchObject({ missing: true, code: null });

    delete process.env.ATELIER_CLAUDE_PATH;
    fakeExec({ where: () => [Object.assign(new Error("x"), { code: 1 }), "", ""] });
    files();
    expect(await runClaude(["x"])).toMatchObject({ missing: true, code: null });
  });
});

describe(".cmd handling", () => {
  it("launches a .cmd through cmd.exe with fixed args and verbatim arguments", () => {
    const inv = buildInvocation("C:\\npm\\claude.cmd", ["auth", "status", "--json"]);
    expect(inv.file.toLowerCase()).toMatch(/cmd\.exe$/);
    expect(inv.args).toEqual(["/d", "/s", "/c", '""C:\\npm\\claude.cmd" auth status --json"']);
    expect(inv.windowsVerbatimArguments).toBe(true);
  });

  it("rejects metacharacters in the path or arguments", () => {
    expect(() => buildInvocation("C:\\a&calc\\claude.cmd", ["auth"])).toThrow();
    expect(() => buildInvocation("C:\\npm\\claude.cmd", ["auth", "&calc"])).toThrow();
    expect(() => buildInvocation("C:\\npm\\claude.cmd", ["a b"])).toThrow();
  });

  it("never wraps an .exe in cmd.exe, and runClaude surfaces an unsafe .cmd as an error", async () => {
    expect(buildInvocation("C:\\bin\\claude.exe", ["auth"])).toEqual({ file: "C:\\bin\\claude.exe", args: ["auth"] });
    process.env.ATELIER_CLAUDE_PATH = "C:\\a%b\\claude.cmd";
    files("C:\\a%b\\claude.cmd");
    const r = await runClaude(["auth"]);
    expect(r.error).toBeTruthy();
    expect(m.spawn).not.toHaveBeenCalled();
  });
});

describe("spawnClaude / killProcessTree", () => {
  it("spawns with shell:false, windowsHide and piped stdio", async () => {
    process.env.ATELIER_CLAUDE_PATH = "C:\\bin\\claude.exe";
    files("C:\\bin\\claude.exe");
    const child = {};
    m.spawn.mockReturnValue(child);
    expect(await spawnClaude(["auth", "login", "--claudeai"])).toBe(child);
    expect(m.spawn).toHaveBeenCalledWith(
      "C:\\bin\\claude.exe",
      ["auth", "login", "--claudeai"],
      expect.objectContaining({ shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }),
    );
  });

  it("skips resolution when a path is given", async () => {
    m.spawn.mockReturnValue({});
    await spawnClaude(["x"], "C:\\given\\claude.exe");
    expect(m.execFile).not.toHaveBeenCalled();
    expect(m.spawn.mock.calls[0]![0]).toBe("C:\\given\\claude.exe");
  });

  it("returns null from spawnClaude when missing", async () => {
    fakeExec({});
    files();
    expect(await spawnClaude(["x"])).toBeNull();
  });

  it("uses taskkill /T /F on win32", () => {
    const kill = vi.fn();
    killProcessTree({ pid: 4242, kill } as never);
    expect(m.execFile).toHaveBeenCalledWith("taskkill", ["/pid", "4242", "/T", "/F"], { windowsHide: true }, expect.any(Function));
    expect(kill).not.toHaveBeenCalled();
  });

  it("falls back to child.kill() when taskkill fails", () => {
    m.execFile.mockImplementation((_f: string, _a: string[], _o: unknown, cb: (e: Error | null) => void) => cb(new Error("access denied")));
    const kill = vi.fn();
    killProcessTree({ pid: 4242, kill } as never);
    expect(kill).toHaveBeenCalledTimes(1);
  });

  it("falls back to child.kill() when taskkill cannot even be launched", () => {
    m.execFile.mockImplementation(() => {
      throw new Error("spawn failed");
    });
    const kill = vi.fn();
    killProcessTree({ pid: 4242, kill } as never);
    expect(kill).toHaveBeenCalledTimes(1);
  });

  it("uses child.kill() elsewhere", () => {
    setPlatform("linux");
    const kill = vi.fn();
    killProcessTree({ pid: 1, kill } as never);
    expect(kill).toHaveBeenCalled();
    expect(m.execFile).not.toHaveBeenCalled();
  });
});

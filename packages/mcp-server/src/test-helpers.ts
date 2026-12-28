import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createEmptyProject, type Project } from "@atelier/schema";
import { EXAMPLE_TOKENS } from "./guide.ts";

export const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
export const SAMPLE_DIR = join(REPO_ROOT, "fixtures", "canvas-sample");
export const BUILT_FILE = join(import.meta.dirname, "..", "dist", "atelier-mcp.mjs");

const temps: string[] = [];

export function makeTempDir(prefix = "atelier-mcp-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

export function removeTempDirs(): void {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** A copy of the sample project in a temp folder, so a test can write to it freely. */
export function copySampleProject(parent = makeTempDir()): string {
  const folder = join(parent, "sample");
  cpSync(SAMPLE_DIR, folder, { recursive: true });
  return folder;
}

/** A small project with the example tokens, so the example node and its likes come out without warnings. */
export function writeSmallProject(folder: string, change?: (p: Project) => void): string {
  mkdirSync(folder, { recursive: true });
  const project = createEmptyProject({ id: "11111111-1111-4111-8111-111111111111", name: "Test project", now: "2026-01-01T00:00:00.000Z" });
  project.brain.brand = "A test brand";
  project.brain.tokens = structuredClone(EXAMPLE_TOKENS) as Project["brain"]["tokens"];
  change?.(project);
  writeFileSync(join(folder, "atelier.json"), JSON.stringify(project, null, 2) + "\n");
  return folder;
}

export const readProjectFile = (folder: string): Buffer => readFileSync(join(folder, "atelier.json"));
export const readProjectJson = (folder: string): Project => JSON.parse(readProjectFile(folder).toString("utf8")) as Project;
export const listFolder = (folder: string): string[] => readdirSync(folder).sort();

/**
 * The built server, copied to a folder of its own outside the repo. Running that copy proves the bundle needs
 * nothing from the checkout (an unbundled import would find node_modules next to dist and hide a missing dependency).
 */
export function bundleCopy(): string {
  if (!existsSync(BUILT_FILE)) {
    throw new Error("dist/atelier-mcp.mjs is missing. Run `pnpm --filter @atelier/mcp-server build` first.");
  }
  const dir = makeTempDir("atelier-mcp-bin-");
  const file = join(dir, "atelier-mcp.mjs");
  copyFileSync(BUILT_FILE, file);
  return file;
}

/** The server as a bare child process, for tests that need the raw bytes on stdout and stderr. */
export class RawServer {
  readonly child: ChildProcessWithoutNullStreams;
  stdout = "";
  stderr = "";
  readonly exited: Promise<number | null>;
  private nextId = 1;
  private waiting = new Map<number, (message: Record<string, unknown>) => void>();
  private pending = "";

  constructor(bundle: string, args: string[], cwd = tmpdir()) {
    this.child = spawn(process.execPath, [bundle, ...args], { cwd, stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr.setEncoding("utf8").on("data", (d: string) => (this.stderr += d));
    this.child.stdout.setEncoding("utf8").on("data", (d: string) => {
      this.stdout += d;
      this.pending += d;
      let at: number;
      while ((at = this.pending.indexOf("\n")) >= 0) {
        const line = this.pending.slice(0, at);
        this.pending = this.pending.slice(at + 1);
        const message = JSON.parse(line) as Record<string, unknown>;
        const id = message["id"];
        if (typeof id === "number") this.waiting.get(id)?.(message);
      }
    });
    this.child.stdin.on("error", () => undefined);
    this.exited = new Promise((done) => this.child.on("close", (code) => done(code)));
  }

  send(message: Record<string, unknown>): void {
    this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  }

  request(method: string, params?: unknown): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((done) => {
      this.waiting.set(id, done);
      this.send({ id, method, params });
    });
  }

  /** Sends a line of text exactly as given (for messages too deep to build as objects) and waits for the reply with that id. */
  requestRaw(line: string): Promise<Record<string, unknown>> {
    const id = Number(/"id":(\d+)/.exec(line)![1]);
    return new Promise((done) => {
      this.waiting.set(id, done);
      this.child.stdin.write(line + "\n");
    });
  }

  async initialize(): Promise<void> {
    await this.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw-test", version: "1" } });
    this.send({ method: "notifications/initialized" });
  }

  async call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const reply = await this.request("tools/call", { name, arguments: args });
    const result = reply["result"] as { content: Array<{ text: string }>; isError?: boolean };
    return { text: result.content.map((c) => c.text).join("\n"), isError: result.isError === true };
  }

  endInput(): void {
    this.child.stdin.end();
  }
}

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyProject, handoffRows, type Board, type Node, type Project } from "@atelier/schema";
import { DrawError, type Drawer } from "./handoff-draw.ts";
import { createHandoffService, type Launcher } from "./handoff-service.ts";

const n = (id: string, children: Node[] = [], extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: 390, h: "hug" }, style: {}, children, ...extra });
const text = (id: string, words: string): Node => n(id, [], { type: "text", text: words });
const board = (id: string, kind: Board["kind"], artboards: Node[]): Board => ({ id, kind, name: id, chatIds: [], root: n(`${id}-root`, artboards) });
const project = (): Project => ({
  ...createEmptyProject({ id: "6f1c9d1e-2f0a-4c4e-9d6a-1d6f0a9b7c11", name: "T", now: "2026-01-01T00:00:00.000Z" }),
  boards: [
    board("c", "components", [n("btn", [text("bt", "Pay")], { name: "Button" })]),
    board("s", "screens", [n("login", [text("l1", "Welcome"), n("b1", [], { type: "component", component: { ref: "Button" } })], { name: "Login" }), n("cart", [text("c1", "Cart")], { name: "Cart" }), n("blank", [], { name: "Blank" })]),
  ],
});

const png = (w: number, h: number) => ({ png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), width: w, height: h, pixelWidth: w * 2, pixelHeight: h * 2, scaled: false });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "atelier-handoff-service-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function setup(options: { draw?: (artboardId: string) => Promise<ReturnType<typeof png>> } = {}) {
  const p = project();
  const drawn: string[] = [];
  const drawer: Drawer = {
    draw: vi.fn(async (job) => {
      const id = String((job.artboard as { id: string }).id);
      drawn.push(id);
      return options.draw ? options.draw(id) : png(390, 100);
    }),
    isDrawContents: () => false,
    destroyAll: () => undefined,
  };
  const launcher: Launcher = {
    agents: vi.fn(async () => []),
    launch: vi.fn(async () => ({ state: "opened" as const, message: "Opened in Claude Code" })),
  };
  const codeDir = join(dir, "code");
  mkdirSync(codeDir, { recursive: true });
  const folders = { next: codeDir as string | null };
  const openPath = vi.fn(async () => "");
  const service = createHandoffService({ drawer, readProject: async () => ({ project: p }), launcher, pickFolder: async () => folders.next, openPath });
  const projectDir = join(dir, "project");
  mkdirSync(projectDir, { recursive: true });
  const rows = handoffRows(p);
  return { service, drawer, launcher, drawn, projectDir, codeDir, rows, folders, openPath, owner: {} };
}

describe("make", () => {
  it("draws the screens with content and the components they use, writes the package and says what it holds", async () => {
    const t = setup();
    const result = await t.service.make(t.owner, { projectPath: t.projectDir, rowKeys: [t.rows[0]!.key, t.rows[1]!.key, t.rows[2]!.key], task: "Build login" });
    expect(t.drawn).toEqual(["login", "cart", "btn"]);
    expect(result).toMatchObject({ screens: 2, components: 1, notDrawn: [], skipped: ["Blank"], scaled: [], cut: false });
    expect(result.folder).toBe(join(t.projectDir, "handoff", "screens-2-login"));
    expect(readdirSync(result.folder).sort()).toEqual([".atelier-handoff.json", "PROMPT.md", "design.json", "images"]);
    expect(readdirSync(join(result.folder, "images")).sort()).toEqual(["01-login.png", "02-cart.png", "components"]);
    const prompt = readFileSync(join(result.folder, "PROMPT.md"), "utf8");
    expect(prompt).toContain("> Build login");
    expect(prompt).toContain("images/01-login.png: the screen \"Login\", 780 × 200 pixels");
    expect(result.promptText).toContain("> Build login");
    expect(JSON.parse(readFileSync(join(result.folder, "design.json"), "utf8"))).toMatchObject({ format: "atelier-handoff", screens: [{ name: "Login" }, { name: "Cart" }], components: [{ name: "Button" }] });
  });

  it("leaves out a screen that can't be drawn and says which; a failed component picture leaves out only the picture", async () => {
    const t = setup({ draw: async (id) => (id === "cart" ? Promise.reject(new DrawError("It took longer than 15 seconds to draw")) : id === "btn" ? Promise.reject(new Error("raw internal text")) : png(390, 100)) });
    const result = await t.service.make(t.owner, { projectPath: t.projectDir, rowKeys: [t.rows[0]!.key, t.rows[1]!.key], task: "" });
    expect(result.screens).toBe(1);
    expect(result.notDrawn).toEqual([{ name: "Cart", why: "It took longer than 15 seconds to draw" }, { name: "Button", why: "The picture couldn't be drawn" }]);
    expect(result.folder).toBe(join(t.projectDir, "handoff", "login"));
    const design = JSON.parse(readFileSync(join(result.folder, "design.json"), "utf8"));
    expect(design.screens.map((s: { name: string }) => s.name)).toEqual(["Login"]);
    expect(design.components.map((c: { name: string }) => c.name)).toEqual(["Button"]); // still described
    expect(existsSync(join(result.folder, "images", "components"))).toBe(false);
    expect(readFileSync(join(result.folder, "PROMPT.md"), "utf8")).not.toContain("Cart");
  });

  it("writes nothing and says why when no screen could be drawn, or none has content, or the screens are gone", async () => {
    const t = setup({ draw: async () => Promise.reject(new DrawError("The page couldn't be drawn")) });
    await expect(t.service.make(t.owner, { projectPath: t.projectDir, rowKeys: [t.rows[0]!.key], task: "" })).rejects.toThrow(/None of the screens could be drawn. The page couldn't be drawn/);
    expect(existsSync(join(t.projectDir, "handoff"))).toBe(false);
    const u = setup();
    await expect(u.service.make(u.owner, { projectPath: u.projectDir, rowKeys: [u.rows[2]!.key], task: "" })).rejects.toThrow(/nothing to hand off/);
    await expect(u.service.make(u.owner, { projectPath: u.projectDir, rowKeys: ["9:9:x"], task: "" })).rejects.toThrow(/aren't in the project any more/);
    expect(u.drawer.draw).not.toHaveBeenCalled();
  });

  it("making it again replaces its own files in the same folder", async () => {
    const t = setup();
    const first = await t.service.make(t.owner, { projectPath: t.projectDir, rowKeys: [t.rows[0]!.key], task: "one" });
    const second = await t.service.make(t.owner, { projectPath: t.projectDir, rowKeys: [t.rows[0]!.key], task: "two" });
    expect(second.folder).toBe(first.folder);
    expect(readFileSync(join(second.folder, "PROMPT.md"), "utf8")).toContain("> two");
  });
});

describe("the code folder and the agent", () => {
  it("accepts only a folder main handed out to that window, and only a package it made for it", async () => {
    const t = setup();
    const made = await t.service.make(t.owner, { projectPath: t.projectDir, rowKeys: [t.rows[0]!.key], task: "x" });
    const picked = await t.service.pickCodeFolder(t.owner);
    expect(picked).toMatchObject({ name: "code" });
    const ok = await t.service.launch(t.owner, { packageId: made.packageId, agent: "claude", folderId: picked!.id });
    expect(ok).toEqual({ state: "opened", message: "Opened in Claude Code" });
    expect(t.launcher.launch).toHaveBeenCalledWith("claude", { codeFolder: picked!.path, packageFolder: made.folder, promptFile: "PROMPT.md", images: ["images/01-login.png"] });

    const unknownFolder = await t.service.launch(t.owner, { packageId: made.packageId, agent: "claude", folderId: "3f1c2b5e-0000-4000-8000-0000000000ff" });
    expect(unknownFolder).toMatchObject({ state: "failed" });
    const unknownPackage = await t.service.launch(t.owner, { packageId: "3f1c2b5e-0000-4000-8000-0000000000ff", agent: "claude", folderId: picked!.id });
    expect(unknownPackage).toMatchObject({ state: "failed" });
    // another window can use neither
    const other = {};
    expect(await t.service.launch(other, { packageId: made.packageId, agent: "claude", folderId: picked!.id })).toMatchObject({ state: "failed" });
    expect(t.launcher.launch).toHaveBeenCalledTimes(1);
  });

  it("refuses a code folder that went away or is the package folder", async () => {
    const t = setup();
    const made = await t.service.make(t.owner, { projectPath: t.projectDir, rowKeys: [t.rows[0]!.key], task: "x" });
    t.folders.next = made.folder;
    const same = await t.service.pickCodeFolder(t.owner);
    expect(await t.service.launch(t.owner, { packageId: made.packageId, agent: "codex", folderId: same!.id })).toMatchObject({ state: "failed", message: expect.stringContaining("not the package folder") });
    t.folders.next = t.codeDir;
    const picked = await t.service.pickCodeFolder(t.owner);
    rmSync(t.codeDir, { recursive: true });
    expect(await t.service.launch(t.owner, { packageId: made.packageId, agent: "codex", folderId: picked!.id })).toMatchObject({ state: "failed", message: expect.stringContaining("isn't there any more") });
    expect(t.launcher.launch).not.toHaveBeenCalled();
  });

  it("returns null when the dialog is cancelled and refuses a path that isn't a plain folder", async () => {
    const t = setup();
    t.folders.next = null;
    expect(await t.service.pickCodeFolder(t.owner)).toBeNull();
    t.folders.next = join(dir, "missing");
    await expect(t.service.pickCodeFolder(t.owner)).rejects.toThrow(/can't use that folder/);
  });
});

describe("openFolder", () => {
  it("opens only a package folder it made, and only while it is a real folder", async () => {
    const t = setup();
    const made = await t.service.make(t.owner, { projectPath: t.projectDir, rowKeys: [t.rows[0]!.key], task: "x" });
    await t.service.openFolder(t.owner, { packageId: made.packageId });
    expect(t.openPath).toHaveBeenCalledWith(made.folder);
    await expect(t.service.openFolder(t.owner, { packageId: "3f1c2b5e-0000-4000-8000-0000000000ff" })).rejects.toThrow(/isn't known/);
    await expect(t.service.openFolder({}, { packageId: made.packageId })).rejects.toThrow(/isn't known/);
    rmSync(made.folder, { recursive: true });
    await expect(t.service.openFolder(t.owner, { packageId: made.packageId })).rejects.toThrow(/isn't there any more/);
    expect(t.openPath).toHaveBeenCalledTimes(1);
  });
});

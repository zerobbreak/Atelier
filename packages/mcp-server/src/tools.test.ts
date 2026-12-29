import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readProjectSnapshot } from "@atelier/project-store";
import { applySteps, artboardsOf, invertSteps, type Node } from "@atelier/schema";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { agentData, breakAgentFile } from "./agent-test-helpers.ts";
import { LOG_FAILED_LINE } from "./activity.ts";
import { EXAMPLE_NODE } from "./guide.ts";
import { MAX_RESULT_CHARS, STALE_MESSAGE, UNEXPECTED_MESSAGE, guarded, type ToolResult } from "./results.ts";
import { copySampleProject, listFolder, makeTempDir, readProjectFile, readProjectJson, removeTempDirs, writeSmallProject } from "./test-helpers.ts";
import { createBoardTool, getBoard, getBrain, listBoards, patchBoard } from "./tools.ts";

afterAll(removeTempDirs);
afterEach(() => vi.restoreAllMocks());

const body = (r: ToolResult): Record<string, any> => JSON.parse(r.content[0]!.text);
const text = (r: ToolResult): string => r.content.map((c) => c.text).join("\n");

const leaf = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "text", name: id, text: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
const frame = (id: string, children: Node[] = [], w: number | "hug" = 390): Node => ({
  id,
  type: "frame",
  name: id,
  size: { w, h: "hug" },
  style: {},
  children,
});
/** A screens board with two artboards. */
const twoScreens = (): Node => frame("root", [frame("a", [leaf("a-title")]), frame("b", [leaf("b-title")])], "hug");

function projectWith(boards: Array<{ id: string; root: Node }>): string {
  return writeSmallProject(join(makeTempDir(), "p"), (p) => {
    for (const b of boards) p.boards.push({ id: b.id, kind: "screens", name: b.id.toUpperCase(), root: b.root, chatIds: [] });
  });
}

describe("list_boards", () => {
  it("lists an empty project", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    const out = body(await listBoards(folder));
    expect(out).toMatchObject({ project: "Test project", boards: [] });
    expect(out["revision"]).toBe((await readProjectSnapshot(folder)).revision);
  });

  it("gives id, kind, name, node count and artboards with sizes", async () => {
    const folder = projectWith([{ id: "main", root: twoScreens() }]);
    const out = body(await listBoards(folder));
    expect(out["boards"]).toEqual([
      {
        id: "main",
        kind: "screens",
        name: "MAIN",
        nodes: 5,
        artboards: [
          { id: "a", name: "a", size: { w: 390, h: "hug" } },
          { id: "b", name: "b", size: { w: 390, h: "hug" } },
        ],
      },
    ]);
  });

  it("lists the sample project and stays under the limit", async () => {
    const out = await listBoards(copySampleProject());
    expect(text(out).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    expect(body(out)["boards"].map((b: { id: string }) => b.id)).toEqual(["main-screens", "components"]);
    expect(body(out)["boards"][0].artboards).toHaveLength(10);
  });

  it("cuts a huge list down to fit and says how much it left out", async () => {
    const boards = Array.from({ length: 400 }, (_, i) => ({ id: `b${i}`, root: frame("root", Array.from({ length: 60 }, (_, j) => frame(`b${i}-s${j}`)), "hug") }));
    const out = await listBoards(projectWith(boards));
    expect(text(out).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    expect(body(out)["moreBoards"]).toBeGreaterThan(0);
  });

  it("warns about boards that share an id", async () => {
    const folder = projectWith([
      { id: "dup", root: frame("root") },
      { id: "dup", root: frame("root") },
    ]);
    expect(body(await listBoards(folder))["note"]).toContain("share an id");
  });

  it("reports an invalid file in plain words", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    writeFileSync(join(folder, "atelier.json"), "{ nope");
    await expect(listBoards(folder)).rejects.toThrow(/not valid JSON/);
  });
});

describe("get_brain", () => {
  it("returns the brain's real fields and the guide as a second block", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    const out = await getBrain(folder);
    expect(out.content).toHaveLength(2);
    const brain = JSON.parse(out.content[0]!.text);
    expect(Object.keys(brain).sort()).toEqual(["audience", "brand", "componentMap", "revision", "rules", "tokens"]);
    expect(brain.tokens.color.ink).toEqual({ light: "#1d1c19", dark: "#f6f4ee" });
    expect(brain.tokens.space["4"]).toBe(16);
    expect(out.content[1]!.text).toContain("NODE FORMAT");
    expect(text(out).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
  });

  it("reads the sample's brain", async () => {
    const out = await getBrain(copySampleProject());
    const brain = JSON.parse(out.content[0]!.text);
    expect(brain.brand).toContain("Kestrel");
    expect(Object.keys(brain.tokens.type).length).toBeGreaterThan(3);
    expect(brain.omitted).toBeUndefined();
  });

  it("returns a long brand whole when everything fits, with nothing cut", async () => {
    const brand = "b".repeat(5000);
    const folder = writeSmallProject(join(makeTempDir(), "p"), (p) => {
      p.brain.brand = brand;
    });
    const brain = JSON.parse((await getBrain(folder)).content[0]!.text);
    expect(brain.brand).toBe(brand);
    expect(brain.omitted).toBeUndefined();
  });

  it("says so when it had to cut long texts short, even if no entry was dropped", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"), (p) => {
      p.brain.rules = Array.from({ length: 30 }, () => "r".repeat(2000));
    });
    const out = await getBrain(folder);
    expect(text(out).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    const brain = JSON.parse(out.content[0]!.text);
    expect(brain.omitted).toContain("cut");
    expect(brain.rules.length).toBeGreaterThan(0);
  });

  it("gives a plain error when even the smallest version is over the limit", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"), (p) => {
      p.brain.componentMap = Array.from({ length: 40 }, (_, i) => ({
        designComponent: `Component ${i}`,
        codePath: "src/components/thing.tsx",
        exportName: "Thing",
        propMap: Object.fromEntries(Array.from({ length: 20 }, (_, j) => [`prop${j}`, "v".repeat(400)])),
      }));
    });
    await expect(getBrain(folder)).rejects.toThrow(/Even cut down/);
  });

  it("cuts a huge brain down and says so", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"), (p) => {
      for (let i = 0; i < 3000; i++) p.brain.tokens.color[`c${i}`] = { light: "#ffffff", dark: "#000000" };
      p.brain.rules = Array.from({ length: 2000 }, (_, i) => `Rule ${i}: ${"x".repeat(300)}`);
    });
    const out = await getBrain(folder);
    expect(text(out).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    expect(JSON.parse(out.content[0]!.text).omitted).toContain("cut");
  });
});

describe("get_board", () => {
  it("returns the full tree, the revision and the positions of current artboards only", async () => {
    const folder = projectWith([{ id: "main", root: twoScreens() }]);
    // A position for a node that isn't an artboard is ignored by the canvas, and not listed here.
    const file = readProjectJson(folder);
    file.boards[0]!.layout = { a: { x: 10, y: 20 }, "a-title": { x: 1, y: 1 } };
    writeFileSync(join(folder, "atelier.json"), JSON.stringify(file));
    const out = body(await getBoard(folder, { boardId: "main" }));
    expect(out).toMatchObject({ detail: "full", board: { id: "main", kind: "screens" }, layout: { a: { x: 10, y: 20 } } });
    expect(Object.keys(out["layout"])).toEqual(["a"]);
    expect(out["tree"].children[0].children[0]).toMatchObject({ id: "a-title", text: "a-title" });
    expect(out["revision"]).toBe((await readProjectSnapshot(folder)).revision);
  });

  it("returns one node and its path", async () => {
    const folder = projectWith([{ id: "main", root: twoScreens() }]);
    const out = body(await getBoard(folder, { boardId: "main", nodeId: "b" }));
    expect(out).toMatchObject({ nodeId: "b", path: ["root"], tree: { id: "b" } });
    expect(out["tree"].children).toHaveLength(1);
  });

  it("gives an outline of only id, type, name and children when asked", async () => {
    const folder = projectWith([{ id: "main", root: twoScreens() }]);
    const out = body(await getBoard(folder, { boardId: "main", detail: "outline" }));
    expect(out["detail"]).toBe("outline");
    expect(out["tree"]).toEqual({
      id: "root",
      type: "frame",
      name: "root",
      children: [
        { id: "a", type: "frame", name: "a", children: [{ id: "a-title", type: "text", name: "a-title" }] },
        { id: "b", type: "frame", name: "b", children: [{ id: "b-title", type: "text", name: "b-title" }] },
      ],
    });
  });

  it("explains a missing board, a missing node and a repeated id", async () => {
    const folder = projectWith([
      { id: "main", root: twoScreens() },
      { id: "dup", root: frame("root") },
      { id: "dup", root: frame("root") },
      { id: "same", root: frame("root", [leaf("x"), leaf("x")]) },
    ]);
    await expect(getBoard(folder, { boardId: "nope" })).rejects.toThrow(/list_boards/);
    await expect(getBoard(folder, { boardId: "main", nodeId: "nope" })).rejects.toThrow(/isn't in board/);
    await expect(getBoard(folder, { boardId: "dup" })).rejects.toThrow(/2 boards share the id/);
    await expect(getBoard(folder, { boardId: "same", nodeId: "x" })).rejects.toThrow(/2 nodes in this board share the id/);
    const whole = body(await getBoard(folder, { boardId: "same" }));
    expect(whole["duplicateIds"]).toEqual(["x"]);
  });

  describe("the sample project", () => {
    it("returns each board under the size limit, and says what to do about the big one", async () => {
      const folder = copySampleProject();
      const main = await getBoard(folder, { boardId: "main-screens" });
      expect(text(main).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
      expect(body(main)).toMatchObject({ detail: "outline" });
      expect(body(main)["note"]).toContain("nodeId");
      const components = await getBoard(folder, { boardId: "components" });
      expect(text(components).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    });

    it("returns every artboard of both boards with full detail under the limit", async () => {
      const folder = copySampleProject();
      const project = (await readProjectSnapshot(folder)).project;
      let artboards = 0;
      for (const board of project.boards) {
        for (const artboard of artboardsOf(board)) {
          artboards++;
          const out = await getBoard(folder, { boardId: board.id, nodeId: artboard.id, detail: "full" });
          expect(text(out).length, artboard.id).toBeLessThanOrEqual(MAX_RESULT_CHARS);
          expect(body(out)["detail"]).toBe("full");
        }
      }
      expect(artboards).toBeGreaterThanOrEqual(14);
    });

    it("refuses 'full' for the whole big board and names the artboards to ask for", async () => {
      const folder = copySampleProject();
      const error = await getBoard(folder, { boardId: "main-screens", detail: "full" }).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      const message = (error as Error).message;
      expect(message).toContain("over the 40000 limit");
      for (const id of ["home", "timetable", "web-plan"]) expect(message).toContain(`"${id}"`);
    });
  });

  describe("odd boards", () => {
    it("cuts an outline by depth when it is still too big, and counts what it left out", async () => {
      // 40 branches x 40 leaves, with names long enough that the whole outline is over the limit.
      const name = "n".repeat(60);
      const branches = Array.from({ length: 40 }, (_, i) => frame(`br${i}`, Array.from({ length: 40 }, (_, j) => leaf(`l${i}-${j}`, { name })), 100));
      const folder = projectWith([{ id: "big", root: frame("root", branches, "hug") }]);
      const out = await getBoard(folder, { boardId: "big" });
      expect(text(out).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
      const tree = body(out)["tree"];
      expect(tree.id).toBe("root");
      // The whole outline is far over the limit, so it stops at the branches and each says how many nodes it hides.
      expect(tree.children).toHaveLength(40);
      expect(tree.children[0]).toMatchObject({ id: "br0", more: 40 });
      expect(tree.children[0].children).toBeUndefined();
    });

    it("lists a root with thousands of children without going over", async () => {
      const kids = Array.from({ length: 4000 }, (_, i) => leaf(`k${i}`, { name: `Kid ${i}` }));
      const folder = projectWith([{ id: "wide", root: frame("root", kids, "hug") }]);
      const out = await getBoard(folder, { boardId: "wide" });
      expect(text(out).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
      expect(body(out)["tree"].more).toBeGreaterThan(0);
    });

    it("clips very long names in an outline", async () => {
      const folder = projectWith([{ id: "long", root: frame("root", [leaf("t", { name: "z".repeat(5000) })], "hug") }]);
      const out = body(await getBoard(folder, { boardId: "long", detail: "outline" }));
      expect(out["tree"].children[0].name.length).toBeLessThanOrEqual(60);
    });

    it("refuses 'full' for a single huge node and says it has no children to ask for", async () => {
      const folder = projectWith([{ id: "huge", root: frame("root", [leaf("t", { text: "w".repeat(60_000) })], "hug") }]);
      await expect(getBoard(folder, { boardId: "huge", nodeId: "t", detail: "full" })).rejects.toThrow(/no children to ask for/);
      // The default still works: an outline of that node is tiny.
      const out = body(await getBoard(folder, { boardId: "huge", nodeId: "t" }));
      expect(out["detail"]).toBe("outline");
    });
  });
});

describe("create_board", () => {
  it("adds a board and returns the new revision, the id and no warnings", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    const before = (await readProjectSnapshot(folder)).revision;
    const out = body(await createBoardTool(folder, { kind: "screens", name: "Checkout flow" }));
    expect(out).toMatchObject({ boardId: "checkout-flow", warnings: [] });
    expect(out["revision"]).not.toBe(before);
    expect(out["revision"]).toBe((await readProjectSnapshot(folder)).revision);
    expect(readProjectJson(folder).boards.map((b) => b.id)).toEqual(["checkout-flow"]);
  });

  it("takes a root and positions, and reports warnings", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    const root = frame("root", [frame("home", [leaf("home-title", { style: { color: "color.missing", position: "absolute" } })])], "hug");
    const out = body(await createBoardTool(folder, { kind: "screens", name: "Home", id: "home-board", root, layout: { home: { x: 40, y: 80 } } }));
    expect(out["boardId"]).toBe("home-board");
    expect(out["warnings"].map((w: { message: string }) => w.message).join("\n")).toMatch(/color\.missing[\s\S]*position|position[\s\S]*color\.missing/);
    expect(readProjectJson(folder).boards[0]!.layout).toEqual({ home: { x: 40, y: 80 } });
  });

  it("refuses a bad or used id and writes nothing", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    await createBoardTool(folder, { kind: "flow", name: "One", id: "one" });
    const before = readProjectFile(folder);
    await expect(createBoardTool(folder, { kind: "flow", name: "Two", id: "one" })).rejects.toThrow(/already used/);
    await expect(createBoardTool(folder, { kind: "flow", name: "Two", id: "bad id!" })).rejects.toThrow(/must start with a letter or digit/);
    await expect(createBoardTool(folder, { kind: "flow", name: "Two", root: { id: "x" } })).rejects.toThrow(/isn't valid/);
    expect(readProjectFile(folder).equals(before)).toBe(true);
  });

  it("refuses an unsafe style value", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    const root = frame("root", [leaf("t", { style: { backgroundImage: "url(https://example.com/x.png)" } })], "hug");
    const before = readProjectFile(folder);
    await expect(createBoardTool(folder, { kind: "screens", name: "X", root })).rejects.toThrow(/unsafe value/);
    expect(readProjectFile(folder).equals(before)).toBe(true);
  });
});

describe("patch_board", () => {
  async function setup() {
    const folder = projectWith([{ id: "main", root: twoScreens() }]);
    const revision = (await readProjectSnapshot(folder)).revision;
    return { folder, revision };
  }

  it("applies operations, returns the new revision and the count, and the file matches", async () => {
    const { folder, revision } = await setup();
    const out = body(
      await patchBoard(folder, {
        boardId: "main",
        revision,
        operations: [
          { op: "insert", parentId: "a", node: JSON.parse(JSON.stringify(EXAMPLE_NODE)) },
          { op: "update", nodeId: "a-title", set: { text: "Changed", style: { color: "color.ink" } } },
          { op: "set_position", nodeId: "b", position: { x: 500, y: 0 } },
          { op: "rename_board", name: "Renamed" },
        ],
      }),
    );
    expect(out).toMatchObject({ applied: 4, warnings: [] });
    expect(out["revision"]).toBe((await readProjectSnapshot(folder)).revision);
    const board = readProjectJson(folder).boards[0]!;
    expect(board.name).toBe("Renamed");
    expect(board.layout).toEqual({ b: { x: 500, y: 0 } });
    expect(board.root.children[0]!.children.map((c) => c.id)).toEqual(["a-title", "cta"]);
    expect(board.root.children[0]!.children[0]!.text).toBe("Changed");
  });

  it("lets a second patch use the revision the first one returned", async () => {
    const { folder, revision } = await setup();
    const first = body(await patchBoard(folder, { boardId: "main", revision, operations: [{ op: "update", nodeId: "a", set: { name: "A2" } }] }));
    const second = body(await patchBoard(folder, { boardId: "main", revision: first["revision"], operations: [{ op: "remove", nodeId: "b-title" }] }));
    expect(second["revision"]).not.toBe(first["revision"]);
    expect(readProjectJson(folder).boards[0]!.root.children[1]!.children).toEqual([]);
  });

  it("refuses a stale revision and leaves the file byte-identical", async () => {
    const { folder, revision } = await setup();
    await patchBoard(folder, { boardId: "main", revision, operations: [{ op: "rename_board", name: "First" }] });
    const before = readProjectFile(folder);
    const result = await guarded("patch_board", () => patchBoard(folder, { boardId: "main", revision, operations: [{ op: "rename_board", name: "Second" }] }));
    expect(result).toMatchObject({ isError: true });
    expect(text(result)).toBe(STALE_MESSAGE);
    expect(readProjectFile(folder).equals(before)).toBe(true);
  });

  it("changes nothing when the last operation of a batch fails", async () => {
    const { folder, revision } = await setup();
    const before = readProjectFile(folder);
    const result = await guarded("patch_board", () =>
      patchBoard(folder, {
        boardId: "main",
        revision,
        operations: [
          { op: "rename_board", name: "Should not stick" },
          { op: "update", nodeId: "a", set: { name: "Nor this" } },
          { op: "remove", nodeId: "no-such-node" },
        ],
      }),
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Operation 2 (remove)");
    expect(text(result)).toContain("Read the board again");
    expect(readProjectFile(folder).equals(before)).toBe(true);
    expect(listFolder(folder)).toEqual(["atelier.json"]);
  });

  it("reports at most 50 warnings and counts the rest", async () => {
    const { folder, revision } = await setup();
    const style = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`notAProperty${i}`, "x"]));
    const out = body(await patchBoard(folder, { boardId: "main", revision, operations: [{ op: "update", nodeId: "a", set: { style } }] }));
    expect(out["warnings"]).toHaveLength(50);
    expect(out["moreWarnings"]).toBe(20);
  });

  it("refuses to write a board whose node ids repeat", async () => {
    const folder = projectWith([{ id: "same", root: frame("root", [leaf("x"), leaf("x")], "hug") }]);
    const revision = (await readProjectSnapshot(folder)).revision;
    const before = readProjectFile(folder);
    await expect(patchBoard(folder, { boardId: "same", revision, operations: [{ op: "rename_board", name: "New" }] })).rejects.toThrow(/share an id/);
    expect(readProjectFile(folder).equals(before)).toBe(true);
  });

  it("explains an unknown board, no operations, and 200 invalid operations", async () => {
    const { folder, revision } = await setup();
    await expect(patchBoard(folder, { boardId: "nope", revision, operations: [{ op: "rename_board", name: "x" }] })).rejects.toThrow(/list_boards/);
    await expect(patchBoard(folder, { boardId: "main", revision, operations: [] })).rejects.toThrow(/at least one/);
    const result = await guarded("patch_board", () => patchBoard(folder, { boardId: "main", revision, operations: Array.from({ length: 200 }, () => ({ op: "explode" })) }));
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^Operation 0: invalid/);
    expect(text(result).length).toBeLessThan(2000);
  });

  it("refuses a node nested thousands of levels deep without crashing", async () => {
    const { folder, revision } = await setup();
    let deep: Node = leaf("deep-0");
    for (let i = 1; i < 6000; i++) deep = frame(`deep-${i}`, [deep], 100);
    const before = readProjectFile(folder);
    const result = await guarded("patch_board", () => patchBoard(folder, { boardId: "main", revision, operations: [{ op: "insert", parentId: "a", node: deep }] }));
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("levels deep");
    expect(readProjectFile(folder).equals(before)).toBe(true);
  });

  it("turns a bug-like failure on absurd input into the general sentence, not a stack or a message", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const { folder, revision } = await setup();
    // A component.props this deep is not covered by the nesting check and overflows the stack in a plain RangeError.
    let props: Record<string, unknown> = {};
    for (let i = 0; i < 200_000; i++) props = { p: props };
    const node = { id: "c1", type: "component", name: "C", size: { w: "hug", h: "hug" }, style: {}, component: { ref: "Button", props }, children: [] };
    const before = readProjectFile(folder);
    const result = await guarded("patch_board", () => patchBoard(folder, { boardId: "main", revision, operations: [{ op: "insert", parentId: "a", node }] }));
    expect(result.isError).toBe(true);
    expect(text(result)).not.toMatch(/call stack|RangeError|\.ts|node_modules/);
    expect(text(result)).toBe(UNEXPECTED_MESSAGE);
    expect(readProjectFile(folder).equals(before)).toBe(true);
  });

  it("leaves no lock or temp file behind", async () => {
    const { folder, revision } = await setup();
    await patchBoard(folder, { boardId: "main", revision, operations: [{ op: "rename_board", name: "Done" }] });
    // The only new file is the agent notes (Recent edits): no lock and no temp file.
    expect(listFolder(folder)).toEqual(["atelier.agent.json", "atelier.json"]);
    expect(readFileSync(join(folder, "atelier.json"), "utf8").endsWith("\n")).toBe(true);
  });
});

describe("a project that is invalid right now", () => {
  it("reports it from every tool", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    writeFileSync(join(folder, "atelier.json"), JSON.stringify({ schemaVersion: 1 }));
    for (const run of [
      () => listBoards(folder),
      () => getBrain(folder),
      () => getBoard(folder, { boardId: "x" }),
      () => createBoardTool(folder, { kind: "flow", name: "X" }),
      () => patchBoard(folder, { boardId: "x", revision: "r", operations: [{ op: "rename_board", name: "x" }] }),
    ]) {
      const result = await guarded("t", run);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain("atelier.json is invalid");
    }
  });
});


describe("Recent edits", () => {
  async function setup() {
    const folder = projectWith([{ id: "main", root: twoScreens() }]);
    return { folder, revision: (await readProjectSnapshot(folder)).revision };
  }

  it("logs a patch with the client's name, the steps and a plain summary, and the steps revert it", async () => {
    const { folder, revision } = await setup();
    const original = readProjectJson(folder).boards[0]!;
    const out = await patchBoard(
      folder,
      { boardId: "main", revision, operations: [{ op: "update", nodeId: "a-title", set: { text: "Changed" } }, { op: "rename_board", name: "Renamed" }] },
      "Claude Code",
    );
    expect(out.content).toHaveLength(1);

    const entries = (await agentData(folder)).activity;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ by: { kind: "agent", name: "Claude Code" }, boardId: "main", via: "patch" });
    expect(entries[0]!.summary.length).toBeLessThanOrEqual(120);
    expect(entries[0]!.summary).toContain("a-title");
    expect(entries[0]!.nodeIds).toContain("a-title");
    expect(entries[0]!.revertedAt).toBeUndefined();

    // Revert is the inverse of the logged steps, and it brings back the board exactly.
    const { project } = await readProjectSnapshot(folder);
    expect(readProjectJson(folder).boards[0]).not.toEqual(original);
    const back = applySteps(project, "main", invertSteps(entries[0]!.steps!));
    expect(back.project.boards[0]).toEqual(original);
  });

  it("logs each patch as its own line, and no line for a patch that changed nothing", async () => {
    const { folder, revision } = await setup();
    const first = body(await patchBoard(folder, { boardId: "main", revision, operations: [{ op: "update", nodeId: "a", set: { name: "A2" } }] }, "One"));
    await patchBoard(folder, { boardId: "main", revision: first["revision"], operations: [{ op: "remove", nodeId: "b-title" }] }, "Two");
    await patchBoard(folder, { boardId: "main", revision: (await readProjectSnapshot(folder)).revision, operations: [{ op: "update", nodeId: "a", set: { name: "A2" } }] }, "Three");
    expect((await agentData(folder)).activity.map((a) => a.by)).toEqual([
      { kind: "agent", name: "One" },
      { kind: "agent", name: "Two" },
    ]);
  });

  it("logs a new board without steps, so it can't be reverted", async () => {
    const folder = writeSmallProject(join(makeTempDir(), "p"));
    const out = await createBoardTool(folder, { kind: "flow", name: "Checkout flow" }, "Claude Code");
    expect(out.content).toHaveLength(1);
    const [entry] = (await agentData(folder)).activity;
    expect(entry).toMatchObject({ by: { kind: "agent", name: "Claude Code" }, boardId: "checkout-flow", via: "patch", steps: null, summary: 'Added board "Checkout flow"', nodeIds: [] });
  });

  it("cleans a name that came from the client", async () => {
    const { folder, revision } = await setup();
    await patchBoard(folder, { boardId: "main", revision, operations: [{ op: "rename_board", name: "New" }] }, "Evil\u202e name\u0007");
    expect((await agentData(folder)).activity[0]!.by).toEqual({ kind: "agent", name: "Evil name" });
  });

  it("still succeeds when the note can't be written, says so in one extra line, and leaves the broken file alone", async () => {
    const { folder, revision } = await setup();
    breakAgentFile(folder);
    const brokenBefore = readFileSync(join(folder, "atelier.agent.json"));
    const out = await patchBoard(folder, { boardId: "main", revision, operations: [{ op: "rename_board", name: "Saved anyway" }] }, "Claude Code");
    expect(out.isError).toBeUndefined();
    expect(out.content).toHaveLength(2);
    expect(out.content[1]!.text).toBe(LOG_FAILED_LINE);
    expect(body(out)).toMatchObject({ applied: 1 });
    expect(readProjectJson(folder).boards[0]!.name).toBe("Saved anyway");
    expect(readFileSync(join(folder, "atelier.agent.json")).equals(brokenBefore)).toBe(true);

    const created = await createBoardTool(folder, { kind: "flow", name: "Also saved" }, "Claude Code");
    expect(created.content[1]!.text).toBe(LOG_FAILED_LINE);
    expect(readProjectJson(folder).boards.map((b) => b.id)).toContain("also-saved");
  });

  it("does not log a patch that failed", async () => {
    const { folder, revision } = await setup();
    await expect(patchBoard(folder, { boardId: "main", revision, operations: [{ op: "remove", nodeId: "nope" }] }, "A")).rejects.toThrow();
    expect(listFolder(folder)).toEqual(["atelier.json"]);
  });
});

describe("create_board with a flow", () => {
  it("takes arrows and screens for a flow board, and refuses them on other kinds", async () => {
    const folder = projectWith([{ id: "main", root: twoScreens() }]);
    const flowRoot = frame("root", [frame("flow-1", [leaf("s1"), leaf("s2")], 600)], "hug");
    const flow = { edges: [{ id: "e1", from: "s1", to: "s2", label: "Next" }], screens: { s1: { boardId: "main", nodeId: "a" } } };
    const out = body(await createBoardTool(folder, { kind: "flow", name: "Journey", root: flowRoot, flow }));
    expect(out).toMatchObject({ boardId: "journey", warnings: [] });
    expect(readProjectJson(folder).boards.find((b) => b.id === "journey")!.flow).toEqual(flow);
    await expect(createBoardTool(folder, { kind: "screens", name: "Wrong", flow })).rejects.toThrow(/only boards of kind "flow"/);
  });
});

import { describe, expect, it } from "vitest";
import { KEY_MAP, keyIdFor, withKeys } from "./keymap.ts";
import type { KeyEventLike } from "./keymap.ts";
import { loadSaved, parseSaved, storageKey, writeSaved } from "./persist.ts";
import {
  clampRatio,
  defaultTabs,
  focusedBoardId,
  initWorkspace,
  rememberedOf,
  visibleBoardIds,
  workspaceReducer,
} from "./state.ts";
import type { BoardRef, WorkspaceAction, WorkspaceState } from "./state.ts";

const boards: BoardRef[] = [
  { id: "res", kind: "research" },
  { id: "s1", kind: "screens" },
  { id: "s2", kind: "screens" },
  { id: "cmp", kind: "components" },
  { id: "flo", kind: "flow" },
  { id: "han", kind: "handoff" },
];
const ids = boards.map((b) => b.id);
const run = (state: WorkspaceState, ...actions: WorkspaceAction[]) => actions.reduce(workspaceReducer, state);
const fresh = (opened = "s1") => initWorkspace(boards, opened, null);
const sel = (id: string, artboardIndex = 0) => ({ id, artboardId: "a", artboardIndex });

describe("a new workspace", () => {
  it("opens the first board of each kind, in the order screens, components, research, flow, handoff", () => {
    expect(defaultTabs(boards)).toEqual(["s1", "cmp", "res", "flo", "han"]);
    expect(fresh().tabs).toEqual(["s1", "cmp", "res", "flo", "han"]);
  });

  it("adds the board that was opened to the tabs and focuses it", () => {
    const state = fresh("s2");
    expect(state.tabs).toEqual(["s1", "cmp", "res", "flo", "han", "s2"]);
    expect(focusedBoardId(state)).toBe("s2");
    expect(state.layout).toBe("single");
  });

  it("has both panels showing, the move tool and the layers tab", () => {
    const state = fresh();
    expect(state).toMatchObject({ layersCollapsed: false, inspectorCollapsed: false, tool: "move", leftTab: "layers", focus: 0 });
  });

  it("restores what was remembered, drops boards that are gone, and still focuses the opened board", () => {
    const remembered = {
      tabs: ["cmp", "gone", "res"],
      layout: "split" as const,
      panes: ["cmp", "res"] as [string, string | null],
      ratio: 0.3,
      layersCollapsed: true,
      inspectorCollapsed: false,
      requestsOpen: true,
      hintDismissed: true,
    };
    const state = initWorkspace(boards, "res", remembered);
    expect(state.requestsOpen).toBe(true);
    expect(state.tabs).toEqual(["cmp", "res"]);
    expect(state.layout).toBe("split");
    expect(state.ratio).toBe(0.3);
    expect(state.layersCollapsed).toBe(true);
    expect(state.hintDismissed).toBe(true);
    expect(focusedBoardId(state)).toBe("res");
    expect(state.focus).toBe(1);
  });

  it("falls back to single view when a remembered pane is gone", () => {
    const state = initWorkspace(boards, "s1", {
      tabs: ["s1"],
      layout: "split",
      panes: ["s1", "gone"],
      ratio: 0.5,
      layersCollapsed: false,
      inspectorCollapsed: false,
      requestsOpen: false,
      hintDismissed: false,
    });
    expect(state.layout).toBe("single");
    expect(state.panes).toEqual(["s1", null]);
  });

  it("copes with a project that has no boards", () => {
    const state = initWorkspace([], "missing", null);
    expect(state.tabs).toEqual([]);
    expect(focusedBoardId(state)).toBe("missing");
  });
});

describe("tabs", () => {
  it("opens a board as a tab and shows it in the focused pane", () => {
    const state = run(fresh(), { type: "open-board", boardId: "s2" });
    expect(state.tabs).toContain("s2");
    expect(focusedBoardId(state)).toBe("s2");
  });

  it("never closes the last tab", () => {
    let state = initWorkspace([{ id: "s1", kind: "screens" }], "s1", null);
    state = run(state, { type: "close-tab", boardId: "s1" });
    expect(state.tabs).toEqual(["s1"]);
  });

  it("closing the shown tab moves to the one before it, else after it", () => {
    let state = run(fresh(), { type: "open-board", boardId: "cmp" });
    state = run(state, { type: "close-tab", boardId: "cmp" });
    expect(focusedBoardId(state)).toBe("s1");
    state = run(state, { type: "close-tab", boardId: "s1" });
    expect(focusedBoardId(state)).toBe("res");
  });

  it("closing a tab that isn't shown leaves the panes alone, and forgets its selection", () => {
    let state = run(fresh(), { type: "select", boardId: "cmp", selection: sel("x") });
    state = run(state, { type: "close-tab", boardId: "cmp" });
    expect(focusedBoardId(state)).toBe("s1");
    expect(state.selections["cmp"]).toBeUndefined();
  });

  it("keeps each board's selection when switching between tabs", () => {
    let state = run(fresh(), { type: "select", boardId: "s1", selection: sel("a") });
    state = run(state, { type: "open-board", boardId: "cmp" }, { type: "select", boardId: "cmp", selection: sel("b") });
    state = run(state, { type: "open-board", boardId: "s1" });
    expect(state.selections["s1"]).toEqual(sel("a"));
    expect(state.selections["cmp"]).toEqual(sel("b"));
  });

  it("a board id like __proto__ is just an id", () => {
    const state = run(fresh(), { type: "select", boardId: "__proto__", selection: sel("a") });
    expect(Object.hasOwn(state.selections, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(state.selections)).toBe(Object.prototype);
    expect(run(state, { type: "select", boardId: "other", selection: sel("b") }).selections["other"]).toEqual(sel("b"));
  });
});

describe("single and split", () => {
  it("going to split shows the next tab beside the focused board", () => {
    const state = run(fresh(), { type: "set-layout", layout: "split", boardIds: ids });
    expect(state.layout).toBe("split");
    expect(visibleBoardIds(state)).toEqual(["s1", "cmp"]);
    expect(state.focus).toBe(0);
  });

  it("split with only one tab open uses another board of the project, and opens its tab", () => {
    let state = fresh();
    state = { ...state, tabs: ["s1"] };
    state = run(state, { type: "set-layout", layout: "split", boardIds: ids });
    expect(state.panes[1]).not.toBeNull();
    expect(state.tabs).toContain(state.panes[1]);
  });

  it("split does nothing when the project has one board", () => {
    const state = initWorkspace([{ id: "s1", kind: "screens" }], "s1", null);
    expect(run(state, { type: "set-layout", layout: "split", boardIds: ["s1"] })).toBe(state);
  });

  it("back to single keeps the focused pane's board", () => {
    let state = run(fresh(), { type: "set-layout", layout: "split", boardIds: ids }, { type: "focus-pane", pane: 1 });
    state = run(state, { type: "set-layout", layout: "single", boardIds: ids });
    expect(state.layout).toBe("single");
    expect(state.panes).toEqual(["cmp", null]);
  });

  it("Beside opens a board in the other pane, and from single view starts the split", () => {
    let state = run(fresh(), { type: "open-board", boardId: "res", beside: true });
    expect(state.layout).toBe("split");
    expect(visibleBoardIds(state)).toEqual(["s1", "res"]);
    expect(state.focus).toBe(0);
    state = run(state, { type: "focus-pane", pane: 1 }, { type: "open-board", boardId: "flo", beside: true });
    expect(visibleBoardIds(state)).toEqual(["flo", "res"]);
    expect(state.focus).toBe(1);
  });

  it("a board is in one pane at a time: opening the one beside only moves focus", () => {
    let state = run(fresh(), { type: "open-board", boardId: "res", beside: true });
    state = run(state, { type: "open-board", boardId: "res" });
    expect(visibleBoardIds(state)).toEqual(["s1", "res"]);
    expect(state.focus).toBe(1);
    state = run(state, { type: "open-board", boardId: "s1" });
    expect(state.focus).toBe(0);
  });

  it("a tab opened while the second pane has focus replaces that pane", () => {
    let state = run(fresh(), { type: "open-board", boardId: "res", beside: true }, { type: "focus-pane", pane: 1 });
    state = run(state, { type: "open-board", boardId: "han" });
    expect(visibleBoardIds(state)).toEqual(["s1", "han"]);
  });

  it("focus can only go to a second pane that exists", () => {
    const single = fresh();
    expect(run(single, { type: "focus-pane", pane: 1 })).toBe(single);
  });

  it("swap exchanges the panes and focus follows the board", () => {
    let state = run(fresh(), { type: "open-board", boardId: "res", beside: true }, { type: "focus-pane", pane: 1 });
    state = run(state, { type: "swap-panes" });
    expect(visibleBoardIds(state)).toEqual(["res", "s1"]);
    expect(focusedBoardId(state)).toBe("res");
    expect(state.focus).toBe(0);
  });

  it("closing a pane leaves the other board alone in single view", () => {
    const split = run(fresh(), { type: "open-board", boardId: "res", beside: true });
    expect(run(split, { type: "close-pane", pane: 0 }).panes).toEqual(["res", null]);
    const kept = run(split, { type: "close-pane", pane: 1 });
    expect(kept.panes).toEqual(["s1", null]);
    expect(kept.tabs).toContain("res"); // the tab stays
  });

  it("closing the tab of a pane's board when nothing else is free collapses the split", () => {
    let state = initWorkspace(boards.slice(0, 2), "s1", null);
    state = { ...state, tabs: ["res", "s1"], layout: "split", panes: ["res", "s1"], focus: 0 };
    state = run(state, { type: "close-tab", boardId: "res" });
    expect(state.layout).toBe("single");
    expect(state.panes).toEqual(["s1", null]);
  });

  it("keeps the ratio between 10% and 90%", () => {
    expect(clampRatio(0)).toBe(0.1);
    expect(clampRatio(5)).toBe(0.9);
    expect(clampRatio(Number.NaN)).toBe(0.5);
    expect(run(fresh(), { type: "set-ratio", ratio: 0.3 }).ratio).toBe(0.3);
  });
});

describe("panels, tools and the hint", () => {
  it("collapses and expands each panel, and show-panels brings back both", () => {
    let state = run(fresh(), { type: "toggle-layers" }, { type: "toggle-inspector" });
    expect(state).toMatchObject({ layersCollapsed: true, inspectorCollapsed: true });
    state = run(state, { type: "show-panels" });
    expect(state).toMatchObject({ layersCollapsed: false, inspectorCollapsed: false });
    expect(run(state, { type: "show-panels" })).toBe(state);
    expect(run(state, { type: "toggle-layers" }).layersCollapsed).toBe(true);
  });

  it("remembers the hint was dismissed", () => {
    expect(run(fresh(), { type: "dismiss-hint" }).hintDismissed).toBe(true);
  });

  it("changes the tool and the left tab", () => {
    const state = run(fresh(), { type: "set-tool", tool: "hand" }, { type: "set-left-tab", tab: "assets" });
    expect(state).toMatchObject({ tool: "hand", leftTab: "assets" });
  });

  it("selecting the same thing again changes nothing", () => {
    const state = run(fresh(), { type: "select", boardId: "s1", selection: sel("a") });
    expect(run(state, { type: "select", boardId: "s1", selection: sel("a") })).toBe(state);
    expect(run(fresh(), { type: "select", boardId: "s1", selection: null })).toEqual(fresh());
  });
});

describe("when the project changes", () => {
  it("drops tabs and selections of boards that are gone, and re-picks a shown board", () => {
    let state = run(fresh(), { type: "select", boardId: "s1", selection: sel("a") });
    state = run(state, { type: "reconcile", boardIds: ["cmp", "res"] });
    expect(state.tabs).toEqual(["cmp", "res"]);
    expect(focusedBoardId(state)).toBe("cmp");
    expect(state.selections["s1"]).toBeUndefined();
  });

  it("returns the same state when nothing changed", () => {
    const state = fresh();
    expect(run(state, { type: "reconcile", boardIds: ids })).toBe(state);
  });

  it("falls back to single view when the second pane's board is gone", () => {
    const split = run(fresh(), { type: "open-board", boardId: "res", beside: true });
    const state = run(split, { type: "reconcile", boardIds: ids.filter((id) => id !== "res") });
    expect(state.layout).toBe("single");
    expect(state.panes[1]).toBeNull();
  });

  it("with no boards left keeps the missing board as the focused one, so the screen can say it is gone", () => {
    const state = run(fresh(), { type: "reconcile", boardIds: [] });
    expect(state.tabs).toEqual([]);
    expect(focusedBoardId(state)).toBe("s1");
  });
});

describe("what is remembered", () => {
  const saved = (over: Record<string, unknown> = {}) => ({
    version: 1,
    tabs: ["a", "b"],
    layout: "split",
    panes: ["a", "b"],
    ratio: 0.4,
    layersCollapsed: true,
    inspectorCollapsed: false,
    hintDismissed: true,
    viewports: { a: { x: 1, y: 2, zoom: 0.5 } },
    ...over,
  });

  it("remembers whether the Requests panel is open, and treats anything else as closed", () => {
    const open = rememberedOf(run(fresh(), { type: "set-requests", open: true }));
    expect(open.requestsOpen).toBe(true);
    expect(parseSaved({ version: 1, ...open, viewports: {} })).toMatchObject({ requestsOpen: true });
    expect(parseSaved(saved())).toMatchObject({ requestsOpen: false });
    expect(parseSaved(saved({ requestsOpen: "yes" }))).toMatchObject({ requestsOpen: false });
    const same = run(fresh(), { type: "set-requests", open: false });
    expect(run(same, { type: "set-requests", open: false })).toBe(same);
  });

  it("accepts what it wrote, and nothing else", () => {
    const state = rememberedOf(run(fresh(), { type: "toggle-layers" }));
    expect(parseSaved({ version: 1, ...state, viewports: {} })).toMatchObject({ layersCollapsed: true, layout: "single" });
    expect(parseSaved(saved())).toMatchObject({ tabs: ["a", "b"], ratio: 0.4, viewports: { a: { x: 1, y: 2, zoom: 0.5 } } });
  });

  it.each([
    ["not an object", 5],
    ["null", null],
    ["another version", saved({ version: 2 })],
    ["tabs that aren't a list", saved({ tabs: "a" })],
    ["no first pane", saved({ panes: [] })],
    ["a first pane that isn't text", saved({ panes: [3, "b"] })],
  ])("ignores %s", (_label, value) => {
    expect(parseSaved(value)).toBeNull();
  });

  it("repairs odd values inside an otherwise good record", () => {
    const parsed = parseSaved(
      saved({
        tabs: ["a", 7, "", "a", "b"],
        ratio: "wide",
        layout: "diagonal",
        layersCollapsed: "yes",
        viewports: { a: { x: Number.NaN, y: 0, zoom: 1 }, b: { x: 0, y: 0, zoom: 99 }, c: { x: 4, y: 5, zoom: 2 }, d: 4, __proto__: 3 },
      }),
    );
    expect(parsed?.tabs).toEqual(["a", "b"]);
    expect(parsed?.ratio).toBe(0.5);
    expect(parsed?.layout).toBe("single");
    expect(parsed?.layersCollapsed).toBe(false);
    expect(Object.keys(parsed?.viewports ?? {})).toEqual(["c"]);
  });

  it("writes and reads back through localStorage, per project", () => {
    localStorage.clear();
    const data = { ...rememberedOf(fresh()), viewports: { s1: { x: 3, y: 4, zoom: 2 } } };
    writeSaved("project-one", data);
    expect(loadSaved("project-one")?.viewports["s1"]).toEqual({ x: 3, y: 4, zoom: 2 });
    expect(loadSaved("project-two")).toBeNull();
    expect(localStorage.getItem(storageKey("project-one"))).not.toBeNull();
  });

  it("ignores text that isn't JSON, and copes with localStorage throwing", () => {
    localStorage.setItem(storageKey("p"), "{not json");
    expect(loadSaved("p")).toBeNull();
    const original = Storage.prototype.getItem;
    const originalSet = Storage.prototype.setItem;
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    Storage.prototype.setItem = () => {
      throw new Error("full");
    };
    try {
      expect(loadSaved("p")).toBeNull();
      expect(() => writeSaved("p", { ...rememberedOf(fresh()), viewports: {} })).not.toThrow();
    } finally {
      Storage.prototype.getItem = original;
      Storage.prototype.setItem = originalSet;
      localStorage.clear();
    }
  });
});

describe("the key map", () => {
  const key = (over: Partial<KeyEventLike> & { key: string }): KeyEventLike => ({
    code: "",
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...over,
  });

  it("maps the workspace keys", () => {
    expect(keyIdFor(key({ key: "\\", ctrlKey: true }))).toBe("layers-panel");
    expect(keyIdFor(key({ key: "|", ctrlKey: true, shiftKey: true }))).toBe("inspector-panel");
    expect(keyIdFor(key({ key: "1", ctrlKey: true }))).toBe("focus-pane-1");
    expect(keyIdFor(key({ key: "2", ctrlKey: true }))).toBe("focus-pane-2");
    expect(keyIdFor(key({ key: "k", ctrlKey: true }))).toBe("search");
    expect(keyIdFor(key({ key: "!", code: "Digit1", shiftKey: true }))).toBe("fit");
    expect(keyIdFor(key({ key: "0", ctrlKey: true }))).toBe("zoom-100");
    expect(keyIdFor(key({ key: "=", ctrlKey: true }))).toBe("zoom-in");
    expect(keyIdFor(key({ key: "-", ctrlKey: true }))).toBe("zoom-out");
    expect(keyIdFor(key({ key: "+", ctrlKey: true, shiftKey: true }))).toBe("zoom-in");
    expect(keyIdFor(key({ key: "_", ctrlKey: true, shiftKey: true }))).toBe("zoom-out");
    expect(keyIdFor(key({ key: "1", ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(keyIdFor(key({ key: "v" }))).toBe("tool-move");
    expect(keyIdFor(key({ key: "H" }))).toBe("tool-hand");
    expect(keyIdFor(key({ key: "Escape" }))).toBe("escape");
  });

  it("ignores keys with other modifiers and Mac's Cmd", () => {
    expect(keyIdFor(key({ key: "v", ctrlKey: true }))).toBeNull();
    expect(keyIdFor(key({ key: "k", metaKey: true }))).toBeNull();
    expect(keyIdFor(key({ key: "v", altKey: true }))).toBeNull();
    expect(keyIdFor(key({ key: "x" }))).toBeNull();
  });

  it("shows Ctrl and never a Mac symbol", () => {
    for (const entry of Object.values(KEY_MAP)) expect(entry.keys).not.toMatch(/[⌘⌥⇧⏎]/);
    expect(withKeys("layers-panel")).toBe("Layers panel (Ctrl+\\)");
    expect(withKeys("tool-move")).toBe("Move (V)");
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import type { Board, Node } from "@atelier/schema";
import type { AgentActivityInfo, AgentState, AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { makeProject } from "../test-utils.ts";
import {
  RECENT_SHOWN,
  agentPartKeys,
  appliedMarks,
  editsOnPart,
  emptySeen,
  groupByDay,
  loadSeen,
  makePlaceFinder,
  namesOf,
  newDirectEdits,
  parseSeen,
  revertState,
  saveSeen,
  seenKey,
  seenStorageKey,
  whoIs,
} from "./activityView.ts";

const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const iso = (ago: number): string => new Date(NOW - ago).toISOString();

const line = (id: string, extra: Partial<AgentActivityInfo> = {}): AgentActivityInfo => ({
  id,
  at: iso(HOUR),
  by: { kind: "agent", name: "Some Agent" },
  boardId: "b1",
  nodeIds: ["title"],
  summary: `Edit ${id}`,
  via: "patch",
  canRevert: true,
  ...extra,
});
const stateWith = (activity: AgentActivityInfo[], suggestions: AgentSuggestionInfo[] = []): AgentState => ({ status: "ok", requests: [], suggestions, activity });
const pendingFor = (id: string, nodeId: string, extra: Partial<AgentSuggestionInfo> = {}): AgentSuggestionInfo => ({
  id,
  boardId: "b1",
  nodeId,
  title: `Suggestion ${id}`,
  reason: "",
  by: "Other Agent",
  createdAt: iso(HOUR),
  status: "pending",
  changes: [],
  stale: null,
  ...extra,
});

describe("editsOnPart", () => {
  it("lists the edits of that part on that board, newest first, with suggestions waiting for it ahead of them", () => {
    const state = stateWith(
      [line("a"), line("b", { nodeIds: ["other"] }), line("c", { boardId: "b2" }), line("d", { by: { kind: "person" }, via: "edit" })],
      [pendingFor("s1", "title"), pendingFor("s2", "other"), pendingFor("s3", "title", { status: "dismissed" })],
    );
    const items = editsOnPart(state, "b1", "title");
    expect(items.map((i) => i.id)).toEqual(["s1", "d", "a"]);
    expect(items.map((i) => i.kind)).toEqual(["pending", "edit", "edit"]);
  });

  it("follows the file's order, not the times it claims (they are untrusted)", () => {
    const state = stateWith([line("old", { at: iso(1000 * HOUR) }), line("new", { at: "not a date" })]);
    expect(editsOnPart(state, "b1", "title").map((i) => i.id)).toEqual(["new", "old"]);
  });

  it("is empty when the file isn't loaded or is broken", () => {
    expect(editsOnPart(null, "b1", "title")).toEqual([]);
    expect(editsOnPart({ status: "broken", message: "x" }, "b1", "title")).toEqual([]);
    expect(RECENT_SHOWN).toBe(5);
  });
});

describe("revertState", () => {
  it("says ready, reverted, or why it is locked", () => {
    expect(revertState(line("a")).state).toBe("ready");
    expect(revertState(line("a", { canRevert: false, revertedAt: iso(0) }))).toEqual({ state: "reverted", at: iso(0) });
    const locked = revertState(line("a", { canRevert: false }));
    expect(locked.state).toBe("locked");
    expect(locked.state === "locked" && locked.reason).toMatch(/too large/);
  });
});

describe("whoIs and namesOf", () => {
  it("names the person 'You' and the agent exactly as the file has it", () => {
    expect(whoIs({ kind: "person" })).toBe("You");
    expect(whoIs({ kind: "agent", name: "<b>Odd</b> name" })).toBe("<b>Odd</b> name");
  });
  it("lists each name once", () => {
    const a = (name: string) => line(name, { by: { kind: "agent", name } });
    expect(namesOf([a("A"), a("A")])).toBe("A");
    expect(namesOf([a("A"), a("B")])).toBe("A and B");
    expect(namesOf([a("A"), a("B"), a("C"), a("D")])).toBe("A, B and 2 more");
  });
});

describe("appliedMarks (the blue dot)", () => {
  const key = seenKey("b1", "title");
  const fresh = line("a", { at: iso(2 * HOUR) });
  const old = line("a", { at: iso(30 * HOUR) });

  it("keeps the dot on a fresh edit whether or not the part was looked at", () => {
    expect(appliedMarks([fresh], "b1", NOW, emptySeen()).has("title")).toBe(true);
    const seen = emptySeen();
    seen[key] = NOW - HOUR; // looked at after the edit
    expect(appliedMarks([fresh], "b1", NOW, seen).has("title")).toBe(true);
  });

  it("keeps the dot on an old edit nobody has looked at", () => {
    expect(appliedMarks([old], "b1", NOW, emptySeen()).has("title")).toBe(true);
  });

  it("takes the dot off an old edit that was looked at since", () => {
    const seen = emptySeen();
    seen[key] = NOW - HOUR;
    expect(appliedMarks([old], "b1", NOW, seen).has("title")).toBe(false);
  });

  it("keeps the dot on an old edit when the part was only looked at before it", () => {
    const seen = emptySeen();
    seen[key] = NOW - 40 * HOUR;
    expect(appliedMarks([old], "b1", NOW, seen).has("title")).toBe(true);
  });

  it("comes back for a newer edit of a part that was looked at", () => {
    const seen = emptySeen();
    seen[key] = NOW - 20 * HOUR;
    const newer = line("b", { at: iso(2 * HOUR) });
    expect(appliedMarks([old, newer], "b1", NOW, seen).get("title")).toBe("Some Agent");
  });

  it("ignores the person's own edits, reverted edits and other boards, and names the last agent", () => {
    const person = line("p", { by: { kind: "person" }, via: "edit" });
    const reverted = line("r", { revertedAt: iso(0), canRevert: false });
    const elsewhere = line("e", { boardId: "b2" });
    expect(appliedMarks([person, reverted, elsewhere], "b1", NOW, emptySeen()).size).toBe(0);
    const first = line("1", { by: { kind: "agent", name: "First" } });
    const second = line("2", { by: { kind: "agent", name: "Second" }, via: "suggestion" });
    expect(appliedMarks([first, second], "b1", NOW, emptySeen()).get("title")).toBe("Second");
  });

  it("keeps the dot when the time can't be read (it can't be called old)", () => {
    const seen = emptySeen();
    seen[key] = NOW;
    expect(appliedMarks([line("a", { at: "garbage" })], "b1", NOW, seen).has("title")).toBe(true);
  });

  it("survives an id that looks like a prototype key", () => {
    const marks = appliedMarks([line("a", { nodeIds: ["__proto__", "constructor"] })], "b1", NOW, emptySeen());
    expect([...marks.keys()]).toEqual(["__proto__", "constructor"]);
  });
});

describe("what was looked at is remembered, checked, and kept small", () => {
  beforeEach(() => localStorage.clear());

  it("round-trips and only keeps parts that still have an agent edit", () => {
    const seen = emptySeen();
    seen[seenKey("b1", "title")] = 5;
    seen[seenKey("b1", "gone")] = 6;
    saveSeen("p1", seen, agentPartKeys([line("a")]));
    const back = loadSeen("p1");
    expect(Object.keys(back)).toEqual([seenKey("b1", "title")]);
  });

  it("drops anything odd", () => {
    expect(Object.keys(parseSeen(null))).toEqual([]);
    expect(Object.keys(parseSeen({ version: 2, parts: {} }))).toEqual([]);
    expect(Object.keys(parseSeen({ version: 1, parts: [1] }))).toEqual([]);
    const odd = parseSeen({ version: 1, parts: { [seenKey("a", "b")]: 5, nokey: 5, [seenKey("c", "d")]: "x", [seenKey("e", "f")]: -1, [seenKey("g", "h")]: Number.NaN } });
    expect(Object.keys(odd)).toEqual([seenKey("a", "b")]);
    expect(Object.getPrototypeOf(odd)).toBeNull();
  });

  it("reads broken storage as nothing", () => {
    localStorage.setItem(seenStorageKey("p1"), "{not json");
    expect(Object.keys(loadSeen("p1"))).toEqual([]);
  });
});

describe("newDirectEdits", () => {
  it("is the agent's direct edits that are not known yet, and nothing else", () => {
    const list = [
      line("known"),
      line("fresh"),
      line("mine", { by: { kind: "person" }, via: "edit" }),
      line("accepted", { via: "suggestion" }),
    ];
    expect(newDirectEdits(list, new Set(["known"])).map((a) => a.id)).toEqual(["fresh"]);
  });
});

describe("groupByDay", () => {
  it("groups by the person's day, newest first, and never invents a date", () => {
    const groups = groupByDay(
      [line("bad", { at: "garbage" }), line("old", { at: iso(5 * 24 * HOUR) }), line("yesterday", { at: iso(26 * HOUR) }), line("t1", { at: iso(3 * HOUR) }), line("t2", { at: iso(HOUR) })],
      NOW,
    );
    expect(groups.map((g) => g.label).slice(0, 2)).toEqual(["Today", "Yesterday"]);
    expect(groups[0]!.items.map((a) => a.id)).toEqual(["t2", "t1"]);
    expect(groups.at(-1)!.label).toBe("Date unknown");
    expect(groups.at(-1)!.items.map((a) => a.id)).toEqual(["bad"]);
    expect(groups).toHaveLength(4);
  });
});

describe("makePlaceFinder", () => {
  const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
  const board: Board = {
    id: "b1",
    kind: "screens",
    name: "Screens",
    chatIds: [],
    root: n("root", { children: [n("home", { name: "Home", size: { w: 100, h: 100 }, children: [n("title", { type: "text", name: "Title", text: "Hi" }), n("x", { name: "X" }), n("y", { name: "Y" }), n("z", { name: "Z" })] })] }),
  };
  const find = makePlaceFinder(makeProject({ boards: [board] }), (b) => b.name);

  it("names the board and the parts, and where to go", () => {
    const place = find(line("a", { nodeIds: ["title", "x", "y", "z"] }));
    expect(place).toMatchObject({ boardName: "Screens", parts: ["Title", "X", "Y"], more: 1, goTo: "title", someGone: false, wholeBoard: false });
  });

  it("says when the board, a part, or the whole board is concerned", () => {
    expect(find(line("a", { boardId: "nope" }))).toMatchObject({ boardName: null, goTo: null });
    expect(find(line("a", { nodeIds: ["missing", "title"] }))).toMatchObject({ parts: ["Title"], someGone: true, goTo: "title" });
    expect(find(line("a", { nodeIds: ["root"] }))).toMatchObject({ wholeBoard: true, goTo: null, parts: [] });
    expect(find(line("a", { nodeIds: [] }))).toMatchObject({ boardName: "Screens", goTo: null, someGone: false });
  });
});

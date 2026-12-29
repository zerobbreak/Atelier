import { describe, expect, it } from "vitest";
import type { AgentRequestInfo, AgentState, AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { makeProject } from "../test-utils.ts";
import {
  anyPickedUp,
  boardWithSuggestions,
  groupByPart,
  headerCounts,
  layerMarks,
  onBoard,
  onPart,
  pendingSuggestions,
  requestsLabel,
  starterChips,
  suggestionsLabel,
  timeAgo,
  visibleRequests,
} from "./agentView.ts";

const request = (id: string, status: AgentRequestInfo["status"], extra: Partial<AgentRequestInfo> = {}): AgentRequestInfo => ({
  id,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  boardId: "b1",
  selection: null,
  text: `request ${id}`,
  status,
  ...extra,
});
const suggestion = (id: string, nodeId: string, extra: Partial<AgentSuggestionInfo> = {}): AgentSuggestionInfo => ({
  id,
  boardId: "b1",
  nodeId,
  title: `title ${id}`,
  reason: "because",
  by: "Agent",
  createdAt: "2026-12-01T10:00:00.000Z",
  status: "pending",
  changes: [],
  stale: null,
  ...extra,
});
const ok = (requests: AgentRequestInfo[] = [], suggestions: AgentSuggestionInfo[] = []): AgentState => ({ status: "ok", requests, suggestions, activity: [] });
const project = makeProject({
  boards: [
    { id: "b1", kind: "screens", name: "One", chatIds: [], root: { id: "r1", type: "frame", name: "r1", size: { w: "hug", h: "hug" }, style: {}, children: [] } },
    { id: "b2", kind: "screens", name: "Two", chatIds: [], root: { id: "r2", type: "frame", name: "r2", size: { w: "hug", h: "hug" }, style: {}, children: [] } },
  ],
});

describe("pendingSuggestions", () => {
  it("keeps only pending ones, on boards that still exist", () => {
    const state = ok([], [suggestion("a", "n"), suggestion("b", "n", { status: "accepted" }), suggestion("c", "n", { boardId: "gone" }), suggestion("d", "n", { boardId: "b2" })]);
    expect(pendingSuggestions(state, project).map((s) => s.id)).toEqual(["a", "d"]);
  });

  it("is empty before the first answer and for a broken file", () => {
    expect(pendingSuggestions(null, project)).toEqual([]);
    expect(pendingSuggestions({ status: "broken", message: "x" }, project)).toEqual([]);
  });

  it("filters by board and by part", () => {
    const list = [suggestion("a", "n1"), suggestion("b", "n2"), suggestion("c", "n1", { boardId: "b2" })];
    expect(onBoard(list, "b1").map((s) => s.id)).toEqual(["a", "b"]);
    expect(onPart(onBoard(list, "b1"), "n1").map((s) => s.id)).toEqual(["a"]);
  });
});

describe("layerMarks", () => {
  it("marks the parts with a suggestion, and survives an id that looks like a prototype key", () => {
    const marks = layerMarks([suggestion("a", "n1"), suggestion("b", "__proto__")]);
    expect(marks["n1"]).toEqual({ pending: true });
    expect(Object.hasOwn(marks, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(marks)).toBeNull();
  });
});

describe("groupByPart", () => {
  it("lists newest first and groups by part, the group with the newest one first", () => {
    const list = [
      suggestion("old", "n1", { createdAt: "2026-12-01T10:00:00.000Z" }),
      suggestion("mid", "n2", { createdAt: "2026-12-01T11:00:00.000Z" }),
      suggestion("new", "n1", { createdAt: "2026-12-01T12:00:00.000Z" }),
    ];
    const groups = groupByPart(list);
    expect(groups.map((g) => g.nodeId)).toEqual(["n1", "n2"]);
    expect(groups[0]!.suggestions.map((s) => s.id)).toEqual(["new", "old"]);
  });
});

describe("visibleRequests", () => {
  const list = [request("a", "queued"), request("b", "done"), request("c", "cancelled"), request("d", "done")];

  it("shows open ones, and finished ones only if they were open while the workspace was showing", () => {
    expect(visibleRequests(list, new Set(["b"]), new Set()).map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("leaves out the ones the person cleared, even open ones that were cleared by mistake never come back as finished", () => {
    expect(visibleRequests(list, new Set(["b", "c"]), new Set(["b"])).map((r) => r.id)).toEqual(["a", "c"]);
  });
});

describe("anyPickedUp", () => {
  it("is true once anything was worked on or done", () => {
    expect(anyPickedUp([request("a", "queued"), request("b", "cancelled")])).toBe(false);
    expect(anyPickedUp([request("a", "queued"), request("b", "working")])).toBe(true);
    expect(anyPickedUp([request("a", "queued", { by: "Someone" })])).toBe(true);
  });
});

describe("the header words", () => {
  it("says nothing when there is nothing", () => {
    const counts = headerCounts(ok(), project);
    expect(requestsLabel(counts)).toBeNull();
    expect(suggestionsLabel(counts)).toBeNull();
  });

  it("counts waiting requests and suggestions on boards that exist", () => {
    const counts = headerCounts(ok([request("a", "queued")], [suggestion("s", "n"), suggestion("t", "n", { boardId: "gone" })]), project);
    expect(requestsLabel(counts)).toBe("1 request waiting");
    expect(suggestionsLabel(counts)).toBe("1 suggestion");
  });

  it("does not call a request in progress waiting", () => {
    const counts = headerCounts(ok([request("a", "queued"), request("b", "working"), request("c", "done")], []), project);
    expect(requestsLabel(counts)).toBe("2 requests open");
  });

  it("says nothing for a broken file", () => {
    expect(headerCounts({ status: "broken", message: "x" }, project)).toEqual({ requests: 0, waiting: 0, suggestions: 0 });
  });
});

describe("boardWithSuggestions", () => {
  it("prefers the board you are on, else the first one in the project", () => {
    const list = [suggestion("a", "n", { boardId: "b2" })];
    expect(boardWithSuggestions(project, list, "b1")).toBe("b2");
    expect(boardWithSuggestions(project, [...list, suggestion("b", "n")], "b2")).toBe("b2");
    expect(boardWithSuggestions(project, [], "b1")).toBeNull();
  });
});

describe("starterChips", () => {
  it("gives at most three, and different ones for each kind of selection", () => {
    const sets = [starterChips(null, false), starterChips({ type: "frame" }, true), starterChips({ type: "text" }, false), starterChips({ type: "component" }, false), starterChips({ type: "frame" }, false)];
    for (const chips of sets) expect(chips.length).toBeGreaterThan(0), expect(chips.length).toBeLessThanOrEqual(3);
    expect(new Set(sets.map((c) => c.join("|"))).size).toBe(5);
  });

  it("has its own, also at most three, for a Components board, and leaves other boards as they were", () => {
    const own = [starterChips(null, false, "components"), starterChips({ type: "frame" }, true, "components"), starterChips({ type: "frame" }, false, "components")];
    for (const chips of own) expect(chips.length).toBeGreaterThan(0), expect(chips.length).toBeLessThanOrEqual(3);
    expect(new Set(own.map((c) => c.join("|"))).size).toBe(3);
    expect(starterChips({ type: "frame" }, false, "screens")).toEqual(starterChips({ type: "frame" }, false));
    expect(starterChips({ type: "text" }, false, "components")).toEqual(starterChips({ type: "text" }, false));
  });
});

describe("starterChips for an arrow", () => {
  it("names the arrow in the words, since a request can't point at one", () => {
    const chips = starterChips(null, false, "flow", "arrow", "Pay to Card refused");
    expect(chips.length).toBeGreaterThan(0);
    for (const c of chips) expect(c).toContain("the arrow from Pay to Card refused");
  });
});

describe("starterChips on a Research board", () => {
  it("has its own, at most three each, for nothing, a cluster and a note, and leaves other boards alone", () => {
    const own = [starterChips(null, false, "research", null), starterChips({ type: "frame" }, true, "research", "cluster"), starterChips({ type: "frame" }, false, "research", "note")];
    for (const chips of own) expect(chips.length).toBeGreaterThan(0), expect(chips.length).toBeLessThanOrEqual(3);
    expect(new Set(own.map((c) => c.join("|"))).size).toBe(3);
    expect(starterChips({ type: "frame" }, false, "screens", null)).toEqual(starterChips({ type: "frame" }, false));
  });
});

describe("timeAgo", () => {
  const now = Date.parse("2026-12-10T12:00:00.000Z");
  it("uses short words", () => {
    expect(timeAgo("2026-12-10T11:59:50.000Z", now)).toBe("just now");
    expect(timeAgo("2026-12-10T11:55:00.000Z", now)).toBe("5 min ago");
    expect(timeAgo("2026-12-10T09:00:00.000Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-12-09T11:00:00.000Z", now)).toBe("yesterday");
    expect(timeAgo("2026-12-05T12:00:00.000Z", now)).toBe("5 days ago");
  });
  it("never says anything odd for a bad date or one in the future", () => {
    expect(timeAgo("not a date", now)).toBe("");
    expect(timeAgo("2027-01-01T00:00:00.000Z", now)).toBe("just now");
  });
});

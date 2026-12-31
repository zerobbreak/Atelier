import { describe, expect, it } from "vitest";
import type { Board, Node, Project } from "@atelier/schema";
import type { AgentActivityInfo, AgentRequestInfo, AgentState, AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { makeProject } from "../test-utils.ts";
import { MAX_EDITS, MAX_REQUESTS, MAX_SUGGESTIONS, announce, buildThread, decidedLine, isAtBottom, partOfSuggestion, scopeChips, snapshotOf } from "./requestsModel.ts";

const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
const board = (): Board => ({ id: "b1", kind: "screens", name: "Screens", chatIds: [], root: n("root", { children: [n("home", { name: "Home" }), n("blank", { name: "  " })] }) });
const project = (): Project => makeProject({ boards: [board()] });
const title = (b: Board) => (b.name.trim() === "" ? "Untitled board" : b.name);

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 31, 10, minute)).toISOString();
const request = (id: string, minute: number, extra: Partial<AgentRequestInfo> = {}): AgentRequestInfo => ({ id, createdAt: at(minute), updatedAt: at(minute), boardId: "b1", selection: null, text: `Request ${id}`, status: "queued", ...extra });
const suggestion = (id: string, requestId: string | undefined, status: AgentSuggestionInfo["status"] = "pending", extra: Partial<AgentSuggestionInfo> = {}): AgentSuggestionInfo => ({
  id,
  ...(requestId !== undefined ? { requestId } : {}),
  boardId: "b1",
  nodeId: "home",
  title: `Suggestion ${id}`,
  reason: "",
  by: "Builder",
  createdAt: at(1),
  status,
  changes: [],
  stale: null,
  ...extra,
});
const edit = (id: string, minute: number, extra: Partial<AgentActivityInfo> = {}): AgentActivityInfo => ({ id, at: at(minute), by: { kind: "agent", name: "Builder" }, boardId: "b1", nodeIds: ["home"], summary: `Edit ${id}`, via: "patch", canRevert: true, ...extra });
const ok = (requests: AgentRequestInfo[], suggestions: AgentSuggestionInfo[] = [], activity: AgentActivityInfo[] = []): AgentState => ({ status: "ok", requests, suggestions, activity });
const thread = (requests: AgentRequestInfo[], suggestions: AgentSuggestionInfo[] = [], activity: AgentActivityInfo[] = []) =>
  buildThread({ requests, state: ok(requests, suggestions, activity), project: project(), boardTitle: title });

describe("the thread", () => {
  it("lists requests oldest first, each with the suggestions that came from it and how many were decided", () => {
    const t = thread(
      [request("r1", 1), request("r2", 2)],
      [suggestion("s1", "r1"), suggestion("s2", "r1", "accepted"), suggestion("s3", "r1", "dismissed"), suggestion("s4", "r2"), suggestion("s5", undefined)],
    );
    expect(t.items.map((i) => i.key)).toEqual(["r:r1", "r:r2"]);
    const first = t.items[0];
    if (first?.kind !== "request") throw new Error("expected a request");
    expect(first.item.suggestions.map((p) => [p.s.id, p.state])).toEqual([
      ["s1", "waiting"],
      ["s2", "accepted"],
      ["s3", "dismissed"],
    ]);
    expect([first.item.decided, first.item.total]).toEqual([2, 3]);
    expect(decidedLine(first.item)).toBe("2 of 3 decided");
    // A suggestion with no request is not part of any request.
    const second = t.items[1];
    if (second?.kind !== "request") throw new Error("expected a request");
    expect(second.item.suggestions.map((p) => p.s.id)).toEqual(["s4"]);
  });

  it("says nothing about suggestions when a request has none", () => {
    const t = thread([request("r1", 1)]);
    const only = t.items[0];
    if (only?.kind !== "request") throw new Error("expected a request");
    expect(decidedLine(only.item)).toBeNull();
  });

  it("puts an agent's direct edit between the requests by time, and keeps the file's order when a time can't be read", () => {
    const t = thread([request("r1", 1), request("r2", 5)], [], [edit("e1", 3), edit("e2", 9), edit("e3", 0, { at: "not a time" })]);
    // e1 (3) comes after r1 (1) and before r2 (5): the merge only moves an edit before a request when it is clearly earlier.
    const keys = t.items.map((i) => i.key);
    expect(keys.indexOf("r:r1")).toBeLessThan(keys.indexOf("r:r2"));
    expect(keys.indexOf("e:e2")).toBeGreaterThan(keys.indexOf("r:r2"));
    expect(keys).toContain("e:e3");
  });

  it("leaves out the person's own edits and suggestions an agent made through them", () => {
    const t = thread([], [], [edit("mine", 1, { by: { kind: "person" }, via: "edit" }), edit("viaSuggestion", 2, { via: "suggestion" }), edit("direct", 3)]);
    expect(t.items.map((i) => i.key)).toEqual(["e:direct"]);
  });

  it("is bounded: the newest requests, a few suggestions each and the newest edits, with the rest counted", () => {
    const requests = Array.from({ length: MAX_REQUESTS + 5 }, (_, i) => request(`r${i}`, i % 50));
    const many = Array.from({ length: MAX_SUGGESTIONS + 7 }, (_, i) => suggestion(`s${i}`, "r64"));
    const edits = Array.from({ length: MAX_EDITS + 4 }, (_, i) => edit(`e${i}`, 55));
    const t = thread(requests, many, edits);
    expect(t.older).toBe(5);
    expect(t.items.filter((i) => i.kind === "request")).toHaveLength(MAX_REQUESTS);
    expect(t.items.filter((i) => i.kind === "edit")).toHaveLength(MAX_EDITS);
    const last = t.items.find((i) => i.kind === "request" && i.item.request.id === "r64");
    if (last?.kind !== "request") throw new Error("expected r64 to be listed");
    expect(last.item.suggestions).toHaveLength(MAX_SUGGESTIONS);
    expect(last.item.more).toBe(7);
    expect(last.item.total).toBe(MAX_SUGGESTIONS + 7);
  });

  it("shows nothing but the requests when the file is broken or not loaded", () => {
    const requests = [request("r1", 1)];
    expect(buildThread({ requests, state: null, project: project(), boardTitle: title }).items).toHaveLength(1);
    expect(buildThread({ requests, state: { status: "broken", message: "x" }, project: project(), boardTitle: title }).items).toHaveLength(1);
  });
});

describe("naming the part a suggestion is about", () => {
  it("names a part, the whole board, and what is gone", () => {
    const p = project();
    expect(partOfSuggestion(p, title, { boardId: "b1", nodeId: "home" })).toEqual({ name: "Home", showable: true, gone: null });
    expect(partOfSuggestion(p, title, { boardId: "b1", nodeId: "root" })).toMatchObject({ name: "The whole Screens board", showable: false, gone: null });
    expect(partOfSuggestion(p, title, { boardId: "b1", nodeId: "nope" })).toMatchObject({ showable: false, gone: "That part isn't on the board any more." });
    expect(partOfSuggestion(p, title, { boardId: "ghost", nodeId: "home" })).toMatchObject({ showable: false, gone: "That board isn't in the project any more." });
  });

  it("cuts a very long name", () => {
    const long = "x".repeat(500);
    const p = makeProject({ boards: [{ ...board(), root: n("root", { children: [n("home", { name: long })] }) }] });
    expect(partOfSuggestion(p, title, { boardId: "b1", nodeId: "home" }).name.length).toBeLessThanOrEqual(61);
  });

  it("marks a waiting suggestion on a missing part as one that can't be accepted", () => {
    const t = thread([request("r1", 1)], [suggestion("s1", "r1", "pending", { nodeId: "nope" }), suggestion("s2", "r1", "accepted", { nodeId: "nope" })]);
    const item = t.items[0];
    if (item?.kind !== "request") throw new Error("expected a request");
    expect(item.item.suggestions.map((p) => p.gone !== null)).toEqual([true, false]);
  });
});

describe("scope chips", () => {
  const word = (kind: string) => (kind === "step" ? "Step" : "Selection");
  it("is the board alone when nothing is chosen, else the board and the part", () => {
    expect(scopeChips({ kind: "board", name: "Screens" }, "Screens", word)).toEqual([{ key: "board", text: "Board: Screens" }]);
    expect(scopeChips({ kind: "step", name: "Pay" }, "Flows", word)).toEqual([
      { key: "board", text: "Board: Flows" },
      { key: "part", text: "Step: Pay" },
    ]);
  });
  it("cuts a long name", () => {
    const [, part] = scopeChips({ kind: "selection", name: "y".repeat(400) }, "B", word);
    expect(part?.text.length).toBeLessThan(100);
  });
});

describe("staying at the bottom", () => {
  it("counts as at the bottom within a few pixels", () => {
    expect(isAtBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(true);
    expect(isAtBottom({ scrollHeight: 1000, scrollTop: 590, clientHeight: 400 })).toBe(true);
    expect(isAtBottom({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 })).toBe(false);
    expect(isAtBottom({ scrollHeight: 0, scrollTop: 0, clientHeight: 0 })).toBe(true);
  });
});

describe("what is announced", () => {
  const say = (r: AgentRequestInfo) => r.status;
  it("says nothing for what was there at the start", () => {
    expect(announce(null, thread([request("r1", 1)]), say)).toBe("");
    const t = thread([request("r1", 1)]);
    expect(announce(snapshotOf(t), t, say)).toBe("");
  });
  it("says a new request, a changed state, a new suggestion and a new edit", () => {
    const before = snapshotOf(thread([request("r1", 1)]));
    expect(announce(before, thread([request("r1", 1), request("r2", 2, { text: "Tidy   the\nheader" })]), say)).toBe("New request: Tidy the header");
    expect(announce(before, thread([request("r1", 1, { status: "done" })]), say)).toBe("done: Request r1");
    expect(announce(before, thread([request("r1", 1)], [suggestion("s1", "r1", "pending", { title: "Bolder heading" })]), say)).toBe("New suggestion: Bolder heading");
    expect(announce(before, thread([request("r1", 1)], [], [edit("e1", 2)]), say)).toBe("An agent changed the board: Edit e1");
  });
  it("does not say every second of a running step, and keeps what it says short", () => {
    const before = snapshotOf(thread([request("r1", 1, { status: "working", running: true })]));
    const same = thread([request("r1", 1, { status: "working", running: true, progress: { step: "reading", startedAt: at(1) } })]);
    expect(announce(before, same, say)).toBe("");
    const long = thread([request("r1", 1, { status: "working", running: true }), request("r2", 2, { text: "z".repeat(5000) })]);
    expect(announce(before, long, say).length).toBeLessThan(100);
  });
});

import { describe, expect, it } from "vitest";
import type { AuthStatus } from "../../../shared/ipc.ts";
import { makeProject } from "../test-utils.ts";
import { initialState, reducer, type AppAction, type AppState, type View } from "./reducer.ts";

const account = { email: "you@example.com", plan: "pro" };
const signedIn: AuthStatus = { state: "signed-in", email: "you@example.com", plan: "pro", expiresAt: null };
const signedOutStatus: AuthStatus = { state: "signed-out" };

const at = (view: View, issued = 0, floor = 0): AppState => ({ view, issued, floor });
const signedOut = (waiting = false, from: "check" | "login" = "check"): View => ({
  screen: "sign-in",
  status: { state: "signed-out" },
  waiting,
  from,
});
const result = (id: number, status: AuthStatus, source: "check" | "login"): AppAction => ({
  type: "status",
  id,
  status,
  source,
});

describe("reducer", () => {
  it("starts in checking", () => {
    expect(initialState.view).toEqual({ screen: "checking" });
  });

  it.each([
    [{ state: "cli-missing" }],
    [{ state: "signed-out" }],
    [{ state: "wrong-method", authMethod: "api_key" }],
    [{ state: "error", message: "nope" }],
  ] as const)("checking -> sign-in for %j", (status) => {
    const next = reducer(initialState, result(1, status, "check"));
    expect(next.view).toEqual({ screen: "sign-in", status, waiting: false, from: "check" });
  });

  it("checking -> picker when signed in", () => {
    expect(reducer(initialState, result(1, signedIn, "check")).view).toEqual({ screen: "picker", account });
  });

  it("tolerates a null email and plan", () => {
    const status: AuthStatus = { state: "signed-in", email: null, plan: null, expiresAt: null };
    expect(reducer(initialState, result(1, status, "check")).view).toEqual({
      screen: "picker",
      account: { email: null, plan: null },
    });
  });

  it("login-started only moves an idle sign-in screen to waiting, and records the id", () => {
    const started = reducer(at(signedOut()), { type: "login-started", id: 3 });
    expect(started).toEqual(at(signedOut(true), 3));
    expect(reducer(started, { type: "login-started", id: 4 }).view).toBe(started.view);
    expect(reducer(initialState, { type: "login-started", id: 1 }).view).toBe(initialState.view);
  });

  it("a login result ends the wait", () => {
    const waiting = at(signedOut(true), 2);
    expect(reducer(waiting, result(2, signedIn, "login")).view).toEqual({ screen: "picker", account });
    expect(reducer(waiting, result(2, signedOutStatus, "login")).view).toEqual(signedOut(false, "login"));
    expect(reducer(waiting, result(2, { state: "error", message: "timed out" }, "login")).view).toEqual({
      screen: "sign-in",
      status: { state: "error", message: "timed out" },
      waiting: false,
      from: "login",
    });
  });

  it("ignores a login result when not waiting", () => {
    const picker = at({ screen: "picker", account }, 2, 1);
    expect(reducer(picker, result(2, signedOutStatus, "login"))).toBe(picker);
    const idle = at(signedOut(), 2);
    expect(reducer(idle, result(2, signedIn, "login"))).toBe(idle);
  });

  it("a re-check that finds nothing keeps waiting and does not raise the floor", () => {
    const waiting = at(signedOut(true), 3);
    expect(reducer(waiting, result(3, signedOutStatus, "check"))).toBe(waiting);
    expect(reducer(waiting, result(3, { state: "error", message: "x" }, "check"))).toBe(waiting);
    // the older login result is still accepted afterwards
    expect(reducer(waiting, result(2, signedIn, "login")).view.screen).toBe("picker");
  });

  it("a re-check that finds a sign-in ends the wait", () => {
    expect(reducer(at(signedOut(true), 3), result(3, signedIn, "check")).view).toEqual({ screen: "picker", account });
  });

  describe("stale results", () => {
    it("an old check resolving signed-out cannot undo a login that already signed in", () => {
      let s = reducer(initialState, { type: "check-started", id: 1 });
      s = reducer(s, result(1, signedOutStatus, "check"));
      s = reducer(s, { type: "login-started", id: 2 });
      s = reducer(s, { type: "check-started", id: 3 }); // "Check again", still pending
      s = reducer(s, result(2, signedIn, "login")); // login lands first
      expect(s.view.screen).toBe("picker");
      const after = reducer(s, result(3, signedOutStatus, "check")); // old check lands late
      expect(after).toBe(s);
      expect(after.view.screen).toBe("picker");
    });

    it("a result at or below the floor is dropped", () => {
      const s = at({ screen: "picker", account }, 5, 5);
      expect(reducer(s, result(5, signedOutStatus, "check"))).toBe(s);
      expect(reducer(s, result(4, signedOutStatus, "check"))).toBe(s);
    });

    it("the first of two startup checks wins and the second is ignored", () => {
      let s = reducer(initialState, { type: "check-started", id: 1 });
      s = reducer(s, { type: "check-started", id: 2 });
      s = reducer(s, result(1, signedIn, "check"));
      expect(s.view.screen).toBe("picker");
      expect(reducer(s, result(2, signedOutStatus, "check"))).toBe(s);
    });

    it("a newer request started after the applied result is still accepted", () => {
      const s = at({ screen: "picker", account }, 4, 4);
      expect(reducer(s, result(5, signedOutStatus, "check")).view.screen).toBe("sign-in");
    });
  });

  it("opens a project from the picker and switches back, keeping the account", () => {
    const project = makeProject();
    const picker = at({ screen: "picker", account });
    const home = reducer(picker, { type: "project-opened", project, path: "D:\\Real\\harbor" });
    expect(home.view).toEqual({ screen: "home", account, project, path: "D:\\Real\\harbor", issue: null });
    expect(reducer(home, { type: "switch-project" }).view).toEqual({ screen: "picker", account });
  });

  it("ignores project actions on the wrong screen", () => {
    expect(reducer(initialState, { type: "project-opened", project: makeProject(), path: "C:\\p" })).toBe(initialState);
    const idle = at(signedOut());
    expect(reducer(idle, { type: "switch-project" })).toBe(idle);
  });

  it("a status refresh on home updates the account only", () => {
    const project = makeProject();
    const home = at({ screen: "home", account, project, path: "C:\\p", issue: null });
    const next = reducer(
      home,
      result(1, { state: "signed-in", email: "other@example.com", plan: "max", expiresAt: null }, "check"),
    );
    expect(next.view).toEqual({
      screen: "home",
      account: { email: "other@example.com", plan: "max" },
      project,
      path: "C:\\p",
      issue: null,
    });
  });

  describe("boards and the file on disk", () => {
    const board = {
      id: "b1",
      kind: "screens" as const,
      name: "Screens",
      root: { id: "r", type: "frame" as const, name: "Root", size: { w: "fill" as const, h: "hug" as const }, style: {}, children: [] },
      chatIds: [],
    };
    const project = makeProject({ boards: [board] });
    const home = (issue: string | null = null): View => ({ screen: "home", account, project, path: "C:\p", issue });
    const canvas = (issue: string | null = null): View => ({
      screen: "canvas",
      account,
      project,
      path: "C:\p",
      boardId: "b1",
      issue,
    });

    it("opens a board from home and goes back, keeping the issue", () => {
      const opened = reducer(at(home("bad json")), { type: "open-board", boardId: "b1" });
      expect(opened.view).toEqual(canvas("bad json"));
      expect(reducer(opened, { type: "close-board" }).view).toEqual(home("bad json"));
    });

    it("ignores open-board for a board that is not in the project, and on other screens", () => {
      const state = at(home());
      expect(reducer(state, { type: "open-board", boardId: "nope" })).toBe(state);
      const picker = at({ screen: "picker", account });
      expect(reducer(picker, { type: "open-board", boardId: "b1" })).toBe(picker);
      expect(reducer(state, { type: "close-board" })).toBe(state);
    });

    it("focus-board changes the screen's current board, and ignores unknown boards and other screens", () => {
      const second = { ...board, id: "b2", name: "Second" };
      const both = makeProject({ boards: [board, second] });
      const onCanvas = at({ screen: "canvas", account, project: both, path: "C:\\p", boardId: "b1", issue: null });
      expect(reducer(onCanvas, { type: "focus-board", boardId: "b2" }).view).toMatchObject({ screen: "canvas", boardId: "b2" });
      expect(reducer(onCanvas, { type: "focus-board", boardId: "b1" })).toBe(onCanvas);
      expect(reducer(onCanvas, { type: "focus-board", boardId: "nope" })).toBe(onCanvas);
      const state = at(home());
      expect(reducer(state, { type: "focus-board", boardId: "b1" })).toBe(state);
    });

    it("a status re-check on the canvas updates the account only", () => {
      const next = reducer(
        at(canvas("x")),
        result(1, { state: "signed-in", email: "other@example.com", plan: "max", expiresAt: null }, "check"),
      );
      expect(next.view).toEqual({ ...canvas("x"), account: { email: "other@example.com", plan: "max" } });
    });

    it("a sign-out seen from the canvas leaves for sign-in", () => {
      expect(reducer(at(canvas()), result(1, signedOutStatus, "check")).view.screen).toBe("sign-in");
    });

    it("project-updated, switch-project and project-opened behave on the canvas", () => {
      const renamed = makeProject({ name: "Renamed", boards: [board] });
      expect(reducer(at(canvas()), { type: "project-updated", project: renamed, path: "C:\p" }).view).toEqual({
        ...canvas(),
        project: renamed,
      });
      const other = at(canvas());
      expect(reducer(other, { type: "project-updated", project: renamed, path: "D:\other" })).toBe(other);
      expect(reducer(at(canvas()), { type: "switch-project" }).view).toEqual({ screen: "picker", account });
      expect(reducer(at(canvas()), { type: "project-opened", project: renamed, path: "D:\q" }).view).toEqual({
        screen: "home",
        account,
        project: renamed,
        path: "D:\q",
        issue: null,
      });
    });

    it("a good file replaces the project and clears the issue, on home and on the canvas", () => {
      const next = makeProject({ name: "Changed", boards: [board] });
      const change = { type: "project-changed", change: { path: "C:\p", state: "ok", project: next } } as const;
      expect(reducer(at(home("old problem")), change).view).toEqual({ ...home(), project: next });
      expect(reducer(at(canvas("old problem")), change).view).toEqual({ ...canvas(), project: next });
    });

    it("a bad file keeps the last good project and records the message", () => {
      const change = { type: "project-changed", change: { path: "C:\p", state: "error", message: "Not valid" } } as const;
      expect(reducer(at(home()), change).view).toEqual(home("Not valid"));
      expect(reducer(at(canvas()), change).view).toEqual(canvas("Not valid"));
    });

    it("ignores a change for another project, or when no project is open", () => {
      const state = at(canvas());
      const other = { type: "project-changed", change: { path: "D:\other", state: "ok", project: makeProject() } } as const;
      expect(reducer(state, other)).toBe(state);
      const picker = at({ screen: "picker", account });
      expect(reducer(picker, { type: "project-changed", change: { path: "C:\p", state: "error", message: "x" } })).toBe(picker);
    });

    it("a saved edit replaces the project and ends an earlier problem with the file", () => {
      const next = makeProject({ name: "Edited", boards: [board] });
      const edited = { type: "project-edited", project: next, path: "C:\p" } as const;
      expect(reducer(at(canvas("old problem")), edited).view).toEqual({ ...canvas(), project: next });
    });

    it("ignores a saved edit for another project, or when none is open", () => {
      const state = at(canvas());
      expect(reducer(state, { type: "project-edited", project: makeProject(), path: "D:\other" })).toBe(state);
      const picker = at({ screen: "picker", account });
      expect(reducer(picker, { type: "project-edited", project: makeProject(), path: "C:\p" })).toBe(picker);
    });
  });
});

describe("the board graph screen", () => {
  const node = (id: string) => ({ id, type: "frame" as const, name: id, size: { w: "fill" as const, h: "hug" as const }, style: {}, children: [] });
  const boardOf = (id: string) => ({ id, kind: "screens" as const, name: id, root: node("r-" + id), chatIds: [] });
  const project = makeProject({ boards: [boardOf("b1"), boardOf("b2")] });
  const base = { account, project, path: "C:\\p", issue: null as string | null };
  const home: View = { screen: "home", ...base };
  const canvas: View = { screen: "canvas", ...base, boardId: "b2" };
  const graph = (boardId: string | null): View => ({ screen: "graph", ...base, boardId });

  it("opens from Project home, or from a board (remembering which), and goes back to Project home", () => {
    expect(reducer(at(home), { type: "open-graph" }).view).toEqual(graph(null));
    const fromBoard = reducer(at(canvas), { type: "open-graph" });
    expect(fromBoard.view).toEqual(graph("b2"));
    expect(reducer(fromBoard, { type: "close-board" }).view).toEqual(home);
  });

  it("ignores open-graph on other screens", () => {
    const picker = at({ screen: "picker", account });
    expect(reducer(picker, { type: "open-graph" })).toBe(picker);
    const there = at(graph(null));
    expect(reducer(there, { type: "open-graph" })).toBe(there);
  });

  it("opens a board from the graph, with the one-off target for the workspace", () => {
    const target = { selection: null, show: "requests" as const };
    const opened = reducer(at(graph("b2")), { type: "open-board", boardId: "b1", target });
    expect(opened.view).toEqual({ screen: "canvas", ...base, boardId: "b1", target });
    expect(reducer(at(graph(null)), { type: "open-board", boardId: "nope" }).view).toEqual(graph(null));
    // Without a target there is no key at all.
    expect(reducer(at(graph(null)), { type: "open-board", boardId: "b1" }).view).toEqual({ screen: "canvas", ...base, boardId: "b1" });
  });

  it("counts as an open project: it follows the file on disk and applies edits", () => {
    const changed = makeProject({ boards: [boardOf("b1")] });
    const next = reducer(at(graph("b2")), { type: "project-changed", change: { path: "C:\\p", state: "ok", project: changed, seq: 1 } as never });
    expect(next.view).toMatchObject({ screen: "graph", project: changed });
    const edited = reducer(at(graph("b2")), { type: "project-edited", project: changed, path: "C:\\p" });
    expect(edited.view).toMatchObject({ screen: "graph", project: changed });
    const other = reducer(at(graph("b2")), { type: "project-edited", project: changed, path: "C:\\other" });
    expect(other.view).toMatchObject({ screen: "graph", project });
  });
});

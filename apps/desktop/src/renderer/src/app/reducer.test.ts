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
    expect(home.view).toEqual({ screen: "home", account, project, path: "D:\\Real\\harbor" });
    expect(reducer(home, { type: "switch-project" }).view).toEqual({ screen: "picker", account });
  });

  it("ignores project actions on the wrong screen", () => {
    expect(reducer(initialState, { type: "project-opened", project: makeProject(), path: "C:\\p" })).toBe(initialState);
    const idle = at(signedOut());
    expect(reducer(idle, { type: "switch-project" })).toBe(idle);
  });

  it("a status refresh on home updates the account only", () => {
    const project = makeProject();
    const home = at({ screen: "home", account, project, path: "C:\\p" });
    const next = reducer(
      home,
      result(1, { state: "signed-in", email: "other@example.com", plan: "max", expiresAt: null }, "check"),
    );
    expect(next.view).toEqual({ screen: "home", account: { email: "other@example.com", plan: "max" }, project, path: "C:\\p" });
  });
});

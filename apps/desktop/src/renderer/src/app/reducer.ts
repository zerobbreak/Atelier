import type { Project } from "@atelier/schema";
import type { AuthStatus } from "../../../shared/ipc.ts";

export type Account = { email: string | null; plan: string | null };
export type SignInIssue = Exclude<AuthStatus, { state: "signed-in" }>;

export type View =
  | { screen: "checking" }
  // `from` records what produced the status, so "Try again" can repeat the right thing.
  | { screen: "sign-in"; status: SignInIssue; waiting: boolean; from: "check" | "login" }
  | { screen: "picker"; account: Account }
  | { screen: "home"; account: Account; project: Project; path: string };

/**
 * `issued`: the id of the newest status()/login() call started.
 * `floor`: every call started before the last result we applied. Their results are stale.
 */
export type AppState = { view: View; issued: number; floor: number };

export type AppAction =
  | { type: "check-started"; id: number }
  | { type: "login-started"; id: number }
  | { type: "status"; id: number; status: AuthStatus; source: "check" | "login" }
  | { type: "project-opened"; project: Project; path: string }
  /** A save finished. Applied only if that project is still the one on screen. */
  | { type: "project-updated"; project: Project; path: string }
  | { type: "switch-project" };

export const initialState: AppState = { view: { screen: "checking" }, issued: 0, floor: 0 };

function applyStatus(view: View, status: AuthStatus, source: "check" | "login"): View {
  const waiting = view.screen === "sign-in" && view.waiting;
  // A login result only matters while we are still waiting for it.
  if (source === "login" && !waiting) return view;
  // A manual re-check that finds nothing new must not end the wait.
  if (source === "check" && waiting && status.state !== "signed-in") return view;

  if (status.state === "signed-in") {
    const account = { email: status.email, plan: status.plan };
    return view.screen === "home" ? { ...view, account } : { screen: "picker", account };
  }
  return { screen: "sign-in", status, waiting: false, from: source };
}

function projectView(view: View, action: AppAction): View {
  if (action.type === "project-opened" && (view.screen === "picker" || view.screen === "home")) {
    return { screen: "home", account: view.account, project: action.project, path: action.path };
  }
  if (action.type === "project-updated" && view.screen === "home" && view.path === action.path) {
    return { ...view, project: action.project };
  }
  if (action.type === "switch-project" && view.screen === "home") {
    return { screen: "picker", account: view.account };
  }
  return view;
}

export function reducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "check-started":
      return { ...state, issued: Math.max(state.issued, action.id) };

    case "login-started": {
      const { view } = state;
      const next: View =
        view.screen === "sign-in" && !view.waiting ? { ...view, waiting: true } : view;
      return { ...state, view: next, issued: Math.max(state.issued, action.id) };
    }

    case "status": {
      // Started before the last applied result: the world has moved on.
      if (action.id <= state.floor) return state;
      const next = applyStatus(state.view, action.status, action.source);
      // Ignored (no-op) results leave the floor alone so older, still-relevant ones can land.
      if (next === state.view) return state;
      return { view: next, issued: state.issued, floor: state.issued };
    }

    case "project-opened":
    case "project-updated":
    case "switch-project": {
      const next = projectView(state.view, action);
      return next === state.view ? state : { ...state, view: next };
    }
  }
}

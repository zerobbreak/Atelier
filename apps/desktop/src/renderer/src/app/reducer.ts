import type { Project } from "@atelier/schema";
import type { AuthStatus, ProjectChange } from "../../../shared/ipc.ts";
import type { Selection } from "../canvas/selection.ts";

export type Account = { email: string | null; plan: string | null };
export type SignInIssue = Exclude<AuthStatus, { state: "signed-in" }>;

export type View =
  | { screen: "checking" }
  // `from` records what produced the status, so "Try again" can repeat the right thing.
  | { screen: "sign-in"; status: SignInIssue; waiting: boolean; from: "check" | "login" }
  | { screen: "picker"; account: Account }
  // `issue`: why the file on disk can't be shown right now. The project above is then the last version that worked.
  | { screen: "home"; account: Account; project: Project; path: string; issue: string | null }
  // `target`: where to land when the workspace opens (a part to select, or a list to show). The workspace takes it once, as it opens.
  | { screen: "canvas"; account: Account; project: Project; path: string; boardId: string; issue: string | null; target?: OpenTarget }
  // `boardId`: the board the person came from, so "Boards and chat" can go back to it. Null when they came from Project home.
  | { screen: "graph"; account: Account; project: Project; path: string; boardId: string | null; issue: string | null };

/** Where the workspace lands when it opens from somewhere else (search, History, the header's counts). */
export type OpenTarget = { selection: Selection | null; show?: "suggestions" | "requests" };

/** The three screens that show an open project and follow its atelier.json. */
export type OpenProjectView = Extract<View, { screen: "home" | "canvas" | "graph" }>;
export const isOpenProject = (view: View): view is OpenProjectView =>
  view.screen === "home" || view.screen === "canvas" || view.screen === "graph";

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
  /** An edit, undo or redo in the workspace was saved: that file is good, so any earlier problem with it is over. */
  | { type: "project-edited"; project: Project; path: string }
  | { type: "switch-project" }
  /** From Project home or the board graph: show one of the project's boards. Ignored if the board isn't in the project. */
  | { type: "open-board"; boardId: string; target?: OpenTarget }
  /** Back to Project home, from a board or from the graph. */
  | { type: "close-board" }
  /** From Project home or a board: show the board graph. */
  | { type: "open-graph" }
  /** In the workspace: another board became the focused one. Ignored if the board isn't in the project. */
  | { type: "focus-board"; boardId: string }
  /** What is on disk now (from `watch` or a change event). Applied only if it is for the project on screen. */
  | { type: "project-changed"; change: ProjectChange };

export const initialState: AppState = { view: { screen: "checking" }, issued: 0, floor: 0 };

function applyStatus(view: View, status: AuthStatus, source: "check" | "login"): View {
  const waiting = view.screen === "sign-in" && view.waiting;
  // A login result only matters while we are still waiting for it.
  if (source === "login" && !waiting) return view;
  // A manual re-check that finds nothing new must not end the wait.
  if (source === "check" && waiting && status.state !== "signed-in") return view;

  if (status.state === "signed-in") {
    const account = { email: status.email, plan: status.plan };
    return isOpenProject(view) ? { ...view, account } : { screen: "picker", account };
  }
  return { screen: "sign-in", status, waiting: false, from: source };
}

function projectView(view: View, action: AppAction): View {
  if (action.type === "project-opened" && (view.screen === "picker" || isOpenProject(view))) {
    return { screen: "home", account: view.account, project: action.project, path: action.path, issue: null };
  }
  if (action.type === "project-updated" && isOpenProject(view) && view.path === action.path) {
    return { ...view, project: action.project };
  }
  if (action.type === "project-edited" && isOpenProject(view) && view.path === action.path) {
    return { ...view, project: action.project, issue: null };
  }
  if (action.type === "switch-project" && isOpenProject(view)) {
    return { screen: "picker", account: view.account };
  }
  if (action.type === "open-board" && (view.screen === "home" || view.screen === "graph")) {
    if (!view.project.boards.some((board) => board.id === action.boardId)) return view;
    const { account, project, path, issue } = view;
    return { screen: "canvas", account, project, path, issue, boardId: action.boardId, ...(action.target !== undefined ? { target: action.target } : {}) };
  }
  if (action.type === "open-graph" && (view.screen === "home" || view.screen === "canvas")) {
    const { account, project, path, issue } = view;
    return { screen: "graph", account, project, path, issue, boardId: view.screen === "canvas" ? view.boardId : null };
  }
  if (action.type === "focus-board" && view.screen === "canvas") {
    if (view.boardId === action.boardId || !view.project.boards.some((board) => board.id === action.boardId)) return view;
    return { ...view, boardId: action.boardId };
  }
  if (action.type === "close-board" && (view.screen === "canvas" || view.screen === "graph")) {
    const { account, project, path, issue } = view;
    return { screen: "home", account, project, path, issue };
  }
  if (action.type === "project-changed" && isOpenProject(view) && view.path === action.change.path) {
    const { change } = action;
    // A good file replaces the project. A bad one keeps the last good project and says why.
    return change.state === "ok"
      ? { ...view, project: change.project, issue: null }
      : { ...view, issue: change.message };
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
    case "project-edited":
    case "switch-project":
    case "open-board":
    case "close-board":
    case "open-graph":
    case "focus-board":
    case "project-changed": {
      const next = projectView(state.view, action);
      return next === state.view ? state : { ...state, view: next };
    }
  }
}

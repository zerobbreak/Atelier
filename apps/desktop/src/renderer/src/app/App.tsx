import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { AuthStatus, EditResult } from "../../../shared/ipc.ts";
import { ProjectHome } from "../screens/ProjectHome.tsx";
import { ProjectPicker } from "../screens/ProjectPicker.tsx";
import { SignIn } from "../screens/SignIn.tsx";
import { BoardGraph } from "../graph/BoardGraph.tsx";
import { SeqGate } from "../workspace/ordering.ts";
import { EditSession } from "../workspace/useEditing.ts";
import { Workspace } from "../workspace/Workspace.tsx";
import { userMessage } from "../lib/userMessage.ts";
import { initialState, isOpenProject, reducer } from "./reducer.ts";
import type { AppAction } from "./reducer.ts";

const failed = (err: unknown): AuthStatus => ({ state: "error", message: userMessage(err) });

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const { view } = state;
  const nextId = useRef(0);
  const started = useRef(false);
  const loginInFlight = useRef(false);
  const checkInFlight = useRef(false);
  // Everything main reports about the open project is numbered; anything older than what was applied is dropped.
  const gate = useRef(new SeqGate());

  // One status call at startup, even under StrictMode's double effect (the ref survives the re-run).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const id = ++nextId.current;
    dispatch({ type: "check-started", id });
    window.atelier.auth.status().then(
      (status) => dispatch({ type: "status", id, status, source: "check" }),
      (err: unknown) => dispatch({ type: "status", id, status: failed(err), source: "check" }),
    );
  }, []);

  // While a project is open (home, a board or the graph), follow its atelier.json. Keyed on the path alone, so going
  // from home to a board, or from a board to the graph, keeps the same watch. A page reload ends the watch in main, so this runs again then.
  const watchedPath = isOpenProject(view) ? view.path : null;
  useEffect(() => {
    if (watchedPath === null) return;
    const path = watchedPath;
    let active = true;
    let sawEvent = false;
    gate.current.reset(path);
    const apply = (change: Extract<AppAction, { type: "project-changed" }>["change"]) => {
      if (gate.current.accept(change.path, change.seq)) dispatch({ type: "project-changed", change });
    };
    const unsubscribe = window.atelier.projects.onChanged((change) => {
      if (!active) return;
      sawEvent = true;
      apply(change);
    });
    window.atelier.projects.watch(path).then(
      // An event that came first is newer than what watch() read, so it wins. The reducer drops results for another path.
      (change) => {
        if (active && !sawEvent) apply(change);
      },
      (err: unknown) => {
        if (active) apply({ path, state: "error", message: userMessage(err) });
      },
    );
    return () => {
      active = false;
      unsubscribe();
      void window.atelier.projects.unwatch().catch(() => undefined);
    };
  }, [watchedPath]);

  // A save, undo or redo finished in the workspace. False when something newer was already applied.
  const onEdited = useCallback((path: string, result: EditResult): boolean => {
    if (!gate.current.accept(path, result.seq)) return false;
    dispatch({ type: "project-edited", project: result.project, path });
    return true;
  }, []);

  // The edit queue of the open project. The workspace and the board graph share it, so a save that is still running when
  // the screen changes stays first in line, an undo can't overtake it, and a failure is still said.
  const session = useMemo(() => (watchedPath === null ? null : new EditSession(watchedPath, onEdited)), [watchedPath, onEdited]);

  const login = useCallback(async () => {
    if (loginInFlight.current) return;
    loginInFlight.current = true;
    const id = ++nextId.current;
    dispatch({ type: "login-started", id });
    try {
      const status = await window.atelier.auth.login();
      dispatch({ type: "status", id, status, source: "login" });
    } catch (err) {
      dispatch({ type: "status", id, status: failed(err), source: "login" });
    } finally {
      loginInFlight.current = false;
    }
  }, []);

  const cancel = useCallback(() => {
    // The pending login() resolves with the current status and drives the next screen.
    void window.atelier.auth.cancelLogin().catch(() => undefined);
  }, []);

  const check = useCallback(async (): Promise<AuthStatus> => {
    if (checkInFlight.current) return { state: "error", message: "Already checking." };
    checkInFlight.current = true;
    const id = ++nextId.current;
    dispatch({ type: "check-started", id });
    let status: AuthStatus;
    try {
      status = await window.atelier.auth.status();
    } catch (err) {
      status = failed(err);
    } finally {
      checkInFlight.current = false;
    }
    dispatch({ type: "status", id, status, source: "check" });
    // Signed in from the terminal: stop the pending browser login.
    if (status.state === "signed-in" && loginInFlight.current) cancel();
    return status;
  }, [cancel]);

  // One small hidden live region announces state changes. Errors are their own role="alert".
  const [announcement, setAnnouncement] = useState("");
  const previous = useRef(view.screen);
  const waiting = view.screen === "sign-in" && view.waiting;
  useEffect(() => {
    const was = previous.current;
    previous.current = view.screen;
    if (view.screen === "checking") setAnnouncement("Checking your Claude sign-in");
    else if (waiting) setAnnouncement("Waiting for sign-in");
    else if (view.screen === "picker" && (was === "sign-in" || was === "checking"))
      setAnnouncement("Signed in");
    else setAnnouncement("");
  }, [view.screen, waiting]);

  let body;
  switch (view.screen) {
    case "checking":
      body = <SignIn checking />;
      break;
    case "sign-in":
      body = (
        <SignIn
          status={view.status}
          waiting={view.waiting}
          from={view.from}
          onLogin={() => void login()}
          onCancel={cancel}
          onCheck={check}
        />
      );
      break;
    case "picker":
      body = (
        <ProjectPicker
          account={view.account}
          onOpened={({ project, path }) => dispatch({ type: "project-opened", project, path })}
        />
      );
      break;
    case "home":
      body = (
        <ProjectHome
          project={view.project}
          path={view.path}
          account={view.account}
          issue={view.issue}
          onSwitch={() => dispatch({ type: "switch-project" })}
          onOpenBoard={(boardId) => dispatch({ type: "open-board", boardId })}
          onOpenGraph={() => dispatch({ type: "open-graph" })}
          onProjectUpdated={(project) => dispatch({ type: "project-updated", project, path: view.path })}
        />
      );
      break;
    case "canvas":
      body = (
        // Not keyed by board: switching tabs keeps the panels, the open tabs and each board's own view.
        <Workspace
          project={view.project}
          account={view.account}
          boardId={view.boardId}
          path={view.path}
          onEdited={onEdited}
          issue={view.issue}
          onSwitch={() => dispatch({ type: "switch-project" })}
          onBack={() => dispatch({ type: "close-board" })}
          onFocusBoard={(boardId) => dispatch({ type: "focus-board", boardId })}
          onGraph={() => dispatch({ type: "open-graph" })}
          {...(session !== null ? { session } : {})}
          {...(view.target !== undefined ? { target: view.target } : {})}
        />
      );
      break;
    case "graph":
      body = (
        <BoardGraph
          project={view.project}
          account={view.account}
          path={view.path}
          lastBoardId={view.boardId}
          issue={view.issue}
          session={session!}
          onSwitch={() => dispatch({ type: "switch-project" })}
          onHome={() => dispatch({ type: "close-board" })}
          onOpenBoard={(boardId, target) => dispatch({ type: "open-board", boardId, ...(target !== undefined ? { target } : {}) })}
        />
      );
      break;
  }

  return (
    <>
      <div role="status" className="sr-only">
        {announcement}
      </div>
      {body}
    </>
  );
}

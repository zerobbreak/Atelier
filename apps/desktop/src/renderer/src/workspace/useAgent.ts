import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Board, Project } from "@atelier/schema";
import type { AgentRequestInfo, AgentState, AtelierApi } from "../../../shared/ipc.ts";
import type { ModelId } from "../../../shared/models.ts";
import { userMessage } from "../lib/userMessage.ts";
import { isOpen, visibleRequests } from "./agentView.ts";

// What the person's Claude Code has left in atelier.agent.json, as main reports it: requests, suggestions and
// activity. Sending a request (or pressing Run) makes main run the person's own Claude Code on it with the model they
// picked; `running` on a request says main is doing that. Anything else is only what is in the file: a Claude Code
// the person started themselves is not visible here.
//
// Accepting a suggestion and reverting an edit are NOT here: they change the project, so they go through the same
// queue as every other edit (`useEditing.accept` and `.revert`) and hand the agent state they return to `applyState`.

/** After a project change, ask again this long after the last one (a drag or a typing run makes many). */
export const REFRESH_AFTER_MS = 150;

export type Agent = {
  /** Null until main has answered once. */
  state: AgentState | null;
  /** Requests that stay in the list above the prompt bar (open ones, and finished ones that were open here). */
  requests: AgentRequestInfo[];
  /** Takes a state a call returned (accept and revert do). The latest to arrive wins: main answers in order. */
  applyState: (state: AgentState) => void;
  /** Asks main for the state again, a moment from now. */
  refresh: () => void;
  /** Adds a request. Resolves to null when it was sent, else to the reason it was not (the text stays with the person). */
  ask: (input: { boardId: string; nodeId: string | null; text: string; model?: ModelId }) => Promise<string | null>;
  /** Runs (or retries) a request that is waiting, with this model. Says why in the usual place when it can't start. */
  run: (id: string, model: ModelId) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  dismiss: (id: string) => Promise<void>;
  /** The board as it would be if the suggestion were accepted. Nothing is saved. A string is the reason there is none. */
  preview: (id: string) => Promise<Board | string>;
  /** Sets a damaged file aside and starts a new one. */
  reset: () => Promise<void>;
  /** Takes finished requests (all, or one) out of the list. They stay in the file. */
  clearFinished: (id?: string) => void;
};

export type AgentOptions = {
  /** The project's folder, as main knows it. */
  path: string;
  /** The project as the app shows it: asked again whenever it changes, because `stale` depends on it. */
  project: Project;
  /** Says something in the same place a failed save is said. */
  report: (message: string) => void;
};

export function useAgent({ path, project, report }: AgentOptions): Agent {
  const [state, setState] = useState<AgentState | null>(null);
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set());
  const seenOpen = useRef(new Set<string>());
  const live = useRef({ path, report });
  live.current = { path, report };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyState = useCallback((next: AgentState) => {
    if (next.status === "ok") for (const r of next.requests) if (isOpen(r)) seenOpen.current.add(r.id);
    setState(next);
  }, []);

  // A new project (or leaving): nothing from the old one stays.
  useEffect(() => {
    let current = true;
    seenOpen.current = new Set();
    setCleared(new Set());
    setState(null);
    const api = window.atelier?.agent;
    if (!api) return;
    const unsubscribe = api.onChanged((change) => {
      if (current && change.projectPath === path) applyState(change.state);
    });
    api.state(path).then(
      (next) => {
        if (current) applyState(next);
      },
      () => undefined, // the bar still works: sending says what is wrong
    );
    return () => {
      current = false;
      unsubscribe();
    };
  }, [path, applyState]);

  const refreshNow = useCallback(() => {
    const where = live.current.path;
    const api = window.atelier?.agent;
    if (!api) return;
    api.state(where).then(
      (next) => {
        if (live.current.path === where) applyState(next);
      },
      () => undefined,
    );
  }, [applyState]);
  const refresh = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      refreshNow();
    }, REFRESH_AFTER_MS);
  }, [refreshNow]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  // Every applied project change: `stale` may have changed with it. (The first run is the load above.)
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    refresh();
  }, [project, refresh]);

  const ask = useCallback(async (input: { boardId: string; nodeId: string | null; text: string; model?: ModelId }): Promise<string | null> => {
    try {
      const api = window.atelier?.agent;
      if (!api) return "Asking an agent isn't available right now.";
      applyState(await api.ask({ projectPath: live.current.path, ...input }));
      return null;
    } catch (e) {
      return userMessage(e);
    }
  }, [applyState]);

  // Cancel and dismiss are small and don't touch the project: they report their own failure and then ask again.
  const decide = useCallback(
    async (run: (api: AtelierApi["agent"], projectPath: string) => Promise<AgentState>) => {
      try {
        const api = window.atelier?.agent;
        if (!api) throw new Error("Not available");
        applyState(await run(api, live.current.path));
      } catch (e) {
        live.current.report(userMessage(e));
        refreshNow();
      }
    },
    [applyState, refreshNow],
  );
  const run = useCallback((id: string, model: ModelId) => decide((api, projectPath) => api.run({ projectPath, id, model })), [decide]);
  const cancel = useCallback((id: string) => decide((api, projectPath) => api.cancelRequest({ projectPath, id })), [decide]);
  const dismiss = useCallback((id: string) => decide((api, projectPath) => api.dismiss({ projectPath, id })), [decide]);
  const reset = useCallback(() => decide((api, projectPath) => api.reset(projectPath)), [decide]);

  const preview = useCallback(async (id: string): Promise<Board | string> => {
    try {
      const api = window.atelier?.agent;
      if (!api) return "Previewing isn't available right now.";
      return (await api.preview({ projectPath: live.current.path, id })).board;
    } catch (e) {
      return userMessage(e);
    }
  }, []);

  const clearFinished = useCallback(
    (id?: string) => {
      const ok = state !== null && state.status === "ok" ? state : null;
      if (ok === null) return;
      setCleared((prev) => {
        const next = new Set(prev);
        if (id !== undefined) next.add(id);
        else for (const r of ok.requests) if (!isOpen(r)) next.add(r.id);
        return next;
      });
    },
    [state],
  );

  const requests = useMemo(
    () => (state !== null && state.status === "ok" ? visibleRequests(state.requests, seenOpen.current, cleared) : []),
    [state, cleared],
  );

  return { state, requests, applyState, refresh, ask, run, cancel, dismiss, preview, reset, clearFinished };
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentActivityInfo, AgentState } from "../../../shared/ipc.ts";
import { newDirectEdits } from "./activityView.ts";

/**
 * The "Applied by an agent" notice: the direct edits (patch_board) that arrived while this workspace was showing.
 *
 * It is keyed on activity ids only, never on the project, so it doesn't matter whether the changed project or the
 * activity line arrives first: the notice comes from the line, once. The ids in the first good state are the baseline
 * (opening a project never announces old edits), and the baseline starts again whenever there is no good state (a new
 * project, or a damaged file). The person's own edits and suggestions they accepted are never announced.
 */
export type AppliedNotices = {
  /** The edits to tell about, oldest first. */
  entries: AgentActivityInfo[];
  /** Takes one notice (or all) away for good. */
  dismiss: (id?: string) => void;
};

export function useAppliedNotices(state: AgentState | null): AppliedNotices {
  const known = useRef<Set<string> | null>(null);
  // Reverted or dismissed: never announced again, even if an undo brings the line back.
  const gone = useRef(new Set<string>());
  const [ids, setIds] = useState<string[]>([]);

  useEffect(() => {
    if (state === null || state.status !== "ok") {
      known.current = null;
      gone.current = new Set();
      setIds((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    if (known.current === null) {
      known.current = new Set(state.activity.map((a) => a.id));
      for (const a of state.activity) if (a.revertedAt !== undefined) gone.current.add(a.id);
      return;
    }
    const fresh = newDirectEdits(state.activity, known.current);
    for (const a of state.activity) {
      known.current.add(a.id);
      if (a.revertedAt !== undefined) gone.current.add(a.id);
    }
    const here = new Set(state.activity.map((a) => a.id));
    setIds((prev) => {
      const next = [...prev, ...fresh.map((a) => a.id)].filter((id, i, all) => here.has(id) && !gone.current.has(id) && all.indexOf(id) === i);
      return next.length === prev.length && next.every((id, i) => id === prev[i]) ? prev : next;
    });
  }, [state]);

  const dismiss = useCallback((id?: string) => {
    if (id === undefined) setIds((prev) => (prev.forEach((x) => gone.current.add(x)), []));
    else {
      gone.current.add(id);
      setIds((prev) => prev.filter((x) => x !== id));
    }
  }, []);

  const entries = useMemo(() => {
    const lines = state !== null && state.status === "ok" ? new Map(state.activity.map((a) => [a.id, a])) : new Map<string, AgentActivityInfo>();
    return ids.map((id) => lines.get(id)).filter((a): a is AgentActivityInfo => a !== undefined && a.revertedAt === undefined);
  }, [ids, state]);

  return { entries, dismiss };
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "@atelier/schema";
import type { AgentRequestInfo, AgentSuggestionInfo } from "../../../shared/ipc.ts";
import { isOpen } from "./agentView.ts";
import { describeStep, placeOf as runPlaceOf } from "./runView.ts";

// Lets the person watch a run that Atelier started: what Claude is doing is told in the request's row, the part it
// is reading or writing about gets a ring, the camera follows it, and when the run ends the first suggestion opens.
// None of this touches the person's selection while the run is going, and all of it stops the moment they take over
// (a click, a scroll or a key press anywhere). Ids come from the model: only a board and part the project has count.

export type RunInfo = { text: string; startedAt: string | null; show: (() => void) | null };
export type RunFocus = { boardId: string; nodeId: string; label: string };

export type FollowArgs = {
  requests: readonly AgentRequestInfo[];
  /** Suggestions still waiting, so the first one of a finished run can be opened. */
  pending: readonly AgentSuggestionInfo[];
  project: Project;
  /** Whether a board is on screen in one of the panes (Claude is only followed on boards the person can see). */
  isVisible: (boardId: string) => boolean;
  /** Brings a part into view on its pane without selecting it. */
  reveal: (boardId: string, nodeId: string) => void;
  /** Opens a part: its board, selected and in view. */
  goTo: (boardId: string, nodeId: string | null) => void;
};

export function useFollowRun({ requests, pending, project, isVisible, reveal, goTo }: FollowArgs): { focus: RunFocus | null; runInfo: (r: AgentRequestInfo) => RunInfo | null } {
  const [following, setFollowing] = useState(true);
  const wasRunning = useRef<ReadonlySet<string>>(new Set());
  const latest = useRef({ pending, reveal, goTo, following });
  latest.current = { pending, reveal, goTo, following };

  const running = useMemo(() => requests.filter((r) => r.running === true), [requests]);
  const runningKey = running.map((r) => r.id).join("\u0000");

  // A run starting turns following on; a run ending opens its first suggestion if the person hasn't taken over.
  useEffect(() => {
    const now = new Set(running.map((r) => r.id));
    const before = wasRunning.current;
    wasRunning.current = now;
    if ([...now].some((id) => !before.has(id))) {
      setFollowing(true);
      latest.current.following = true;
    }
    for (const id of before) {
      if (now.has(id) || !latest.current.following) continue;
      const first = latest.current.pending.find((s) => s.requestId === id);
      if (first !== undefined) latest.current.goTo(first.boardId, first.nodeId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningKey]);

  // Anything the person does themselves ends the following, for this run.
  const anyRunning = running.length > 0;
  useEffect(() => {
    if (!anyRunning) return;
    const stop = () => {
      latest.current.following = false;
      setFollowing(false);
    };
    const events = ["pointerdown", "wheel", "keydown"] as const;
    for (const e of events) window.addEventListener(e, stop, { capture: true, passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, stop, { capture: true });
    };
  }, [anyRunning]);

  const progress = running.find((r) => r.progress !== undefined)?.progress;
  const place = useMemo(() => runPlaceOf(progress, project), [progress, project]);
  const focus = useMemo<RunFocus | null>(() => {
    if (!following || place === null || place.nodeId === null || !isVisible(place.boardId)) return null;
    return { boardId: place.boardId, nodeId: place.nodeId, label: place.partName ?? place.boardName };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, place, isVisible]);

  const focusKey = focus === null ? "" : `${focus.boardId}\u0000${focus.nodeId}`;
  useEffect(() => {
    if (focus !== null) latest.current.reveal(focus.boardId, focus.nodeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const runInfo = useCallback(
    (r: AgentRequestInfo): RunInfo | null => {
      // Claude can still be closing down after it marked the request done: there is no step left to show then.
      if (r.running !== true || r.progress === undefined || !isOpen(r)) return null;
      const at = runPlaceOf(r.progress, project);
      return { text: describeStep(r.progress, project), startedAt: r.progress.startedAt, show: at === null ? null : () => goTo(at.boardId, at.nodeId) };
    },
    [project, goTo],
  );
  return { focus, runInfo };
}

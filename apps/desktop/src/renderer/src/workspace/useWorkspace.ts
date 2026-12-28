import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import type { Project } from "@atelier/schema";
import { loadSaved, writeSaved } from "./persist.ts";
import type { Saved, Viewport } from "./persist.ts";
import { focusedBoardId, initWorkspace, rememberedOf, workspaceReducer } from "./state.ts";
import type { WorkspaceAction, WorkspaceState } from "./state.ts";

const SAVE_DELAY_MS = 400;

export type ViewportStore = {
  get: (boardId: string) => Viewport | null;
  set: (boardId: string, viewport: Viewport) => void;
};

/**
 * The workspace's state for one project: the pure reducer, what is remembered between visits, and where each
 * board's view was left. `openedBoardId` is the board the person asked for; it is opened and focused.
 */
export function useWorkspace(project: Project, openedBoardId: string) {
  const projectId = project.id;
  const boards = project.boards;

  const saved = useRef<Saved | null | undefined>(undefined);
  if (saved.current === undefined) saved.current = loadSaved(projectId);
  const [state, dispatch] = useReducer(workspaceReducer, undefined, (): WorkspaceState =>
    initWorkspace(boards, openedBoardId, saved.current ?? null),
  );

  // Boards that left the project leave the tabs.
  const boardKey = useMemo(() => boards.map((b) => b.id).join("\u0000"), [boards]);
  const boardIds = useRef<string[]>([]);
  boardIds.current = boards.map((b) => b.id);
  useEffect(() => {
    dispatch({ type: "reconcile", boardIds: boardIds.current });
  }, [boardKey]);

  // Each board's view, kept in a ref: it changes on every pan frame and must not re-render anything.
  const viewports = useRef(new Map<string, Viewport>());
  if (saved.current && viewports.current.size === 0) {
    for (const [id, viewport] of Object.entries(saved.current.viewports)) viewports.current.set(id, viewport);
  }

  const latest = useRef(state);
  latest.current = state;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const known = new Set(boardIds.current);
    const views: Record<string, Viewport> = Object.create(null) as Record<string, Viewport>;
    for (const [id, viewport] of viewports.current) if (known.has(id)) views[id] = viewport;
    writeSaved(projectId, { ...rememberedOf(latest.current), viewports: views });
  }, [projectId]);
  const scheduleSave = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY_MS);
  }, [flush]);

  const remembered = rememberedOf(state);
  const rememberedKey = JSON.stringify(remembered);
  useEffect(() => {
    scheduleSave();
  }, [rememberedKey, scheduleSave]);
  // Leaving the workspace writes what is pending.
  useEffect(() => flush, [flush]);

  const viewportStore = useMemo<ViewportStore>(
    () => ({
      get: (boardId) => viewports.current.get(boardId) ?? null,
      set: (boardId, viewport) => {
        viewports.current.set(boardId, viewport);
        scheduleSave();
      },
    }),
    [scheduleSave],
  );

  return { state, dispatch: dispatch as (action: WorkspaceAction) => void, focusedId: focusedBoardId(state), viewportStore };
}

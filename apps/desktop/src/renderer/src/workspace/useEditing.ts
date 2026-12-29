import { useCallback, useEffect, useRef, useState } from "react";
import { artboardsOf, findNode } from "@atelier/schema";
import type { Board, BoardKind, BoardOperation, Project } from "@atelier/schema";
import type { AgentState, EditHistory, EditResult } from "../../../shared/ipc.ts";
import type { Selection } from "../canvas/selection.ts";
import { userMessage } from "../lib/userMessage.ts";

// The one place that saves. Every change to a board goes through `send` (or undo, redo, createBoard), which puts it
// in a queue that sends one request at a time to main, in order. Nothing here keeps a second copy of the project:
// what is shown is always the project main last reported. A local preview during a drag is the canvas's own business.

/** A refusal written for the person, thrown by an operation builder so the queue can show it as it is. */
export class EditRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditRefused";
  }
}

/**
 * What to do to a board: the operations, or a function that works them out from the board as it is when the turn
 * comes. Use the function whenever the operations replace a whole value (layout, responsive overrides, a position):
 * two quick edits then both survive, because the second is built after the first was saved.
 */
export type BoardOperations = BoardOperation[] | ((board: Board) => BoardOperation[]);

/**
 * What can follow a saved edit. `select` is a node id: after the save it is looked up in the new board and selected
 * (null clears the selection). `onSaved` runs in the same step as the new project, with the saved board.
 */
export type SendOptions = { select?: string | null };

/**
 * THE shared function for board edits (the inspector, the keys, the canvas gestures and the agent UI all use it):
 * saves operations for one board and resolves to whether they were saved. It never rejects: a failure becomes the
 * hook's `error` message. Edits are sent one at a time in the order `send` was called.
 */
export type SendBoardOperations = (boardId: string, operations: BoardOperations, options?: SendOptions) => Promise<boolean>;

export type Editing = {
  send: SendBoardOperations;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
  /** Makes a board and resolves to its id, or null when it wasn't saved. */
  createBoard: (kind: BoardKind, name: string) => Promise<string | null>;
  /** The next undo and redo steps, as plain labels. */
  history: EditHistory;
  /** Something is being saved or waiting to be. */
  busy: boolean;
  /** A plain message about the last failure, until it is dismissed. */
  error: string | null;
  dismissError: () => void;
  /** Shows a plain message in the same place as a failed save (for something that was refused before anything was sent). */
  report: (message: string) => void;
  /**
   * Applies a suggestion the agent left (by its id). It waits its turn in the same queue as every other edit and its
   * result is applied by the same ordering rule, so what is on screen never goes back. Resolves to whether it was applied.
   */
  accept: (suggestionId: string) => Promise<boolean>;
  /** Reverts an edit from the activity list (by its id), the same way. */
  revert: (activityId: string) => Promise<boolean>;
};

export type EditingOptions = {
  /** The project's folder, as main knows it (`OpenedProject.path`). */
  path: string;
  /** The project as the app shows it now. */
  project: Project;
  /** Applies a result to what is on screen. False when something newer was already applied. */
  onSaved: (path: string, result: EditResult) => boolean;
  /** Makes a selection on a board after a save that asked for one. Runs in the same step as the new project. */
  onSelect: (boardId: string, selection: Selection | null) => void;
  /** A board was created: runs in the same step as the new project, so it can be opened at once. */
  onCreated?: (boardId: string) => void;
  /** The agent state that accept or revert returned (it is newer than anything asked for before them). */
  onAgentState?: (state: AgentState) => void;
  /** An accept or revert was refused: ask main for the agent state again, because a suggestion may have become stale. */
  onAgentRefused?: () => void;
};

/** The selection for a node id in a board: the first artboard that holds it. Null when it isn't there. */
export function selectionForId(board: Board, nodeId: string): Selection | null {
  const artboards = artboardsOf(board);
  for (let index = 0; index < artboards.length; index++) {
    const artboard = artboards[index]!;
    if (findNode(artboard, nodeId) !== null) return { id: nodeId, artboardId: String(artboard.id), artboardIndex: index };
  }
  return null;
}

const NO_BOARD = "That board isn't in the project any more.";
const NO_API = "Saving isn't available right now.";
const NO_AGENT_API = "Asking an agent isn't available right now.";

export function useEditing(options: EditingOptions): Editing {
  const [history, setHistory] = useState<EditHistory>({ undo: null, redo: null });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(0);

  const opts = useRef(options);
  opts.current = options;
  // The newest project: what was rendered, or what the last applied result said, whichever is newer.
  const latest = useRef(options.project);
  const lastRendered = useRef(options.project);
  if (lastRendered.current !== options.project) {
    lastRendered.current = options.project;
    latest.current = options.project;
  }
  const tail = useRef<Promise<unknown>>(Promise.resolve());
  const edits = useRef(0);

  // Main's undo stacks outlive the workspace, so ask what they hold. An answer is dropped if an edit landed since.
  useEffect(() => {
    let current = true;
    const seen = edits.current;
    const api = window.atelier?.projects;
    if (!api) return;
    api.history(options.path).then(
      (h) => {
        if (current && edits.current === seen) setHistory(h);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [options.path]);

  const enqueue = useCallback(<T,>(run: () => Promise<T>): Promise<T> => {
    setPending((n) => n + 1);
    const result = tail.current.then(run, run).finally(() => setPending((n) => n - 1));
    tail.current = result.catch(() => undefined);
    return result;
  }, []);

  const apply = (path: string, result: EditResult, after?: (project: Project) => void): boolean => {
    edits.current += 1;
    const applied = opts.current.onSaved(path, result);
    if (applied) {
      latest.current = result.project;
      setHistory(result.history);
      after?.(result.project);
    }
    return applied;
  };

  const fail = (e: unknown) => setError(e instanceof EditRefused ? e.message : userMessage(e));

  const send = useCallback<SendBoardOperations>(
    (boardId, operations, sendOptions) => {
      const path = opts.current.path;
      return enqueue(async () => {
        try {
          const board = latest.current.boards.find((b) => b.id === boardId);
          if (board === undefined) throw new EditRefused(NO_BOARD);
          const list = typeof operations === "function" ? operations(board) : operations;
          if (list.length === 0) return true;
          const api = window.atelier?.projects;
          if (!api) throw new EditRefused(NO_API);
          const result = await api.edit({ projectPath: path, edit: { type: "board", boardId, operations: list } });
          apply(path, result, (project) => {
            if (sendOptions?.select === undefined) return;
            const saved = project.boards.find((b) => b.id === boardId);
            opts.current.onSelect(boardId, sendOptions.select === null || saved === undefined ? null : selectionForId(saved, sendOptions.select));
          });
          return true;
        } catch (e) {
          fail(e);
          return false;
        }
      });
    },
    [enqueue],
  );

  // Undo and redo wait their turn like any edit. A refusal carries no history, so ask main what it holds now.
  const step = useCallback(
    (which: "undo" | "redo") => {
      const path = opts.current.path;
      return enqueue(async () => {
        try {
          const api = window.atelier.projects;
          const result = await (which === "undo" ? api.undo(path) : api.redo(path));
          apply(path, result);
          return true;
        } catch (e) {
          fail(e);
          try {
            const h = await window.atelier.projects.history(path);
            setHistory(h);
          } catch {
            // The labels stay as they were.
          }
          return false;
        }
      });
    },
    [enqueue],
  );
  const undo = useCallback(() => step("undo"), [step]);
  const redo = useCallback(() => step("redo"), [step]);

  const createBoard = useCallback(
    (kind: BoardKind, name: string) => {
      const path = opts.current.path;
      return enqueue(async () => {
        try {
          const result = await window.atelier.projects.edit({ projectPath: path, edit: { type: "create-board", kind, name } });
          const id = result.createdBoardId ?? null;
          apply(path, result, () => {
            if (id !== null) opts.current.onCreated?.(id);
          });
          return id;
        } catch (e) {
          fail(e);
          return null;
        }
      });
    },
    [enqueue],
  );

  // Accept and revert change the project, so they wait in the same queue. The agent state they return is handed on even
  // when the project in the result was older than what is on screen: it describes the agent file, which has no order.
  const decide = useCallback(
    (which: "accept" | "revert", id: string) => {
      const path = opts.current.path;
      return enqueue(async () => {
        try {
          const api = window.atelier?.agent;
          if (!api) throw new EditRefused(NO_AGENT_API);
          const { result, agent } = await (which === "accept" ? api.accept({ projectPath: path, id }) : api.revert({ projectPath: path, id }));
          apply(path, result);
          opts.current.onAgentState?.(agent);
          // A failed write of the notes file after a good save comes back as a warning: say so.
          if (result.warnings.length > 0) {
            const first = result.warnings[0]!.message;
            setError(result.warnings.length === 1 ? first : `${first} (and ${result.warnings.length - 1} more notes)`);
          }
          return true;
        } catch (e) {
          fail(e);
          opts.current.onAgentRefused?.();
          return false;
        }
      });
    },
    [enqueue],
  );
  const accept = useCallback((id: string) => decide("accept", id), [decide]);
  const revert = useCallback((id: string) => decide("revert", id), [decide]);

  const dismissError = useCallback(() => setError(null), []);
  return { send, undo, redo, createBoard, history, busy: pending > 0, error, dismissError, report: setError, accept, revert };
}

import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { artboardsOf, findNode } from "@atelier/schema";
import type { Board, BoardKind, BoardLink, BoardOperation, Project } from "@atelier/schema";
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
  /** Adds a link between two boards, in the same queue. Resolves to whether it was saved. */
  addLink: (link: BoardLink) => Promise<boolean>;
  /** Removes a link, sending it exactly as the file has it (with its target part, if it has one). */
  removeLink: (link: BoardLink) => Promise<boolean>;
};

export type EditingOptions = {
  /** The project's folder, as main knows it (`OpenedProject.path`). */
  path: string;
  /** The project as the app shows it now. */
  project: Project;
  /** Applies a result to what is on screen. False when something newer was already applied. Without it the session's own is used. */
  onSaved?: (path: string, result: EditResult) => boolean;
  /** Makes a selection on a board after a save that asked for one. Runs in the same step as the new project. */
  onSelect?: (boardId: string, selection: Selection | null) => void;
  /** A board was created: runs in the same step as the new project, so it can be opened at once. */
  onCreated?: (boardId: string) => void;
  /** The agent state that accept or revert returned (it is newer than anything asked for before them). */
  onAgentState?: (state: AgentState) => void;
  /** An accept or revert was refused: ask main for the agent state again, because a suggestion may have become stale. */
  onAgentRefused?: () => void;
  /**
   * The queue the edits go through. The app keeps one for the project that is open and hands it to whichever screen is
   * showing (the workspace, the board graph), so a save that is still running when the screen changes stays first in line,
   * an undo can't overtake it, and its failure is still said. Without one the hook makes its own (tests, and one-off uses).
   */
  session?: EditSession;
};

/** What the screen that is showing wants to hear about. Calls for a screen that has gone are skipped. */
type Screen = {
  onSaved: (path: string, result: EditResult) => boolean;
  onSelect: (boardId: string, selection: Selection | null) => void;
  onCreated: (boardId: string) => void;
  onAgentState: (state: AgentState) => void;
  onAgentRefused: () => void;
};

export type EditSnapshot = { history: EditHistory; error: string | null; busy: boolean };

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

/**
 * The edit queue of one open project: what is waiting, the newest project it knows, the undo and redo labels and the last
 * failure. It lives outside any screen, so moving from the workspace to the board graph (or back) loses nothing.
 */
export class EditSession {
  readonly path: string;
  private screen: Screen | null = null;
  private readonly defaultSaved: Screen["onSaved"] | undefined;
  // The newest project: what was rendered, or what the last applied result said, whichever is newer.
  private latest: Project | null = null;
  private rendered: Project | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private edits = 0;
  private pending = 0;
  private history: EditHistory = { undo: null, redo: null };
  private error: string | null = null;
  private snap: EditSnapshot = { history: this.history, error: null, busy: false };
  private readonly listeners = new Set<() => void>();

  constructor(path: string, onSaved?: (path: string, result: EditResult) => boolean) {
    this.path = path;
    this.defaultSaved = onSaved;
  }

  // ---- for useSyncExternalStore ----
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = (): EditSnapshot => this.snap;
  private emit(): void {
    this.snap = { history: this.history, error: this.error, busy: this.pending > 0 };
    for (const listener of [...this.listeners]) listener();
  }

  // ---- the screen that is showing ----
  attach(screen: Screen): void {
    this.screen = screen;
  }
  detach(screen: Screen): void {
    if (this.screen === screen) this.screen = null;
  }
  /** The project the screen shows now. A newer one than the last result is taken as it is. */
  render(project: Project): void {
    if (this.rendered !== project) {
      this.rendered = project;
      this.latest = project;
    }
  }

  /** Main's undo stacks outlive the screens, so ask what they hold. An answer is dropped if an edit landed since. */
  loadHistory(): () => void {
    let current = true;
    const seen = this.edits;
    const api = window.atelier?.projects;
    if (!api) return () => undefined;
    api.history(this.path).then(
      (h) => {
        if (current && this.edits === seen) {
          this.history = h;
          this.emit();
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }

  report = (message: string): void => {
    this.error = message;
    this.emit();
  };
  dismissError = (): void => {
    if (this.error === null) return;
    this.error = null;
    this.emit();
  };
  private fail(e: unknown): void {
    this.report(e instanceof EditRefused ? e.message : userMessage(e));
  }

  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    this.pending += 1;
    this.emit();
    const result = this.tail.then(run, run).finally(() => {
      this.pending -= 1;
      this.emit();
    });
    this.tail = result.catch(() => undefined);
    return result;
  }

  /** Applies a result the way the app does when no screen has an opinion. False when nobody is there to take it. */
  defaultApply = (path: string, result: EditResult): boolean => (this.defaultSaved !== undefined ? this.defaultSaved(path, result) : false);

  private apply(path: string, result: EditResult, after?: (project: Project) => void): boolean {
    this.edits += 1;
    const applied = (this.screen?.onSaved ?? this.defaultApply)(path, result);
    if (applied) {
      this.latest = result.project;
      this.history = result.history;
      this.emit();
      after?.(result.project);
    }
    return applied;
  }

  send: SendBoardOperations = (boardId, operations, sendOptions) =>
    this.enqueue(async () => {
      try {
        const board = this.latest?.boards.find((b) => b.id === boardId);
        if (board === undefined) throw new EditRefused(NO_BOARD);
        const list = typeof operations === "function" ? operations(board) : operations;
        if (list.length === 0) return true;
        const api = window.atelier?.projects;
        if (!api) throw new EditRefused(NO_API);
        const result = await api.edit({ projectPath: this.path, edit: { type: "board", boardId, operations: list } });
        this.apply(this.path, result, (project) => {
          if (sendOptions?.select === undefined) return;
          const saved = project.boards.find((b) => b.id === boardId);
          this.screen?.onSelect(boardId, sendOptions.select === null || saved === undefined ? null : selectionForId(saved, sendOptions.select));
        });
        return true;
      } catch (e) {
        this.fail(e);
        return false;
      }
    });

  // Undo and redo wait their turn like any edit. A refusal carries no history, so ask main what it holds now.
  private step(which: "undo" | "redo"): Promise<boolean> {
    return this.enqueue(async () => {
      try {
        const api = window.atelier.projects;
        const result = await (which === "undo" ? api.undo(this.path) : api.redo(this.path));
        this.apply(this.path, result);
        return true;
      } catch (e) {
        this.fail(e);
        try {
          this.history = await window.atelier.projects.history(this.path);
          this.emit();
        } catch {
          // The labels stay as they were.
        }
        return false;
      }
    });
  }
  undo = (): Promise<boolean> => this.step("undo");
  redo = (): Promise<boolean> => this.step("redo");

  createBoard = (kind: BoardKind, name: string): Promise<string | null> =>
    this.enqueue(async () => {
      try {
        const result = await window.atelier.projects.edit({ projectPath: this.path, edit: { type: "create-board", kind, name } });
        const id = result.createdBoardId ?? null;
        this.apply(this.path, result, () => {
          if (id !== null) this.screen?.onCreated(id);
        });
        return id;
      } catch (e) {
        this.fail(e);
        return null;
      }
    });

  /** Adds a link between two boards (the file's own board ids), or removes one exactly as the file has it. Same queue. */
  editLink = (change: { type: "add-link" | "remove-link"; link: BoardLink }): Promise<boolean> =>
    this.enqueue(async () => {
      try {
        const api = window.atelier?.projects;
        if (!api) throw new EditRefused(NO_API);
        const result = await api.edit({ projectPath: this.path, edit: change });
        this.apply(this.path, result);
        return true;
      } catch (e) {
        this.fail(e);
        return false;
      }
    });

  // Accept and revert change the project, so they wait in the same queue. The agent state they return is handed on even
  // when the project in the result was older than what is on screen: it describes the agent file, which has no order.
  private decide(which: "accept" | "revert", id: string): Promise<boolean> {
    return this.enqueue(async () => {
      try {
        const api = window.atelier?.agent;
        if (!api) throw new EditRefused(NO_AGENT_API);
        const { result, agent } = await (which === "accept" ? api.accept({ projectPath: this.path, id }) : api.revert({ projectPath: this.path, id }));
        this.apply(this.path, result);
        this.screen?.onAgentState(agent);
        // A failed write of the notes file after a good save comes back as a warning: say so.
        if (result.warnings.length > 0) {
          const first = result.warnings[0]!.message;
          this.report(result.warnings.length === 1 ? first : `${first} (and ${result.warnings.length - 1} more notes)`);
        }
        return true;
      } catch (e) {
        this.fail(e);
        this.screen?.onAgentRefused();
        return false;
      }
    });
  }
  accept = (id: string): Promise<boolean> => this.decide("accept", id);
  revert = (id: string): Promise<boolean> => this.decide("revert", id);
}

export function useEditing(options: EditingOptions): Editing {
  const own = useRef<EditSession | null>(null);
  if (options.session === undefined && (own.current === null || own.current.path !== options.path)) own.current = new EditSession(options.path);
  const session: EditSession = options.session ?? own.current!;
  session.render(options.project);

  // What this screen wants to hear about is read from the latest options, through one object that keeps its identity.
  const opts = useRef(options);
  opts.current = options;
  const screen = useMemo<Screen>(
    () => ({
      onSaved: (path, result) => (opts.current.onSaved ?? session.defaultApply)(path, result),
      onSelect: (boardId, selection) => opts.current.onSelect?.(boardId, selection),
      onCreated: (boardId) => opts.current.onCreated?.(boardId),
      onAgentState: (state) => opts.current.onAgentState?.(state),
      onAgentRefused: () => opts.current.onAgentRefused?.(),
    }),
    [session],
  );
  useLayoutEffect(() => {
    session.attach(screen);
    return () => session.detach(screen);
  }, [session, screen]);
  useEffect(() => session.loadHistory(), [session, options.path]);

  const snap = useSyncExternalStore(session.subscribe, session.snapshot);
  return {
    send: session.send,
    undo: session.undo,
    redo: session.redo,
    createBoard: session.createBoard,
    history: snap.history,
    busy: snap.busy,
    error: snap.error,
    dismissError: session.dismissError,
    report: session.report,
    accept: session.accept,
    revert: session.revert,
    addLink: (link) => session.editLink({ type: "add-link", link }),
    removeLink: (link) => session.editLink({ type: "remove-link", link }),
  };
}

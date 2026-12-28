import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  addBoardLink,
  applyBoardEdit,
  applySteps,
  BOARD_LIMITS,
  BoardOpError,
  createBoard,
  describeSteps,
  invertSteps,
  removeBoardLink,
  StepConflictError,
  touchedNodeIds,
  type Board,
  type BoardLink,
  type BoardOperation,
  type EditStep,
  type OpWarning,
  type Project,
} from "@atelier/schema";
import {
  assertSafeAbsolutePath,
  canonicalPath,
  pathKey,
  readProjectSnapshot,
  updateProjectFile,
  UserFacingError,
  type ProjectSnapshot,
} from "@atelier/project-store";
import type { EditHistory, EditResult, ProjectEditInput } from "../shared/ipc.ts";
import type { ChangeSequence } from "./change-sequence.ts";
import { explainBoardOpError } from "./edit-messages.ts";

// The undo and redo stacks for the person's own edits, one pair per project folder, kept as long as the app runs.
// No Electron imports: everything goes through @atelier/project-store, so tests use real temp folders.

export const MAX_HISTORY = 100;
const LABEL_MAX = 120;

/**
 * Ties an undo entry to a line in the agent file's activity list. `revertedWhenApplied` says which way it points:
 * an edit or an accepted suggestion is "reverted" once it is undone (false), a revert is "reverted" while it stands (true).
 */
export type ActivityLink = { id: string; revertedWhenApplied: boolean };

/** A board edit, an accepted suggestion or a revert, as kept for undo: the steps, their label and the activity line they belong to. */
export type RecordedSteps = { label: string; boardId: string; steps: EditStep[]; activity?: ActivityLink };

type Entry =
  // A board edit: the steps the engine recorded. Undo applies their inverse, redo applies them again.
  | ({ kind: "steps" } & RecordedSteps)
  // A board that was added. `index` is where it sat; `dropped` is what undo took with it (links that pointed at it).
  | { kind: "board"; label: string; board: Board; index: number; dropped: BoardLink[] }
  // A link that was added (`added`) or removed. `index` is its place in project.links.
  | { kind: "link"; label: string; link: BoardLink; index: number; added: boolean };

type Stacks = { undo: Entry[]; redo: Entry[]; tail: Promise<unknown>; activityTail: Promise<unknown> };

/** What the session tells the agent file about edits. Failures are the hooks' to swallow: an edit never waits for or fails because of them. */
export interface ActivityHooks {
  /** The person made a board edit. */
  log(folder: string, entry: { id: string; boardId: string; nodeIds: string[]; summary: string; steps: EditStep[] }): Promise<unknown>;
  /** An undo or redo changed whether an edit stands. */
  setReverted(folder: string, id: string, reverted: boolean): Promise<unknown>;
}

/** What a task running inside a project's queue may do. Everything else (edit, undo, redo, history) must not be called from inside one: it would wait for itself. */
export interface SessionScope {
  folder: string;
  /** Options for `updateProjectFile` (the lock wait). */
  saveOptions: { lockTimeoutMs?: number };
  sequence: ChangeSequence;
  /** Puts an entry on the undo stack, and ends the redo trail. Call it only after the save worked. */
  record(entry: RecordedSteps): void;
  /** An EditResult for what is on disk, with the history as it is now. */
  result(snap: Pick<ProjectSnapshot, "project" | "revision">, seq: number, extra?: { warnings?: OpWarning[] }): EditResult;
  /** Waits until the activity lines for earlier edits in this project have reached the agent file. */
  drain(): Promise<void>;
}

export interface ProjectSessions {
  edit(projectPath: string, edit: ProjectEditInput): Promise<EditResult>;
  undo(projectPath: string): Promise<EditResult>;
  redo(projectPath: string): Promise<EditResult>;
  history(projectPath: string): Promise<EditHistory>;
  /** Runs `task` after everything already queued for this project, and before anything asked later. */
  exclusive<T>(projectPath: string, task: (scope: SessionScope) => Promise<T>): Promise<T>;
  /** Resolves when every activity line this session has started has been written (or has failed). For quitting and tests. */
  settled(): Promise<void>;
}

export interface SessionOptions {
  sequence: ChangeSequence;
  /** Where edits are logged for the agent file. Without it nothing is logged. */
  activity?: ActivityHooks;
  /** How long to wait for another program's lock on atelier.json. Default: the store's own (5 s). */
  lockTimeoutMs?: number;
}

/** Thrown inside a save callback when nothing would change, so the file is not rewritten. */
export class NothingChanged extends Error {}

const STORE_FAILED = "Couldn't save that change. Try again in a moment.";
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const sameJson = (a: unknown, b: unknown) => isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
const sameLink = (a: BoardLink, b: BoardLink) => a.from === b.from && a.to === b.to && a.kind === b.kind && a.targetNode === b.targetNode;
const conflict = (message: string) => new StepConflictError(message);

/** A person-readable error for anything that goes wrong while editing. Never lets raw engine or file text through. */
export function plain(e: unknown): never {
  if (e instanceof UserFacingError) throw e;
  if (e instanceof BoardOpError) throw new UserFacingError(explainBoardOpError(e.message));
  if (e instanceof StepConflictError) throw new UserFacingError(e.message);
  console.warn(`[projects] an edit failed: ${e instanceof Error ? e.name : "unknown error"}`);
  throw new UserFacingError(STORE_FAILED);
}

const boardName = (project: Project, id: string) => clip(project.boards.find((b) => b.id === id)?.name ?? id, 40);

// ---- running an entry against a project (inside the save callback: no side effects) ----

function linkProblem(e: unknown): StepConflictError {
  if (!(e instanceof BoardOpError)) throw e;
  if (/doesn't exist/.test(e.message)) return conflict("One of the linked boards no longer exists, so this can't be applied.");
  if (/no link/.test(e.message)) return conflict("That link isn't there any more, so this can't be applied.");
  if (/already/.test(e.message)) return conflict("That link is already there, so this can't be applied.");
  return conflict("The links changed since then, so this can't be applied.");
}

function runLink(entry: Extract<Entry, { kind: "link" }>, project: Project, dir: "undo" | "redo"): Project {
  // Redo repeats the edit; undo does the opposite. The link ends up present when it was added and we are redoing, or removed and undoing.
  const present = (dir === "redo") === entry.added;
  try {
    if (!present) return removeBoardLink(project, entry.link);
    const added = addBoardLink(project, entry.link); // appends
    const links = [...added.links];
    const last = links.pop()!;
    links.splice(Math.min(entry.index, links.length), 0, last); // put it back where it was
    return { ...added, links };
  } catch (e) {
    throw linkProblem(e);
  }
}

function runBoard(entry: Extract<Entry, { kind: "board" }>, project: Project, dir: "undo" | "redo"): { project: Project; dropped?: BoardLink[] } {
  const { board } = entry;
  const here = project.boards.filter((b) => b.id === board.id);
  if (dir === "undo") {
    if (here.length === 0) throw conflict("This board no longer exists, so this can't be applied.");
    if (here.length > 1) throw conflict("Two boards share the same id, so this can't be applied.");
    if (!sameJson(here[0], board)) throw conflict(`The board "${clip(board.name, 60)}" changed since it was added, so this can't be applied.`);
    const gone = (l: BoardLink) => l.from === board.id || l.to === board.id;
    return {
      project: { ...project, boards: project.boards.filter((b) => b.id !== board.id), links: project.links.filter((l) => !gone(l)) },
      dropped: project.links.filter(gone),
    };
  }
  if (here.length > 0) throw conflict(`There is already a board with the id of "${clip(board.name, 60)}", so this can't be applied.`);
  if (project.boards.length >= BOARD_LIMITS.boards) throw conflict("The project already has as many boards as it can hold, so this can't be applied.");
  const boards = [...project.boards];
  boards.splice(Math.min(entry.index, boards.length), 0, structuredClone(board));
  // Exactly the links undo took away, unless they are there already.
  const links = [...project.links, ...entry.dropped.filter((d) => !project.links.some((l) => sameLink(l, d)))];
  return { project: { ...project, boards, links } };
}

function run(entry: Entry, project: Project, dir: "undo" | "redo"): { project: Project; dropped?: BoardLink[] } {
  switch (entry.kind) {
    case "steps": {
      const steps = dir === "undo" ? invertSteps(entry.steps) : entry.steps;
      // Only steps held in this process's memory may restore what a new edit couldn't write; they were in the file before.
      return applySteps(project, entry.boardId, steps, { restoring: true });
    }
    case "board":
      return runBoard(entry, project, dir);
    case "link":
      return { project: runLink(entry, project, dir) };
  }
}

// ---- the sessions ----

export function createProjectSessions(options: SessionOptions): ProjectSessions {
  const { sequence } = options;
  const saveOptions = options.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: options.lockTimeoutMs };
  const sessions = new Map<string, Stacks>();

  // Paths are turned into canonical folders one after another, so two quick calls reach their queue in the order they were made.
  let locating: Promise<unknown> = Promise.resolve();
  async function locate(projectPath: string): Promise<string> {
    const job = locating.then(async () => canonicalPath(assertSafeAbsolutePath(projectPath, "The project folder")));
    locating = job.catch(() => undefined);
    return job;
  }

  function stacksFor(folder: string): Stacks {
    const key = pathKey(folder);
    let found = sessions.get(key);
    if (!found) {
      found = { undo: [], redo: [], tail: Promise.resolve(), activityTail: Promise.resolve() };
      sessions.set(key, found);
    }
    return found;
  }

  /** Runs `task` after everything queued for this project, so undo pressed twice fast does two undos. */
  async function inQueue<T>(projectPath: string, task: (folder: string, stacks: Stacks) => Promise<T>): Promise<T> {
    const folder = await locate(projectPath);
    const stacks = stacksFor(folder);
    const result = stacks.tail.then(() => task(folder, stacks));
    stacks.tail = result.catch(() => undefined);
    return result;
  }

  /** Runs a hook after the activity lines before it, never failing and never delaying a result. */
  function track(stacks: Stacks, job: () => Promise<unknown>): void {
    stacks.activityTail = stacks.activityTail.then(job).catch(() => undefined);
  }

  const historyOf = (s: Stacks): EditHistory => ({ undo: s.undo.at(-1)?.label ?? null, redo: s.redo.at(-1)?.label ?? null });

  function push(stack: Entry[], entry: Entry): void {
    stack.push(entry);
    if (stack.length > MAX_HISTORY) stack.splice(0, stack.length - MAX_HISTORY);
  }

  function result(
    snap: Pick<ProjectSnapshot, "project" | "revision">,
    seq: number,
    stacks: Stacks,
    extra: { warnings?: OpWarning[]; createdBoardId?: string } = {},
  ): EditResult {
    const out: EditResult = { project: snap.project, warnings: extra.warnings ?? [], history: historyOf(stacks), revision: snap.revision, seq };
    if (extra.createdBoardId !== undefined) out.createdBoardId = extra.createdBoardId;
    return out;
  }

  /** What one new edit does to the project and what is kept for undoing it. Runs inside the save callback. */
  function planEdit(project: Project, edit: ProjectEditInput): { project: Project; entry: Entry | null; warnings: OpWarning[]; createdBoardId?: string } {
    switch (edit.type) {
      case "board": {
        const applied = applyBoardEdit(project, edit.boardId, edit.operations as BoardOperation[]); // the engine checks every operation
        if (applied.steps.length === 0) return { project: applied.project, entry: null, warnings: applied.warnings };
        const after = applied.project.boards.find((b) => b.id === edit.boardId)!;
        const label = clip(describeSteps(applied.steps, after), LABEL_MAX);
        // The id is made here, so undo never has to wait for the line in the agent file to exist.
        const activity = options.activity ? { id: randomUUID(), revertedWhenApplied: false } : undefined;
        const entry: Entry = { kind: "steps", label, boardId: edit.boardId, steps: structuredClone(applied.steps), ...(activity ? { activity } : {}) };
        return { project: applied.project, entry, warnings: applied.warnings };
      }
      case "create-board": {
        const created = createBoard(project, { kind: edit.kind, name: edit.name });
        const board = JSON.parse(JSON.stringify(created.board)) as Board;
        const entry: Entry = { kind: "board", label: `Added the board "${clip(board.name, 60)}"`, board, index: created.project.boards.length - 1, dropped: [] };
        return { project: created.project, entry, warnings: created.warnings, createdBoardId: board.id };
      }
      case "add-link": {
        const next = addBoardLink(project, edit.link);
        const link = next.links[next.links.length - 1]!;
        const label = clip(`Linked "${boardName(project, link.from)}" to "${boardName(project, link.to)}"`, LABEL_MAX);
        return { project: next, entry: { kind: "link", label, link, index: next.links.length - 1, added: true }, warnings: [] };
      }
      case "remove-link": {
        const next = removeBoardLink(project, edit.link);
        const index = project.links.findIndex((l) => sameLink(l, edit.link));
        const label = clip(`Removed the link from "${boardName(project, edit.link.from)}" to "${boardName(project, edit.link.to)}"`, LABEL_MAX);
        return { project: next, entry: { kind: "link", label, link: project.links[index]!, index, added: false }, warnings: [] };
      }
    }
  }

  async function edit(projectPath: string, input: ProjectEditInput): Promise<EditResult> {
    return inQueue(projectPath, async (folder, stacks) => {
      const holder: { plan?: ReturnType<typeof planEdit> } = {};
      let snap: ProjectSnapshot;
      try {
        snap = await updateProjectFile(
          folder,
          (project) => {
            const plan = planEdit(project, input);
            holder.plan = plan; // assigned, never added to: this callback can run again
            if (plan.entry === null) throw new NothingChanged(); // no step means the file would not change, so don't rewrite it
            return plan.project;
          },
          saveOptions,
        );
      } catch (e) {
        if (!(e instanceof NothingChanged)) plain(e);
        // Nothing to save and nothing to undo: report what is on disk, and keep the redo steps.
        // Numbered as a write, before the read: a folder read that began earlier may hold a newer outside change that
        // this answer then hides, so it must count as overtaken (the watcher drops it and reads again).
        const seq = sequence.write();
        const onDisk = await readProjectSnapshot(folder).catch((err: unknown) => plain(err));
        return result(onDisk, seq, stacks, { warnings: holder.plan?.warnings ?? [] });
      }
      const seq = sequence.write();
      const plan = holder.plan!;
      if (plan.entry !== null) {
        push(stacks.undo, plan.entry);
        stacks.redo.length = 0; // a new edit ends the redo trail
        const logged = plan.entry;
        if (options.activity && logged.kind === "steps" && logged.activity) {
          const { log } = options.activity;
          const line = { id: logged.activity.id, boardId: logged.boardId, nodeIds: touchedNodeIds(logged.steps).slice(0, 200), summary: logged.label, steps: logged.steps };
          track(stacks, () => log(folder, line));
        }
      }
      return result(snap, seq, stacks, plan.createdBoardId === undefined ? { warnings: plan.warnings } : { warnings: plan.warnings, createdBoardId: plan.createdBoardId });
    });
  }

  function step(dir: "undo" | "redo") {
    return (projectPath: string): Promise<EditResult> =>
      inQueue(projectPath, async (folder, stacks) => {
        const from = dir === "undo" ? stacks.undo : stacks.redo;
        const to = dir === "undo" ? stacks.redo : stacks.undo;
        const entry = from.at(-1);
        if (!entry) throw new UserFacingError(dir === "undo" ? "There's nothing to undo" : "There's nothing to redo");
        const out: { dropped?: BoardLink[] } = {};
        let snap: ProjectSnapshot;
        try {
          snap = await updateProjectFile(
            folder,
            (project) => {
              const done = run(entry, project, dir);
              delete out.dropped; // this callback can run again: take only the last run's answer
              if (done.dropped !== undefined) out.dropped = done.dropped;
              return done.project;
            },
            saveOptions,
          );
        } catch (e) {
          // The step no longer fits what is in the file. Leaving it on the stack would trap the person on it, so it goes.
          // Any other failure (a busy file, a full disk) says nothing about the step, so it stays.
          if (e instanceof StepConflictError) from.pop();
          plain(e);
        }
        const seq = sequence.write();
        from.pop();
        if (entry.kind === "board" && dir === "undo" && out.dropped !== undefined) entry.dropped = out.dropped;
        push(to, entry);
        if (options.activity && entry.kind === "steps" && entry.activity) {
          const { setReverted } = options.activity;
          const { id, revertedWhenApplied } = entry.activity;
          // After a redo the entry stands again; after an undo it doesn't.
          const reverted = dir === "redo" ? revertedWhenApplied : !revertedWhenApplied;
          track(stacks, () => setReverted(folder, id, reverted));
        }
        return result(snap, seq, stacks);
      });
  }

  return {
    edit,
    undo: step("undo"),
    redo: step("redo"),
    exclusive: (projectPath, task) =>
      inQueue(projectPath, (folder, stacks) =>
        task({
          folder,
          saveOptions,
          sequence,
          record: (entry) => {
            push(stacks.undo, { kind: "steps", ...entry });
            stacks.redo.length = 0; // a new change ends the redo trail
          },
          result: (snap, seq, extra) => result(snap, seq, stacks, extra ?? {}),
          drain: async () => {
            await stacks.activityTail;
          },
        }),
      ),
    settled: async () => {
      await Promise.all([...sessions.values()].map((s) => s.activityTail));
    },
    history: async (projectPath) => {
      try {
        return await inQueue(projectPath, async (_folder, stacks) => historyOf(stacks));
      } catch {
        return { undo: null, redo: null };
      }
    },
  };
}

import { randomUUID } from "node:crypto";
import {
  applySteps,
  describeSteps,
  invertSteps,
  StepConflictError,
  stepsAlreadyApplied,
  touchedNodeIds,
  walkNodes,
  type Board,
  type EditStep,
  type OpWarning,
  type Project,
} from "@atelier/schema";
import {
  assertSafeAbsolutePath,
  canonicalPath,
  cleanText,
  clipText,
  logActivity,
  readAgentFile,
  readProjectSnapshot,
  resetAgentFile,
  updateAgentFile,
  updateProjectFile,
  UserFacingError,
  type AgentFile,
  type AgentSuggestion,
} from "@atelier/project-store";
import type { AgentSelectionInput, AgentState, EditResult } from "../shared/ipc.ts";
import { AGENT_REQUEST_TEXT_MAX } from "../shared/ipc.ts";
import { buildAgentState } from "./agent-state.ts";
import { NothingChanged, plain, type ActivityHooks, type ProjectSessions, type SessionScope } from "./project-session.ts";
import { createSelectionWriter, type SelectionWriter } from "./selection-writer.ts";

// Everything the person does with requests, suggestions and recent edits. Each call runs inside the project's own
// queue (the one edits, undo and redo use), so an accept can't overlap an undo, two quick accepts of one
// suggestion can't both apply, and the state sent to the renderer is never older than a change made before it.
// Order of every change that touches both files: the project is saved first, then the agent file, never both locks at once.

export interface AgentService {
  state(projectPath: string): Promise<AgentState>;
  ask(input: { projectPath: string; boardId: string; nodeId: string | null; text: string }): Promise<AgentState>;
  cancelRequest(input: { projectPath: string; id: string }): Promise<AgentState>;
  preview(input: { projectPath: string; id: string }): Promise<{ board: Board }>;
  accept(input: { projectPath: string; id: string }): Promise<{ result: EditResult; agent: AgentState }>;
  dismiss(input: { projectPath: string; id: string }): Promise<AgentState>;
  revert(input: { projectPath: string; id: string }): Promise<{ result: EditResult; agent: AgentState }>;
  reset(projectPath: string): Promise<AgentState>;
  /** Debounced; `boardId: null` clears at once. */
  setSelection(input: AgentSelectionInput): Promise<void>;
  clearSelection(projectPath: string): Promise<void>;
  /** For quitting: waits for what is in flight (activity lines, selection writes), then removes every selection file. */
  shutdown(): Promise<void>;
  /** Removes every selection file right now, without waiting for anything. */
  clearAllSelectionsSync(): void;
  /** Resolves when everything started so far has finished. For tests. */
  settled(): Promise<void>;
}

export interface AgentOptions {
  sessions: ProjectSessions;
  /** How long to wait for another program's lock on atelier.agent.json. Default: the store's own (5 s). */
  lockTimeoutMs?: number;
  selectionDebounceMs?: number;
  /** Tests only: replaces the selection file writer. */
  selection?: SelectionWriter;
}

/** What the session hands the agent file about edits. Both never throw and never take the project's lock. */
export function createActivityHooks(options: { lockTimeoutMs?: number } = {}): ActivityHooks {
  const opts = options.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: options.lockTimeoutMs };
  return {
    log: (folder, e) =>
      logActivity(folder, { id: e.id, by: { kind: "person" }, boardId: e.boardId, nodeIds: e.nodeIds, summary: e.summary, steps: e.steps, via: "edit" }, opts),
    setReverted: (folder, id, reverted) =>
      updateAgentFile(
        folder,
        (data) => {
          const line = data.activity.find((a) => a.id === id);
          if (!line) return data; // never logged (or already trimmed): nothing to mark
          if (reverted) line.revertedAt = new Date().toISOString();
          else delete line.revertedAt;
          return data;
        },
        opts,
      ),
  };
}

const LABEL_MAX = 120;
const isoNow = (): string => new Date().toISOString();

const SIDECAR_WARNING = "The change was made, but Atelier couldn't update the suggestion list.";

export function createAgentService(options: AgentOptions): AgentService {
  const { sessions } = options;
  const agentOptions = options.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: options.lockTimeoutMs };

  const selection =
    options.selection ??
    createSelectionWriter({
      ...(options.selectionDebounceMs === undefined ? {} : { debounceMs: options.selectionDebounceMs }),
      resolveName: async (folder, input) => {
        const id = input.nodeId ?? input.artboardId;
        if (id === null) return null;
        const { project } = await readProjectSnapshot(folder);
        const board = project.boards.find((b) => b.id === input.boardId);
        const found = board ? [...walkNodes(board.root)].find((loc) => loc.node.id === id) : undefined;
        return found ? clipText(cleanText(found.node.name), 200) : null;
      },
    });

  const canonical = (projectPath: string): Promise<string> => canonicalPath(assertSafeAbsolutePath(projectPath, "The project folder"));

  /** Changes the agent file. A refusal that already has a plain message passes as it is; anything else becomes one. */
  const edit = (folder: string, change: (data: AgentFile) => AgentFile): Promise<AgentFile> =>
    updateAgentFile(folder, change, agentOptions).catch((e: unknown) => plain(e));

  /** The suggestion with this id, or a plain refusal. */
  async function suggestionOf(folder: string, id: string): Promise<AgentSuggestion> {
    const read = await readAgentFile(folder);
    if (read.status === "broken") throw new UserFacingError(read.message);
    const found = read.status === "ok" ? read.data.suggestions.find((s) => s.id === id) : undefined;
    if (!found) throw new UserFacingError("That suggestion isn't in the list any more.");
    return found;
  }

  const decided = (s: AgentSuggestion): UserFacingError =>
    new UserFacingError(s.status === "accepted" ? "That suggestion was already accepted." : "That suggestion was dismissed.");

  const run = <T>(projectPath: string, task: (scope: SessionScope) => Promise<T>): Promise<T> =>
    sessions.exclusive(projectPath, async (scope) => {
      await scope.drain(); // what the person did a moment ago must be in the list before the list is read
      return task(scope);
    });

  /** The project as it is on disk, with a plain refusal when it can't be read. */
  const readProject = async (folder: string): Promise<{ project: Project; revision: string }> =>
    readProjectSnapshot(folder).catch((e: unknown) => plain(e));

  /** Applies steps that came from a file, strictly, inside the project save. `already` = they were in already; nothing is written. */
  async function applyFromFile(scope: SessionScope, boardId: string, steps: EditStep[], skipIfAlready: boolean) {
    const holder: { mode?: "applied" | "already"; board?: Board } = {};
    try {
      const snap = await updateProjectFile(
        scope.folder,
        (project) => {
          delete holder.mode; // this callback can run again: only the last run counts
          delete holder.board;
          if (skipIfAlready && stepsAlreadyApplied(project, boardId, steps)) {
            holder.mode = "already";
            throw new NothingChanged();
          }
          const done = applySteps(project, boardId, steps); // strict: these steps came from a file
          holder.mode = "applied";
          holder.board = done.project.boards.find((b) => b.id === boardId)!;
          return done.project;
        },
        scope.saveOptions,
      );
      return { mode: "applied" as const, snap, board: holder.board! };
    } catch (e) {
      if (e instanceof NothingChanged) return { mode: "already" as const, snap: undefined, board: undefined };
      return plain(e);
    }
  }

  async function accept(projectPath: string, id: string): Promise<{ result: EditResult; agent: AgentState }> {
    return run(projectPath, async (scope) => {
      const suggestion = await suggestionOf(scope.folder, id);
      if (suggestion.status !== "pending") throw decided(suggestion);

      const applied = await applyFromFile(scope, suggestion.boardId, suggestion.steps, true);
      const warnings: OpWarning[] = [];
      let snap: { project: Project; revision: string };
      let seq: number;
      let activity: { id: string; summary: string } | null = null;

      if (applied.mode === "applied") {
        snap = applied.snap;
        seq = scope.sequence.write();
        const summary = clipText(describeSteps(suggestion.steps, applied.board), LABEL_MAX);
        const activityId = randomUUID();
        // Recorded for undo straight away: from here the change is on disk, whatever happens to the agent file.
        scope.record({ label: summary, boardId: suggestion.boardId, steps: structuredClone(suggestion.steps), activity: { id: activityId, revertedWhenApplied: false } });
        activity = { id: activityId, summary };
      } else {
        // The same change is already in the project (made by hand, or by an earlier accept whose list update failed).
        seq = scope.sequence.write(); // numbered before the read, so an older folder read counts as overtaken
        snap = await readProject(scope.folder);
      }

      const at = isoNow();
      try {
        await updateAgentFile(
          scope.folder,
          (data) => {
            const current = data.suggestions.find((s) => s.id === id);
            if (current) {
              current.status = "accepted";
              current.decidedAt = at;
            }
            if (activity) {
              data.activity.push({
                id: activity.id,
                at,
                by: { kind: "agent", name: suggestion.by },
                boardId: suggestion.boardId,
                nodeIds: touchedNodeIds(suggestion.steps).slice(0, 200),
                summary: activity.summary,
                steps: suggestion.steps,
                via: "suggestion",
              });
            }
            return data;
          },
          agentOptions,
        );
      } catch {
        // The project is saved and that is what counts. The suggestion stays pending; accepting it again only marks it.
        warnings.push({ nodeId: suggestion.nodeId, message: SIDECAR_WARNING });
      }
      return { result: scope.result(snap, seq, { warnings }), agent: await buildAgentState(scope.folder, snap.project) };
    });
  }

  async function revert(projectPath: string, id: string): Promise<{ result: EditResult; agent: AgentState }> {
    return run(projectPath, async (scope) => {
      const read = await readAgentFile(scope.folder);
      if (read.status === "broken") throw new UserFacingError(read.message);
      const line = read.status === "ok" ? read.data.activity.find((a) => a.id === id) : undefined;
      if (!line) throw new UserFacingError("That edit isn't in the list any more.");
      if (line.revertedAt !== undefined) throw new UserFacingError("That edit was already reverted.");
      if (line.steps === null) throw new UserFacingError("That edit was too large to keep, so it can't be reverted.");

      const inverse = invertSteps(line.steps);
      const applied = await applyFromFile(scope, line.boardId, inverse, false);
      if (applied.mode !== "applied") throw new UserFacingError("Couldn't revert that edit. Try again in a moment."); // can't happen: skipIfAlready is false
      const seq = scope.sequence.write();
      scope.record({
        label: clipText(`Reverted: ${line.summary}`, LABEL_MAX),
        boardId: line.boardId,
        steps: structuredClone(inverse),
        activity: { id: line.id, revertedWhenApplied: true },
      });
      const warnings: OpWarning[] = [];
      try {
        await updateAgentFile(
          scope.folder,
          (data) => {
            const current = data.activity.find((a) => a.id === id);
            if (current) current.revertedAt = isoNow();
            return data;
          },
          agentOptions,
        );
      } catch {
        warnings.push({ nodeId: line.nodeIds[0] ?? "", message: SIDECAR_WARNING });
      }
      return { result: scope.result(applied.snap, seq, { warnings }), agent: await buildAgentState(scope.folder, applied.snap.project) };
    });
  }

  return {
    state: (projectPath) => run(projectPath, (scope) => buildAgentState(scope.folder)),

    ask: (input) =>
      run(input.projectPath, async (scope) => {
        const text = cleanText(input.text, { keepLines: true }).trim();
        if (text === "") throw new UserFacingError("Write what you'd like changed first.");
        if (text.length > AGENT_REQUEST_TEXT_MAX) throw new UserFacingError(`That's too long. Keep it under ${AGENT_REQUEST_TEXT_MAX.toLocaleString("en-US")} characters.`);
        const { project } = await readProject(scope.folder);
        const board = project.boards.find((b) => b.id === input.boardId);
        if (!board) throw new UserFacingError("That board isn't in the project any more.");
        // The name comes from the project, never from the renderer.
        const found = input.nodeId === null ? undefined : [...walkNodes(board.root)].find((loc) => loc.node.id === input.nodeId);
        const now = isoNow();
        const request = {
          id: randomUUID(),
          createdAt: now,
          updatedAt: now,
          boardId: input.boardId,
          selection: found ? { nodeId: found.node.id, name: clipText(cleanText(found.node.name), 200) } : null,
          text,
          status: "queued" as const,
        };
        await edit(scope.folder, (data) => ({ ...data, requests: [...data.requests, request] }));
        return buildAgentState(scope.folder, project);
      }),

    cancelRequest: ({ projectPath, id }) =>
      run(projectPath, async (scope) => {
        await edit(scope.folder, (data) => {
          const request = data.requests.find((r) => r.id === id);
          if (!request) throw new UserFacingError("That request isn't in the list any more.");
          if (request.status !== "queued" && request.status !== "working") throw new UserFacingError("That request has already finished.");
          request.status = "cancelled";
          request.updatedAt = isoNow();
          return data;
        });
        return buildAgentState(scope.folder);
      }),

    preview: ({ projectPath, id }) =>
      run(projectPath, async (scope) => {
        const suggestion = await suggestionOf(scope.folder, id);
        const { project } = await readProject(scope.folder);
        try {
          if (stepsAlreadyApplied(project, suggestion.boardId, suggestion.steps)) {
            const board = project.boards.find((b) => b.id === suggestion.boardId);
            if (board) return { board };
          }
          const done = applySteps(project, suggestion.boardId, suggestion.steps); // on a copy: nothing is saved
          return { board: done.project.boards.find((b) => b.id === suggestion.boardId)! };
        } catch (e) {
          if (e instanceof StepConflictError) throw new UserFacingError(e.message);
          return plain(e);
        }
      }),

    accept: ({ projectPath, id }) => accept(projectPath, id),

    dismiss: ({ projectPath, id }) =>
      run(projectPath, async (scope) => {
        await edit(scope.folder, (data) => {
          const current = data.suggestions.find((s) => s.id === id);
          if (!current) throw new UserFacingError("That suggestion isn't in the list any more.");
          if (current.status !== "pending") throw decided(current);
          current.status = "dismissed";
          current.decidedAt = isoNow();
          return data;
        });
        return buildAgentState(scope.folder);
      }),

    revert: ({ projectPath, id }) => revert(projectPath, id),

    reset: (projectPath) =>
      run(projectPath, async (scope) => {
        await resetAgentFile(scope.folder, agentOptions).catch((e: unknown) => plain(e));
        return buildAgentState(scope.folder);
      }),

    setSelection: async (input) => {
      const folder = await canonical(input.projectPath);
      if (input.boardId === null) await selection.clear(folder);
      else selection.set(folder, { boardId: input.boardId, artboardId: input.artboardId, nodeId: input.nodeId });
    },

    clearSelection: async (projectPath) => selection.clear(await canonical(projectPath)),

    shutdown: async () => {
      await sessions.settled();
      await selection.clearAll();
    },

    clearAllSelectionsSync: () => selection.clearAllSync(),

    settled: async () => {
      await sessions.settled();
      await selection.settled();
    },
  };
}

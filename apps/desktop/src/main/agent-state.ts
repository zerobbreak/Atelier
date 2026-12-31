import {
  applySteps,
  describeSteps,
  StepConflictError,
  stepsAlreadyApplied,
  type Board,
  type EditStep,
  type Project,
} from "@atelier/schema";
import {
  cleanAgentName,
  cleanText,
  clipText,
  readAgentFile,
  readProjectSnapshot,
  type AgentActivity,
  type AgentRequest,
  type AgentSuggestion,
} from "@atelier/project-store";
import type { RunProgress } from "../shared/progress.ts";
import type { AgentActivityInfo, AgentRequestInfo, AgentState, AgentSuggestionInfo } from "../shared/ipc.ts";

// What the renderer is told about the agent file: plain strings only. Nothing in it is a step, and every string
// from the file has lost its control and bidirectional characters, because the file is untrusted.

const MAX_CHANGE_LINES = 12;
const NOT_RUNNING: ReadonlySet<string> = new Set();

/** The board when it exists, else an empty one, so a sentence can still be made from the steps alone. */
function boardOrStub(project: Project | null, boardId: string): Board {
  const found = project?.boards.find((b) => b.id === boardId);
  if (found) return found;
  return { id: boardId, kind: "screens", name: "", chatIds: [], root: { id: "root", type: "frame", name: "", size: { w: 1, h: 1 }, style: {}, children: [] } } as Board;
}

/** One short line for each kind of change in the steps, without repeats and without clean-up that only follows from another change. */
export function changeLines(steps: EditStep[], board: Board): string[] {
  const structural = steps.some((s) => s.t === "insert" || s.t === "remove" || s.t === "move" || s.t === "set");
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const step of steps) {
    // An arrow, screen or position that was only dropped because a part went away is not worth a line of its own.
    if (structural && (step.t === "position" || step.t === "edge" || step.t === "step-screen") && step.after === null) continue;
    let line: string;
    try {
      line = describeSteps([step], board);
    } catch {
      continue; // one odd step must not hide the others
    }
    if (!seen.has(line)) {
      seen.add(line);
      lines.push(line);
    }
  }
  if (lines.length <= MAX_CHANGE_LINES) return lines;
  const more = lines.length - (MAX_CHANGE_LINES - 1);
  return [...lines.slice(0, MAX_CHANGE_LINES - 1), `And ${more} more changes`];
}

/** Why these steps no longer fit the project, in plain words, or null when they still do (or are in already). */
export function staleReason(project: Project | null, boardId: string, steps: EditStep[]): string | null {
  if (!project) return null;
  try {
    if (stepsAlreadyApplied(project, boardId, steps)) return null; // accepting only marks it
    applySteps(project, boardId, steps);
    return null;
  } catch (e) {
    return e instanceof StepConflictError ? clipText(cleanText(e.message), 300) : "This suggestion can't be applied.";
  }
}

const text = (s: string | undefined, keepLines = false): string => cleanText(s ?? "", { keepLines });

const NO_PROGRESS: ReadonlyMap<string, RunProgress> = new Map();

/** The step Claude is on, with the one string the model wrote (a suggestion's title) cleaned and clipped. */
function progressInfo(p: RunProgress): RunProgress {
  const info: RunProgress = { step: p.step, startedAt: p.startedAt };
  if (p.boardId !== undefined) info.boardId = p.boardId;
  if (p.nodeId !== undefined) info.nodeId = p.nodeId;
  if (p.title !== undefined) info.title = clipText(cleanText(p.title), 120);
  return info;
}

function requestInfo(r: AgentRequest, running: ReadonlySet<string>, progress: ReadonlyMap<string, RunProgress>): AgentRequestInfo {
  const info: AgentRequestInfo = {
    id: r.id,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    boardId: r.boardId,
    selection: r.selection ? { nodeId: r.selection.nodeId, name: text(r.selection.name) } : null,
    text: text(r.text, true),
    status: r.status,
  };
  if (r.model !== undefined) info.model = r.model;
  if (running.has(r.id)) {
    info.running = true; // from the runner in this process, never from the file
    const p = progress.get(r.id);
    if (p !== undefined) info.progress = progressInfo(p);
  }
  if (r.by !== undefined) info.by = cleanAgentName(r.by);
  if (r.note !== undefined) info.note = text(r.note, true);
  return info;
}

function suggestionInfo(s: AgentSuggestion, project: Project | null): AgentSuggestionInfo {
  const pending = s.status === "pending";
  const info: AgentSuggestionInfo = {
    id: s.id,
    boardId: s.boardId,
    nodeId: s.nodeId,
    title: text(s.title),
    reason: text(s.reason, true),
    by: cleanAgentName(s.by),
    createdAt: s.createdAt,
    status: s.status,
    changes: changeLines(s.steps, boardOrStub(project, s.boardId)).map((l) => cleanText(l)),
    stale: pending ? staleReason(project, s.boardId, s.steps) : null,
  };
  if (s.requestId !== undefined) info.requestId = s.requestId;
  if (s.decidedAt !== undefined) info.decidedAt = s.decidedAt;
  return info;
}

function activityInfo(a: AgentActivity): AgentActivityInfo {
  const info: AgentActivityInfo = {
    id: a.id,
    at: a.at,
    by: a.by.kind === "person" ? { kind: "person" } : { kind: "agent", name: cleanAgentName(a.by.name) },
    boardId: a.boardId,
    nodeIds: a.nodeIds,
    summary: text(a.summary),
    via: a.via,
    canRevert: a.steps !== null && a.revertedAt === undefined,
  };
  if (a.revertedAt !== undefined) info.revertedAt = a.revertedAt;
  return info;
}

/**
 * The agent file as the renderer sees it. `project` is what pending suggestions are checked against; when it isn't
 * given it is read from the folder, and only if something is pending. Never throws: a missing file is an empty list,
 * an unusable one is `broken`, and a project that can't be read just means nothing is called stale.
 */
export async function buildAgentState(
  folder: string,
  project?: Project | null,
  running: ReadonlySet<string> = NOT_RUNNING,
  progress: ReadonlyMap<string, RunProgress> = NO_PROGRESS,
): Promise<AgentState> {
  let read;
  try {
    read = await readAgentFile(folder);
  } catch {
    return { status: "broken", message: "Atelier couldn't read the agent notes for this project." };
  }
  if (read.status === "missing") return { status: "ok", requests: [], suggestions: [], activity: [] };
  if (read.status === "broken") return { status: "broken", message: clipText(cleanText(read.message), 400) };

  const { data } = read;
  let current: Project | null = project ?? null;
  if (project === undefined && data.suggestions.some((s) => s.status === "pending")) {
    current = await readProjectSnapshot(folder).then((snap) => snap.project, () => null);
  }
  const safely = <T, R>(list: T[], make: (item: T) => R): R[] => {
    const out: R[] = [];
    for (const item of list) {
      try {
        out.push(make(item));
      } catch {
        // One entry that can't be shown must not hide the rest.
      }
    }
    return out;
  };
  return {
    status: "ok",
    requests: safely(data.requests, (r) => requestInfo(r, running, progress)),
    suggestions: safely(data.suggestions, (s) => suggestionInfo(s, current)),
    activity: safely(data.activity, activityInfo),
  };
}

import { vi, type Mock } from "vitest";
import {
  addBoardLink,
  applyBoardEdit,
  applySteps,
  createBoard,
  describeSteps,
  invertSteps,
  removeBoardLink,
  StepConflictError,
  stepsAlreadyApplied,
  touchedNodeIds,
  walkNodes,
  type Board,
  type BoardOperation,
  type EditStep,
  type Node,
  type Project,
} from "@atelier/schema";
import type {
  AgentActivityInfo,
  AgentChange,
  AgentRequestInfo,
  AgentState,
  AgentSuggestionInfo,
  AtelierApi,
  AuthStatus,
  EditHistory,
  EditResult,
  OpenedProject,
  ProjectChange,
  ProjectEdit,
  RecentProject,
} from "../../shared/ipc.ts";

export function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    schemaVersion: 1,
    id: "0b6a7a34-5d0a-4d0e-9c43-6a0f4c8a2b11",
    name: "Harbor Studio",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    brain: {
      brand: "",
      audience: "",
      rules: [],
      tokens: { color: {}, space: {}, radius: {}, type: {} },
      componentMap: [],
    },
    boards: [],
    links: [],
    skills: [],
    ...overrides,
  };
}

/** What `projects.create` / `projects.open` resolve to. The default path is deliberately not derived from the name. */
export function makeOpened(project: Project = makeProject(), path = "C:\\Atelier\\opened-project"): OpenedProject {
  return { project, path };
}

export const signedIn: AuthStatus = {
  state: "signed-in",
  email: "you@example.com",
  plan: "pro",
  expiresAt: null,
};

/** A suggestion as the mock keeps it: what the renderer sees, plus the steps main would keep (the renderer never gets them). */
export type SeedSuggestion = Omit<AgentSuggestionInfo, "changes" | "stale" | "status" | "createdAt" | "by"> &
  Partial<Pick<AgentSuggestionInfo, "status" | "createdAt" | "by" | "decidedAt">> & { steps: EditStep[] };
export type SeedActivity = Omit<AgentActivityInfo, "canRevert" | "via" | "nodeIds" | "at" | "by"> &
  Partial<Pick<AgentActivityInfo, "via" | "nodeIds" | "at" | "by">> & { steps: EditStep[] | null };
export type AgentSeed = {
  requests?: AgentRequestInfo[];
  suggestions?: SeedSuggestion[];
  activity?: SeedActivity[];
  /** A message makes the agent file "broken" until `reset` is called. */
  broken?: string;
};

export type MockApi = {
  api: AtelierApi;
  status: Mock<AtelierApi["auth"]["status"]>;
  login: Mock<AtelierApi["auth"]["login"]>;
  cancelLogin: Mock<AtelierApi["auth"]["cancelLogin"]>;
  onLoginUrl: Mock<AtelierApi["auth"]["onLoginUrl"]>;
  unsubscribe: Mock<() => void>;
  emitLoginUrl: (url: string) => void;
  listRecent: Mock<AtelierApi["projects"]["listRecent"]>;
  pickFolder: Mock<AtelierApi["projects"]["pickFolder"]>;
  create: Mock<AtelierApi["projects"]["create"]>;
  open: Mock<AtelierApi["projects"]["open"]>;
  saveBrain: Mock<AtelierApi["projects"]["saveBrain"]>;
  edit: Mock<AtelierApi["projects"]["edit"]>;
  undo: Mock<AtelierApi["projects"]["undo"]>;
  redo: Mock<AtelierApi["projects"]["redo"]>;
  history: Mock<AtelierApi["projects"]["history"]>;
  /** Sets the project the mocked folder "holds on disk": what the next edit changes and what `watch` returns. */
  setProject: (project: Project) => void;
  /** The agent calls, as mocks over an in-memory agent file. They don't announce their own changes: call `emitAgentChanged`. */
  agent: { [K in keyof AtelierApi["agent"]]: Mock<AtelierApi["agent"][K]> };
  /** Puts requests, suggestions (with the steps main keeps) and activity into the mocked agent file, or marks it broken. */
  seedAgent: (seed: AgentSeed) => void;
  /** Sends the current agent state to everyone who subscribed with `agent.onChanged`, as the folder watcher would. */
  emitAgentChanged: (projectPath?: string) => void;
  unsubscribeAgentChanged: Mock<() => void>;
  watch: Mock<AtelierApi["projects"]["watch"]>;
  unwatch: Mock<AtelierApi["projects"]["unwatch"]>;
  onChanged: Mock<AtelierApi["projects"]["onChanged"]>;
  unsubscribeChanged: Mock<() => void>;
  emitChanged: (change: ProjectChange) => void;
  openExternal: Mock<AtelierApi["openExternal"]>;
  apiHealth: Mock<AtelierApi["api"]["health"]>;
  accountStatus: Mock<AtelierApi["account"]["status"]>;
  accountSignUp: Mock<AtelierApi["account"]["signUp"]>;
  accountSignIn: Mock<AtelierApi["account"]["signIn"]>;
  accountSignOut: Mock<AtelierApi["account"]["signOut"]>;
  artifactsList: Mock<AtelierApi["artifacts"]["list"]>;
  artifactsAdd: Mock<AtelierApi["artifacts"]["add"]>;
  artifactsRemove: Mock<AtelierApi["artifacts"]["remove"]>;
  /** The handoff calls, as mocks. By default nothing is installed, no folder is picked and a package holds one screen. */
  handoff: { [K in keyof AtelierApi["handoff"]]: Mock<AtelierApi["handoff"][K]> };
};

/** Installs a mocked window.atelier. Defaults: signed in, no recent projects. */
export function installApi(overrides: { status?: AuthStatus; recent?: RecentProject[] } = {}): MockApi {
  let urlCallback: ((url: string) => void) | null = null;
  const unsubscribe = vi.fn<() => void>();
  const status = vi.fn<AtelierApi["auth"]["status"]>(async () => overrides.status ?? signedIn);
  const login = vi.fn<AtelierApi["auth"]["login"]>(async () => signedIn);
  const cancelLogin = vi.fn<AtelierApi["auth"]["cancelLogin"]>(async () => undefined);
  const onLoginUrl = vi.fn<AtelierApi["auth"]["onLoginUrl"]>((cb) => {
    urlCallback = cb;
    return unsubscribe;
  });
  const listRecent = vi.fn<AtelierApi["projects"]["listRecent"]>(async () => overrides.recent ?? []);
  const pickFolder = vi.fn<AtelierApi["projects"]["pickFolder"]>(async () => null);
  const create = vi.fn<AtelierApi["projects"]["create"]>(async ({ name, parentDir }) =>
    makeOpened(makeProject({ name }), `${parentDir}\\${name.toLowerCase().replace(/\s+/g, "-")}`),
  );
  const open = vi.fn<AtelierApi["projects"]["open"]>(async (path) => makeOpened(makeProject(), path));
  // Echoes the brain back on a project, like main does after writing atelier.json.
  const saveBrain = vi.fn<AtelierApi["projects"]["saveBrain"]>(async ({ brain }) =>
    makeProject({ brain: { ...brain, rules: brain.rules, componentMap: [] } }),
  );
  // Resolves with the project as it is "on disk"; tests emit later changes with emitChanged.
  // Unless a test called setProject or made an edit, that is a fresh default project, as it always was.
  let served: Project | null = null;
  const watch = vi.fn<AtelierApi["projects"]["watch"]>(async (path) => ({ path, state: "ok", project: served ?? makeProject() }));
  const unwatch = vi.fn<AtelierApi["projects"]["unwatch"]>(async () => undefined);
  const unsubscribeChanged = vi.fn<() => void>();
  const changedCallbacks = new Set<(change: ProjectChange) => void>();
  const onChanged = vi.fn<AtelierApi["projects"]["onChanged"]>((cb) => {
    changedCallbacks.add(cb);
    return () => {
      changedCallbacks.delete(cb);
      unsubscribeChanged();
    };
  });
  const openExternal = vi.fn<AtelierApi["openExternal"]>(async () => undefined);
  const apiHealth = vi.fn<AtelierApi["api"]["health"]>(async () => ({ state: "signed-out" }));
  const accountStatus = vi.fn<AtelierApi["account"]["status"]>(async () => ({ state: "signed-out" }));
  const accountSignUp = vi.fn<AtelierApi["account"]["signUp"]>(async () => ({ state: "signed-out" }));
  const accountSignIn = vi.fn<AtelierApi["account"]["signIn"]>(async () => ({ state: "signed-out" }));
  const accountSignOut = vi.fn<AtelierApi["account"]["signOut"]>(async () => ({ state: "signed-out" }));
  const artifactsList = vi.fn<AtelierApi["artifacts"]["list"]>(async () => ({ state: "ok", items: [] }));
  const artifactsAdd = vi.fn<AtelierApi["artifacts"]["add"]>(async () => {
    throw new Error("artifactsAdd was not set up for this test");
  });
  const artifactsRemove = vi.fn<AtelierApi["artifacts"]["remove"]>(async () => undefined);

  // ---- editing: the real edit engine on an in-memory project, so renderer tests can check results ----
  // What the mocked folder holds, as far as an edit is concerned. `opens` is how many times a project was opened or
  // created when it was set, so an open that comes later (a test opening some other project) wins over it.
  let known: { project: Project; opens: number } | null = null;
  const opensSoFar = (): number => open.mock.calls.length + create.mock.calls.length;
  const remember = (project: Project): void => {
    known = { project, opens: opensSoFar() };
  };
  const latestOpened = (): Project | null => {
    const opened: { order: number; project: Project }[] = [];
    for (const fn of [open, create]) {
      fn.mock.settledResults.forEach((r, i) => {
        if (r.type === "fulfilled") opened.push({ order: fn.mock.invocationCallOrder[i] ?? 0, project: r.value.project });
      });
    }
    opened.sort((a, b) => b.order - a.order);
    return opened[0]?.project ?? null;
  };
  const currentProject = (): Project => {
    if (known && known.opens === opensSoFar()) return known.project;
    return latestOpened() ?? known?.project ?? makeProject();
  };

  type MockStep = { label: string; before: Project; after: Project; activity?: { id: string; revertedWhenApplied: boolean } };
  const stacks = { undo: [] as MockStep[], redo: [] as MockStep[] };
  let seq = 0;
  const historyNow = (): EditHistory => ({ undo: stacks.undo.at(-1)?.label ?? null, redo: stacks.redo.at(-1)?.label ?? null });
  // ---- the agent file, in memory ----
  type MockSuggestion = SeedSuggestion & { status: AgentSuggestionInfo["status"]; createdAt: string; by: string };
  type MockActivity = SeedActivity & { at: string; by: AgentActivityInfo["by"]; via: AgentActivityInfo["via"]; nodeIds: string[] };
  const agentData = { requests: [] as AgentRequestInfo[], suggestions: [] as MockSuggestion[], activity: [] as MockActivity[], broken: null as string | null };
  let agentCounter = 0;
  const agentId = (kind: string): string => `${kind}-${++agentCounter}`;
  const agentNow = (): string => new Date().toISOString();
  const agentCallbacks = new Set<(change: AgentChange) => void>();
  const unsubscribeAgentChanged = vi.fn<() => void>();

  const staleOf = (project: Project, s: MockSuggestion): string | null => {
    if (s.status !== "pending") return null;
    try {
      if (stepsAlreadyApplied(project, s.boardId, s.steps)) return null;
      applySteps(project, s.boardId, s.steps);
      return null;
    } catch (e) {
      return e instanceof StepConflictError ? e.message : "This suggestion can't be applied.";
    }
  };
  const changesOf = (project: Project, s: MockSuggestion): string[] => {
    const board = project.boards.find((b) => b.id === s.boardId);
    return board ? [describeSteps(s.steps, board)] : [];
  };
  const agentStateNow = (): AgentState => {
    if (agentData.broken !== null) return { status: "broken", message: agentData.broken };
    const project = currentProject();
    return {
      status: "ok",
      requests: agentData.requests.map((r) => ({ ...r })),
      suggestions: agentData.suggestions.map(({ steps: _steps, ...info }) => ({ ...info, changes: changesOf(project, { ...info, steps: _steps }), stale: staleOf(project, { ...info, steps: _steps }) })),
      activity: agentData.activity.map(({ steps, ...info }) => ({ ...info, canRevert: steps !== null && info.revertedAt === undefined })),
    };
  };
  const agentUsable = (): void => {
    if (agentData.broken !== null) throw new Error(agentData.broken);
  };

  const finish = (project: Project, warnings: EditResult["warnings"] = [], createdBoardId?: string): EditResult => {
    remember(project);
    served = project;
    seq += 1;
    const result: EditResult = { project, warnings, history: historyNow(), revision: `mock-${seq}`, seq };
    if (createdBoardId !== undefined) result.createdBoardId = createdBoardId;
    return result;
  };
  const planEdit = (project: Project, edit: ProjectEdit): { project: Project; label: string; warnings: EditResult["warnings"]; createdBoardId?: string; steps?: EditStep[] } => {
    switch (edit.type) {
      case "board": {
        const r = applyBoardEdit(project, edit.boardId, edit.operations as BoardOperation[]);
        const board = r.project.boards.find((b) => b.id === edit.boardId)!;
        return { project: r.project, label: r.steps.length === 0 ? "" : describeSteps(r.steps, board), warnings: r.warnings, steps: r.steps };
      }
      case "create-board": {
        const r = createBoard(project, { kind: edit.kind, name: edit.name });
        return { project: r.project, label: `Added the board "${r.board.name}"`, warnings: r.warnings, createdBoardId: r.board.id };
      }
      case "add-link":
        return { project: addBoardLink(project, edit.link), label: "Added a link", warnings: [] };
      case "remove-link":
        return { project: removeBoardLink(project, edit.link), label: "Removed a link", warnings: [] };
    }
  };
  const edit = vi.fn<AtelierApi["projects"]["edit"]>(async ({ edit: change }) => {
    const before = currentProject();
    const planned = planEdit(before, change); // throws the engine's own message on a bad edit
    if (planned.label !== "") {
      const step: MockStep = { label: planned.label, before, after: planned.project };
      // Like main: a person's board edit becomes a line in the activity list that undo and redo mark and unmark.
      if (change.type === "board" && planned.steps && agentData.broken === null) {
        const id = agentId("activity");
        agentData.activity.push({ id, at: agentNow(), by: { kind: "person" }, via: "edit", boardId: change.boardId, nodeIds: touchedNodeIds(planned.steps), summary: planned.label, steps: planned.steps });
        step.activity = { id, revertedWhenApplied: false };
      }
      stacks.undo.push(step);
      stacks.redo.length = 0;
    }
    return finish(planned.project, planned.warnings, planned.createdBoardId);
  });
  const markActivity = (step: MockStep, applied: boolean): void => {
    if (!step.activity) return;
    const line = agentData.activity.find((a) => a.id === step.activity!.id);
    if (!line) return;
    const reverted = applied ? step.activity.revertedWhenApplied : !step.activity.revertedWhenApplied;
    if (reverted) line.revertedAt = agentNow();
    else delete line.revertedAt;
  };
  const undo = vi.fn<AtelierApi["projects"]["undo"]>(async () => {
    const step = stacks.undo.pop();
    if (!step) throw new Error("There's nothing to undo");
    stacks.redo.push(step);
    markActivity(step, false);
    return finish(step.before);
  });
  const redo = vi.fn<AtelierApi["projects"]["redo"]>(async () => {
    const step = stacks.redo.pop();
    if (!step) throw new Error("There's nothing to redo");
    stacks.undo.push(step);
    markActivity(step, true);
    return finish(step.after);
  });
  const history = vi.fn<AtelierApi["projects"]["history"]>(async () => historyNow());

  // ---- the agent calls ----
  const findSuggestion = (id: string): MockSuggestion => {
    const found = agentData.suggestions.find((s) => s.id === id);
    if (!found) throw new Error("That suggestion isn't in the list any more.");
    return found;
  };
  const agentApi = {
    state: vi.fn<AtelierApi["agent"]["state"]>(async () => agentStateNow()),
    onChanged: vi.fn<AtelierApi["agent"]["onChanged"]>((cb) => {
      agentCallbacks.add(cb);
      return () => {
        agentCallbacks.delete(cb);
        unsubscribeAgentChanged();
      };
    }),
    ask: vi.fn<AtelierApi["agent"]["ask"]>(async ({ boardId, nodeId, text }) => {
      agentUsable();
      const clean = text.trim();
      if (clean === "") throw new Error("Write what you'd like changed first.");
      if (clean.length > 2000) throw new Error("That's too long. Keep it under 2,000 characters.");
      const board = currentProject().boards.find((b) => b.id === boardId);
      if (!board) throw new Error("That board isn't in the project any more.");
      const found = nodeId === null ? undefined : [...walkNodes(board.root)].find((loc) => loc.node.id === nodeId);
      const now = agentNow();
      agentData.requests.push({ id: agentId("request"), createdAt: now, updatedAt: now, boardId, selection: found ? { nodeId: found.node.id, name: found.node.name } : null, text: clean, status: "queued" });
      return agentStateNow();
    }),
    cancelRequest: vi.fn<AtelierApi["agent"]["cancelRequest"]>(async ({ id }) => {
      agentUsable();
      const request = agentData.requests.find((r) => r.id === id);
      if (!request) throw new Error("That request isn't in the list any more.");
      if (request.status !== "queued" && request.status !== "working") throw new Error("That request has already finished.");
      request.status = "cancelled";
      request.updatedAt = agentNow();
      return agentStateNow();
    }),
    run: vi.fn<AtelierApi["agent"]["run"]>(async ({ id }) => {
      agentUsable();
      const request = agentData.requests.find((r) => r.id === id);
      if (!request) throw new Error("That request isn't in the list any more.");
      if (request.status !== "queued") throw new Error("That request isn't waiting.");
      request.status = "working";
      request.updatedAt = agentNow();
      return agentStateNow();
    }),
    preview: vi.fn<AtelierApi["agent"]["preview"]>(async ({ id }) => {
      agentUsable();
      const s = findSuggestion(id);
      const project = currentProject();
      try {
        const done = applySteps(project, s.boardId, s.steps);
        return { board: done.project.boards.find((b) => b.id === s.boardId)! };
      } catch (e) {
        throw e instanceof StepConflictError ? new Error(e.message) : e;
      }
    }),
    accept: vi.fn<AtelierApi["agent"]["accept"]>(async ({ id }) => {
      agentUsable();
      const s = findSuggestion(id);
      if (s.status !== "pending") throw new Error(s.status === "accepted" ? "That suggestion was already accepted." : "That suggestion was dismissed.");
      const before = currentProject();
      s.status = "accepted";
      s.decidedAt = agentNow();
      if (stepsAlreadyApplied(before, s.boardId, s.steps)) return { result: finish(before), agent: agentStateNow() };
      let after: Project;
      try {
        after = applySteps(before, s.boardId, s.steps).project;
      } catch (e) {
        s.status = "pending";
        delete s.decidedAt;
        throw e instanceof StepConflictError ? new Error(e.message) : e;
      }
      const board = after.boards.find((b) => b.id === s.boardId)!;
      const label = describeSteps(s.steps, board);
      const line = agentId("activity");
      agentData.activity.push({ id: line, at: agentNow(), by: { kind: "agent", name: s.by }, via: "suggestion", boardId: s.boardId, nodeIds: touchedNodeIds(s.steps), summary: label, steps: s.steps });
      stacks.undo.push({ label, before, after, activity: { id: line, revertedWhenApplied: false } });
      stacks.redo.length = 0;
      return { result: finish(after), agent: agentStateNow() };
    }),
    dismiss: vi.fn<AtelierApi["agent"]["dismiss"]>(async ({ id }) => {
      agentUsable();
      const s = findSuggestion(id);
      if (s.status !== "pending") throw new Error(s.status === "accepted" ? "That suggestion was already accepted." : "That suggestion was dismissed.");
      s.status = "dismissed";
      s.decidedAt = agentNow();
      return agentStateNow();
    }),
    revert: vi.fn<AtelierApi["agent"]["revert"]>(async ({ id }) => {
      agentUsable();
      const line = agentData.activity.find((a) => a.id === id);
      if (!line) throw new Error("That edit isn't in the list any more.");
      if (line.revertedAt !== undefined) throw new Error("That edit was already reverted.");
      if (line.steps === null) throw new Error("That edit was too large to keep, so it can't be reverted.");
      const before = currentProject();
      let after: Project;
      try {
        after = applySteps(before, line.boardId, invertSteps(line.steps)).project;
      } catch (e) {
        throw e instanceof StepConflictError ? new Error(e.message) : e;
      }
      line.revertedAt = agentNow();
      stacks.undo.push({ label: `Reverted: ${line.summary}`, before, after, activity: { id: line.id, revertedWhenApplied: true } });
      stacks.redo.length = 0;
      return { result: finish(after), agent: agentStateNow() };
    }),
    setSelection: vi.fn<AtelierApi["agent"]["setSelection"]>(async () => undefined),
    reset: vi.fn<AtelierApi["agent"]["reset"]>(async () => {
      agentData.broken = null;
      return agentStateNow();
    }),
  } satisfies { [K in keyof AtelierApi["agent"]]: Mock<AtelierApi["agent"][K]> };

  const handoffApi = {
    agents: vi.fn<AtelierApi["handoff"]["agents"]>(async () => [
      { id: "claude", name: "Claude Code", available: true, why: null },
      { id: "codex", name: "Codex", available: false, why: "Codex isn't installed, or isn't on your PATH." },
    ]),
    pickCodeFolder: vi.fn<AtelierApi["handoff"]["pickCodeFolder"]>(async () => ({ id: "3f1c2b5e-0000-4000-8000-000000000001", name: "code", path: "C:\\code" })),
    make: vi.fn<AtelierApi["handoff"]["make"]>(async () => ({
      packageId: "3f1c2b5e-0000-4000-8000-000000000002",
      folder: "C:\\Atelier\\opened-project\\handoff\\screen",
      screens: 1,
      components: 0,
      notDrawn: [],
      scaled: [],
      skipped: [],
      cut: false,
      promptText: "# Handoff",
      promptCut: false,
    })),
    launch: vi.fn<AtelierApi["handoff"]["launch"]>(async () => ({ state: "opened", message: "Opened in Claude Code" })),
    openFolder: vi.fn<AtelierApi["handoff"]["openFolder"]>(async () => undefined),
  } satisfies { [K in keyof AtelierApi["handoff"]]: Mock<AtelierApi["handoff"][K]> };

  const api: AtelierApi = {
    auth: { status, login, cancelLogin, onLoginUrl },
    projects: { listRecent, pickFolder, create, open, saveBrain, edit, undo, redo, history, watch, unwatch, onChanged },
    agent: agentApi,
    account: { status: accountStatus, signUp: accountSignUp, signIn: accountSignIn, signOut: accountSignOut },
    api: { health: apiHealth },
    artifacts: { list: artifactsList, add: artifactsAdd, remove: artifactsRemove },
    handoff: handoffApi,
    openExternal,
  };
  Object.defineProperty(window, "atelier", { configurable: true, value: api });

  return {
    api,
    status,
    login,
    cancelLogin,
    onLoginUrl,
    unsubscribe,
    emitLoginUrl: (url) => urlCallback?.(url),
    listRecent,
    pickFolder,
    create,
    open,
    saveBrain,
    edit,
    undo,
    redo,
    history,
    setProject: (project) => {
      remember(project);
      served = project;
    },
    agent: agentApi,
    seedAgent: (seed) => {
      const now = agentNow();
      agentData.requests = (seed.requests ?? []).map((r) => ({ ...r }));
      agentData.suggestions = (seed.suggestions ?? []).map((s) => ({ ...s, status: s.status ?? "pending", createdAt: s.createdAt ?? now, by: s.by ?? "Agent" }));
      agentData.activity = (seed.activity ?? []).map((a) => ({ ...a, at: a.at ?? now, by: a.by ?? { kind: "person" }, via: a.via ?? "edit", nodeIds: a.nodeIds ?? touchedNodeIds(a.steps ?? []) }));
      agentData.broken = seed.broken ?? null;
    },
    emitAgentChanged: (projectPath = "") => {
      const change: AgentChange = { projectPath, state: agentStateNow() };
      for (const cb of [...agentCallbacks]) cb(change);
    },
    unsubscribeAgentChanged,
    watch,
    unwatch,
    onChanged,
    unsubscribeChanged,
    handoff: handoffApi,
    emitChanged: (change) => {
      if (change.state === "ok") remember(change.project); // what a later edit works on
      for (const cb of [...changedCallbacks]) cb(change);
    },
    openExternal,
    apiHealth,
    accountStatus,
    accountSignUp,
    accountSignIn,
    accountSignOut,
    artifactsList,
    artifactsAdd,
    artifactsRemove,
  };
}

/** Rejection shaped like Electron's wrapper around a handler error. */
export function ipcError(channel: string, name: string, message: string): Error {
  return new Error(`Error invoking remote method '${channel}': ${name}: ${message}`);
}

// ---- a project with a Flows board, for the flow view's tests ----

type FlowStepSpec = [id: string, name: string, screen: string | null];
const frameNode = (id: string, name: string, children: Node[] = [], size: Node["size"] = { w: "hug", h: "hug" }): Node => ({ id, type: "frame", name, size, style: {}, children });
const stepNode = (id: string, name: string): Node => ({
  ...frameNode(id, name, [{ id: `${id}-name`, type: "text", name: "Name", text: name, size: { w: "fill", h: "hug" }, style: {}, children: [] }], { w: 112, h: 76 }),
});

/**
 * A project shaped like the checkout sample: a Screens board with eight screens and a Flows board with two flows (a
 * loop back, a branch with no screen, a branch that stops). Names are plain words of our own. `edit` is the in-memory
 * edit the mock applies, so tests run the real engine.
 */
export function makeFlowProject(): Project {
  const screenIds = ["sign-in", "basket", "address", "pay", "done", "basket-empty", "pay-refused", "status"];
  const screens: Board = {
    id: "screens",
    kind: "screens",
    name: "Screens",
    chatIds: [],
    root: frameNode(
      "screens-root",
      "Screens",
      screenIds.map((id) => frameNode(id, id.replace(/-/g, " "), [{ id: `${id}-t`, type: "text", name: "Title", text: id, size: { w: "hug", h: "hug" }, style: {}, children: [] }], { w: 390, h: 844 })),
    ),
  };
  const buying: FlowStepSpec[] = [
    ["st-sign-in", "Sign in", "sign-in"],
    ["st-basket", "Basket", "basket"],
    ["st-address", "Address", "address"],
    ["st-pay", "Pay", "pay"],
    ["st-done", "Thank you", "done"],
    ["st-empty", "Empty basket", "basket-empty"],
    ["st-refused", "Card refused", "pay-refused"],
    ["st-help", "Ask for help", null],
  ];
  const account: FlowStepSpec[] = [
    ["st-welcome", "Welcome back", "sign-in"],
    ["st-parcel", "Parcel status", "status"],
  ];
  const edge = (id: string, from: string, to: string, label?: string, kind?: "return") => ({ id, from, to, ...(label !== undefined ? { label } : {}), ...(kind !== undefined ? { kind } : {}) });
  const flows: Board = {
    id: "flows",
    kind: "flow",
    name: "Flows",
    chatIds: [],
    root: frameNode("flows-root", "Flows", [
      frameNode("buying", "Buying", buying.map(([id, name]) => stepNode(id, name))),
      frameNode("account", "Account", account.map(([id, name]) => stepNode(id, name))),
    ]),
    flow: {
      edges: [
        edge("edge-1", "st-sign-in", "st-basket"),
        edge("edge-2", "st-basket", "st-address"),
        edge("edge-3", "st-address", "st-pay"),
        edge("edge-4", "st-pay", "st-done"),
        edge("edge-5", "st-basket", "st-empty", "Takes out the last item"),
        edge("edge-6", "st-pay", "st-refused", "Refused"),
        edge("edge-7", "st-refused", "st-pay", "Other card", "return"),
        edge("edge-8", "st-refused", "st-basket", "Change items"),
        edge("edge-9", "st-refused", "st-help"),
        edge("edge-10", "st-welcome", "st-parcel", "Follow the parcel"),
      ],
      screens: Object.fromEntries([...buying, ...account].flatMap(([id, , screen]) => (screen === null ? [] : [[id, { boardId: "screens", nodeId: screen }]]))),
    },
  };
  return makeProject({ boards: [screens, flows] });
}

// ---- a project with a Handoff board, for the handoff panel's tests ----

/**
 * Screens (three with content, one empty), a Components board with one component, tokens, a code path for the component,
 * a project rule, and a Handoff board with two artboards of its own at saved places. Names are plain words of our own.
 */
export function makeHandoffProject(): Project {
  const text = (id: string, words: string, style: Node["style"] = {}): Node => ({ id, type: "text", name: id, text: words, size: { w: "hug", h: "hug" }, style, children: [] });
  const screenFrame = (id: string, name: string, children: Node[]): Node => frameNode(id, name, children, { w: 390, h: 844 });
  const instance = (id: string, ref: string): Node => ({ id, type: "component", name: id, component: { ref }, size: { w: "hug", h: "hug" }, style: {}, children: [] });
  const screens: Board = {
    id: "screens",
    kind: "screens",
    name: "Screens",
    chatIds: [],
    root: frameNode("screens-root", "Screens", [
      screenFrame("sign-in", "Sign in", [text("sign-in-title", "Welcome back", { color: "color.ink", font: "type.body" })]),
      screenFrame("basket", "Basket", [text("basket-title", "Your basket")]),
      screenFrame("pay", "Pay", [text("pay-title", "Pay now", { color: "color.ink" }), instance("pay-button", "Button / Primary")]),
      screenFrame("blank", "Blank screen", []),
    ]),
  };
  const components: Board = {
    id: "components",
    kind: "components",
    name: "Components",
    chatIds: [],
    root: frameNode("components-root", "Components", [frameNode("button", "Button / Primary", [text("button-label", "Label", { color: "color.ink" })], { w: 200, h: 48 })]),
  };
  const handoff: Board = {
    id: "handoff",
    kind: "handoff",
    name: "Handoff",
    chatIds: [],
    root: frameNode("handoff-root", "Handoff", [
      frameNode("own-a", "Notes", [text("own-a-text", "Read me first")], { w: 300, h: 200 }),
      frameNode("own-b", "Checklist", [text("own-b-text", "Before you build")], { w: 300, h: 200 }),
    ]),
    layout: { "own-a": { x: 0, y: 0 }, "own-b": { x: 500, y: 0 } },
  };
  const base = makeProject().brain;
  return makeProject({
    boards: [screens, components, handoff],
    brain: {
      ...base,
      rules: ["Keep every screen plain."],
      tokens: {
        color: { ink: { light: "#111111", dark: "#eeeeee" } },
        space: { "4": 16 },
        radius: { card: 12 },
        type: { body: { family: "Inter, sans-serif", size: 14, weight: 400, lineHeight: 20 } },
      },
      componentMap: [{ designComponent: "Button / Primary", codePath: "src/ui/Button.tsx", exportName: "Button", propMap: {} }],
    },
  });
}

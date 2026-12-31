import type { EditStep } from "@atelier/schema";

// The shapes of the two small files that sit next to atelier.json. They are untrusted input: anyone sharing
// the folder could have written them, so everything is checked and capped when it is read (see agent-validate.ts).

export const AGENT_FILE = "atelier.agent.json";
export const AGENT_LOCK_FILE = "atelier.agent.json.lock";
export const SELECTION_FILE = "atelier.selection.json";

export const AGENT_LIMITS = {
  requests: 100,
  suggestions: 100,
  activity: 200,
  /** The whole file. Oldest finished entries go first when a write would pass it. */
  fileBytes: 4 * 1024 * 1024,
  /** The steps of one suggestion or activity entry. Activity over this keeps no steps; a suggestion over it is refused. */
  stepsBytes: 64 * 1024,
  stepsPerEntry: 500,
  requestText: 2000,
  note: 2000,
  title: 200,
  reason: 2000,
  summary: 200,
  name: 200, // a node name or an agent name as stored; an agent name is shortened to 60 whenever it is read or written
  id: 200, // ids of requests, suggestions and activity
  nodeRef: 1000, // a board or node id (the schema puts no limit on them)
  nodeIds: 200,
  selectionBytes: 64 * 1024,
} as const;

export const AGENT_NAME_MAX = 60;

/** The models a request can ask for. These are the `claude --model` aliases, so each one follows the newest model of its kind. */
export const AGENT_MODELS = ["haiku", "sonnet", "opus"] as const;
export type AgentModel = (typeof AGENT_MODELS)[number];

export type AgentBy = { kind: "person" } | { kind: "agent"; name: string };
export type RequestStatus = "queued" | "working" | "done" | "cancelled";
export type SuggestionStatus = "pending" | "accepted" | "dismissed";
export type ActivityVia = "edit" | "suggestion" | "patch";

export type AgentRequest = {
  id: string;
  createdAt: string;
  updatedAt: string;
  boardId: string;
  selection: { nodeId: string; name: string } | null;
  text: string;
  status: RequestStatus;
  /** The model Atelier runs this request with. Absent on requests typed before the picker existed, and on ones a person hands to their own Claude Code. */
  model?: AgentModel | undefined;
  by?: string | undefined;
  note?: string | undefined;
};

export type AgentSuggestion = {
  id: string;
  requestId?: string | undefined;
  boardId: string;
  nodeId: string;
  title: string;
  reason: string;
  steps: EditStep[];
  status: SuggestionStatus;
  by: string;
  createdAt: string;
  decidedAt?: string | undefined;
};

export type AgentActivity = {
  id: string;
  at: string;
  by: AgentBy;
  boardId: string;
  nodeIds: string[];
  summary: string;
  /** null = too large to keep, so this entry can't be reverted. */
  steps: EditStep[] | null;
  via: ActivityVia;
  revertedAt?: string | undefined;
};

export type AgentFile = {
  version: 1;
  requests: AgentRequest[];
  suggestions: AgentSuggestion[];
  activity: AgentActivity[];
};

/** What the person has selected right now. Written by the app only, and cleared when the project closes. */
export type Selection = {
  boardId: string;
  artboardId: string | null;
  nodeId: string | null;
  name: string | null;
  updatedAt: string;
};

/** What `logActivity` takes: the id and the time are made when they are left out. */
export type ActivityInput = Omit<AgentActivity, "id" | "at"> & { id?: string; at?: string };

export type ReadAgentResult =
  | { status: "ok"; data: AgentFile; revision: string }
  | { status: "missing" }
  | { status: "broken"; message: string };

export const emptyAgentFile = (): AgentFile => ({ version: 1, requests: [], suggestions: [], activity: [] });

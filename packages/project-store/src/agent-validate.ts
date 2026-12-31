import { EditStep, MAX_NODE_DEPTH, nodeDepthExceeds } from "@atelier/schema";
import { cleanAgentName } from "./agent-text.ts";
import {
  AGENT_LIMITS,
  AGENT_MODELS,
  type ActivityVia,
  type AgentActivity,
  type AgentBy,
  type AgentModel,
  type AgentFile,
  type AgentRequest,
  type AgentSuggestion,
  type RequestStatus,
  type Selection,
  type SuggestionStatus,
} from "./agent-types.ts";

// A strict reader for untrusted files: unknown keys are refused, every string and list has a cap, and the first
// thing wrong is named by its place in the file (never by its value, so nothing from the file is echoed).
// Written by hand because this package does not depend on zod; the edit steps themselves are checked by the
// schema package's own EditStep validator.

class Invalid extends Error {}
const fail = (path: string, why: string): never => {
  throw new Invalid(`${path}: ${why}`);
};

/** Deep enough for a node tree (64 levels) wrapped in a step, a suggestion and the file. Checked without recursion. */
const MAX_JSON_DEPTH = MAX_NODE_DEPTH * 4 + 16;

export function jsonTooDeep(root: unknown): boolean {
  const stack: Array<[unknown, number]> = [[root, 1]];
  let visited = 0;
  while (stack.length > 0) {
    const [value, depth] = stack.pop()!;
    if (typeof value !== "object" || value === null) continue;
    if (depth > MAX_JSON_DEPTH || ++visited > 2_000_000) return true; // a cycle or a shared sub-tree blown up is "too deep" too
    for (const item of Array.isArray(value) ? value : Object.values(value)) stack.push([item, depth + 1]);
  }
  return false;
}

type Obj = Record<string, unknown>;

function object(v: unknown, path: string, required: readonly string[], optional: readonly string[] = []): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(path, "must be an object");
  const o = v as Obj;
  for (const key of Object.keys(o)) if (!required.includes(key) && !optional.includes(key)) fail(`${path}.${key}`, "isn't expected here");
  for (const key of required) if (!Object.hasOwn(o, key)) fail(`${path}.${key}`, "is missing");
  return o;
}

function text(v: unknown, path: string, min: number, max: number): string {
  if (typeof v !== "string") return fail(path, "must be text");
  if (v.length < min) return fail(path, min === 1 ? "can't be empty" : "is too short");
  if (v.length > max) return fail(path, "is too long");
  return v;
}

function when(v: unknown, path: string): string {
  const s = text(v, path, 1, 40);
  if (Number.isNaN(Date.parse(s))) fail(path, "isn't a date");
  return s;
}

function oneOf<T extends string>(v: unknown, path: string, allowed: readonly T[]): T {
  if (typeof v !== "string" || !allowed.includes(v as T)) return fail(path, "isn't one of the allowed values");
  return v as T;
}

function list(v: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(v)) return fail(path, "must be a list");
  if (v.length > max) return fail(path, "has too many entries");
  return v;
}

const present = (o: Obj, key: string): boolean => Object.hasOwn(o, key) && o[key] !== undefined;

function steps(v: unknown, path: string): EditStep[] {
  const raw = list(v, path, AGENT_LIMITS.stepsPerEntry);
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > AGENT_LIMITS.stepsBytes) fail(path, "is too large");
  return raw.map((step, i) => {
    const at = `${path}.${i}`;
    // Zod recurses into nodes, so a tree nested too deep is turned away before it sees it.
    const parts = typeof step === "object" && step !== null ? [(step as Obj)["node"], (step as Obj)["before"], (step as Obj)["after"]] : [];
    if (parts.some((p) => nodeDepthExceeds({ boards: [{ root: p }] }, MAX_NODE_DEPTH))) fail(at, "is nested too deeply");
    const parsed = EditStep.safeParse(step);
    if (!parsed.success) return fail(at, "isn't a valid edit step");
    return parsed.data;
  });
}

const ref = (v: unknown, path: string) => text(v, path, 1, AGENT_LIMITS.nodeRef);
const idText = (v: unknown, path: string) => text(v, path, 1, AGENT_LIMITS.id);

function by(v: unknown, path: string): AgentBy {
  if (typeof v === "object" && v !== null && !Array.isArray(v) && (v as Obj)["kind"] === "person") {
    object(v, path, ["kind"]);
    return { kind: "person" };
  }
  const o = object(v, path, ["kind", "name"]);
  oneOf(o["kind"], `${path}.kind`, ["agent"]);
  return { kind: "agent", name: cleanAgentName(text(o["name"], `${path}.name`, 0, AGENT_LIMITS.name)) };
}

function request(v: unknown, path: string): AgentRequest {
  const o = object(v, path, ["id", "createdAt", "updatedAt", "boardId", "selection", "text", "status"], ["by", "note", "model"]);
  let selection: AgentRequest["selection"] = null;
  if (o["selection"] !== null) {
    const s = object(o["selection"], `${path}.selection`, ["nodeId", "name"]);
    selection = { nodeId: ref(s["nodeId"], `${path}.selection.nodeId`), name: text(s["name"], `${path}.selection.name`, 0, AGENT_LIMITS.name) };
  }
  const out: AgentRequest = {
    id: idText(o["id"], `${path}.id`),
    createdAt: when(o["createdAt"], `${path}.createdAt`),
    updatedAt: when(o["updatedAt"], `${path}.updatedAt`),
    boardId: ref(o["boardId"], `${path}.boardId`),
    selection,
    text: text(o["text"], `${path}.text`, 1, AGENT_LIMITS.requestText),
    status: oneOf<RequestStatus>(o["status"], `${path}.status`, ["queued", "working", "done", "cancelled"]),
  };
  if (present(o, "by")) out.by = cleanAgentName(text(o["by"], `${path}.by`, 0, AGENT_LIMITS.name));
  if (present(o, "note")) out.note = text(o["note"], `${path}.note`, 0, AGENT_LIMITS.note);
  if (present(o, "model")) out.model = oneOf<AgentModel>(o["model"], `${path}.model`, AGENT_MODELS);
  return out;
}

function suggestion(v: unknown, path: string): AgentSuggestion {
  const o = object(v, path, ["id", "boardId", "nodeId", "title", "reason", "steps", "status", "by", "createdAt"], ["requestId", "decidedAt"]);
  const out: AgentSuggestion = {
    id: idText(o["id"], `${path}.id`),
    boardId: ref(o["boardId"], `${path}.boardId`),
    nodeId: ref(o["nodeId"], `${path}.nodeId`),
    title: text(o["title"], `${path}.title`, 0, AGENT_LIMITS.title),
    reason: text(o["reason"], `${path}.reason`, 0, AGENT_LIMITS.reason),
    steps: steps(o["steps"], `${path}.steps`),
    status: oneOf<SuggestionStatus>(o["status"], `${path}.status`, ["pending", "accepted", "dismissed"]),
    by: cleanAgentName(text(o["by"], `${path}.by`, 0, AGENT_LIMITS.name)),
    createdAt: when(o["createdAt"], `${path}.createdAt`),
  };
  if (present(o, "requestId")) out.requestId = idText(o["requestId"], `${path}.requestId`);
  if (present(o, "decidedAt")) out.decidedAt = when(o["decidedAt"], `${path}.decidedAt`);
  return out;
}

function activity(v: unknown, path: string): AgentActivity {
  const o = object(v, path, ["id", "at", "by", "boardId", "nodeIds", "summary", "steps", "via"], ["revertedAt"]);
  const out: AgentActivity = {
    id: idText(o["id"], `${path}.id`),
    at: when(o["at"], `${path}.at`),
    by: by(o["by"], `${path}.by`),
    boardId: ref(o["boardId"], `${path}.boardId`),
    nodeIds: list(o["nodeIds"], `${path}.nodeIds`, AGENT_LIMITS.nodeIds).map((id, i) => ref(id, `${path}.nodeIds.${i}`)),
    summary: text(o["summary"], `${path}.summary`, 0, AGENT_LIMITS.summary),
    steps: o["steps"] === null ? null : steps(o["steps"], `${path}.steps`),
    via: oneOf<ActivityVia>(o["via"], `${path}.via`, ["edit", "suggestion", "patch"]),
  };
  if (present(o, "revertedAt")) out.revertedAt = when(o["revertedAt"], `${path}.revertedAt`);
  return out;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string; newer?: number };

/** Checks a value that was parsed from JSON (or built by a caller about to write it). Never throws. */
export function parseAgentData(raw: unknown): Parsed<AgentFile> {
  try {
    if (jsonTooDeep(raw)) return { ok: false, message: "it is nested too deeply" };
    const top = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Obj) : null;
    const version = top?.["version"];
    if (typeof version === "number" && version > 1) return { ok: false, message: "it was made by a newer version of Atelier", newer: version };
    const o = object(raw, "(file)", ["version", "requests", "suggestions", "activity"]);
    if (o["version"] !== 1) return fail("version", "isn't a version Atelier knows");
    return {
      ok: true,
      value: {
        version: 1,
        requests: list(o["requests"], "requests", AGENT_LIMITS.requests).map((r, i) => request(r, `requests.${i}`)),
        suggestions: list(o["suggestions"], "suggestions", AGENT_LIMITS.suggestions).map((s, i) => suggestion(s, `suggestions.${i}`)),
        activity: list(o["activity"], "activity", AGENT_LIMITS.activity).map((a, i) => activity(a, `activity.${i}`)),
      },
    };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, message: e.message };
    return { ok: false, message: "it isn't in a form Atelier can read" }; // e.g. a cycle that made JSON.stringify throw
  }
}

/** Checks the selection file's contents. Anything wrong is a plain `null` from the reader, so this only says whether it is usable. */
export function parseSelectionData(raw: unknown): Parsed<Selection> {
  try {
    if (jsonTooDeep(raw)) return { ok: false, message: "it is nested too deeply" };
    const o = object(raw, "(file)", ["boardId", "artboardId", "nodeId", "name", "updatedAt"]);
    const optionalRef = (v: unknown, path: string) => (v === null ? null : ref(v, path));
    return {
      ok: true,
      value: {
        boardId: ref(o["boardId"], "boardId"),
        artboardId: optionalRef(o["artboardId"], "artboardId"),
        nodeId: optionalRef(o["nodeId"], "nodeId"),
        name: o["name"] === null ? null : text(o["name"], "name", 0, AGENT_LIMITS.name),
        updatedAt: when(o["updatedAt"], "updatedAt"),
      },
    };
  } catch (e) {
    return { ok: false, message: e instanceof Invalid ? e.message : "it isn't in a form Atelier can read" };
  }
}

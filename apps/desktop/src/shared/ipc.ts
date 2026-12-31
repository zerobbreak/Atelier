import { z } from "zod";
import { BOARD_LIMITS, BoardKind, BoardLink, ProjectName, type Board, type BoardOperation, type Project } from "@atelier/schema";
import type { RunProgress } from "./progress.ts";
import type { HandoffApi } from "./handoff-ipc.ts";
import { MODEL_IDS, type ModelId } from "./models.ts";

export type AuthStatus =
  | { state: "cli-missing" }
  | { state: "signed-out" }
  | { state: "wrong-method"; authMethod: string } // signed in, but not with a claude.ai subscription
  | { state: "signed-in"; email: string | null; plan: string | null; expiresAt: string | null }
  | { state: "error"; message: string };

/** The person's Atelier account (Neon Auth). Separate from the Claude sign-in above. */
export type AccountUser = { id: string; email: string; name: string; emailVerified: boolean };

export type AccountStatus =
  | { state: "not-configured" } // this build has no Neon Auth URL
  | { state: "signed-out" }
  | { state: "signed-in"; user: AccountUser }
  | { state: "error"; message: string }; // e.g. offline; safe to show

/** A round trip renderer -> main -> Atelier's Neon Function -> Postgres, as the signed-in user. */
export type ApiHealth =
  | { state: "not-configured" }
  | { state: "signed-out" }
  | { state: "ok"; userId: string; database: string; serverVersion: string; latencyMs: number }
  | { state: "error"; message: string };

/** A Claude artifact link attached to a project. The details are only what the person pasted; nothing is fetched from Claude. */
export type LinkedArtifact = { id: string; claudeId: string; url: string; title: string | null; addedAt: string };

/** Artifact links live in the project's own atelier.json, so there is no account or network state. */
export type ArtifactsList = { state: "ok"; items: LinkedArtifact[] } | { state: "error"; message: string }; // safe to show

/** A project main created or opened, plus the folder path main accepts back (and keeps in the recent list). */
export type OpenedProject = { project: Project; path: string };

export type RecentProject = { name: string; path: string; openedAt: string };

/**
 * What is on disk in a watched project's atelier.json. `path` is exactly the string given to `watch`, so the
 * renderer can ignore events for another project. On "error" the last good project stays valid.
 *
 * `seq` orders everything main reports (these events, `watch()`, and every EditResult): a higher number means
 * main learned of it later in a way that can't be older. The renderer ignores any change or result whose `seq`
 * is lower than the last one it applied. `revision` names the exact file contents (it is also in EditResult).
 * Main always sets both; they are optional in the type only so callers that build a change by hand still compile.
 * A change without a `seq` is always applied.
 */
export type ProjectChange =
  | { path: string; state: "ok"; project: Project; revision?: string; seq?: number }
  | { path: string; state: "error"; message: string; seq?: number }; // safe to show

/** One change to a project. Board operations are checked by the edit engine; the renderer never sends steps. */
export type ProjectEdit =
  | { type: "board"; boardId: string; operations: BoardOperation[] }
  | { type: "create-board"; kind: BoardKind; name: string }
  | { type: "add-link"; link: BoardLink }
  | { type: "remove-link"; link: BoardLink };

/** A plain label of the next step in each direction (null = nothing to undo or redo), for tooltips. */
export type EditHistory = { undo: string | null; redo: string | null };

/**
 * What an edit, undo or redo leaves on disk. Apply it only if `seq` is not lower than the last `seq` you applied
 * (see ProjectChange). `warnings` are the engine's notes about parts that won't show as intended.
 * A rejected undo or redo carries no history: ask `history()` afterwards, because the step may have been dropped.
 */
export type EditResult = {
  project: Project;
  warnings: { nodeId: string; message: string }[];
  history: EditHistory;
  createdBoardId?: string;
  revision: string;
  seq: number;
};

// ---- the agent loop ----
// Requests the person makes, suggestions and edits the person's own Claude Code makes, and what is selected now.
// All of it lives in atelier.agent.json next to the project; the renderer only ever sees these plain shapes (never steps).

/** Who made a change. An agent's name is the one its MCP client reported, cleaned up and at most 60 characters. */
export type AgentBy = { kind: "person" } | { kind: "agent"; name: string };

export type AgentRequestInfo = {
  id: string;
  createdAt: string;
  updatedAt: string;
  boardId: string;
  /** The node the person had selected, named as the project names it now (not as the renderer said). */
  selection: { nodeId: string; name: string } | null;
  text: string;
  status: "queued" | "working" | "done" | "cancelled";
  /** The model Atelier runs it with. Absent on requests made before the picker, or left for the person's own Claude Code. */
  model?: ModelId;
  /** True while Atelier itself is running Claude for this request (or has it waiting its turn behind another). Never read from the file. */
  running?: boolean;
  /** What Claude is doing right now, while Atelier is running it. Never read from the file. */
  progress?: RunProgress;
  by?: string;
  note?: string;
};

export type AgentSuggestionInfo = {
  id: string;
  requestId?: string;
  boardId: string;
  nodeId: string;
  title: string;
  reason: string;
  by: string;
  createdAt: string;
  status: "pending" | "accepted" | "dismissed";
  decidedAt?: string;
  /** What accepting would do, in plain words, one line each (at most 12). */
  changes: string[];
  /** Why a pending suggestion no longer fits the project as it is now, or null when it still does (or is decided). */
  stale: string | null;
};

export type AgentActivityInfo = {
  id: string;
  at: string;
  by: AgentBy;
  boardId: string;
  nodeIds: string[];
  summary: string;
  via: "edit" | "suggestion" | "patch";
  /** False when it was reverted already, or was too large to keep its steps. */
  canRevert: boolean;
  revertedAt?: string;
};

/** Lists are in the order they were added (oldest first). `broken`: the file can't be used and was left alone; `reset` starts a new one. */
export type AgentState =
  | { status: "ok"; requests: AgentRequestInfo[]; suggestions: AgentSuggestionInfo[]; activity: AgentActivityInfo[] }
  | { status: "broken"; message: string }; // safe to show

/** Sent when atelier.agent.json changes on disk, whoever changed it. A project change alone sends nothing: call `state` again then, because `stale` depends on the project. */
export type AgentChange = { projectPath: string; state: AgentState };

export type AgentSelectionInput =
  | { projectPath: string; boardId: string; artboardId: string | null; nodeId: string | null }
  | { projectPath: string; boardId: null };

export interface AtelierApi {
  auth: {
    status(): Promise<AuthStatus>;
    login(): Promise<AuthStatus>; // spawns `claude auth login --claudeai`, polls status, resolves on signed-in / cancel / 5 min timeout
    cancelLogin(): Promise<void>;
    onLoginUrl(cb: (url: string) => void): () => void; // if the CLI prints a sign-in URL, show it as a fallback link
  };
  projects: {
    listRecent(): Promise<RecentProject[]>;
    pickFolder(): Promise<string | null>; // native folder dialog
    create(input: { name: string; parentDir: string }): Promise<OpenedProject>;
    open(path: string): Promise<OpenedProject>; // path = project folder
    saveBrain(input: { projectPath: string; brain: BrainEdit }): Promise<Project>; // returns the saved project; rejects with a UserFacingError message. No seq.
    edit(input: { projectPath: string; edit: ProjectEdit }): Promise<EditResult>; // applies, saves and records for undo; rejects with a UserFacingError message
    undo(projectPath: string): Promise<EditResult>; // rejects with a plain message if there is nothing to undo or the step no longer fits
    redo(projectPath: string): Promise<EditResult>;
    history(projectPath: string): Promise<EditHistory>; // always resolves; call it after a rejected undo or redo
    watch(path: string): Promise<ProjectChange>; // starts watching (replacing any earlier watch of this window) and returns what is on disk now
    unwatch(): Promise<void>; // always resolves
    onChanged(cb: (change: ProjectChange) => void): () => void; // atelier.json changed on disk; returns unsubscribe
  };
  agent: {
    state(projectPath: string): Promise<AgentState>; // rejects only when the project isn't open in this window
    onChanged(cb: (change: AgentChange) => void): () => void; // returns unsubscribe
    ask(input: { projectPath: string; boardId: string; nodeId: string | null; text: string; model?: ModelId }): Promise<AgentState>; // adds a queued request and starts Claude on it with that model (default Sonnet)
    cancelRequest(input: { projectPath: string; id: string }): Promise<AgentState>; // only while queued or working; stops Claude if Atelier is running it
    run(input: { projectPath: string; id: string; model?: ModelId }): Promise<AgentState>; // runs (or retries) a queued request, never one that is being worked on. Rejects with a plain message when it can't start
    preview(input: { projectPath: string; id: string }): Promise<{ board: Board }>; // the board as it would be; nothing is saved
    accept(input: { projectPath: string; id: string }): Promise<{ result: EditResult; agent: AgentState }>; // rejects with a plain message when it no longer fits; it then stays pending
    dismiss(input: { projectPath: string; id: string }): Promise<AgentState>;
    revert(input: { projectPath: string; id: string }): Promise<{ result: EditResult; agent: AgentState }>;
    setSelection(input: AgentSelectionInput): Promise<void>; // debounced in main (150 ms, latest wins); boardId null clears it
    reset(projectPath: string): Promise<AgentState>; // only does anything to a broken file: sets it aside and starts a new one
  };
  account: {
    status(): Promise<AccountStatus>; // restores a saved session
    signUp(input: SignUpInput): Promise<AccountStatus>; // rejects with a UserFacingError message on failure
    signIn(input: SignInInput): Promise<AccountStatus>;
    signOut(): Promise<AccountStatus>; // always resolves; local session is cleared even if offline
  };
  api: {
    health(): Promise<ApiHealth>;
  };
  artifacts: {
    list(projectPath: string): Promise<ArtifactsList>; // projectPath = project folder; main reads the id from atelier.json
    add(input: { projectPath: string; url: string; title?: string }): Promise<LinkedArtifact>; // rejects with a UserFacingError message
    remove(input: { projectPath: string; artifactId: string }): Promise<void>; // rejects with a UserFacingError message
  };
  /** Hand a screen to another agent: pictures, details and a prompt in a package folder, optionally opened in an agent. */
  handoff: HandoffApi;
  openExternal(url: string): Promise<void>; // https only, validated in main
}

export { CHANNELS, INVOKE_CHANNELS, type Channel } from "./channels.ts";

// Pure string checks (no node:path) so this file also typechecks in the renderer project.
// Absolute means a drive path (C:\ or C:/) or a POSIX path (/...).
// Network and device paths (\\host\share, //host, \\?\, \\.\) are refused: opening one makes
// Windows authenticate to that host over SMB, which leaks NTLM credentials to whoever runs it.
const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\/(?![\\/]))/;

const absolutePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.includes("\u0000"), "Path must not contain NUL bytes")
  .refine((p) => ABSOLUTE_PATH.test(p), "Path must be absolute")
  .refine((p) => !p.split(/[\\/]/).includes(".."), "Path must not contain .. segments");

// Zod input schemas, one per handler that takes input. Parsed in main, never trusted from the renderer.
export const createProjectInputSchema = z
  .object({
    name: ProjectName,
    parentDir: absolutePathSchema,
  })
  .strict();
export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;

export const openProjectInputSchema = absolutePathSchema;

// Neon Auth limits, checked against the live service: password 8 to 128 characters.
const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
const passwordSchema = z.string().min(8).max(128);

export const signUpInputSchema = z
  .object({ name: z.string().trim().min(1).max(80), email: emailSchema, password: passwordSchema })
  .strict();
export type SignUpInput = z.input<typeof signUpInputSchema>;

export const signInInputSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict();
export type SignInInput = z.input<typeof signInInputSchema>;

const IPV4 = /^\d+(?:\.\d+){3}$/;

/** https only, no credentials, a real public-looking hostname. Output is the normalised href. */
export const openExternalInputSchema = z
  .string()
  .max(2048)
  .refine((value) => {
    // Require the literal "https://" prefix: URL would also accept "https:evil.com".
    if (!/^https:\/\//i.test(value)) return false;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    if (url.protocol !== "https:") return false;
    if (url.username !== "" || url.password !== "") return false;
    const host = url.hostname.toLowerCase();
    if (!host.includes(".")) return false;
    if (host.startsWith("[") || IPV4.test(host)) return false; // IP literals
    if (host === "localhost" || host.endsWith(".localhost")) return false;
    return true;
  }, "Only plain https URLs to public hostnames may be opened externally")
  .transform((value) => new URL(value).href);

const CLAUDE_ARTIFACT_URL = /^https:\/\/claude\.ai\/artifact\/([A-Za-z0-9-]{8,64})(?:[?#].*)?$/; // same rule as apps/api artifact-link.ts

/**
 * The one rule for a Claude artifact link, mirrored by the Function: the literal `https://` prefix, host exactly
 * `claude.ai` (no credentials, no port), path `/artifact/<id>` with a plain id. Query and hash are ignored.
 * Checked on the raw text, because `new URL` would also accept `https:claude.ai/...`, drop a `:443` port and
 * normalise `..` segments. Returns the id and the canonical URL, or null.
 */
export function parseClaudeArtifactUrl(raw: string): { claudeId: string; url: string } | null {
  const match = CLAUDE_ARTIFACT_URL.exec(raw);
  const claudeId = match?.[1];
  return claudeId ? { claudeId, url: `https://claude.ai/artifact/${claudeId}` } : null;
}

export const artifactUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => parseClaudeArtifactUrl(value) !== null, "Not a claude.ai artifact link")
  .transform((value) => parseClaudeArtifactUrl(value)!.url);

// An empty title means "no title".
// C0/C1 controls, bidi overrides and isolates, line/paragraph separators. Same rule as apps/api.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const artifactTitleSchema = z
  .string()
  .trim()
  .max(200)
  .refine((t) => !CONTROL_CHARS.test(t), "Title can't contain control characters")
  .optional()
  .transform((t) => (t ? t : undefined));

export const artifactsListInputSchema = absolutePathSchema;
export const artifactsAddInputSchema = z
  .object({ projectPath: absolutePathSchema, url: artifactUrlSchema, title: artifactTitleSchema })
  .strict();
export const artifactsRemoveInputSchema = z.object({ projectPath: absolutePathSchema, artifactId: z.uuid() }).strict();

// ---- project brain ----

// Limits for what the brain editor may save. Generous for real use, small enough that atelier.json stays readable.
export const BRAIN_LIMITS = {
  text: 1000, // brand, audience
  rules: 50,
  rule: 300,
  tokensPerGroup: 200,
  tokenName: 40,
  family: 100,
} as const;

/** A token name is one segment of a TokenRef (e.g. the "ink" in "color.ink"). */
export const TOKEN_NAME = /^[a-zA-Z0-9][a-zA-Z0-9-]*$/;
/** #rgb, #rgba, #rrggbb or #rrggbbaa. */
export const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

const brainText = z
  .string()
  .trim()
  .max(BRAIN_LIMITS.text)
  .refine((t) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(t), "No control characters");
const tokenName = z.string().max(BRAIN_LIMITS.tokenName).regex(TOKEN_NAME);
const tokenMap = <T extends z.ZodType>(value: T) =>
  z
    .record(tokenName, value)
    .refine((m) => Object.keys(m).length <= BRAIN_LIMITS.tokensPerGroup, "Too many tokens");
const px = z.number().finite().min(0).max(2000);

export const brainEditSchema = z
  .object({
    brand: brainText,
    audience: brainText,
    rules: z
      .array(z.string().trim().min(1).max(BRAIN_LIMITS.rule))
      .max(BRAIN_LIMITS.rules),
    tokens: z
      .object({
        color: tokenMap(z.object({ light: z.string().regex(HEX_COLOR), dark: z.string().regex(HEX_COLOR) }).strict()),
        space: tokenMap(px),
        radius: tokenMap(px),
        type: tokenMap(
          z
            .object({
              family: z.string().trim().min(1).max(BRAIN_LIMITS.family),
              size: z.number().finite().min(1).max(400),
              weight: z.number().int().min(100).max(900),
              lineHeight: z.number().finite().min(0).max(800),
            })
            .strict(),
        ),
      })
      .strict(),
  })
  .strict();
/** Everything in the brain the person edits. The component map is left alone (design-to-code fills it). */
export type BrainEdit = z.input<typeof brainEditSchema>;

export const projectsSaveBrainInputSchema = z
  .object({ projectPath: absolutePathSchema, brain: brainEditSchema })
  .strict();

// ---- project edits ----

/** The whole edit message may not be bigger than this (about 2 MB of text). */
export const MAX_EDIT_BYTES = 2 * 1024 * 1024;

// `operations` stays unknown here on purpose: Zod would recurse into nested nodes before anything has checked their
// depth. The edit engine validates each operation (and the depth) itself, with messages that name the operation.
export const projectEditSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("board"),
      boardId: z.string().min(1).max(1000),
      operations: z.array(z.unknown()).min(1).max(BOARD_LIMITS.opsPerPatch),
    })
    .strict(),
  z
    .object({ type: z.literal("create-board"), kind: BoardKind, name: z.string().trim().min(1).max(BOARD_LIMITS.nameLength) })
    .strict(),
  z.object({ type: z.literal("add-link"), link: BoardLink }).strict(),
  z.object({ type: z.literal("remove-link"), link: BoardLink }).strict(),
]);
/** What main hands the session after parsing: like ProjectEdit, but the operations are still unchecked. */
export type ProjectEditInput = z.output<typeof projectEditSchema>;

export const projectsEditInputSchema = z.object({ projectPath: absolutePathSchema, edit: projectEditSchema }).strict();

// ---- agent input ----

const nodeRef = z.string().min(1).max(1000);
export const AGENT_REQUEST_TEXT_MAX = 2000;

export const agentStateInputSchema = absolutePathSchema;
export const agentAskInputSchema = z
  .object({
    projectPath: absolutePathSchema,
    boardId: nodeRef,
    nodeId: nodeRef.nullable(),
    text: z.string().min(1).max(AGENT_REQUEST_TEXT_MAX * 2),
    model: z.enum(MODEL_IDS).optional(), // only the three known aliases ever reach a command line
  })
  .strict(); // the text is trimmed and cleaned in main; the generous cap here only keeps absurd input out
export const agentIdInputSchema = z.object({ projectPath: absolutePathSchema, id: z.string().min(1).max(200) }).strict();
export const agentRunInputSchema = z.object({ projectPath: absolutePathSchema, id: z.string().min(1).max(200), model: z.enum(MODEL_IDS).optional() }).strict();
export const agentSelectionInputSchema = z.union([
  z.object({ projectPath: absolutePathSchema, boardId: nodeRef, artboardId: nodeRef.nullable(), nodeId: nodeRef.nullable() }).strict(),
  z.object({ projectPath: absolutePathSchema, boardId: z.null() }).strict(),
]);

/** Handlers with no input still reject stray arguments from the renderer. */
export const noInputSchema = z.tuple([]);

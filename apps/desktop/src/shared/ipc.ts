import { z } from "zod";
import { ProjectName, type Project } from "@atelier/schema";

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
 */
export type ProjectChange =
  | { path: string; state: "ok"; project: Project }
  | { path: string; state: "error"; message: string }; // safe to show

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
    saveBrain(input: { projectPath: string; brain: BrainEdit }): Promise<Project>; // returns the saved project; rejects with a UserFacingError message
    watch(path: string): Promise<ProjectChange>; // starts watching (replacing any earlier watch of this window) and returns what is on disk now
    unwatch(): Promise<void>; // always resolves
    onChanged(cb: (change: ProjectChange) => void): () => void; // atelier.json changed on disk; returns unsubscribe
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

/** Handlers with no input still reject stray arguments from the renderer. */
export const noInputSchema = z.tuple([]);

import { z } from "zod";

// Strictness: every object schema uses `.strict()` so unknown keys are rejected
// (a typo or a file written by a newer Atelier fails loudly instead of being
// silently dropped on the next save). Nothing is deliberately lenient except
// `Node.style`, `Node.component.props` and `Tokens` maps, which are open
// records by design (design doc section 8).

/** A reference into the token table, e.g. "space.4" or "color.ink". */
export const TokenRef = z.string().regex(/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9-]+)+$/);
export type TokenRef = z.infer<typeof TokenRef>;

export const ProjectName = z.string().trim().min(1).max(80);

export const Tokens = z
  .object({
    color: z.record(z.string(), z.object({ light: z.string(), dark: z.string() }).strict()),
    space: z.record(z.string(), z.number()),
    radius: z.record(z.string(), z.number()),
    type: z.record(
      z.string(),
      z
        .object({
          family: z.string(),
          size: z.number(),
          weight: z.number(),
          lineHeight: z.number(),
        })
        .strict(),
    ),
  })
  .strict();
export type Tokens = z.infer<typeof Tokens>;

export const ComponentMapping = z
  .object({
    designComponent: z.string(),
    codePath: z.string(),
    exportName: z.string(),
    propMap: z.record(z.string(), z.string()),
  })
  .strict();
export type ComponentMapping = z.infer<typeof ComponentMapping>;

export const ProjectBrain = z
  .object({
    brand: z.string(),
    audience: z.string(),
    rules: z.array(z.string()),
    tokens: Tokens,
    componentMap: z.array(ComponentMapping),
  })
  .strict();
export type ProjectBrain = z.infer<typeof ProjectBrain>;

export const BoardKind = z.enum(["research", "flow", "screens", "components", "handoff"]);
export type BoardKind = z.infer<typeof BoardKind>;

const SizeValue = z.union([z.literal("hug"), z.literal("fill"), z.number()]);
const NodeState = z.enum(["hover", "focus", "disabled", "loading", "empty", "error"]);
const Breakpoint = z.enum(["sm", "md", "lg"]);

export type Node = {
  id: string;
  type: "frame" | "text" | "component" | "slot";
  name: string;
  layout?: {
    mode: "row" | "column" | "grid";
    gap: TokenRef;
    padding: TokenRef;
    align: string;
    wrap: boolean;
  };
  size: { w: "hug" | "fill" | number; h: "hug" | "fill" | number };
  style: Record<string, TokenRef | string | number>;
  component?: { ref: string; variant?: string; props?: Record<string, unknown> };
  text?: string;
  states?: Partial<Record<z.infer<typeof NodeState>, Partial<Node>>>;
  responsive?: Partial<Record<z.infer<typeof Breakpoint>, Partial<Node>>>;
  a11y?: { role?: string; label?: string };
  children: Node[];
};

const nodeShape = {
  id: z.string(),
  type: z.enum(["frame", "text", "component", "slot"]),
  name: z.string(),
  layout: z
    .object({
      mode: z.enum(["row", "column", "grid"]),
      gap: TokenRef,
      padding: TokenRef,
      align: z.string(),
      wrap: z.boolean(),
    })
    .strict()
    .optional(),
  size: z.object({ w: SizeValue, h: SizeValue }).strict(),
  // TokenRef is a subset of string, so this is effectively string | number.
  style: z.record(z.string(), z.union([z.string(), z.number()])),
  component: z
    .object({
      ref: z.string(),
      variant: z.string().optional(),
      props: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()
    .optional(),
  text: z.string().optional(),
  a11y: z.object({ role: z.string().optional(), label: z.string().optional() }).strict().optional(),
};

const NodeObject = z
  .object({
    ...nodeShape,
    states: z.partialRecord(NodeState, z.lazy(() => PartialNode)).optional(),
    responsive: z.partialRecord(Breakpoint, z.lazy(() => PartialNode)).optional(),
    children: z.array(z.lazy(() => Node)),
  })
  .strict();
// Partial overrides for `states` / `responsive` are intentionally shallow (design doc section 8: Partial<Node>).
const PartialNode: z.ZodType<Partial<Node>> = NodeObject.partial().strict();

export const Node: z.ZodType<Node> = NodeObject;

/** Largest absolute coordinate an artboard position may have. */
export const MAX_BOARD_COORDINATE = 1_000_000;

/** Where an artboard sits on the canvas. Kept out of `Node` so placement never reaches exported code. */
export const BoardPosition = z
  .object({
    x: z.number().finite().min(-MAX_BOARD_COORDINATE).max(MAX_BOARD_COORDINATE),
    y: z.number().finite().min(-MAX_BOARD_COORDINATE).max(MAX_BOARD_COORDINATE),
  })
  .strict();
export type BoardPosition = z.infer<typeof BoardPosition>;

/** Most arrows one flow board may hold. */
export const MAX_FLOW_EDGES = 500;
export const MAX_FLOW_LABEL_LENGTH = 80;

/** An arrow between two steps of a flow board. `from` and `to` are step node ids. Absent `kind` means "next". */
export const FlowEdge = z
  .object({
    id: z.string(),
    from: z.string(),
    to: z.string(),
    label: z.string().max(MAX_FLOW_LABEL_LENGTH).optional(),
    kind: z.enum(["next", "return"]).optional(),
  })
  .strict();
export type FlowEdge = z.infer<typeof FlowEdge>;

/** The screen a flow step shows: an artboard of a board of kind `screens`. */
export const ScreenRef = z.object({ boardId: z.string(), nodeId: z.string() }).strict();
export type ScreenRef = z.infer<typeof ScreenRef>;

export const Board = z
  .object({
    id: z.string(),
    kind: BoardKind,
    name: z.string(),
    root: Node,
    chatIds: z.array(z.string()),
    // Optional so files written before the canvas existed still open unchanged. Keys are node ids; unknown ids are ignored.
    layout: z.record(z.string(), BoardPosition).optional(),
    // Optional so files written before flows had arrows still open unchanged. Only boards of kind "flow" use it.
    // In a flow board a flow is an artboard and its steps are the artboard's direct children.
    flow: z
      .object({
        edges: z.array(FlowEdge).max(MAX_FLOW_EDGES),
        // Keyed by step node id.
        screens: z.record(z.string(), ScreenRef).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Board = z.infer<typeof Board>;

export const BoardLink = z
  .object({
    from: z.string(),
    to: z.string(),
    kind: z.enum(["references", "uses", "exports"]),
    targetNode: z.string().optional(),
  })
  .strict();
export type BoardLink = z.infer<typeof BoardLink>;

/** The only Claude artifact link shape Atelier stores: https://claude.ai/artifact/<id>, rebuilt from the id. */
export const CLAUDE_ARTIFACT_ID = /^[A-Za-z0-9-]{8,64}$/;

// C0/C1 controls, bidi overrides and isolates, line/paragraph separators.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/** A Claude artifact linked to the project. Only what the person pasted; nothing is fetched from Claude. */
export const ProjectArtifact = z
  .object({
    id: z.string().uuid(),
    claudeId: z.string().regex(CLAUDE_ARTIFACT_ID),
    url: z.string(),
    title: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((t) => !CONTROL_CHARS.test(t))
      .nullable(),
    addedAt: z.string().datetime(),
  })
  .strict()
  .refine((a) => a.url === `https://claude.ai/artifact/${a.claudeId}`, { message: "url must match claudeId", path: ["url"] });
export type ProjectArtifact = z.infer<typeof ProjectArtifact>;

export const MAX_PROJECT_ARTIFACTS = 500;

export const Project = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().uuid(),
    name: ProjectName,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    brain: ProjectBrain,
    boards: z.array(Board),
    links: z.array(BoardLink),
    skills: z.array(z.object({ name: z.string(), agents: z.array(z.string()) }).strict()),
    repo: z.object({ url: z.string(), branch: z.string() }).strict().optional(),
    // Optional so files written before artifacts were stored locally still open unchanged.
    artifacts: z.array(ProjectArtifact).max(MAX_PROJECT_ARTIFACTS).optional(),
  })
  .strict();
export type Project = z.infer<typeof Project>;

/**
 * Pure: the caller supplies `id` and `now` (ISO string). The result is validated
 * with `Project.parse`, so bad input (blank name, bad id, bad timestamp) throws.
 */
export function createEmptyProject(input: { id: string; name: string; now: string }): Project {
  return Project.parse({
    schemaVersion: 1,
    id: input.id,
    name: input.name.trim(),
    createdAt: input.now,
    updatedAt: input.now,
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
  });
}

/** Folder-safe slug. Returns "" when nothing usable is left. */
export function slugifyProjectName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

/** Folder name for a new project: slug, else `project-<id prefix>`; Windows device names get `-project`. */
export function projectFolderName(name: string, id: string): string {
  let folder = slugifyProjectName(name);
  if (folder === "") {
    const hex = id.replace(/[^0-9a-fA-F]/g, "").slice(0, 8).toLowerCase();
    folder = `project-${hex}`;
  }
  if (WINDOWS_RESERVED.test(folder.toLowerCase())) folder += "-project";
  return folder;
}

export const MAX_NODE_DEPTH = 64;

/** Iterative (stack-safe) max depth of any node tree reachable from `value`; walks children, states and responsive. */
export function nodeDepthExceeds(value: unknown, max: number): boolean {
  const boards = (value as { boards?: unknown } | null)?.boards;
  if (!Array.isArray(boards)) return false;
  const stack: Array<[unknown, number]> = [];
  for (const b of boards) stack.push([(b as { root?: unknown } | null)?.root, 1]);
  while (stack.length > 0) {
    const [node, depth] = stack.pop()!;
    if (typeof node !== "object" || node === null) continue;
    if (depth > max) return true;
    const n = node as { children?: unknown; states?: unknown; responsive?: unknown };
    if (Array.isArray(n.children)) for (const c of n.children) stack.push([c, depth + 1]);
    for (const map of [n.states, n.responsive]) {
      if (typeof map === "object" && map !== null) {
        for (const v of Object.values(map)) stack.push([v, depth + 1]);
      }
    }
  }
  return false;
}

export type ParseProjectResult = { ok: true; project: Project } | { ok: false; error: string };

/** Parse the text of an atelier.json. Never throws. */
export function parseProjectJson(text: string): ParseProjectResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `atelier.json is not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (nodeDepthExceeds(raw, MAX_NODE_DEPTH)) {
    return { ok: false, error: `atelier.json is too deeply nested (a board has more than ${MAX_NODE_DEPTH} levels of nodes)` };
  }
  const result = Project.safeParse(raw);
  if (result.success) return { ok: true, project: result.data };
  const lines = result.error.issues
    .slice(0, 5)
    .map((i) => `${i.path.length > 0 ? i.path.join(".") : "(root)"}: ${i.message}`);
  const more = result.error.issues.length - lines.length;
  if (more > 0) lines.push(`...and ${more} more`);
  return { ok: false, error: `atelier.json is invalid:\n${lines.join("\n")}` };
}

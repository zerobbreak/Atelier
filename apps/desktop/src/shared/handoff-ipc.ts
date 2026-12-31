import { z } from "zod";

// The handoff of screens to another agent: what the window may ask main for, and what main answers. The hidden window
// that draws the pictures has its own two calls (`AtelierDrawApi`), which main answers only to that window.

/** The agents Atelier can open, from a closed list. */
export const HANDOFF_AGENTS = ["claude", "codex"] as const;
export type HandoffAgentId = (typeof HANDOFF_AGENTS)[number];

export type HandoffAgentInfo = {
  id: HandoffAgentId;
  name: string;
  /** Found on this computer in a form Atelier can start. */
  available: boolean;
  /** Why it can't be started (null when it can). Plain words. */
  why: string | null;
};

/** A code folder the person picked in the system dialog. `id` is what main accepts back; the path is only for showing. */
export type PickedCodeFolder = { id: string; name: string; path: string };

export type HandoffMakeResult = {
  /** Names the package this session, for Open folder and the agent. */
  packageId: string;
  /** Where it is, for showing. */
  folder: string;
  screens: number;
  components: number;
  /** Screens and components that could not be drawn, and why. They are left out of the package. */
  notDrawn: { name: string; why: string }[];
  /** Screens whose picture was scaled down to fit. */
  scaled: string[];
  /** Screens that were left out because they are empty or gone. */
  skipped: string[];
  /** PROMPT.md was longer than its limit and the end was cut. */
  cut: boolean;
  /** The prompt as Copy prompt gives it (the shorter version). */
  promptText: string;
  promptCut: boolean;
};

export type HandoffLaunchResult =
  | { state: "opened"; message: string }
  /** Atelier didn't start anything; here is the command to run yourself, quoted for this system. */
  | { state: "copy"; message: string; command: string }
  | { state: "failed"; message: string };

const rowKey = z.string().min(1).max(400);
export const HANDOFF_TASK_MAX = 4000;

export const handoffMakeInputSchema = z
  .object({
    projectPath: z.string().min(1).max(1024),
    rowKeys: z.array(rowKey).min(1).max(500),
    task: z.string().max(HANDOFF_TASK_MAX * 2),
  })
  .strict();
export const handoffLaunchInputSchema = z.object({ packageId: z.uuid(), agent: z.enum(HANDOFF_AGENTS), folderId: z.uuid() }).strict();
export const handoffOpenInputSchema = z.object({ packageId: z.uuid() }).strict();

/** What the hidden window is asked to draw. All of it comes from the project on disk, read by main. */
export type HandoffDrawJob = {
  /** The artboard (a screen, or a component's own artboard). */
  artboard: unknown;
  tokens: unknown;
  /** The boards of kind "components", so an instance draws the real component. */
  componentBoards: unknown[];
};

/** What the hidden window says when it is done: how big the page is, or that it failed. */
export const handoffDrawDoneSchema = z.union([
  z.object({ width: z.number().finite(), height: z.number().finite() }).strict(),
  z.object({ failed: z.literal(true) }).strict(),
]);
export type HandoffDrawDone = z.infer<typeof handoffDrawDoneSchema>;

/** Exposed only to the hidden drawing window (`#draw`), and answered by main only to it. */
export interface AtelierDrawApi {
  job(): Promise<HandoffDrawJob>;
  done(result: HandoffDrawDone): Promise<void>;
}

export interface HandoffApi {
  /** Which agents are installed. */
  agents(): Promise<HandoffAgentInfo[]>;
  /** Opens the system folder dialog; null when cancelled. Main remembers what it hands back. */
  pickCodeFolder(): Promise<PickedCodeFolder | null>;
  /** Draws the chosen screens and writes the package folder. Rejects with a plain message. */
  make(input: { projectPath: string; rowKeys: string[]; task: string }): Promise<HandoffMakeResult>;
  /** Opens the agent in its own terminal window in the picked code folder. Never rejects for a failure to start. */
  launch(input: { packageId: string; agent: HandoffAgentId; folderId: string }): Promise<HandoffLaunchResult>;
  /** Shows the package folder in the system file manager. */
  openFolder(input: { packageId: string }): Promise<void>;
}

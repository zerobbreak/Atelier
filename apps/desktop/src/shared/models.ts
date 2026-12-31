// The models a request can run with. The ids are `claude --model` aliases, so each one follows the newest model of
// its kind and Atelier never hard-codes a version. Shared by main (what is run) and the renderer (what is shown).
//
// The picker exists so a small edit doesn't spend the person's Claude limit on the biggest model: the default is the
// middle one, and the heaviest one is never the default.

export const MODEL_IDS = ["haiku", "sonnet", "opus"] as const;
export type ModelId = (typeof MODEL_IDS)[number];

export const DEFAULT_MODEL: ModelId = "sonnet";

export interface ModelInfo {
  id: ModelId;
  /** Shown in the picker and on a request. */
  label: string;
  /** One line under the label: what it is good for and how it treats the person's limit. */
  hint: string;
  /**
   * A safety cap for one request (`--max-budget-usd`), in US dollars as a plain decimal. A real request costs a small
   * fraction of this; it only stops a run that has gone wrong. Kept to letters, digits and `.` so it passes the strict
   * argument check used when claude is a .cmd shim.
   */
  budgetUsd: string;
}

export const MODELS: readonly ModelInfo[] = [
  { id: "haiku", label: "Haiku", hint: "Fastest, lightest on your limit. Good for small text and style edits.", budgetUsd: "0.5" },
  { id: "sonnet", label: "Sonnet", hint: "Balanced. A good default for most changes.", budgetUsd: "1.5" },
  { id: "opus", label: "Opus", hint: "Most capable, uses your limit fastest. Keep it for big or tricky redesigns.", budgetUsd: "4" },
];

export const isModelId = (value: unknown): value is ModelId => typeof value === "string" && (MODEL_IDS as readonly string[]).includes(value);

export const modelInfo = (id: ModelId): ModelInfo => MODELS.find((m) => m.id === id)!;

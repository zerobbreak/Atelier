import type { Node } from "@atelier/schema";

// Breakpoints and responsive overrides. Everything here reads untrusted data, so
// nothing throws and nothing trusts a field's type.

export type Breakpoint = "sm" | "md" | "lg";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** From a numeric `size.w`: sm below 768, md below 1280, otherwise lg. No fixed width means no breakpoint. */
export function breakpointFor(node: Node): Breakpoint | undefined {
  const size: unknown = isRecord(node) ? (node as Record<string, unknown>)["size"] : undefined;
  const w = isRecord(size) ? size["w"] : undefined;
  if (typeof w !== "number" || !Number.isFinite(w)) return undefined;
  if (w < 768) return "sm";
  if (w < 1280) return "md";
  return "lg";
}

// Overrides may not change identity or structure.
const LOCKED_KEYS = new Set(["id", "type", "children"]);

function mergeRecords(base: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(extra)) {
    if (key === "__proto__") continue;
    const value = extra[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * Applies `responsive[breakpoint]` one level deep: `style` and `size` merge key by
 * key, every other field replaces. `id`, `type` and `children` cannot be overridden.
 * Returns the node itself when there is nothing to apply.
 */
export function effectiveNode(node: Node, breakpoint: Breakpoint | undefined): Node {
  if (breakpoint === undefined || !isRecord(node)) return node;
  const source: Record<string, unknown> = node;
  const responsive = source["responsive"];
  if (!isRecord(responsive) || !Object.hasOwn(responsive, breakpoint)) return node;
  const override = responsive[breakpoint];
  if (!isRecord(override)) return node;

  const out: Record<string, unknown> = { ...source };
  for (const key of Object.keys(override)) {
    if (LOCKED_KEYS.has(key) || key === "__proto__") continue;
    const value = override[key];
    if (value === undefined) continue;
    if (key === "style" || key === "size") {
      const base = out[key];
      if (isRecord(value)) out[key] = mergeRecords(isRecord(base) ? base : {}, value);
      continue;
    }
    out[key] = value;
  }
  return out as unknown as Node;
}

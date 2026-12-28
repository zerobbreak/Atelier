import { MAX_NODE_DEPTH, nodeDepthExceeds } from "@atelier/schema";
import { MAX_EDIT_BYTES } from "../shared/ipc.ts";
import { UserFacingError } from "./projects.ts";

// Runs on what the renderer sent, before Zod or the edit engine see it. Structured clone lets a page send cycles,
// shared sub-trees that blow up when walked, sparse arrays of a billion slots and values of any depth, and all of
// those would hang or crash a recursive reader. One iterative walk with a depth cap and a size budget refuses them.

const MAX_JSON_DEPTH = 300; // a node tree may be 64 deep, and each level of a patch adds a few wrappers
const REFUSED = new UserFacingError("That edit is too large or too deeply nested to apply");
const TOO_DEEP = new UserFacingError(`Parts can't be nested more than ${MAX_NODE_DEPTH} levels deep`);

function walk(root: unknown): void {
  let budget = MAX_EDIT_BYTES;
  const stack: Array<[unknown, number]> = [[root, 0]];
  while (stack.length > 0) {
    const [value, depth] = stack.pop()!;
    budget -= 8;
    if (budget < 0 || depth > MAX_JSON_DEPTH) throw REFUSED;
    switch (typeof value) {
      case "string":
        budget -= value.length;
        break;
      case "number":
        // JSON turns NaN and Infinity into null, and in an edit null means "delete this" or "clear it".
        // A number that didn't parse must be refused, never quietly become a deletion.
        if (!Number.isFinite(value)) throw REFUSED;
        break;
      case "boolean":
      case "undefined":
        break;
      case "object": {
        if (value === null) break;
        if (Array.isArray(value)) {
          budget -= value.length * 2; // counted first, so a sparse array of a billion slots is refused before it is walked
          if (budget < 0) throw REFUSED;
          for (const item of value) stack.push([item, depth + 1]);
          break;
        }
        const proto: unknown = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) throw REFUSED;
        for (const [key, item] of Object.entries(value)) {
          budget -= key.length;
          stack.push([item, depth + 1]);
        }
        break;
      }
      default:
        throw REFUSED; // bigint, symbol, function
    }
  }
}

/**
 * Checks size, depth and shape of the `projects:edit` argument and returns it as plain JSON data: undefined and
 * -0 are gone (a drag makes -0), exactly as if it had been saved and read back, so the steps recorded for undo match
 * what is on disk. Throws a UserFacingError when it can't be used.
 */
export function guardEditInput(raw: unknown): unknown {
  walk(raw);
  let text: string | undefined;
  try {
    text = JSON.stringify(raw);
  } catch {
    throw REFUSED;
  }
  if (text === undefined || Buffer.byteLength(text, "utf8") > MAX_EDIT_BYTES) throw REFUSED; // bytes, not characters
  const value: unknown = JSON.parse(text);

  // Zod recurses, so parts nested absurdly deep must be turned away before it sees them.
  const operations = (value as { edit?: { operations?: unknown } } | null)?.edit?.operations;
  if (Array.isArray(operations)) {
    for (const op of operations) {
      if (typeof op !== "object" || op === null) continue;
      for (const part of [(op as { node?: unknown }).node, (op as { set?: unknown }).set]) {
        if (nodeDepthExceeds({ boards: [{ root: part }] }, MAX_NODE_DEPTH)) throw TOO_DEEP;
      }
    }
  }
  return value;
}

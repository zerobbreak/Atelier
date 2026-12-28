import { clearSelectionSync, pathKey, writeSelection, type Selection } from "@atelier/project-store";

// What the person has selected, written to atelier.selection.json for the agent to read. Selections change fast
// (every click, every drag), so a write waits until they stop for a moment, and only the latest is written.
// Clearing is never delayed, and it can't be undone by a write that was already on its way.

export const SELECTION_DEBOUNCE_MS = 150;

export type SelectionInput = { boardId: string; artboardId: string | null; nodeId: string | null };

export interface SelectionWriterDeps {
  /** What the selected thing is called in the project now (looked up when the write happens, not on every click). */
  resolveName(folder: string, input: SelectionInput): Promise<string | null>;
  /** Defaults to the project store's. */
  write?(folder: string, selection: Selection | null): Promise<void>;
  debounceMs?: number;
  now?(): Date;
}

export interface SelectionWriter {
  /** Replaces whatever was waiting to be written for this project. */
  set(folder: string, input: SelectionInput): void;
  /** Cancels what is waiting, waits for a write already running, then removes the file. */
  clear(folder: string): Promise<void>;
  /** Clears every project this writer has written for. */
  clearAll(): Promise<void>;
  /** For quitting: cancels everything waiting and removes the files without waiting for anything. */
  clearAllSync(): void;
  /** Resolves when every write started so far is done. For tests. */
  settled(): Promise<void>;
}

type Slot = {
  folder: string;
  timer: ReturnType<typeof setTimeout> | undefined;
  latest: SelectionInput | undefined;
  /** Bumped by every clear: a write that was started before it is dropped. */
  generation: number;
  chain: Promise<void>;
};

export function createSelectionWriter(deps: SelectionWriterDeps): SelectionWriter {
  const debounceMs = deps.debounceMs ?? SELECTION_DEBOUNCE_MS;
  const write = deps.write ?? writeSelection;
  const now = deps.now ?? (() => new Date());
  const slots = new Map<string, Slot>();

  function slotFor(folder: string): Slot {
    const key = pathKey(folder);
    let slot = slots.get(key);
    if (!slot) {
      slot = { folder, timer: undefined, latest: undefined, generation: 0, chain: Promise.resolve() };
      slots.set(key, slot);
    }
    return slot;
  }

  async function run(slot: Slot, generation: number, input: SelectionInput): Promise<void> {
    if (slot.generation !== generation) return;
    const name = await deps.resolveName(slot.folder, input).catch(() => null);
    if (slot.generation !== generation) return; // cleared while the name was being looked up
    const selection: Selection = { ...input, name, updatedAt: now().toISOString() };
    await write(slot.folder, selection).catch(() => undefined); // a hint for the agent: failing to write it is not worth an error
  }

  function cancel(slot: Slot): void {
    clearTimeout(slot.timer);
    slot.timer = undefined;
    slot.latest = undefined;
    slot.generation += 1;
  }

  function clear(folder: string): Promise<void> {
    const slot = slotFor(folder);
    cancel(slot);
    slot.chain = slot.chain.then(() => write(slot.folder, null).catch(() => undefined));
    return slot.chain;
  }

  return {
    set(folder, input) {
      const slot = slotFor(folder);
      clearTimeout(slot.timer);
      slot.latest = input;
      const generation = slot.generation;
      slot.timer = setTimeout(() => {
        slot.timer = undefined;
        const job = slot.latest;
        slot.latest = undefined;
        if (job) slot.chain = slot.chain.then(() => run(slot, generation, job));
      }, debounceMs);
    },
    clear,
    clearAll: async () => {
      await Promise.all([...slots.values()].map((slot) => clear(slot.folder)));
    },
    clearAllSync() {
      for (const slot of slots.values()) {
        cancel(slot);
        clearSelectionSync(slot.folder);
      }
    },
    settled: async () => {
      await Promise.all([...slots.values()].map((slot) => slot.chain));
    },
  };
}

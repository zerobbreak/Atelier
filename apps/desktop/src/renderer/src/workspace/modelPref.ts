import { useCallback, useSyncExternalStore } from "react";
import { DEFAULT_MODEL, isModelId, type ModelId } from "../../../shared/models.ts";

// The model the person last picked, kept on this computer (localStorage, like the workspace layout): it is a personal
// choice, not part of any design, so it never goes into a project file. One choice for every project. Whatever is
// stored is untrusted: anything that isn't one of the three known ids is ignored and the default is used.
//
// Every place that shows the choice (the prompt bar and the Requests panel) reads the same store, so they can't disagree.

export const MODEL_STORAGE_KEY = "atelier.model";

/** Only used when the storage can't be written: the choice then still holds for this session. */
let unsaved: ModelId | null = null;
const listeners = new Set<() => void>();

export function readModel(): ModelId {
  try {
    const stored = window.localStorage.getItem(MODEL_STORAGE_KEY);
    if (isModelId(stored)) return stored;
  } catch {
    // storage can be off or full
  }
  return unsaved ?? DEFAULT_MODEL;
}

export function writeModel(model: ModelId): void {
  try {
    window.localStorage.setItem(MODEL_STORAGE_KEY, model);
    unsaved = null;
  } catch {
    unsaved = model;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another window of the app may change it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === MODEL_STORAGE_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The picked model and a way to change it (which also remembers it). */
export function useModelChoice(): [ModelId, (model: ModelId) => void] {
  const model = useSyncExternalStore(subscribe, readModel, () => DEFAULT_MODEL);
  const choose = useCallback((next: ModelId) => writeModel(next), []);
  return [model, choose];
}

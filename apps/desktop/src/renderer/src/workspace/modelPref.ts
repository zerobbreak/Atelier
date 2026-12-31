import { useCallback, useState } from "react";
import { DEFAULT_MODEL, isModelId, type ModelId } from "../../../shared/models.ts";

// The model the person last picked, kept on this computer (localStorage, like the workspace layout): it is a personal
// choice, not part of any design, so it never goes into a project file. One choice for every project. Whatever is
// stored is untrusted: anything that isn't one of the three known ids is ignored and the default is used.

export const MODEL_STORAGE_KEY = "atelier.model";

export function readModel(): ModelId {
  try {
    const stored = window.localStorage.getItem(MODEL_STORAGE_KEY);
    return isModelId(stored) ? stored : DEFAULT_MODEL;
  } catch {
    return DEFAULT_MODEL; // storage can be off or full
  }
}

export function writeModel(model: ModelId): void {
  try {
    window.localStorage.setItem(MODEL_STORAGE_KEY, model);
  } catch {
    // The choice still holds for this session.
  }
}

/** The picked model and a way to change it (which also remembers it). */
export function useModelChoice(): [ModelId, (model: ModelId) => void] {
  const [model, setModel] = useState<ModelId>(readModel);
  const choose = useCallback((next: ModelId) => {
    setModel(next);
    writeModel(next);
  }, []);
  return [model, choose];
}

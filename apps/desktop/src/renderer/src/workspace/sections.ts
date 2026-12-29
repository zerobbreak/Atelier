import { useCallback, useState } from "react";

/**
 * Which inspector sections the person folded, remembered on this computer (not in atelier.json: it is personal).
 * localStorage may be missing, full or blocked, and whatever is stored is only trusted if it is a short list of
 * short strings.
 */
const KEY = "atelier.inspector.collapsed";
const MAX_SECTIONS = 40;
const MAX_ID = 60;

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadCollapsed(): ReadonlySet<string> {
  try {
    const text = storage()?.getItem(KEY);
    if (text === null || text === undefined) return new Set();
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === "string" && v.length <= MAX_ID).slice(0, MAX_SECTIONS));
  } catch {
    return new Set();
  }
}

function saveCollapsed(ids: ReadonlySet<string>): void {
  try {
    storage()?.setItem(KEY, JSON.stringify([...ids].slice(0, MAX_SECTIONS)));
  } catch {
    // The folds just won't be remembered.
  }
}

/** The folded sections and a way to fold one. */
export function useCollapsedSections(): { collapsed: ReadonlySet<string>; toggle: (id: string) => void } {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(loadCollapsed);
  const toggle = useCallback((id: string) => {
    setCollapsed((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveCollapsed(next);
      return next;
    });
  }, []);
  return { collapsed, toggle };
}

import { useLayoutEffect, useState } from "react";

/** Below this width (px) the prompt bar takes its narrow form: two lines and a small model menu. */
export const NARROW_BAR_PX = 520;

/**
 * Whether an element is narrower than `below` px, read now and again whenever it is resized (a pane in split view,
 * the separator being dragged). A width that is not known (0) counts as wide, so nothing changes where nothing can be measured.
 */
export function useNarrow(ref: React.RefObject<HTMLElement | null>, below: number = NARROW_BAR_PX): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const measure = (width: number) => setNarrow(width > 0 && width < below);
    measure(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => measure(entries[0]?.contentRect.width ?? el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, below]);
  return narrow;
}

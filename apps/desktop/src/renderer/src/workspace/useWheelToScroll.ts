import { useEffect } from "react";

/** Lets the mouse wheel scroll a sideways-scrolling bar whose scrollbar is hidden (tabs, toolbar, tool strip). */
export function useWheelToScroll(ref: React.RefObject<HTMLElement | null>, axis: "x" | "y" = "x") {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (axis === "x") {
        if (event.deltaX !== 0 || el.scrollWidth <= el.clientWidth) return; // already sideways, or nothing to scroll
        el.scrollLeft += event.deltaY;
        event.preventDefault();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [ref, axis]);
}

import { useCallback, useRef, useState } from "react";
import type { UIEvent } from "react";
import { keepVisible, windowRange } from "./handoffView.ts";

/**
 * A scrolling list of fixed-height rows where only the rows in view are drawn, so hundreds of screens stay quick. The
 * height of the view is known (rows × row height), so nothing is measured: it works the same without a layout.
 */
export function useWindowedRows({ count, rowHeight, viewHeight }: { count: number; rowHeight: number; viewHeight: number }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const range = windowRange(top, viewHeight, rowHeight, count);
  const onScroll = useCallback((event: UIEvent<HTMLElement>) => setTop(event.currentTarget.scrollTop), []);
  /** Scrolls so that row `index` is in view (and does nothing when it already is). */
  const show = useCallback(
    (index: number) => {
      const next = keepVisible(top, viewHeight, rowHeight, index);
      if (next === top) return;
      if (scroller.current) scroller.current.scrollTop = next;
      setTop(next);
    },
    [top, viewHeight, rowHeight],
  );
  return { scroller, range, onScroll, show, total: count * rowHeight };
}

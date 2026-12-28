import { useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

export const MIN_PANE_PX = 280;
export const SEPARATOR_PX = 12;
const KEY_STEP_PX = 24;

/** The ratio that keeps both panes at least MIN_PANE_PX wide in `total` pixels (half and half when there's no room). */
export function clampToPanes(ratio: number, total: number): number {
  const usable = total - SEPARATOR_PX;
  if (!(usable > 0) || usable < MIN_PANE_PX * 2) return 0.5;
  const min = MIN_PANE_PX / usable;
  return Math.min(1 - min, Math.max(min, ratio));
}

/**
 * The 12px bar between two panes. Drag it, or focus it and use the arrow keys (Home and End go to the
 * smallest and largest first pane). Neither pane gets narrower than 280px.
 */
export function Separator({
  ratio,
  containerRef,
  onRatio,
}: {
  ratio: number;
  containerRef: React.RefObject<HTMLElement | null>;
  onRatio: (ratio: number) => void;
}) {
  const dragging = useRef(false);
  const width = () => containerRef.current?.clientWidth ?? 0;

  const move = (clientX: number) => {
    const box = containerRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const usable = box.clientWidth - SEPARATOR_PX;
    if (usable <= 0) return;
    onRatio(clampToPanes((clientX - rect.left - SEPARATOR_PX / 2) / usable, box.clientWidth));
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const total = width();
    const usable = total - SEPARATOR_PX;
    if (usable <= 0) return;
    let next: number | null = null;
    if (event.key === "ArrowLeft") next = ratio - KEY_STEP_PX / usable;
    else if (event.key === "ArrowRight") next = ratio + KEY_STEP_PX / usable;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = 1;
    if (next === null) return;
    event.preventDefault();
    onRatio(clampToPanes(next, total));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panes"
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        if (dragging.current) move(event.clientX);
      }}
      onPointerUp={(event) => {
        dragging.current = false;
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
      className="flex w-3 shrink-0 cursor-col-resize touch-none items-center justify-center bg-line focus-visible:outline-offset-[-2px]"
    >
      <i aria-hidden="true" className="h-9 w-1 rounded-sm bg-ink-muted" />
    </div>
  );
}

import { useReactFlow, useViewportStore } from "@xyflow/react";
import type { Theme } from "@atelier/schema";
import { FIT_OPTIONS, viewDuration } from "./view.ts";

const button =
  "inline-flex h-9 min-w-9 cursor-pointer items-center justify-center rounded-control px-2.5 text-[14px] font-medium text-ink hover:bg-ground";

/** Zoom out, the zoom level, zoom in, fit everything, and the Light / Dark switch for the design (not the app). */
export function ZoomBar({ theme, onTheme }: { theme: Theme; onTheme: (theme: Theme) => void }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const percent = useViewportStore((s) => Math.round(s.transform[2] * 100));
  return (
    <div
      role="toolbar"
      aria-label="Canvas view"
      className="absolute bottom-4 left-4 z-10 flex items-center gap-1 rounded-card border border-line bg-surface p-1 shadow-sm"
    >
      <button type="button" className={button} aria-label="Zoom out" onClick={() => void zoomOut({ duration: viewDuration() })}>
        <span aria-hidden="true">−</span>
      </button>
      <span className="min-w-12 text-center text-[13px] text-ink-muted tabular-nums" title="Current zoom">
        {percent}%
      </span>
      <button type="button" className={button} aria-label="Zoom in" onClick={() => void zoomIn({ duration: viewDuration() })}>
        <span aria-hidden="true">+</span>
      </button>
      <button
        type="button"
        className={button}
        aria-label="Zoom to fit"
        onClick={() => void fitView({ ...FIT_OPTIONS, duration: viewDuration() })}
      >
        Fit
      </button>
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
      <div role="group" aria-label="Design theme" className="flex items-center gap-0.5">
        {(["light", "dark"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={theme === t}
            onClick={() => onTheme(t)}
            className={`${button} ${theme === t ? "bg-ground font-semibold" : "text-ink-muted"}`}
          >
            {t === "light" ? "Light" : "Dark"}
          </button>
        ))}
      </div>
    </div>
  );
}

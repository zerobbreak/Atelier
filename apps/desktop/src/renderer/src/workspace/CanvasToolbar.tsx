import type { Theme } from "@atelier/schema";
import { useRef } from "react";
import { MinusIcon, PlusSmallIcon, RedoIcon, UndoIcon } from "../components/icons.tsx";
import { KEY_MAP, withKeys } from "./keymap.ts";
import { useWheelToScroll } from "./useWheelToScroll.ts";

const iconButton = "flex size-8 shrink-0 items-center justify-center rounded-control";

/** The segmented control used for Single | Split and Light | Dark: 26px buttons in a 2px frame. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; disabledReason?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <span role="group" aria-label={label} className="flex shrink-0 rounded-control border border-line bg-ground p-0.5">
      {options.map((option) => {
        const on = option.value === value;
        const disabled = option.disabledReason !== undefined;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            aria-disabled={disabled ? "true" : undefined}
            title={option.disabledReason}
            onClick={() => {
              if (!disabled) onChange(option.value);
            }}
            className={`h-[26px] rounded-md px-2.5 text-[12px] font-medium ${
              on ? "bg-ink text-white" : "text-ink"
            } ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
          >
            {option.label}
          </button>
        );
      })}
    </span>
  );
}

/**
 * The bar above the canvas, 40px: undo and redo (disabled until editing exists), zoom out, the zoom level
 * (a click sets 100%), zoom in, Fit, and the Light | Dark switch for the design itself (not the app).
 */
export function CanvasToolbar({
  zoomPercent,
  onZoomIn,
  onZoomOut,
  onZoom100,
  onFit,
  theme,
  onTheme,
  viewDisabledReason,
  history,
  saving = false,
  onUndo,
  onRedo,
  pendingCount = 0,
  onPending,
}: {
  zoomPercent: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoom100: () => void;
  onFit: () => void;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  /** Set when there is nothing to zoom (an empty board): the view buttons then say why they do nothing. */
  viewDisabledReason?: string;
  /** The next undo and redo steps as plain labels (null: nothing to do), and what the buttons do. */
  history: { undo: string | null; redo: string | null };
  /** An edit is being saved: the history text says so until it is done. */
  saving?: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Suggestions waiting on this board. Shown beside the edit text only when the bar is wide enough for it whole. */
  pendingCount?: number;
  /** Opens the Suggested tab. */
  onPending?: () => void;
}) {
  const disabledBtn = `${iconButton} cursor-not-allowed text-ink opacity-40`;
  const stuck = viewDisabledReason !== undefined;
  const live = stuck ? disabledBtn : `${iconButton} cursor-pointer text-ink hover:bg-ground`;
  const bar = useRef<HTMLDivElement>(null);
  useWheelToScroll(bar);
  /** Handlers and attributes shared by the four view buttons. */
  const view = (action: () => void, title: string) => ({
    title: stuck ? `${title}: ${viewDisabledReason}` : title,
    "aria-disabled": stuck ? ("true" as const) : undefined,
    onClick: () => {
      if (!stuck) action();
    },
  });
  return (
    <div ref={bar} role="toolbar" aria-label="Canvas view" className="atelier-hide-scrollbar @container flex h-10 shrink-0 items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-line bg-surface px-2">
      {(["undo", "redo"] as const).map((which) => {
        const label = history[which];
        const base = withKeys(which);
        const available = label !== null;
        return (
          <button
            key={which}
            type="button"
            aria-label={base}
            aria-disabled={available ? undefined : "true"}
            title={available ? `${which === "undo" ? "Undo" : "Redo"} "${label}" (${KEY_MAP[which].keys})` : `${base}: There's nothing to ${which}`}
            onClick={() => {
              if (available) (which === "undo" ? onUndo : onRedo)();
            }}
            className={available ? `${iconButton} cursor-pointer text-ink hover:bg-ground` : disabledBtn}
          >
            {which === "undo" ? <UndoIcon /> : <RedoIcon />}
          </button>
        );
      })}
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
      <span
        className="hidden min-w-0 truncate px-1.5 text-[13px] text-ink-muted @[640px]:block"
        title={saving ? "Saving…" : (history.undo ?? "No edits yet")}
        data-testid="history-text"
      >
        {saving ? "Saving…" : (history.undo ?? "No edits yet")}
      </span>
      {pendingCount > 0 ? (
        // Same width gate as the edit text, and it never shrinks, so it is whole or not there.
        <button
          type="button"
          onClick={onPending}
          title="Show the suggestions waiting for you"
          data-testid="pending-count"
          className="hidden h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-control px-2 text-[13px] font-medium whitespace-nowrap hover:bg-ground @[640px]:flex"
        >
          <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: "#8A5A9E" }} />
          {pendingCount} pending
        </button>
      ) : null}
      <div className="min-w-0 flex-1" />
      <button type="button" aria-label={withKeys("zoom-out")} {...view(onZoomOut, withKeys("zoom-out"))} className={live}>
        <MinusIcon />
      </button>
      <button
        type="button"
        aria-label={`Zoom level, ${zoomPercent} percent. Click for 100 percent`}
        {...view(onZoom100, withKeys("zoom-100"))}
        className={`h-8 min-w-14 shrink-0 rounded-control border border-line bg-surface px-2 text-[13px] font-medium text-ink tabular-nums ${
          stuck ? "cursor-not-allowed opacity-40" : "cursor-pointer hover:bg-ground"
        }`}
      >
        {zoomPercent}%
      </button>
      <button type="button" aria-label={withKeys("zoom-in")} {...view(onZoomIn, withKeys("zoom-in"))} className={live}>
        <PlusSmallIcon />
      </button>
      <button
        type="button"
        aria-label={withKeys("fit")}
        {...view(onFit, withKeys("fit"))}
        className={`ml-1 flex h-8 shrink-0 items-center rounded-control border border-line bg-surface px-2.5 text-[13px] font-medium text-ink ${
          stuck ? "cursor-not-allowed opacity-40" : "cursor-pointer hover:bg-ground"
        }`}
      >
        Fit
        <kbd className="ml-1.5 hidden font-sans text-[12px] font-normal text-ink-muted @[480px]:inline">{KEY_MAP.fit.keys.replace("+", " ")}</kbd>
      </button>
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
      <Segmented
        label="Design theme"
        value={theme}
        options={[
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
        onChange={onTheme}
      />
    </div>
  );
}

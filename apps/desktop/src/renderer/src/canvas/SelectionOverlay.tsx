import { useRef } from "react";
import { useViewportStore } from "@xyflow/react";
import { ChevronRightIcon, SparkleIcon } from "../components/icons.tsx";
import { KEY_MAP } from "../workspace/keymap.ts";
import type { Quick } from "./inspect.ts";
import type { Handle } from "./geometry.ts";
import type { Drawn } from "./Outline.tsx";
import { useSize } from "./useSize.ts";
import { HANDLE, placeDistance, placeQuickBar, placeSizeChip, showHandles } from "./overlay.ts";
import type { Rect, Size } from "./overlay.ts";

const ACCENT = "#b84a22";
// With no layout (a test window), nothing is clipped.
const NO_PANE: Size = { w: 100_000, h: 100_000 };

/** The dark size chip, shown under the selection. */
const sizeChip = "pointer-events-none absolute z-[5] h-5 rounded-md bg-ink px-2 text-[12px] leading-5 font-medium whitespace-nowrap text-white";

/**
 * What is drawn over the canvas for the selection, in screen pixels so it keeps its size at every zoom: four
 * square handles (decoration until editing arrives), the dark size chip under the selection, the chip with the
 * distance to the artboard's left edge, and, in focus mode, the dark quick bar above it. It is a sibling of
 * the canvas surface, so a press on the quick bar never counts as a click on the canvas.
 */
export function SelectionOverlay({
  drawn,
  quick,
  onOpenInspector,
  previewBox = null,
  hideDistance = false,
  outlineOnly = false,
  onHandleDown,
  onAsk,
  askReason,
}: {
  drawn: Drawn | null;
  /** Set in focus mode (both panels collapsed): the quick bar is shown, with these facts. */
  quick: Quick | null;
  onOpenInspector: () => void;
  /** While a resize is under way: where the selection would be (canvas units). The handles and the size chip follow it. */
  previewBox?: { x: number; y: number; w: number; h: number } | null;
  /** Leaves out the distance to the artboard's edge, where that is the view's doing and not the design's. */
  hideDistance?: boolean;
  /** No handles and no measurements: what is drawn has no size of its own to show (a step on the flow view). */
  outlineOnly?: boolean;
  /** A press on a handle starts a resize. Without it the handles are only drawn. */
  onHandleDown?: (handle: Handle, event: React.PointerEvent<HTMLElement>) => void;
  /** The sparkle in the quick bar: asks an agent about the selection. Without it the button is off. */
  onAsk?: () => void;
  /** Why asking can't be done right now (the sparkle is then off). */
  askReason?: string;
}) {
  const [x, y, zoom] = useViewportStore((s) => s.transform);
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const sizeRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const chipSize = useSize(sizeRef);
  const barSize = useSize(barRef);

  if (drawn === null || !Number.isFinite(zoom) || zoom <= 0) return null;
  const pane: Size = width > 0 && height > 0 ? { w: width, h: height } : NO_PANE;
  const toScreen = (b: { x: number; y: number; w: number; h: number }): Rect => ({
    x: b.x * zoom + x,
    y: b.y * zoom + y,
    w: b.w * zoom,
    h: b.h * zoom,
  });
  const shownBox = previewBox ?? drawn.box;
  const box = toScreen(shownBox);
  const artboard = toScreen(drawn.artboard);
  const label = `${Math.round(shownBox.w)} × ${Math.round(shownBox.h)}`;
  const chip: Size = chipSize ?? { w: 64, h: 20 };
  const sizeAt = placeSizeChip(box, chip, pane);
  const distance = drawn.isArtboard || previewBox || hideDistance || outlineOnly ? null : placeDistance(box, artboard, { w: 28, h: 20 }, pane);
  const distanceLabel = String(Math.round(drawn.box.x - drawn.artboard.x));
  const bar: Size = barSize ?? { w: 360, h: 44 };
  const barAt = quick ? placeQuickBar(box, bar, pane, 20) : null;
  const corners: [Handle, number, number][] = [
    ["nw", box.x, box.y],
    ["ne", box.x + box.w, box.y],
    ["sw", box.x, box.y + box.h],
    ["se", box.x + box.w, box.y + box.h],
  ];
  const keys = KEY_MAP["inspector-panel"].keys;

  return (
    <div aria-hidden={quick ? undefined : "true"} className="pointer-events-none absolute inset-0 z-10 overflow-hidden" data-testid="selection-overlay">
      {previewBox ? (
        <i
          data-testid="resize-preview"
          aria-hidden="true"
          className="absolute box-border"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h, border: `2px dashed ${ACCENT}`, background: "rgb(184 74 34 / 0.06)" }}
        />
      ) : null}
      {showHandles(box) && !outlineOnly
        ? corners.map(([handle, cx, cy]) => (
            <i
              key={handle}
              data-testid="selection-handle"
              data-handle={handle}
              aria-hidden="true"
              onPointerDown={onHandleDown ? (event) => onHandleDown(handle, event) : undefined}
              className={`absolute box-border bg-white ${onHandleDown ? "pointer-events-auto" : ""}`}
              style={{
                left: cx - HANDLE / 2,
                top: cy - HANDLE / 2,
                width: HANDLE,
                height: HANDLE,
                border: `2px solid ${ACCENT}`,
                cursor: onHandleDown ? (handle === "nw" || handle === "se" ? "nwse-resize" : "nesw-resize") : undefined,
              }}
            />
          ))
        : null}
      {/* Always drawn (hidden when it has no place) so its size can be measured for the flip rules. */}
      <span
        ref={sizeRef}
        data-testid="size-chip"
        aria-hidden="true"
        className={sizeChip}
        style={sizeAt && !outlineOnly ? { left: sizeAt.x, top: sizeAt.y } : { visibility: "hidden", left: 0, top: 0 }}
      >
        {label}
      </span>
      {distance ? (
        <>
          <i
            data-testid="distance-line"
            aria-hidden="true"
            className="absolute h-px"
            style={{ left: distance.line.x, top: distance.line.y, width: distance.line.w, background: "#d2562b" }}
          />
          {distance.chip ? (
            <span
              data-testid="distance-chip"
              aria-hidden="true"
              className="absolute box-border h-5 rounded-full border border-[#d2562b] bg-accent-soft px-1.5 text-[12px] leading-[18px] font-semibold text-ink"
              style={{ left: distance.chip.x, top: distance.chip.y }}
            >
              {distanceLabel}
            </span>
          ) : null}
        </>
      ) : null}
      {quick && barAt ? (
        <div
          ref={barRef}
          role="toolbar"
          aria-label={`Quick properties: ${quick.name}`}
          className="pointer-events-auto absolute z-20 flex h-11 items-center gap-1 rounded-[10px] bg-ink px-2 text-[12px] whitespace-nowrap text-white shadow-[0_6px_18px_rgb(29_28_25/0.25)]"
          style={{ left: barAt.x, top: barAt.y }}
        >
          <b className="max-w-[160px] truncate px-1.5 text-[13px] font-semibold">{quick.name}</b>
          <span className="text-line">{label}</span>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-ink-muted" />
          {quick.fill ? (
            <span className="flex h-8 items-center gap-1.5 px-2" title="Fill">
              {quick.fill.swatch ? <i aria-hidden="true" className="size-3.5 rounded border border-white" style={{ backgroundColor: quick.fill.swatch }} /> : null}
              <span className="max-w-[120px] truncate">
                <span className="sr-only">Fill </span>
                {quick.fill.text}
              </span>
            </span>
          ) : null}
          {quick.radius !== null ? <span className="flex h-8 items-center px-2">Radius {quick.radius}</span> : null}
          <button
            type="button"
            aria-label={`Ask an agent about ${quick.name}`}
            aria-disabled={onAsk && askReason === undefined ? undefined : "true"}
            title={askReason ?? (onAsk ? `Ask an agent about ${quick.name} (${KEY_MAP["ask-agent"].keys})` : "Asking an agent isn't available here")}
            onClick={() => {
              if (onAsk && askReason === undefined) onAsk();
            }}
            className={`flex size-8 items-center justify-center rounded-md text-white ${onAsk && askReason === undefined ? "cursor-pointer hover:bg-white/15" : "cursor-not-allowed opacity-60"}`}
          >
            <SparkleIcon size={16} />
          </button>
          <button
            type="button"
            aria-label={`Open inspector (${keys})`}
            title={`Open inspector (${keys})`}
            onClick={onOpenInspector}
            className="flex size-8 cursor-pointer items-center justify-center rounded-md text-white hover:bg-white/15"
          >
            <ChevronRightIcon />
          </button>
        </div>
      ) : null}
    </div>
  );
}

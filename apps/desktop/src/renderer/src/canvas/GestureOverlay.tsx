import type { Preview } from "./useGestures.ts";

const ACCENT = "#b84a22";

/**
 * What is drawn while a part is dragged, a frame is drawn or a component is dragged in: the frame it would go into
 * (outlined), the insertion line, the box being drawn, and a faint copy of the part that follows the pointer. All in px
 * relative to the pane, and never able to take a press (the pointer stays on the artboards underneath).
 */
export function GestureOverlay({ preview }: { preview: Preview | null }) {
  if (preview === null || preview.kind !== "place") return null;
  const { ghost, rubber, container, line, blocked } = preview;
  return (
    <div aria-hidden="true" data-testid="gesture-overlay" className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
      {container ? (
        <i
          data-testid="drop-container"
          data-blocked={blocked ? "true" : undefined}
          className="absolute box-border"
          style={{
            left: container.x,
            top: container.y,
            width: container.w,
            height: container.h,
            border: `2px solid ${blocked ? "#B3362B" : ACCENT}`,
            background: blocked ? "rgb(179 54 43 / 0.05)" : "rgb(184 74 34 / 0.06)",
          }}
        />
      ) : null}
      {line ? (
        <i
          data-testid="drop-line"
          className="absolute"
          style={{
            left: Math.min(line.x1, line.x2) - (line.x1 === line.x2 ? 1.5 : 0),
            top: Math.min(line.y1, line.y2) - (line.y1 === line.y2 ? 1.5 : 0),
            width: line.x1 === line.x2 ? 3 : Math.abs(line.x2 - line.x1),
            height: line.y1 === line.y2 ? 3 : Math.abs(line.y2 - line.y1),
            background: ACCENT,
            borderRadius: 2,
          }}
        />
      ) : null}
      {rubber ? (
        <i
          data-testid="draw-rubber"
          className="absolute box-border"
          style={{ left: rubber.x, top: rubber.y, width: rubber.w, height: rubber.h, border: `1px solid ${ACCENT}`, background: "rgb(184 74 34 / 0.08)" }}
        />
      ) : null}
      {ghost ? (
        <i
          data-testid="drag-ghost"
          className="absolute box-border"
          style={{ left: ghost.x, top: ghost.y, width: ghost.w, height: ghost.h, border: `1px dashed ${blocked ? "#B3362B" : ACCENT}`, background: "rgb(255 255 255 / 0.35)" }}
        />
      ) : null}
    </div>
  );
}

import { useEffect, useId } from "react";
import type { KeyboardEvent } from "react";
import type { HandoffRow } from "@atelier/schema";
import { plain } from "../canvas/plain.ts";
import { ArtboardIcon, BoardIcon } from "../components/icons.tsx";
import { MAX_VISIBLE_ROWS, stepIndex } from "./handoffView.ts";
import { useWindowedRows } from "./useWindowedRows.ts";

const ROW = 32;

/**
 * "Handoff status" in the Layers panel of a Handoff board: one row per screen of the project, worked out from the
 * screens boards. It is not a layer: it can't be renamed, moved, dragged or deleted. Choosing a row chooses that screen's
 * row in the board's table and brings it into view.
 */
export function HandoffStatusGroup({
  rows,
  selectedKey,
  onSelect,
}: {
  rows: readonly HandoffRow[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const id = useId();
  const view = Math.min(Math.max(rows.length, 1), MAX_VISIBLE_ROWS) * ROW;
  const win = useWindowedRows({ count: rows.length, rowHeight: ROW, viewHeight: view });
  const selectedIndex = selectedKey === null ? -1 : rows.findIndex((r) => r.key === selectedKey);
  // A row chosen in the table is brought into view here too.
  const { show } = win;
  useEffect(() => {
    if (selectedIndex >= 0) show(selectedIndex);
    // Only a change of the chosen row moves the list, not the list's own scrolling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex]);

  const domId = (i: number) => `${id}-row-${i}`;
  const focusRow = (index: number) => {
    win.show(index);
    requestAnimationFrame(() => document.getElementById(domId(index))?.focus());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : event.key === "PageDown" ? MAX_VISIBLE_ROWS : event.key === "PageUp" ? -MAX_VISIBLE_ROWS : 0;
    if (delta !== 0 || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusRow(event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : stepIndex(index, delta, rows.length));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const row = rows[index];
      if (row !== undefined) onSelect(row.key);
    }
  };
  // One row of the list can be reached with Tab: the chosen one, else the first.
  const tabbable = selectedIndex >= 0 ? selectedIndex : 0;

  return (
    <section aria-label="Handoff status" data-testid="handoff-status-group" className="shrink-0 border-b border-line">
      <div className="flex h-8 items-center gap-2 pr-3 pl-[38px]">
        <ArtboardIcon className="shrink-0 text-ink-muted" />
        <h3 className="m-0 text-[13px] font-normal">Handoff status</h3>
        <span
          title="Worked out from your screens each time. These are not layers: they can't be renamed, moved or deleted."
          className="rounded-full border border-line px-1.5 text-[10px] leading-4 text-ink-muted"
        >
          computed
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="px-3 pb-2 text-[12px] leading-4 text-ink-muted">There are no screens yet.</p>
      ) : (
        <div
          ref={win.scroller}
          role="listbox"
          aria-label="Screens in handoff status"
          onScroll={win.onScroll}
          style={{ height: view }}
          className="atelier-tree atelier-thin-scrollbar relative overflow-y-auto"
        >
          <div style={{ height: win.total, position: "relative" }}>
            {rows.slice(win.range.start, win.range.end).map((row, offset) => {
              const index = win.range.start + offset;
              const on = index === selectedIndex;
              return (
                <div
                  key={row.key}
                  id={domId(index)}
                  role="option"
                  aria-selected={on}
                  aria-setsize={rows.length}
                  aria-posinset={index + 1}
                  tabIndex={index === tabbable ? 0 : -1}
                  title={`${plain(row.name, 80)}${row.hasContent ? " · Has content" : " · Empty"}`}
                  onClick={() => onSelect(row.key)}
                  onKeyDown={(event) => onKeyDown(event, index)}
                  style={{ position: "absolute", top: index * ROW, left: 0, right: 0, height: ROW, boxShadow: on ? "inset 2px 0 0 #B84A22" : undefined }}
                  className={`flex cursor-pointer items-center gap-2 pr-3 pl-[54px] text-[13px] ${on ? "bg-[#FBEAE3] font-semibold" : "hover:bg-ground"}`}
                >
                  <BoardIcon className="shrink-0 text-ink-muted" />
                  <span className="min-w-0 flex-1 truncate">{plain(row.name, 80)}</span>
                  {row.hasContent ? null : <span className="shrink-0 text-[12px] font-normal text-ink-muted">Empty</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

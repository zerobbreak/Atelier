import { memo, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Node as FlowNode, NodeProps } from "@xyflow/react";
import { PROMPT_LIMIT } from "@atelier/schema";
import { CheckIcon } from "../components/icons.tsx";
import { nodeTypes } from "./ArtboardNode.tsx";
import {
  CARDS_GAP,
  CARDS_H,
  EXPORT_GAP,
  EXPORT_H,
  HEAD_H,
  MAX_VISIBLE_ROWS,
  NOT_TRACKED,
  NOT_TRACKED_WHY,
  PANEL_W,
  ROW_H,
  emptyNames,
  stepIndex,
  tableBodyHeight,
} from "../workspace/handoffView.ts";
import { useWindowedRows } from "../workspace/useWindowedRows.ts";
import type { HandoffCanvas } from "./handoffCanvas.ts";
import { plain } from "./plain.ts";

// The Handoff board's status panel, one node on the canvas: three summary cards, the table of screens, and the export
// package of the selected screen. It is computed from the project and never saved. Everything from the file (screen and
// board names) is plain text. Pressing on it never draws, moves or selects a part of the board.

/** On the panel's root: the canvas's gestures and clicks leave anything inside it alone. */
export const PANEL_ATTR = "data-handoff-panel";

export type HandoffData = { panel: HandoffCanvas; /** False while the hand tool is in use: a row can't be chosen then. */ interactive: boolean };
export type HandoffNode = FlowNode<HandoffData, "handoff">;

const LINE = "#E4E0D5";
const MUTED = "#5F5B52";
const GREEN = "#276A42";
const ACCENT = "#B84A22";
const SELECTED_BG = "#FBEAE3";

const COLS = [
  { id: "screen", title: "Screen", w: 146 },
  { id: "design", title: "Design", w: 124 },
  { id: "code", title: "Code", w: 116 },
  { id: "differences", title: "Differences", w: 120 },
  { id: "verified", title: "Last verified", w: 120 },
] as const;

function Card({ number, line, sub, title }: { number?: number; line: string; sub: string; title?: string }) {
  return (
    <div title={title} className="box-border flex h-[44px] min-w-0 flex-1 items-center gap-2 rounded-[12px] border bg-surface px-3" style={{ borderColor: LINE }}>
      {number !== undefined ? <span className="text-[20px] leading-6 font-semibold">{number}</span> : null}
      <span className="min-w-0 text-[13px] leading-4">
        <span className="block truncate">{line}</span>
        <span className="block truncate text-[12px]" style={{ color: MUTED }}>
          {sub}
        </span>
      </span>
    </div>
  );
}

function NotTracked({ why }: { why: string }) {
  return (
    <span title={why} style={{ color: MUTED }}>
      {NOT_TRACKED}
    </span>
  );
}

const button =
  "h-8 cursor-pointer rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-ground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const buttonPrimary = "h-8 cursor-pointer rounded-control border border-transparent bg-accent px-3 text-[13px] font-semibold text-white hover:brightness-95";
const buttonOff = "h-8 cursor-not-allowed rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink-muted opacity-60";

function HandoffPanelView({ data }: NodeProps<HandoffNode>) {
  const { panel, interactive } = data;
  const { rows, summary, selectedKey, pack, prompt, note, reveal } = panel;
  const uid = useId();
  const n = rows.length;
  const viewH = n === 0 ? 0 : tableBodyHeight(n);
  const win = useWindowedRows({ count: n, rowHeight: ROW_H, viewHeight: viewH });
  const selectedIndex = selectedKey === null ? -1 : rows.findIndex((r) => r.key === selectedKey);
  // The row that has the keyboard when the table does (one tab stop for the whole table).
  const [active, setActive] = useState(-1);
  const stop = active >= 0 && active < n ? active : selectedIndex >= 0 ? selectedIndex : 0;
  const pendingFocus = useRef<number | null>(null);
  const rowId = (i: number) => `${uid}-row-${i}`;

  // A row was asked for from elsewhere (the layers panel): it scrolls into view in the table.
  useEffect(() => {
    if (reveal === null) return;
    const at = rows.findIndex((r) => r.key === reveal.key);
    if (at >= 0) win.show(at);
    // Only a new ask scrolls; the table moving by itself never does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.n]);

  // After a key moved the stop to a row that has to be drawn first, the row takes the keyboard.
  useEffect(() => {
    if (pendingFocus.current === null) return;
    const el = document.getElementById(rowId(pendingFocus.current));
    if (!el) return;
    pendingFocus.current = null;
    el.focus({ preventScroll: true });
  });

  const go = (index: number) => {
    const i = stepIndex(index, 0, n);
    setActive(i);
    win.show(i);
    pendingFocus.current = i;
  };
  const onRowKey = (event: ReactKeyboardEvent<HTMLElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let target: number | null = null;
    switch (event.key) {
      case "ArrowDown":
        target = stepIndex(index, 1, n);
        break;
      case "ArrowUp":
        target = stepIndex(index, -1, n);
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = n - 1;
        break;
      case "PageDown":
        target = stepIndex(index, MAX_VISIBLE_ROWS, n);
        break;
      case "PageUp":
        target = stepIndex(index, -MAX_VISIBLE_ROWS, n);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (interactive) panel.onSelect(rows[index]!.key);
        return;
      case "Delete":
      case "Backspace":
        // The table is not a part: these keys must never delete the part that is selected elsewhere on the board.
        event.preventDefault();
        return;
      default:
        return;
    }
    event.preventDefault();
    go(target);
  };

  const multi = summary.boards > 1;
  const row = selectedIndex >= 0 ? rows[selectedIndex]! : null;
  const ready = pack !== null && pack.found && row !== null;
  const offWhy = row === null ? "Choose a screen in the table first." : "This screen is no longer in the project.";
  const slice: number[] = [];
  for (let i = win.range.start; i < win.range.end; i++) slice.push(i);
  const columnStyle = (w: number) => ({ width: w, flex: "none" as const });

  return (
    <div {...{ [PANEL_ATTR]: "" }} role="region" aria-label="Handoff status" className="box-border text-[13px]" style={{ width: PANEL_W }}>
      <div className="flex gap-[9px]" style={{ height: CARDS_H }}>
        <Card number={summary.withContent} line="with content" sub={`of ${summary.total} ${summary.total === 1 ? "screen" : "screens"}`} />
        <Card number={summary.empty} line="empty" sub={emptyNames(rows)} />
        <Card line="Code" sub="Not tracked yet" title="Atelier doesn't know what has been built in code yet, so there is no count." />
      </div>

      <div role="grid" aria-label="Handoff status table" aria-rowcount={n + 1} className="box-border overflow-hidden rounded-[12px] border bg-surface" style={{ marginTop: CARDS_GAP, borderColor: LINE }}>
        <div role="row" aria-rowindex={1} className="flex items-center px-4" style={{ height: HEAD_H }}>
          {COLS.map((c) => (
            <div key={c.id} role="columnheader" className="text-[12px] font-semibold" style={{ ...columnStyle(c.w), color: MUTED }}>
              {c.title}
            </div>
          ))}
        </div>
        {n === 0 ? (
          <div role="rowgroup" className="flex items-center justify-center border-t px-6 text-center text-[13px]" style={{ height: tableBodyHeight(0), borderColor: LINE, color: MUTED }}>
            <div role="row">
              <div role="gridcell">There are no screens yet. Screens added to a Screens board will be listed here.</div>
            </div>
          </div>
        ) : (
          <div
            ref={win.scroller}
            role="rowgroup"
            onScroll={win.onScroll}
            className={`atelier-thin-scrollbar relative overflow-y-auto ${n > MAX_VISIBLE_ROWS ? "nowheel" : ""}`}
            style={{ height: viewH }}
          >
            <div className="relative" style={{ height: win.total }}>
              {slice.map((i) => {
                const r = rows[i]!;
                const selected = r.key === selectedKey;
                return (
                  <div
                    key={r.key}
                    id={rowId(i)}
                    role="row"
                    aria-rowindex={i + 2}
                    aria-selected={selected}
                    tabIndex={i === stop ? 0 : -1}
                    data-row-key={r.key}
                    onClick={() => {
                      setActive(i);
                      if (interactive) panel.onSelect(r.key);
                    }}
                    onKeyDown={(event) => onRowKey(event, i)}
                    className={`absolute right-0 left-0 box-border flex cursor-pointer items-center border-t px-4 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${selected ? "" : "hover:bg-ground"}`}
                    style={{ top: i * ROW_H, height: ROW_H, borderColor: LINE, ...(selected ? { background: SELECTED_BG, boxShadow: `inset 2px 0 0 ${ACCENT}` } : {}) }}
                  >
                    <div role="gridcell" className="min-w-0" style={columnStyle(COLS[0].w)} title={multi ? `${r.name} · ${r.boardName}` : r.name}>
                      <span className={`block truncate leading-4 ${selected ? "font-semibold" : ""}`}>{plain(r.name, 80)}</span>
                      {multi ? (
                        <span className="block truncate text-[11px] leading-[14px]" style={{ color: MUTED }}>
                          {plain(r.boardName, 60)}
                        </span>
                      ) : null}
                    </div>
                    <div role="gridcell" className="flex items-center gap-1.5 whitespace-nowrap" style={columnStyle(COLS[1].w)}>
                      {r.hasContent ? (
                        <>
                          <span style={{ color: GREEN }}>
                            <CheckIcon size={14} />
                          </span>
                          Has content
                        </>
                      ) : (
                        <span style={{ color: MUTED }}>Empty</span>
                      )}
                    </div>
                    <div role="gridcell" style={columnStyle(COLS[2].w)}>
                      <NotTracked why={NOT_TRACKED_WHY.code} />
                    </div>
                    <div role="gridcell" style={columnStyle(COLS[3].w)}>
                      <NotTracked why={NOT_TRACKED_WHY.differences} />
                    </div>
                    <div role="gridcell" style={columnStyle(COLS[4].w)}>
                      <NotTracked why={NOT_TRACKED_WHY.verified} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div role="group" aria-label="Export package" className="box-border overflow-hidden rounded-[12px] border bg-surface p-4" style={{ marginTop: EXPORT_GAP, height: EXPORT_H, borderColor: LINE }}>
        <div className="flex items-center justify-between gap-3" style={{ height: 20 }}>
          <span className="min-w-0 truncate text-[14px] font-semibold">{row === null ? "Export package" : `Export package · ${plain(row.name, 60)}`}</span>
          <span className="shrink-0 text-[12px]" style={{ color: prompt?.cut ? "#8A5A12" : MUTED }}>
            {prompt?.cut ? `The prompt is cut at ${PROMPT_LIMIT.toLocaleString("en-US")} characters` : "Worked out from this screen. Nothing is written by hand."}
          </span>
        </div>
        {row === null || pack === null ? (
          <div className="flex items-center text-[13px]" style={{ height: 58, marginTop: 12, color: MUTED }}>
            Choose a screen in the table to see what its package holds.
          </div>
        ) : (
          <div className="flex gap-3" style={{ marginTop: 12 }}>
            <Tile value={String(pack.prompts)} label="Build prompt" />
            <Tile value={panel.pictures === null ? "0" : String(panel.pictures.screens + panel.pictures.components)} label="Screen images" />
            <Tile value={String(pack.tokens.length)} label="Tokens used" />
            <Tile value={String(pack.components.length)} label="Component links" />
          </div>
        )}
        <div className="flex items-center gap-2" style={{ marginTop: 12 }}>
          <button
            type="button"
            aria-disabled={ready ? undefined : "true"}
            title={ready ? "Read the build prompt in a window" : offWhy}
            onClick={() => {
              if (ready) panel.onPreview();
            }}
            className={ready ? button : buttonOff}
          >
            Preview prompt
          </button>
          <button
            type="button"
            aria-disabled={ready ? undefined : "true"}
            title={ready ? "Copy the build prompt to the clipboard" : offWhy}
            onClick={() => {
              if (ready) panel.onCopy();
            }}
            className={ready ? button : buttonOff}
          >
            Copy prompt
          </button>
          <button
            type="button"
            aria-disabled={ready ? undefined : "true"}
            title={ready ? "Give this screen to another agent, with pictures and every detail" : offWhy}
            onClick={() => {
              if (ready) panel.onHandoff();
            }}
            className={ready ? buttonPrimary : buttonOff}
          >
            Hand off…
          </button>
          <span role="status" className="min-w-0 truncate text-[12px] font-medium" style={{ color: GREEN }}>
            {note ?? ""}
          </span>
        </div>
      </div>
    </div>
  );
}

function Tile({ value, label, small = false }: { value: string; label: string; small?: boolean }) {
  return (
    <div className="box-border min-w-0 flex-1 rounded-control border bg-ground px-3 py-2.5" style={{ borderColor: LINE, height: 58 }}>
      <div className={`truncate font-semibold ${small ? "text-[13px] leading-5" : "text-[16px] leading-5"}`} style={small ? { color: MUTED } : undefined}>
        {value}
      </div>
      <div className="truncate text-[12px] leading-4" style={{ color: MUTED }}>
        {label}
      </div>
    </div>
  );
}

export const HandoffPanelNode = memo(HandoffPanelView);

/** Module-level, so React Flow never sees a new `nodeTypes` object: the artboards, and the panel above them. */
export const handoffNodeTypes = { ...nodeTypes, handoff: HandoffPanelNode };

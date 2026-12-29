import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Board, Node } from "@atelier/schema";
import { inspect } from "../canvas/inspect.ts";
import type { Inspection } from "../canvas/inspect.ts";
import type { MeasuredSize } from "../canvas/Outline.tsx";
import { clip, plain } from "../canvas/plain.ts";
import { describeIssue } from "../canvas/plain.ts";
import type { RenderContext } from "../canvas/render/index.ts";
import { labelFor, selectionFor } from "../canvas/selection.ts";
import type { Located, Selection } from "../canvas/selection.ts";
import { ArtboardIcon, BoardIcon, ComponentLayerIcon, SlotLayerIcon, TextLayerIcon } from "../components/icons.tsx";
import { CellField, CheckRow, Section, TextContentField, ValueField } from "./fields.tsx";
import { useCollapsedSections } from "./sections.ts";

/**
 * What the Inspector slot receives. `onSelect` is for a choice made inside the panel (it takes focus back to the
 * panel's heading afterwards); `onClear` clears the selection. `focusToken` goes up by one each time such a
 * choice was made. `recentEdits` is the slot for the agent update: it is hidden while it is empty.
 */
export type InspectorPanelProps = {
  board: Board;
  artboards: Node[];
  located: Located | null;
  ctx: RenderContext;
  /** What the selected element measured as drawn, in design pixels; null when nothing is selected or not measured yet. */
  measured: MeasuredSize | null;
  onSelect: (selection: Selection) => void;
  onClear: () => void;
  focusToken: number;
  /** How many layers the board has, for the overview shown when nothing is selected. */
  layerCount?: number;
  /** "Recent edits on this element", filled in by the agent update. Not shown when it is null or undefined. */
  recentEdits?: ReactNode;
};

const MAX_LIST = 100;

// X and Y are measured and read-only. Layout decides where a layer sits; an artboard's place is its spot on the canvas.
const placeTitle = (axis: string, artboard: boolean) =>
  artboard ? `${axis} is where this artboard sits on the canvas. Moving artboards comes with editing` : `Layout decides where this sits, so ${axis} is measured and can't be set`;
const placeNote = (artboard: boolean) => (artboard ? "canvas position" : "set by layout");

function KindGlyph({ info }: { info: Inspection }) {
  if (info.isArtboard) return <ArtboardIcon size={18} className="shrink-0 text-ink-muted" />;
  switch (info.kind) {
    case "component":
      return <ComponentLayerIcon size={18} className="shrink-0 text-accent" />;
    case "text":
      return <TextLayerIcon size={18} className="shrink-0 text-ink-muted" />;
    case "slot":
      return <SlotLayerIcon size={18} className="shrink-0 text-ink-muted" />;
    default:
      return <BoardIcon size={18} className="shrink-0 text-ink-muted" />;
  }
}

function autoLine(auto: NonNullable<Inspection["layout"]["auto"]>): string {
  return [
    auto.mode,
    auto.align === "" ? null : auto.align,
    auto.padding === null ? null : `Padding ${auto.padding}`,
    auto.gap === null ? null : `Gap ${auto.gap}`,
    auto.wrap ? "Wrap" : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

/** Copies the element's id. The id sits quietly at the foot of the panel. */
function IdRow({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current !== null && clearTimeout(timer.current)), []);
  const copy = () => {
    const write = typeof navigator !== "undefined" ? navigator.clipboard?.writeText(id) : undefined;
    void (write ?? Promise.reject(new Error("no clipboard"))).then(
      () => setState("copied"),
      () => setState("failed"),
    );
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1800);
  };
  return (
    <div className="mt-3 flex items-center gap-2 border-t border-line py-2 text-[12px] text-ink-muted">
      <span className="shrink-0">id</span>
      <code className="min-w-0 flex-1 truncate font-mono" title={id}>
        {id}
      </code>
      <button
        type="button"
        aria-label="Copy id"
        onClick={copy}
        className="h-7 shrink-0 cursor-pointer rounded-control px-2 text-[12px] font-medium text-ink hover:bg-ground"
      >
        Copy
      </button>
      <span role="status" className="sr-only">
        {state === "copied" ? "Copied the id" : state === "failed" ? "Couldn't copy the id" : ""}
      </span>
      {state !== "idle" ? <span aria-hidden="true">{state === "copied" ? "Copied" : "Couldn't copy"}</span> : null}
    </div>
  );
}

/** The board itself, when nothing is selected: name, kind, counts and its artboards. */
function BoardOverview({
  board,
  artboards,
  layerCount,
  headingRef,
  onSelect,
}: {
  board: Board;
  artboards: Node[];
  layerCount: number | undefined;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  onSelect: (selection: Selection) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line">
        <BoardIcon size={18} className="shrink-0 text-ink-muted" />
        <div className="min-w-0 flex-1">
          <h2 ref={headingRef} tabIndex={-1} className="truncate text-[14px] font-semibold outline-none">
            {board.name.trim() === "" ? "Untitled board" : board.name}
          </h2>
          <p className="text-[12px] text-ink-muted">
            <span className="capitalize">{plain(board.kind, 20)}</span> board · {artboards.length} {artboards.length === 1 ? "artboard" : "artboards"}
            {layerCount === undefined ? "" : ` · ${layerCount} ${layerCount === 1 ? "layer" : "layers"}`}
          </p>
        </div>
      </div>
      <p className="py-3 text-[12px] leading-4 text-ink-muted">Click something on the board to inspect it.</p>
      {artboards.length > 0 ? (
        <>
          <h3 className="flex h-8 items-center text-[12px] font-semibold text-ink-muted">Artboards</h3>
          <ul className="-mx-2 flex flex-col pb-4">
            {artboards.slice(0, MAX_LIST).map((artboard, index) => (
              <li key={`${index}:${plain(artboard.id, 60)}`}>
                <button
                  type="button"
                  onClick={() => {
                    const selection = selectionFor(artboards, index, artboard);
                    if (selection) onSelect(selection);
                  }}
                  className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 text-left text-[13px] hover:bg-ground"
                >
                  <ArtboardIcon className="shrink-0 text-ink-muted" />
                  <span className="min-w-0 truncate">{labelFor(artboard)}</span>
                </button>
              </li>
            ))}
          </ul>
          {artboards.length > MAX_LIST ? <p className="pb-3 text-[12px] text-ink-muted">and {artboards.length - MAX_LIST} more</p> : null}
        </>
      ) : null}
    </div>
  );
}

/** The inspector's Design tab: the selected element's values as they are stored and drawn, and its checks. Shows values only. */
export function InspectorPanel({ board, artboards, located, ctx, measured, onSelect, focusToken, layerCount, recentEdits }: InspectorPanelProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { collapsed, toggle } = useCollapsedSections();
  useEffect(() => {
    if (focusToken > 0) heading.current?.focus({ preventScroll: true });
  }, [focusToken]);
  const info = useMemo(() => (located ? inspect(located, ctx, measured) : null), [located, ctx, measured]);

  if (located === null || info === null) {
    return <BoardOverview board={board} artboards={artboards} layerCount={layerCount} headingRef={heading} onSelect={onSelect} />;
  }

  const section = (id: string, title: string, body: ReactNode) => (
    <Section id={id} title={title} folded={collapsed.has(id)} onToggle={toggle}>
      {body}
    </Section>
  );
  const { layout } = info;
  const hasRecent = recentEdits !== null && recentEdits !== undefined && recentEdits !== false;
  const colorRow = info.text?.color;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2">
        <div className="flex h-14 items-center gap-2 border-b border-line">
          <KindGlyph info={info} />
          <div className="min-w-0 flex-1">
            <h2 ref={heading} tabIndex={-1} className="truncate text-[14px] font-semibold outline-none" title={info.name}>
              {info.name}
            </h2>
            <p className="truncate text-[12px] text-ink-muted" title={info.subtitle}>
              {info.subtitle}
            </p>
          </div>
          {info.isInstance ? (
            <button
              type="button"
              aria-disabled="true"
              title="Detaching an instance arrives with component editing"
              className="h-8 shrink-0 cursor-not-allowed rounded-control px-2 text-[13px] font-medium text-ink opacity-60"
            >
              Detach
            </button>
          ) : null}
        </div>

        {section(
          "layout",
          "Layout",
          <>
            <div className="flex flex-wrap gap-2">
              <CellField id="x" label="X" value={layout.x} title={placeTitle("X", info.isArtboard)} note={placeNote(info.isArtboard)} />
              <CellField id="y" label="Y" value={layout.y} title={placeTitle("Y", info.isArtboard)} note={placeNote(info.isArtboard)} />
              <CellField id="w" label="W" value={layout.w} hint={layout.wHint} from={layout.sizeFrom} />
              <CellField id="h" label="H" value={layout.h} hint={layout.hHint} from={layout.sizeFrom} />
            </div>
            <div className="mt-1 flex min-h-9 items-center gap-2 text-[12px] text-ink-muted" data-field="auto-layout">
              <span className="text-[13px] font-medium whitespace-nowrap text-ink">Auto layout</span>
              <span className="min-w-0 truncate">
                {layout.auto ? autoLine(layout.auto) : "None"}
                {layout.auto?.from ? ` · from ${layout.auto.from}` : ""}
              </span>
            </div>
          </>,
        )}

        {section(
          "appearance",
          "Appearance",
          info.appearance.length > 0 ? (
            info.appearance.map((row) => <ValueField key={row.id} row={row} />)
          ) : (
            <p className="pb-2 text-[12px] text-ink-muted">Nothing to show for text on its own.</p>
          ),
        )}

        {info.text
          ? section(
              "text",
              "Text",
              <>
                <TextContentField content={info.text.content} />
                {info.text.style ? <ValueField row={info.text.style} /> : null}
                {colorRow ? (
                  <ValueField
                    row={colorRow}
                    right={
                      info.contrast ? (
                        <span data-testid="contrast-ratio" style={{ color: info.contrast.status === "fail" ? "#B3362B" : undefined }}>
                          {info.contrast.text}
                        </span>
                      ) : null
                    }
                  />
                ) : null}
              </>,
            )
          : null}

        {info.more.length > 0
          ? section(
              "more-styles",
              `More styles · ${info.more.length}`,
              info.more.map((row) => <ValueField key={row.id} row={row} />),
            )
          : null}

        {info.component
          ? section(
              "component",
              "Component",
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pb-2 text-[13px]">
                <dt className="text-ink-muted">Ref</dt>
                <dd className="min-w-0 break-words">{info.component.ref}</dd>
                <dt className="text-ink-muted">Variant</dt>
                <dd className="min-w-0 break-words">{info.component.variant}</dd>
                <dt className="text-ink-muted">Props</dt>
                <dd className="min-w-0 font-mono text-[12px] break-words">{info.component.props}</dd>
              </dl>,
            )
          : null}

        {info.states
          ? section(
              "states",
              "States and breakpoints",
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pb-2 text-[13px]">
                <dt className="text-ink-muted">States</dt>
                <dd className="min-w-0 break-words">{info.states.states.length > 0 ? info.states.states.join(", ") : "none"}</dd>
                <dt className="text-ink-muted">Breakpoints</dt>
                <dd className="min-w-0 break-words">{info.states.breakpoints.length > 0 ? info.states.breakpoints.join(", ") : "none"}</dd>
                <dt className="text-ink-muted">This artboard</dt>
                <dd className="min-w-0 break-words">{info.states.artboard}</dd>
              </dl>,
            )
          : null}

        {info.a11y
          ? section(
              "accessibility",
              "Accessibility",
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pb-2 text-[13px]">
                <dt className="text-ink-muted">Role</dt>
                <dd className="min-w-0 break-words">{info.a11y.role}</dd>
                <dt className="text-ink-muted">Label</dt>
                <dd className="min-w-0 break-words">{info.a11y.label}</dd>
              </dl>,
            )
          : null}

        {hasRecent ? section("recent-edits", "Recent edits on this element", recentEdits) : null}

        {section(
          "checks",
          "Checks",
          info.checks.length === 0 ? (
            <p className="pb-2 text-[12px] text-ink-muted">Nothing to check for this element.</p>
          ) : (
            <div className="flex flex-col gap-1 pb-2">
              {info.checks.map((check) => (
                <CheckRow key={check.id} check={check} />
              ))}
            </div>
          ),
        )}

        {section(
          "problems",
          "Problems",
          info.issues.length === 0 ? (
            <p className="pb-2 text-[12px] text-ink-muted">Nothing was left out.</p>
          ) : (
            <ul className="flex list-disc flex-col gap-1.5 pb-2 pl-4 text-[13px]">
              {info.issues.slice(0, MAX_LIST).map((issue, i) => (
                <li key={i}>{describeIssue(issue)}</li>
              ))}
            </ul>
          ),
        )}

        <IdRow id={clip(info.id, 200)} />
      </div>
      <div className="flex shrink-0 justify-between gap-3 border-t border-line px-4 py-3 text-[12px] leading-4 text-ink-muted">
        <span className="whitespace-nowrap">
          {info.counts.bound} bound · {info.counts.hard} hard-coded
        </span>
      </div>
    </div>
  );
}

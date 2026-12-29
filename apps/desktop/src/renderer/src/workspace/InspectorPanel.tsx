import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Board, ComponentInfo, ComponentInstance, Node } from "@atelier/schema";
import { describeValue, inspect, slashForm } from "../canvas/inspect.ts";
import type { Inspection, Row } from "../canvas/inspect.ts";
import type { MeasuredSize } from "../canvas/Outline.tsx";
import { clip, plain } from "../canvas/plain.ts";
import { describeIssue } from "../canvas/plain.ts";
import { breakpointFor, describeInstance } from "../canvas/render/index.ts";
import type { RenderContext } from "../canvas/render/index.ts";
import { labelFor, selectionFor } from "../canvas/selection.ts";
import type { Located, Selection } from "../canvas/selection.ts";
import { ArtboardIcon, BoardIcon, ComponentLayerIcon, SlotLayerIcon, TextLayerIcon } from "../components/icons.tsx";
import { CellField, CheckRow, Section, SelectField, TextContentField, ValueField } from "./fields.tsx";
import {
  ALIGN_CONTENT,
  ALIGN_ITEMS,
  alignWords,
  borderKeys,
  fillKey,
  layoutOps,
  nameOps,
  parseCoordinate,
  positionOps,
  readLayout,
  readSize,
  readStyle,
  readText,
  sizeOps,
  spaceTokens,
  styleOps,
  textOps,
} from "./fieldOps.ts";
import type { FieldResult, StyleKind } from "./fieldOps.ts";
import { FieldInput, stepNumberText, useDraft } from "./inputs.tsx";
import type { CommitOutcome } from "./inputs.tsx";
import { InstanceSection, StateNote, UsedByBlock, VariantProperties } from "./ComponentInspector.tsx";
import { detachOps, variantOps } from "./componentOps.ts";
import { componentPicks, isKnownState, stateForVariant } from "./componentView.ts";
import { useCollapsedSections } from "./sections.ts";
import { boardWithStateView, stateOps, stateView, stateWord } from "./stateOps.ts";
import { tokenOptions } from "./tokenOptions.ts";
import { EditRefused } from "./useEditing.ts";
import type { SendBoardOperations } from "./useEditing.ts";

/**
 * What the Inspector slot receives. `onSelect` is for a choice made inside the panel (it takes focus back to the
 * panel's heading afterwards); `onClear` clears the selection. `focusToken` goes up by one each time such a
 * choice was made. `recentEdits` is the slot for the agent update: it is hidden while it is empty.
 * `send` saves board operations (see useEditing); `canUndo` says whether the footer may mention Ctrl+Z.
 * `focusRequest` asks the panel to focus the name or the text field (Enter and F2); the panel calls
 * `onFocusRequestHandled` once it has done so, or when there is nothing to focus.
 */
export type InspectorPanelProps = {
  board: Board;
  artboards: Node[];
  located: Located | null;
  ctx: RenderContext;
  /** What the selected element measured as drawn, in design pixels; null when nothing is selected or not measured yet. */
  measured: MeasuredSize | null;
  /** `keepFocus` leaves the keyboard where it is (a picker in the panel), instead of moving it to the heading. */
  onSelect: (selection: Selection, keepFocus?: boolean) => void;
  onClear: () => void;
  focusToken: number;
  /** How many layers the board has, for the overview shown when nothing is selected. */
  layerCount?: number;
  /** "Recent edits on this element", filled in by the agent update. Not shown when it is null or undefined. */
  recentEdits?: ReactNode;
  send: SendBoardOperations;
  canUndo: boolean;
  focusRequest?: { kind: "name" | "content"; n: number } | null;
  onFocusRequestHandled?: () => void;
  /** The instances of a component, for "Used by". Without it the section says nothing is known. */
  usageOf?: (component: ComponentInfo) => readonly ComponentInstance[];
  /** Shows a component on its own board. */
  onGoToComponent?: (component: ComponentInfo) => void;
  /**
   * Research board, selection in a cluster: the cluster's block goes under the heading (it is drawn with the panel's own
   * section folds), and `subtitle` replaces the heading's second line. `key` changes with the cluster, not with the
   * part, so moving from one note to the next keeps the block (and the keyboard on its buttons) as it is.
   */
  research?: { key: string; subtitle: string | null; render: (section: (id: string, title: string, body: ReactNode) => ReactNode) => ReactNode } | null;
  /** Shown under the board's name when nothing is selected (the Research board's Display switch). */
  overviewExtra?: ReactNode;
};

const MAX_LIST = 100;

// X and Y are measured. Layout decides where a layer sits, so only an artboard's canvas position can be set.
const placeTitle = (axis: string, artboard: boolean) =>
  artboard ? `${axis} is where this artboard sits on the canvas` : `Layout decides where this sits, so ${axis} is measured and can't be set`;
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
  extra,
}: {
  board: Board;
  artboards: Node[];
  extra?: ReactNode;
  layerCount: number | undefined;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  onSelect: (selection: Selection) => void;
}) {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4">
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
      {extra}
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

const emptyValue = { text: "", token: false, swatch: null, resolved: null, missing: false } as const;
const bareRow = (id: string, label: string): Row => ({ id, label, value: emptyValue, from: null });

/** A stored style value as the text of its field: tokens in slash form, opacity as a percentage, "" when not set. */
function storedText(value: string | number | undefined, kind: StyleKind): string {
  if (value === undefined) return "";
  if (typeof value === "number") return kind === "opacity" ? `${Math.round(value * 10000) / 100}%` : String(value);
  return slashForm(value);
}

const percentStep = (text: string, delta: number) => stepNumberText(text, delta, 0, 100);
const pxStep = (text: string, delta: number) => stepNumberText(text, delta, 0, 20000);
const placeStep = (text: string, delta: number) => stepNumberText(text, delta, -1_000_000, 1_000_000);
const plainStep = (text: string, delta: number) => stepNumberText(text, delta, 0);

/** The name in the heading: double-click it (or press F2) to change it. Enter and blur save, Escape goes back. */
function NameHeading({
  name,
  info,
  headingRef,
  editing,
  setEditing,
  commit,
}: {
  name: string;
  info: Inspection;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  commit: (text: string) => Promise<CommitOutcome> | CommitOutcome;
}) {
  if (!editing) {
    return (
      <h2
        ref={headingRef}
        tabIndex={-1}
        onDoubleClick={() => setEditing(true)}
        className="truncate text-[14px] font-semibold outline-none"
        title={`${info.name}. Double-click or press F2 to rename`}
      >
        {info.name}
      </h2>
    );
  }
  return <RenameInput name={name} commit={commit} onDone={() => { setEditing(false); requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true })); }} />;
}

function RenameInput({ name, commit, onDone }: { name: string; commit: (text: string) => Promise<CommitOutcome> | CommitOutcome; onDone: () => void }) {
  const draft = useDraft(name, async (text) => {
    const outcome = await commit(text);
    if (outcome === true) onDone();
    return outcome;
  });
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.select();
  }, []);
  return (
    <div className="min-w-0">
      <input
        ref={ref}
        aria-label="Name"
        aria-invalid={draft.problem !== null ? true : undefined}
        value={draft.value}
        spellCheck={false}
        onChange={(event) => draft.type(event.target.value)}
        onBlur={() => {
          if (draft.editing) draft.commit();
          else onDone();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            if (draft.editing) draft.commit();
            else onDone();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            draft.revert();
            onDone();
          }
        }}
        className="h-7 w-full min-w-0 rounded-control border border-line bg-surface px-1.5 text-[14px] font-semibold"
      />
      {draft.problem !== null ? (
        <p role="alert" className="text-[12px] leading-4 text-[#B3362B]">
          {draft.problem}
        </p>
      ) : null}
    </div>
  );
}

/** The inspector's Design tab: the selected element's values as they are stored and drawn, each one an input, and its checks. */
export function InspectorPanel({
  board,
  artboards,
  located,
  ctx,
  measured,
  onSelect,
  focusToken,
  layerCount,
  recentEdits,
  send,
  canUndo,
  focusRequest,
  onFocusRequestHandled,
  usageOf,
  onGoToComponent,
  research,
  overviewExtra,
}: InspectorPanelProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const [renaming, setRenaming] = useState(false);
  const { collapsed, toggle } = useCollapsedSections();
  useEffect(() => {
    if (focusToken > 0) heading.current?.focus({ preventScroll: true });
  }, [focusToken]);
  // A selected state cell is shown as that state draws the variant, so the inspector reads what the person sees.
  const stateName = located?.state ?? null;
  const shown = useMemo<Located | null>(() => {
    if (located === null || stateName === null) return located;
    return { ...located, node: stateView(located.node, breakpointFor(located.artboard), stateName) };
  }, [located, stateName]);
  const info = useMemo(() => (shown ? inspect(shown, ctx, measured) : null), [shown, ctx, measured]);
  const boardRef = useRef(board);
  boardRef.current = board;

  // Enter and F2 ask for a field. A folded section is opened first; the effect then runs again and focuses.
  const requested = focusRequest ?? null;
  useEffect(() => {
    if (requested === null) return;
    if (located === null) return void onFocusRequestHandled?.();
    if (requested.kind === "name") {
      setRenaming(true);
      return void onFocusRequestHandled?.();
    }
    const holder = info?.isInstance === true ? "component" : "text"; // an instance's words are its Label
    if (collapsed.has(holder)) return void toggle(holder);
    const field = contentRef.current;
    if (field === null) return void onFocusRequestHandled?.();
    field.focus({ preventScroll: false });
    field.select();
    onFocusRequestHandled?.();
  }, [requested, located, collapsed]);

  if (located === null || shown === null || info === null) {
    return <BoardOverview board={board} artboards={artboards} layerCount={layerCount} headingRef={heading} onSelect={onSelect} extra={overviewExtra} />;
  }

  const nodeId = located.node.id;
  const rawNode = shown.node;
  const bp = breakpointFor(located.artboard);
  const tokens = ctx.tokens;
  const onComponents = board.kind === "components";
  const picks = onComponents ? componentPicks(ctx.components, located) : null;
  const draw = info.isInstance ? describeInstance(located.node, ctx, located.artboard) : null;
  const plan = info.isInstance && ctx.components !== undefined ? detachOps(board, ctx.components, nodeId) : null;
  const detachReason = plan === null ? "There are no components in this project to copy from" : plan.ok ? null : plan.reason;
  const goTo = (index: number | null, state: string) => {
    if (picks === null || index === null) return;
    const variant = picks.component.variants[index];
    if (variant === undefined) return;
    const wanted = isKnownState(state) ? state : null;
    const to = selectionFor(artboards, located.artboardIndex, variant.node, stateForVariant(variant.node, wanted));
    if (to !== null) onSelect(to, true);
  };

  /** A commit function for one field: checks what was typed against the board as it is, then saves it as an edit. */
  const make =
    (build: (b: Board, text: string) => FieldResult) =>
    async (text: string): Promise<CommitOutcome> => {
      const built = (b: Board): FieldResult => {
        if (stateName === null) return build(b, text);
        // The field reads the variant as the state draws it; what it changes is saved as one change to `states`.
        const made = build(boardWithStateView(b, nodeId, bp, stateName), text);
        return made.ok ? stateOps(b, nodeId, stateName, made.ops, bp) : made;
      };
      const pre = built(boardRef.current);
      if (!pre.ok) return pre.reason;
      if (pre.ops.length === 0) return true;
      const boardId = boardRef.current.id;
      return send(boardId, (b) => {
        const r = built(b);
        if (!r.ok) throw new EditRefused(r.reason);
        return r.ops;
      });
    };
  const style = (property: string, kind: StyleKind) => make((b, text) => styleOps(b, nodeId, property, text, kind, tokens));
  const layoutPatch = (patch: Parameters<typeof layoutOps>[2]) => void make((b) => layoutOps(b, nodeId, patch, tokens))("");
  const colorOptions = tokenOptions(tokens, "color", ctx.theme);
  const radiusOptions = tokenOptions(tokens, "radius", ctx.theme);
  const typeOptions = tokenOptions(tokens, "type", ctx.theme);
  const spaceOptions = tokenOptions(tokens, "space", ctx.theme);

  const section = (id: string, title: string, body: ReactNode) => (
    <Section id={id} title={title} folded={collapsed.has(id)} onToggle={toggle}>
      {body}
    </Section>
  );
  const { layout } = info;
  const hasRecent = recentEdits !== null && recentEdits !== undefined && recentEdits !== false;
  const fieldsKey = `${board.id}\u0000${nodeId}\u0000${located.artboardIndex}\u0000${stateName ?? ""}`;

  // ---- appearance: always the same rows for a part that has a fill (fill, radius, opacity, border, shadow) ----
  const rowOf = (id: string, label: string) => info.appearance.find((r) => r.id === id) ?? bareRow(id, label);
  const styleRow = (id: string, label: string, property: string, kind: StyleKind, extra: Partial<Parameters<typeof ValueField>[0]> = {}) => {
    const now = readStyle(rawNode, bp, property);
    const row = rowOf(id, label);
    return (
      <ValueField
        key={id}
        row={row}
        stored={storedText(now.value, kind)}
        onCommit={style(property, kind)}
        placeholder={info.isInstance ? "From component" : kind === "opacity" ? "100%" : kind === "radius" ? "0" : "None"}
        {...extra}
      />
    );
  };
  const isTextNode = info.kind === "text";
  const fillProperty = fillKey(rawNode, bp);
  const border = borderKeys(rawNode, bp);
  const longhands = !(border.length === 1 && border[0] === "border");
  const BORDER_LABEL: Record<string, string> = { border: "Border", borderWidth: "Width", borderStyle: "Style", borderColor: "Color" };
  const BORDER_NAME: Record<string, string> = { border: "Border", borderWidth: "Border width", borderStyle: "Border style", borderColor: "Border color" };

  const l = readLayout(rawNode, bp).layout;
  const mode = l?.mode === "row" || l?.mode === "grid" ? l.mode : "column";
  const words = alignWords(l?.align);
  const canAddLayout = spaceTokens(tokens).length > 0;
  const isArtboard = info.isArtboard;
  const gapRow = l ? describeValue("gap", l.gap, ctx, undefined) : emptyValue;
  const paddingRow = l ? describeValue("padding", l.padding, ctx, undefined) : emptyValue;
  const place = (axis: "x" | "y") =>
    make((b, text) => {
      const v = parseCoordinate(text);
      if (typeof v === "object") return { ok: false, reason: v.reason };
      return positionOps(b, nodeId, { [axis]: v }, measured ? { x: measured.x, y: measured.y } : null);
    });
  const size = (axis: "w" | "h") => make((b, text) => sizeOps(b, nodeId, axis, text));
  const content = readText(rawNode, bp).value;
  const sameEverywhere = (what: string) => (): CommitOutcome => `${what} is the same in every state. Change it on Default.`;
  // A variant says which component it belongs to and which state is selected.
  const isVariant = picks !== null && picks.variantIndex !== null && picks.component.variants[picks.variantIndex]?.node.id === nodeId;
  const subtitle = research?.subtitle ?? (isVariant && picks !== null ? `${plain(picks.component.name, 60)} · ${stateName === null ? "Default" : stateWord(stateName)}` : info.subtitle);
  const onDefault = stateName === null ? undefined : () => goTo(picks?.variantIndex ?? null, "");
  const variantName = picks !== null && picks.variantIndex !== null ? String(picks.component.variants[picks.variantIndex]?.name ?? "") : labelFor(located.node);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1 overflow-y-auto px-4 pb-2">
        <div className="flex h-14 items-center gap-2 border-b border-line">
          <KindGlyph info={info} />
          <div className="min-w-0 flex-1">
            <NameHeading
              name={typeof rawNode.name === "string" ? rawNode.name : ""}
              info={info}
              headingRef={heading}
              editing={renaming}
              setEditing={setRenaming}
              commit={stateName === null ? make((b, text) => nameOps(b, nodeId, text)) : sameEverywhere("The name")}
            />
            <p className="truncate text-[12px] text-ink-muted" title={subtitle}>
              {subtitle}
            </p>
          </div>
          {info.isInstance ? (
            <button
              type="button"
              aria-disabled={detachReason === null ? undefined : "true"}
              title={detachReason ?? "Replace this instance by a plain copy of the component, so it can change on its own"}
              onClick={() => {
                if (detachReason !== null || plan === null || !plan.ok || ctx.components === undefined) return;
                const components = ctx.components;
                void send(
                  board.id,
                  (b) => {
                    const r = detachOps(b, components, nodeId);
                    if (!r.ok) throw new EditRefused(r.reason);
                    return r.ops;
                  },
                  { select: plan.select },
                );
              }}
              className={`h-8 shrink-0 rounded-control px-2 text-[13px] font-medium text-ink ${detachReason === null ? "cursor-pointer hover:bg-ground" : "cursor-not-allowed opacity-60"}`}
            >
              Detach
            </button>
          ) : null}
        </div>

        {stateName !== null ? <StateNote state={stateName} variant={variantName} onDefault={onDefault} /> : null}
        {picks !== null
          ? section("variant-properties", "Variant properties", <VariantProperties picks={picks} onState={(v) => goTo(picks.variantIndex, v)} onSize={(i) => goTo(i, picks.state ?? "")} />)
          : null}

        {research ? <div key={`research:${research.key}`}>{research.render(section)}</div> : null}

        <div key={`component:${fieldsKey}`}>
        {info.component
          ? section(
              "component",
              "Component",
              <>
                <InstanceSection
                  refName={info.component.ref}
                  wantedVariant={info.component.variant}
                  draw={draw}
                  label={content}
                  labelRef={contentRef}
                  onLabel={stateName === null ? make((b, text) => textOps(b, nodeId, text)) : sameEverywhere("The label")}
                  onVariant={(name) => void make((b) => variantOps(b, nodeId, name))("")}
                  onGoTo={onGoToComponent}
                />
                {info.component.props !== "none" ? (
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pb-2 text-[13px]">
                    <dt className="text-ink-muted">Props</dt>
                    <dd className="min-w-0 font-mono text-[12px] break-words">{info.component.props}</dd>
                  </dl>
                ) : null}
              </>,
            )
          : null}
        </div>

        <div key={fieldsKey}>
          {section(
            "layout",
            "Layout",
            <>
              <div className="flex flex-wrap gap-2">
                <CellField
                  id="x"
                  label="X"
                  value={layout.x}
                  title={placeTitle("X", isArtboard)}
                  note={placeNote(isArtboard)}
                  onCommit={isArtboard ? place("x") : undefined}
                  step={placeStep}
                />
                <CellField
                  id="y"
                  label="Y"
                  value={layout.y}
                  title={placeTitle("Y", isArtboard)}
                  note={placeNote(isArtboard)}
                  onCommit={isArtboard ? place("y") : undefined}
                  step={placeStep}
                />
                <CellField
                  id="w"
                  label="W"
                  value={layout.w}
                  hint={layout.wHint}
                  from={readSize(rawNode, bp, "w").override ? layout.sizeFrom : null}
                  onCommit={size("w")}
                  step={pxStep}
                />
                <CellField
                  id="h"
                  label="H"
                  value={layout.h}
                  hint={layout.hHint}
                  from={readSize(rawNode, bp, "h").override ? layout.sizeFrom : null}
                  onCommit={size("h")}
                  step={pxStep}
                />
              </div>
              <div className="mt-1" data-field="auto-layout">
                <div className="flex min-h-9 items-center gap-2 text-[12px] text-ink-muted">
                  <span className="text-[13px] font-medium whitespace-nowrap text-ink">Auto layout</span>
                  {layout.auto?.from ? <span>from {layout.auto.from}</span> : null}
                  <div className="flex-1" />
                  {l === null ? (
                    <button
                      type="button"
                      aria-disabled={canAddLayout ? undefined : "true"}
                      title={canAddLayout ? "Lay the children out in a row or column" : "Add a spacing token to this project first: gap and padding use them"}
                      onClick={() => canAddLayout && layoutPatch({ mode: "column" })}
                      className={`h-8 rounded-control border border-line bg-surface px-2.5 text-[13px] font-medium text-ink ${canAddLayout ? "cursor-pointer hover:bg-ground" : "cursor-not-allowed opacity-60"}`}
                    >
                      Add auto layout
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-disabled={stateName === null ? undefined : "true"}
                      onClick={() => stateName === null && layoutPatch(null)}
                      title={stateName === null ? "Take auto layout off" : "A state can't take auto layout off. Do it on Default: it is the same in every state."}
                      className={`h-8 rounded-control border border-line bg-surface px-2.5 text-[13px] font-medium text-ink ${stateName === null ? "cursor-pointer hover:bg-ground" : "cursor-not-allowed opacity-60"}`}
                    >
                      Remove
                    </button>
                  )}
                </div>
                {l !== null ? (
                  <div className="flex flex-col gap-2 pb-2">
                    <div className="flex gap-2">
                      <SelectField
                        id="layout-mode"
                        label="Direction"
                        value={mode}
                        choices={[
                          { value: "row", label: "Row" },
                          { value: "column", label: "Column" },
                          { value: "grid", label: "Grid" },
                        ]}
                        onPick={(value) => layoutPatch({ mode: value as "row" | "column" | "grid" })}
                      />
                      <label className="flex min-w-0 flex-1 items-end gap-1.5 pb-1.5 text-[13px] text-ink">
                        <input
                          type="checkbox"
                          checked={l.wrap === true}
                          disabled={mode === "grid"}
                          onChange={(event) => layoutPatch({ wrap: event.target.checked })}
                          className="size-4 accent-[#B84A22]"
                        />
                        Wrap
                      </label>
                    </div>
                    <div className="flex gap-2">
                      <SelectField
                        id="layout-align-items"
                        label="Align items"
                        value={words.items}
                        choices={ALIGN_ITEMS.map((w) => ({ value: w, label: w }))}
                        onPick={(value) => layoutPatch({ align: `${value} ${words.content}` })}
                      />
                      <SelectField
                        id="layout-align-content"
                        label="Align content"
                        value={words.content}
                        choices={ALIGN_CONTENT.map((w) => ({ value: w, label: w }))}
                        onPick={(value) => layoutPatch({ align: `${words.items} ${value}` })}
                      />
                    </div>
                    <div className="flex gap-2">
                      {(["gap", "padding"] as const).map((field) => {
                        const raw = typeof l[field] === "string" ? l[field] : "";
                        const shown = field === "gap" ? gapRow : paddingRow;
                        return (
                          <div key={field} data-field={`layout-${field}`} className="flex min-w-0 flex-1 flex-col gap-0.5 text-[12px] text-ink-muted">
                            <span>{field === "gap" ? "Gap" : "Padding"}</span>
                            <FieldInput
                              label={field === "gap" ? "Gap" : "Padding"}
                              stored={slashForm(raw)}
                              onCommit={make((b, text) => layoutOps(b, nodeId, { [field]: text }, tokens))}
                              options={spaceOptions}
                              swatch={null}
                              right={shown.missing ? "not in this project" : shown.resolved}
                              missing={shown.missing}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </>,
          )}

          {section(
            "appearance",
            onComponents ? "Tokens" : "Appearance",
            isTextNode && info.appearance.length === 0 ? (
              <>
                {styleRow("opacity", "Opacity", "opacity", "opacity", { step: percentStep })}
                {styleRow("border", "Border", "border", "raw", { label: "Border" })}
                {styleRow("shadow", "Shadow", "boxShadow", "raw")}
              </>
            ) : (
              <>
                {styleRow("fill", "Fill", fillProperty, "color", { options: colorOptions, clearLabel: "None" })}
                {styleRow("radius", "Radius", "borderRadius", "radius", { options: radiusOptions, clearLabel: "None", step: plainStep })}
                {styleRow("opacity", "Opacity", "opacity", "opacity", { step: percentStep })}
                {border.map((key) => {
                  const now = readStyle(rawNode, bp, key);
                  const row: Row = {
                    id: longhands ? `border-${key.slice(6).toLowerCase()}` : "border",
                    label: BORDER_LABEL[key] ?? key,
                    value: now.value === undefined ? emptyValue : describeValue(key, now.value, ctx, undefined),
                    from: now.override ? (bp ?? null) : null,
                  };
                  return (
                    <ValueField
                      key={key}
                      row={row}
                      label={BORDER_NAME[key]}
                      stored={storedText(now.value, "raw")}
                      onCommit={style(key, key === "borderColor" ? "color" : "raw")}
                      options={key === "borderColor" ? colorOptions : undefined}
                      clearLabel={key === "borderColor" ? "None" : undefined}
                      placeholder={info.isInstance ? "From component" : "None"}
                    />
                  );
                })}
                {styleRow("shadow", "Shadow", "boxShadow", "raw")}
              </>
            ),
          )}

          {/* An instance has no text of its own: its words are the Label above, its type and colour are the component's. */}
          {info.text && !info.isInstance
            ? section(
                "text",
                "Text",
                <>
                  <TextContentField content={content} onCommit={stateName === null ? make((b, text) => textOps(b, nodeId, text)) : sameEverywhere("The text")} inputRef={contentRef} />
                  {(() => {
                    const font = readStyle(rawNode, bp, "font");
                    const row = info.text!.style ?? bareRow("type-style", "Style");
                    return (
                      <ValueField
                        row={row}
                        stored={storedText(font.value, "font")}
                        onCommit={style("font", "font")}
                        options={typeOptions}
                        clearLabel="None"
                        placeholder={row.value.text === "Custom" ? "Custom" : "None"}
                        label="Text style"
                      />
                    );
                  })()}
                  <ValueField
                    row={info.text.color}
                    stored={storedText(readStyle(rawNode, bp, "color").value, "color")}
                    onCommit={style("color", "color")}
                    options={colorOptions}
                    clearLabel="None"
                    placeholder="Inherited"
                    label="Text color"
                    right={
                      info.contrast ? (
                        <span data-testid="contrast-ratio" style={{ color: info.contrast.status === "fail" ? "#B3362B" : undefined }}>
                          {info.contrast.text}
                        </span>
                      ) : info.text.color.value.missing ? (
                        "not in this project"
                      ) : (
                        info.text.color.value.resolved
                      )
                    }
                  />
                </>,
              )
            : null}

          {info.more.length > 0
            ? section(
                "more-styles",
                `More styles · ${info.more.length}`,
                info.more.map((row) => {
                  const property = row.id.slice("more:".length);
                  return (
                    <ValueField
                      key={row.id}
                      row={row}
                      label={row.label}
                      stored={storedText(readStyle(rawNode, bp, property).value, "raw")}
                      onCommit={style(property, "raw")}
                      placeholder={info.isInstance ? "From component" : "None"}
                    />
                  );
                }),
              )
            : null}
        </div>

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

        {picks !== null
          ? section("used-by", "Used by", usageOf ? <UsedByBlock instances={usageOf(picks.component)} /> : <p className="pb-2 text-[12px] text-ink-muted">Usage isn't known here.</p>)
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
          info.issues.length === 0 && !(draw !== null && !draw.ok) ? (
            <p className="pb-2 text-[12px] text-ink-muted">Nothing was left out.</p>
          ) : (
            <ul className="flex list-disc flex-col gap-1.5 pb-2 pl-4 text-[13px]">
              {draw !== null && !draw.ok ? <li data-testid="instance-problem-item">{draw.reason}</li> : null}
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
        {canUndo ? <span className="whitespace-nowrap">Ctrl+Z undoes the last edit</span> : null}
      </div>
    </div>
  );
}

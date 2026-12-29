import { memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import type { Node as FlowNode, NodeProps } from "@xyflow/react";
import { arrowWords, warningPill } from "@atelier/schema";
import type { FlowArrow, FlowReport, FlowStep, Node } from "@atelier/schema";
import { ArtboardLabel, BODY_ATTR } from "./ArtboardNode.tsx";
import { CanvasBusContext } from "./bus.ts";
import { CARD_H, CARD_W, pillWidth, warningWidth } from "./flowLayout.ts";
import type { FlowLayout, Point, Rect } from "./flowLayout.ts";
import type { FlowCanvas } from "./flowCanvas.ts";
import { domIdOf } from "./selection.ts";

export type FlowData = {
  flowIndex: number;
  report: FlowReport;
  layout: FlowLayout;
  canvas: FlowCanvas;
  label: string;
  /** Dragging from a step's edge adds an arrow (not with the hand tool, which pans). */
  canConnect: boolean;
  /** A step was chosen by key (or its handle): the surface selects it. */
  choose: (artboardIndex: number, node: Node) => void;
};
export type FlowBoxNode = FlowNode<FlowData, "flow">;
export type LegendNode = FlowNode<Record<string, never>, "legend">;

/** On a card (a step), and what a drag from its edge looks for. The values are only compared as strings. */
export const STEP_ATTR = "data-flow-step";
export const FLOW_ATTR = "data-flow-index";
/** On an arrow: its index in the saved list. */
export const ARROW_ATTR = "data-flow-arrow";

const INK = "#1d1c19";
const ACCENT = "#b84a22";
const AMBER = "#b7791f";
const LINE = "#e4e0d5";
const HANDLE = 16;

type Look = { stroke: string; dash: string | undefined; head: "ink" | "accent" | "amber" };

/** How an arrow is drawn: to a missing screen it is dashed amber, a return is the accent colour, any other is ink. */
function lookOf(arrow: FlowArrow, dashed: boolean): Look {
  if (dashed) return { stroke: AMBER, dash: "5 4", head: "amber" };
  if (arrow.kind === "return") return { stroke: ACCENT, dash: undefined, head: "accent" };
  return { stroke: INK, dash: undefined, head: "ink" };
}

const pathOf = (points: readonly Point[]): string => points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");

/** A label cut to the pill it is drawn in (the width is the layout's own estimate), with an ellipsis. */
function fitLabel(label: string, width: number): string {
  const room = Math.max(1, Math.floor((width - 18) / 6.6));
  const chars = [...label];
  return chars.length <= room ? label : `${chars.slice(0, Math.max(1, room - 1)).join("")}…`;
}

function ArrowShape({
  flowIndex,
  arrow,
  points,
  dashed,
  pill,
  selected,
  changed,
  from,
  to,
  onPick,
}: {
  flowIndex: number;
  arrow: FlowArrow;
  points: Point[];
  dashed: boolean;
  pill: Rect | null;
  selected: boolean;
  changed: boolean;
  from: string;
  to: string;
  onPick: (flowIndex: number, arrow: FlowArrow) => void;
}) {
  const look = lookOf(arrow, dashed);
  const d = pathOf(points);
  const name = arrowWords(arrow, from, to);
  const width = selected ? 2.6 : 1.6;
  const pick = () => onPick(flowIndex, arrow);
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={name}
      aria-pressed={selected}
      {...{ [ARROW_ATTR]: String(arrow.index), [FLOW_ATTR]: String(flowIndex) }}
      data-selected={selected ? "true" : undefined}
      data-changed={changed ? "true" : undefined}
      className="atelier-arrow"
      style={{ pointerEvents: "none" }}
      onKeyDown={(event: ReactKeyboardEvent<SVGGElement>) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        pick();
      }}
    >
      {/* A wide invisible stroke, so a thin line is easy to hit. */}
      <path d={d} fill="none" stroke="transparent" strokeWidth={14} style={{ pointerEvents: "stroke", cursor: "pointer" }} />
      {changed ? <path d={d} fill="none" stroke={ACCENT} strokeOpacity={0.25} strokeWidth={8} strokeLinejoin="round" /> : null}
      <path
        className="atelier-arrow-line"
        d={d}
        fill="none"
        stroke={look.stroke}
        strokeWidth={width}
        strokeLinejoin="round"
        {...(look.dash ? { strokeDasharray: look.dash } : {})}
        markerEnd={`url(#flow-head-${flowIndex}-${look.head})`}
      />
      {pill && arrow.label !== "" ? (
        <g style={{ pointerEvents: "all", cursor: "pointer" }}>
          <rect x={pill.x} y={pill.y} width={pill.w} height={pill.h} rx={pill.h / 2} fill="#ffffff" stroke={selected ? ACCENT : LINE} strokeWidth={selected ? 2 : 1} />
          <text x={pill.x + pill.w / 2} y={pill.y + pill.h / 2} textAnchor="middle" dominantBaseline="central" fontSize={12} fill={INK} style={{ userSelect: "none" }}>
            {fitLabel(arrow.label, pill.w)}
          </text>
        </g>
      ) : null}
    </g>
  );
}

function Heads({ flowIndex }: { flowIndex: number }) {
  const head = (key: string, color: string) => (
    <marker key={key} id={`flow-head-${flowIndex}-${key}`} viewBox="0 0 8 8" markerWidth={12.8} markerHeight={12.8} refX={6} refY={4} orient="auto" markerUnits="userSpaceOnUse">
      <path d="M1 1 L6 4 L1 7" fill="none" stroke={color} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
    </marker>
  );
  return (
    <defs>
      {head("ink", INK)}
      {head("accent", ACCENT)}
      {head("amber", AMBER)}
    </defs>
  );
}

function WarningPill({ rect, text }: { rect: Rect; text: string }) {
  return (
    <g aria-hidden="true" data-flow-warning={text}>
      <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={8} fill="#fbf1dc" stroke={AMBER} strokeWidth={1} />
      <g transform={`translate(${rect.x + 8} ${rect.y + 7}) scale(0.7)`}>
        <path d="M10 3 L18 17 H2 Z M10 8 V12 M10 14.5 V15" fill="none" stroke={AMBER} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <text x={rect.x + 26} y={rect.y + rect.h / 2} dominantBaseline="central" fontSize={12} fontWeight={500} fill="#6b4a0e">
        {text}
      </text>
    </g>
  );
}

function StatusIcon({ designed }: { designed: boolean }) {
  return (
    <svg aria-hidden="true" width={14} height={14} viewBox="0 0 20 20" fill="none" stroke={designed ? "#276a42" : "#5f5b52"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d={designed ? "M5 10 L9 14 L15 6" : "M10 4 V16 M4 10 H16"} />
    </svg>
  );
}

function Card({
  flowIndex,
  step,
  rect,
  warning,
  hasConnect,
  onStartConnect,
  onChoose,
}: {
  flowIndex: number;
  step: FlowStep;
  rect: Rect;
  warning: string | null;
  hasConnect: boolean;
  onStartConnect: (event: ReactPointerEvent<HTMLButtonElement>, step: FlowStep) => void;
  onChoose: (step: FlowStep) => void;
}) {
  const designed = step.status === "designed";
  const label = `${step.name}, ${designed ? "Designed" : "Missing"}${warning !== null ? `, ${warning}` : ""}`;
  const domId = step.duplicate ? "" : domIdOf(step.node);
  return (
    <div className="group absolute" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
      <div
        role="button"
        tabIndex={0}
        aria-label={label}
        data-node-id={domId}
        data-node-type="frame"
        {...{ [STEP_ATTR]: step.duplicate ? "" : step.id, [FLOW_ATTR]: String(flowIndex) }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.stopPropagation();
          onChoose(step);
        }}
        className={`box-border flex h-full w-full flex-col justify-between rounded-[12px] bg-surface px-3 py-2.5 text-left ${
          designed ? "border border-line" : "border-2 border-dashed border-line-strong"
        }`}
      >
        <span className="line-clamp-2 text-[13px] leading-4 font-semibold break-words text-ink">{step.name}</span>
        <span className="flex items-center gap-1.5 text-[12px] leading-4 text-ink-muted">
          <StatusIcon designed={designed} />
          {designed ? "Designed" : "Missing"}
        </span>
      </div>
      {hasConnect && !step.duplicate ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Draw an arrow from ${step.name}`}
          title="Drag onto another step to add an arrow"
          onPointerDown={(event) => onStartConnect(event, step)}
          onClick={(event) => {
            event.stopPropagation();
            onChoose(step);
          }}
          className="nopan nodrag absolute top-1/2 flex cursor-crosshair items-center justify-center rounded-full border-2 border-accent bg-surface p-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
          style={{ left: rect.w - HANDLE / 2, width: HANDLE, height: HANDLE, marginTop: -HANDLE / 2 }}
        />
      ) : null}
    </div>
  );
}

/**
 * One flow on the canvas: its steps as cards, the arrows between them (right-angled, in the lanes between the cards),
 * the arrows' labels and the warnings under the steps they are about. One React Flow node, so the outline, the hover
 * outline, the agent's marks, reveal and fit all work on it as they do on an artboard. Everything drawn here comes from the
 * report (names and words as plain text) and the layout (where); nothing is saved from here but through the callbacks.
 */
function FlowNodeView({ id, data }: NodeProps<FlowBoxNode>) {
  const bus = useContext(CanvasBusContext);
  const { flowIndex, report, layout, canvas, label, choose, canConnect } = data;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const body = useCallback(
    (el: HTMLDivElement | null) => {
      bodyRef.current = el;
      bus?.setBody(id, el);
    },
    [bus, id],
  );
  useLayoutEffect(() => {
    bus?.notify();
  }, [bus, layout, report]);

  const names = new Map<string, string>();
  for (const s of report.steps) if (!s.duplicate && !names.has(s.id)) names.set(s.id, s.name);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [rubber, setRubber] = useState<{ from: FlowStep; to: Point } | null>(null);
  const connect = canConnect ? canvas.onConnect : undefined;
  const connectRef = useRef(connect);
  connectRef.current = connect;

  // A drag from a card's edge: the line follows the pointer; letting go over another step of this flow adds the arrow.
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);
  const startConnect = (event: ReactPointerEvent<HTMLButtonElement>, step: FlowStep) => {
    if (event.button !== 0 || !connectRef.current) return;
    event.stopPropagation();
    event.preventDefault();
    const svg = svgRef.current;
    const toFlow = (clientX: number, clientY: number): Point => {
      const box = svg?.getBoundingClientRect();
      const scale = box && box.width > 0 ? box.width / layout.width : 1;
      return box ? { x: (clientX - box.left) / scale, y: (clientY - box.top) / scale } : { x: 0, y: 0 };
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key, true);
      stopRef.current = null;
      setRubber(null);
    };
    const move = (e: PointerEvent) => setRubber({ from: step, to: toFlow(e.clientX, e.clientY) });
    const up = (e: PointerEvent) => {
      const under = typeof document.elementFromPoint === "function" ? document.elementFromPoint(e.clientX, e.clientY) : null;
      const card = under instanceof Element ? under.closest(`[${STEP_ATTR}]`) : null;
      stop();
      if (!card || card.getAttribute(FLOW_ATTR) !== String(flowIndex)) return;
      const to = card.getAttribute(STEP_ATTR) ?? "";
      if (to !== "" && to !== step.id) connectRef.current?.(flowIndex, step.id, to);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      stop();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key, true);
    stopRef.current = stop;
    setRubber({ from: step, to: toFlow(event.clientX, event.clientY) });
  };

  const chooseStep = (step: FlowStep) => choose(report.artboardIndex, step.node);
  const warningOf = new Map<string, string>();
  for (const w of report.warnings) if (!warningOf.has(w.stepId)) warningOf.set(w.stepId, warningPill(w.kind));

  const fromRect = rubber ? layout.cards[report.steps.indexOf(rubber.from)] : undefined;
  return (
    <>
      <ArtboardLabel id={id} name={label} size={null} count={`${report.steps.filter((s) => !s.duplicate).length} steps`} />
      <div ref={body} {...{ [BODY_ATTR]: id }} data-flow="true" className="relative" style={{ width: layout.width, height: layout.height }}>
        {/* The flow itself, so it can be outlined and brought into view when it is selected. It takes no clicks. */}
        <div aria-hidden="true" data-node-id={domIdOf(report.artboard)} data-node-type="frame" className="pointer-events-none absolute inset-0" />
        {report.steps.map((step, i) => {
          const rect = layout.cards[i];
          if (!rect) return null;
          return (
            <Card
              key={i}
              flowIndex={flowIndex}
              step={step}
              rect={rect}
              warning={step.duplicate ? null : (warningOf.get(step.id) ?? null)}
              hasConnect={connect !== undefined}
              onStartConnect={startConnect}
              onChoose={chooseStep}
            />
          );
        })}
        <svg
          ref={svgRef}
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="absolute top-0 left-0 overflow-visible"
          style={{ pointerEvents: "none" }}
        >
          <Heads flowIndex={flowIndex} />
          {report.warnings.map((w, i) => {
            const rect = layout.warnings[i];
            const text = warningPill(w.kind);
            return rect ? <WarningPill key={i} rect={{ ...rect, w: warningWidth(text) }} text={text} /> : null;
          })}
          {report.arrows.map((arrow, i) => {
            const placed = layout.arrows[i];
            if (!placed) return null;
            const selected = canvas.selectedArrow !== null && canvas.selectedArrow.flowIndex === flowIndex && canvas.selectedArrow.index === arrow.index;
            const pill = placed.pill ? { ...placed.pill, w: pillWidth(arrow.label) } : null;
            return (
              <ArrowShape
                key={i}
                flowIndex={flowIndex}
                arrow={arrow}
                points={placed.points}
                dashed={placed.dashed}
                pill={pill}
                selected={selected}
                changed={canvas.changed?.has(arrow.id) ?? false}
                from={names.get(arrow.from) ?? arrow.from}
                to={names.get(arrow.to) ?? arrow.to}
                onPick={canvas.onSelectArrow}
              />
            );
          })}
          {rubber && fromRect ? (
            <path
              data-testid="flow-rubber"
              d={`M${fromRect.x + CARD_W} ${fromRect.y + CARD_H / 2} L${rubber.to.x} ${rubber.to.y}`}
              fill="none"
              stroke={ACCENT}
              strokeWidth={1.6}
              strokeDasharray="4 3"
            />
          ) : null}
        </svg>
      </div>
    </>
  );
}

export const FlowBox = memo(FlowNodeView);

/** The key to the lines: what the three kinds of arrow look like. */
function LegendView() {
  const item = (text: string, color: string, dashed = false) => (
    <span className="flex items-center gap-1.5">
      <svg aria-hidden="true" width={14} height={14} viewBox="0 0 20 20" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
        <path d={dashed ? "M3 10 H6 M8 10 H11 M13 10 H16" : "M3 10 H15 M11 6 L15 10 L11 14"} />
      </svg>
      <span>{text}</span>
    </span>
  );
  return (
    <div
      role="group"
      aria-label="Legend"
      className="box-border flex h-full w-full items-center gap-6 rounded-card border border-line bg-surface px-4 text-[12px] whitespace-nowrap text-ink-muted"
    >
      <span className="text-[13px] font-semibold text-ink">Legend</span>
      {item("Next step", INK)}
      {item("Returns", ACCENT)}
      {item("To a missing screen", AMBER, true)}
    </div>
  );
}

export const Legend = memo(LegendView);

/** Module-level, so React Flow never sees a new `nodeTypes` object. */
export const flowNodeTypes = { flow: FlowBox, legend: Legend };

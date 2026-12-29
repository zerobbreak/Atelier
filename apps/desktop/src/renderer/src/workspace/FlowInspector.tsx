import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flowCountsLine } from "@atelier/schema";
import type { Board, BoardFlowReport, FlowArrow, FlowCheckRow, FlowReport, Project } from "@atelier/schema";
import { plain } from "../canvas/plain.ts";
import { CheckIcon, WarnIcon } from "../components/icons.tsx";
import { Section, SelectField } from "./fields.tsx";
import { kindOps, labelOps, screenOps } from "./flowOps.ts";
import type { FlowPlan } from "./flowOps.ts";
import { arrowsInto, arrowsOutOf, choiceFor, nameOfArrow, screenChoices, screenPlace, stepNames, stepsAndWarnings } from "./flowView.ts";
import type { PickedStep } from "./flowView.ts";
import { useDraft } from "./inputs.tsx";
import type { CommitOutcome } from "./inputs.tsx";

// The inspector for a Flows board: a step (its screen, the arrows in and out, the checks of its flow), an arrow, or the
// board's flows when nothing is selected. Words from the file (names, labels) are shown as plain text.

/** Saves what a plan makes as one edit. A string is why it was refused; true is saved (or nothing to save). */
export type RunFlow = (build: (board: Board) => FlowPlan, options?: { select?: string }) => Promise<CommitOutcome>;

const NONE = "";
const sectionHead = "flex h-8 items-center text-[12px] font-semibold text-ink-muted";
const rowButton = "flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control px-2 text-left text-[13px] hover:bg-ground";

/** One line of a flow's checks: pass or warning, what was found (with the real names), and the answer. */
export function FlowCheckLine({ row }: { row: FlowCheckRow }) {
  const warn = row.status === "warning";
  return (
    <div data-check={row.id} data-status={row.status} className={`flex items-start gap-2 text-[13px] ${warn ? "min-h-7" : "min-h-6"}`}>
      <span aria-hidden="true" className="mt-0.5 flex w-3.5 shrink-0 justify-center" style={{ color: warn ? "#B7791F" : "#276A42" }}>
        {warn ? <WarnIcon size={14} /> : <CheckIcon size={14} />}
      </span>
      <span className="min-w-0 flex-1 break-words">{plain(row.text, 240)}</span>
      <span className="shrink-0 text-[12px] font-medium" style={{ color: warn ? "#8A5A12" : "#276A42" }}>
        {warn ? "Warning" : "Pass"}
      </span>
    </div>
  );
}

/** The Checks tab: every flow's checks, one block per flow. */
export function FlowChecksPanel({ report }: { report: BoardFlowReport }) {
  if (report.flows.length === 0) return <p className="p-4 text-[13px] leading-5 text-ink-muted">There are no flows yet, so there is nothing to check.</p>;
  return (
    <div className="flex min-h-full flex-col gap-3 px-4 py-3">
      <p role="status" className="text-[12px] text-ink-muted">
        {report.warnings.length === 0 ? "No warnings." : `${report.warnings.length} ${report.warnings.length === 1 ? "warning" : "warnings"} across ${report.flows.length} ${report.flows.length === 1 ? "flow" : "flows"}.`}
      </p>
      {report.flows.map((flow, i) => (
        <section key={i} aria-label={`Checks for ${flow.name}`} className="flex flex-col gap-1">
          <h3 className="text-[12px] font-semibold text-ink-muted">{plain(flow.name, 60)}</h3>
          {flow.checks.map((row) => (
            <FlowCheckLine key={row.id} row={row} />
          ))}
        </section>
      ))}
      <p data-testid="flow-footer" className="mt-auto border-t border-line pt-2 text-[12px] text-ink-muted">
        {stepsAndWarnings(report)}
      </p>
    </div>
  );
}

function Heading({ title, subtitle, headingRef, children }: { title: string; subtitle: string; headingRef: React.RefObject<HTMLHeadingElement | null>; children?: ReactNode }) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line">
      <div className="min-w-0 flex-1">
        {children ?? (
          <h2 ref={headingRef} tabIndex={-1} className="truncate text-[14px] font-semibold outline-none" title={title}>
            {title}
          </h2>
        )}
        <p className="truncate text-[12px] text-ink-muted" title={subtitle}>
          {subtitle}
        </p>
      </div>
    </div>
  );
}

/** The name in the heading: double-click it (or press F2) to change it. Enter and blur save, Escape goes back. */
function RenameInput({ name, commit, onDone }: { name: string; commit: (text: string) => Promise<CommitOutcome>; onDone: () => void }) {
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
        value={draft.value}
        spellCheck={false}
        onChange={(event) => draft.type(event.target.value)}
        onBlur={() => (draft.editing ? draft.commit() : onDone())}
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

type Props = {
  project: Project;
  board: Board;
  report: BoardFlowReport;
  picked: PickedStep | null;
  /** A whole flow is selected (not one of its steps). */
  selectedFlow: FlowReport | null;
  arrow: { flow: FlowReport; flowIndex: number; arrow: FlowArrow } | null;
  run: RunFlow;
  /** Draws an arrow (and selects it): from the Goes to picker. */
  onAddArrow: (from: string, to: string) => Promise<CommitOutcome>;
  /** Renames the step. */
  rename: (text: string) => Promise<CommitOutcome>;
  onSelectStep: (artboardIndex: number, stepId: string) => void;
  onSelectArrow: (arrow: FlowArrow) => void;
  /** Removes the selected arrow (the same as the Delete key). */
  onDeleteArrow: () => void;
  onSelectFlow: (artboardIndex: number) => void;
  onOpenScreen: (boardId: string, artboardIndex: number, nodeId: string) => void;
  focusToken: number;
  focusRequest: { kind: "name" | "content"; n: number } | null;
  onFocusRequestHandled: () => void;
  recentEdits?: ReactNode;
};

export function FlowInspector({ project, board, report, picked, selectedFlow, arrow, run, onAddArrow, rename, onSelectStep, onSelectArrow, onDeleteArrow, onSelectFlow, onOpenScreen, focusToken, focusRequest, onFocusRequestHandled, recentEdits }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [renaming, setRenaming] = useState(false);
  useEffect(() => {
    if (focusToken > 0) heading.current?.focus({ preventScroll: true });
  }, [focusToken]);
  useEffect(() => {
    if (focusRequest === null) return;
    if ((picked !== null || selectedFlow !== null) && focusRequest.kind === "name") setRenaming(true);
    onFocusRequestHandled();
  }, [focusRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- an arrow ----
  if (arrow !== null) return <ArrowPanel key={`${arrow.arrow.id}:${arrow.arrow.index}`} {...{ arrow, run, onSelectStep, onDelete: onDeleteArrow, headingRef: heading }} />;

  // ---- a whole flow ----
  if (picked === null && selectedFlow !== null) {
    const steps = selectedFlow.steps.filter((s) => !s.duplicate);
    const words = `${steps.length} ${steps.length === 1 ? "step" : "steps"} · ${selectedFlow.warnings.length} ${selectedFlow.warnings.length === 1 ? "warning" : "warnings"}`;
    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-3" data-flow-inspector="flow">
        <Heading title={selectedFlow.name} subtitle={words} headingRef={heading}>
          {renaming ? (
            <RenameInput name={typeof selectedFlow.artboard.name === "string" ? selectedFlow.artboard.name : ""} commit={rename} onDone={() => setRenaming(false)} />
          ) : (
            <h2 ref={heading} tabIndex={-1} onDoubleClick={() => setRenaming(true)} className="truncate text-[14px] font-semibold outline-none" title={`${selectedFlow.name}. Double-click or press F2 to rename`}>
              {plain(selectedFlow.name, 80)}
            </h2>
          )}
        </Heading>
        <h3 className={`${sectionHead} mt-2`}>Steps</h3>
        {steps.length === 0 ? (
          <p className="text-[13px] text-ink-muted">This flow has no steps yet.</p>
        ) : (
          <ul className="-mx-2 flex flex-col pb-2">
            {steps.map((s, i) => (
              <li key={i}>
                <button type="button" onClick={() => onSelectStep(selectedFlow.artboardIndex, s.id)} className={rowButton}>
                  <span className="min-w-0 flex-1 truncate">{plain(s.name, 60)}</span>
                  <span className="shrink-0 text-[12px] text-ink-muted">{s.status === "designed" ? "Designed" : "Missing"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <h3 className={sectionHead}>Flow checks</h3>
        <div className="flex flex-col gap-1 pb-2">
          {selectedFlow.checks.map((row) => (
            <FlowCheckLine key={row.id} row={row} />
          ))}
        </div>
      </div>
    );
  }

  // ---- nothing selected: the board's flows ----
  if (picked === null) {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-3">
        <Heading title={board.name.trim() === "" ? "Untitled board" : plain(board.name, 80)} subtitle={flowCountsLine(report)} headingRef={heading} />
        <p className="py-3 text-[12px] leading-4 text-ink-muted">Click a step or an arrow to inspect it. Drag from the edge of a step onto another to join them.</p>
        <h3 className={sectionHead}>Flows</h3>
        {report.flows.length === 0 ? (
          <p className="text-[13px] text-ink-muted">There are no flows on this board yet.</p>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {report.flows.map((flow, i) => {
              const steps = flow.steps.filter((s) => !s.duplicate).length;
              const warnings = flow.warnings.length;
              return (
                <li key={i}>
                  <button type="button" onClick={() => onSelectFlow(flow.artboardIndex)} className={rowButton}>
                    <span className="min-w-0 flex-1 truncate">{plain(flow.name, 60)}</span>
                    <span className="shrink-0 text-[12px] text-ink-muted">
                      {steps} {steps === 1 ? "step" : "steps"}
                      {warnings > 0 ? ` · ${warnings} ${warnings === 1 ? "warning" : "warnings"}` : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p data-testid="flow-overview-footer" className="mt-auto border-t border-line pt-2 text-[12px] text-ink-muted">
          {stepsAndWarnings(report)}
        </p>
      </div>
    );
  }

  // ---- a step ----
  const { flow, step } = picked;
  const names = stepNames(flow);
  const choices = screenChoices(project);
  const chosen = choiceFor(choices, step.screen);
  const place = screenPlace(project, step.screen);
  const into = arrowsInto(flow, step.id);
  const out = arrowsOutOf(flow, step.id);
  const taken = new Set(out.map((a) => a.to));
  const others = flow.steps.filter((s) => !s.duplicate && s.id !== step.id && !taken.has(s.id));
  const openReason = step.screen === null ? "This step has no screen yet" : place === null ? "The screen this step points to isn't on a board any more" : null;
  const stale = step.screen !== null && chosen === null; // a screen that is saved but not there any more
  const screenValue = chosen !== null ? `${chosen.ref.boardId}\u0000${chosen.ref.nodeId}` : NONE;
  const pickScreen = (value: string) => {
    const hit = choices.find((c) => `${c.ref.boardId}\u0000${c.ref.nodeId}` === value);
    void run((b) => screenOps(b, step.id, hit ? hit.ref : null));
  };
  const rowOf = (a: FlowArrow, otherId: string) => (
    <li key={a.index} className="flex items-center gap-1">
      <button type="button" onClick={() => onSelectStep(flow.artboardIndex, otherId)} className={`${rowButton} flex-1`} title={`Go to ${names.get(otherId) ?? otherId}`}>
        <span aria-hidden="true" className="shrink-0 text-ink-muted">
          {a.kind === "return" ? "↩" : "→"}
        </span>
        <span className="min-w-0 flex-1 truncate">{plain(names.get(otherId) ?? otherId, 60)}</span>
        {a.label !== "" ? <span className="max-w-[90px] shrink-0 truncate text-[12px] text-ink-muted">{plain(a.label, 40)}</span> : null}
      </button>
      <button
        type="button"
        aria-label={nameOfArrow(flow, a)}
        title="Select this arrow"
        onClick={() => onSelectArrow(a)}
        className="h-8 shrink-0 cursor-pointer rounded-control px-2 text-[12px] font-medium text-ink-muted hover:bg-ground hover:text-ink"
      >
        Arrow
      </button>
    </li>
  );
  const section = (id: string, title: string, body: ReactNode) => (
    <Section id={id} title={title} folded={folded.has(id)} onToggle={toggle}>
      {body}
    </Section>
  );
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-3" data-flow-inspector="step">
      <Heading title={step.name} subtitle={`Step ${picked.number} of ${picked.of} · ${plain(flow.name, 40)}`} headingRef={heading}>
        {renaming ? (
          <RenameInput name={typeof step.node.name === "string" ? step.node.name : ""} commit={rename} onDone={() => setRenaming(false)} />
        ) : (
          <h2 ref={heading} tabIndex={-1} onDoubleClick={() => setRenaming(true)} className="truncate text-[14px] font-semibold outline-none" title={`${step.name}. Double-click or press F2 to rename`}>
            {plain(step.name, 80)}
          </h2>
        )}
      </Heading>
      <div className="flex items-end gap-2 pt-3 pb-1">
        <SelectField
          id="step-screen"
          label="Screen"
          value={screenValue}
          choices={[
            { value: NONE, label: stale ? "No screen yet (the saved one is gone)" : "No screen yet" },
            ...choices.map((c) => ({ value: `${c.ref.boardId}\u0000${c.ref.nodeId}`, label: `${plain(c.name, 40)} · ${plain(c.board, 30)}` })),
          ]}
          onPick={pickScreen}
        />
        <button
          type="button"
          aria-disabled={openReason === null ? undefined : "true"}
          title={openReason ?? "Show this screen on its board"}
          onClick={() => {
            if (openReason !== null || place === null) return;
            onOpenScreen(place.boardId, place.artboardIndex, place.nodeId);
          }}
          className={`h-8 shrink-0 rounded-control border border-line px-2.5 text-[13px] font-medium ${openReason === null ? "cursor-pointer bg-surface hover:bg-ground" : "cursor-not-allowed text-ink-muted opacity-60"}`}
        >
          Open frame
        </button>
      </div>
      <p className="pb-1 text-[12px] text-ink-muted" data-testid="step-status">
        {step.status === "designed" ? "Designed: the screen exists and has content." : step.gap === "empty" ? "Missing: the screen has nothing on it yet." : step.gap === "gone" ? "Missing: the screen it points to isn't there any more." : "Missing: no screen is linked yet."}
      </p>
      {section(
        "comes-from",
        "Comes from",
        into.length === 0 ? <p className="px-1 pb-2 text-[13px] text-ink-muted">Nothing leads here.</p> : <ul className="-mx-2 pb-2">{into.map((a) => rowOf(a, a.from))}</ul>,
      )}
      {section(
        "goes-to",
        "Goes to",
        <>
          {out.length === 0 ? <p className="px-1 pb-1 text-[13px] text-ink-muted">This step goes nowhere yet.</p> : <ul className="-mx-2 pb-1">{out.map((a) => rowOf(a, a.to))}</ul>}
          <AddArrow stepId={step.id} others={others.map((s) => ({ id: s.id, name: s.name }))} add={onAddArrow} />
        </>,
      )}
      {section(
        "flow-checks",
        "Flow checks",
        <div className="flex flex-col gap-1 pb-2">
          {flow.checks.map((row) => (
            <FlowCheckLine key={row.id} row={row} />
          ))}
        </div>,
      )}
      {recentEdits ?? null}
    </div>
  );
}

/** "Goes to" → "Add arrow": a list of the flow's other steps, so an arrow can be made without dragging. */
function AddArrow({ stepId, others, add: draw }: { stepId: string; others: { id: string; name: string }[]; add: (from: string, to: string) => Promise<CommitOutcome> }) {
  const [to, setTo] = useState(NONE);
  const [problem, setProblem] = useState<string | null>(null);
  const disabled = others.length === 0;
  const target = others.some((o) => o.id === to) ? to : NONE;
  const add = async () => {
    if (target === NONE) return;
    const outcome = await draw(stepId, target);
    if (typeof outcome === "string") return setProblem(outcome);
    setProblem(null);
    setTo(NONE);
  };
  return (
    <div className="flex items-end gap-2 pb-2">
      <label className="flex min-w-0 flex-1 flex-col gap-0.5 text-[12px] text-ink-muted">
        <span>Add arrow to</span>
        <select
          value={target}
          aria-disabled={disabled ? "true" : undefined}
          disabled={disabled}
          title={disabled ? "Every other step in this flow already has an arrow from here" : undefined}
          onChange={(event) => setTo(event.target.value)}
          className="box-border h-8 w-full min-w-0 cursor-pointer rounded-control border border-line bg-surface px-1.5 text-[13px] font-medium text-ink disabled:cursor-not-allowed disabled:opacity-60"
        >
          <option value={NONE}>{disabled ? "No other steps" : "Choose a step"}</option>
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {plain(o.name, 50)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        aria-disabled={target === NONE ? "true" : undefined}
        title={target === NONE ? "Choose a step to point to first" : "Draw the arrow"}
        onClick={() => void add()}
        className={`h-8 shrink-0 rounded-control border border-line px-2.5 text-[13px] font-medium ${target === NONE ? "cursor-not-allowed text-ink-muted opacity-60" : "cursor-pointer bg-surface hover:bg-ground"}`}
      >
        Add arrow
      </button>
      {problem !== null ? (
        <p role="alert" className="basis-full text-[12px] leading-4 text-[#B3362B]">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function ArrowPanel({
  arrow,
  run,
  onSelectStep,
  onDelete,
  headingRef,
}: {
  arrow: { flow: FlowReport; flowIndex: number; arrow: FlowArrow };
  run: RunFlow;
  onDelete: () => void;
  onSelectStep: (artboardIndex: number, stepId: string) => void;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const { flow, arrow: a } = arrow;
  const names = stepNames(flow);
  const from = names.get(a.from) ?? a.from;
  const to = names.get(a.to) ?? a.to;
  // One field, one edit: Enter and blur save the whole label at once, so one undo takes it back.
  const label = useDraft(a.label, (text) => run((b) => labelOps(b, a.id, text)));
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-3" data-flow-inspector="arrow">
      <Heading title={nameOfArrow(flow, a)} subtitle={`${plain(flow.name, 40)} · ${a.kind === "return" ? "Return" : "Next step"}`} headingRef={headingRef} />
      <label className="flex flex-col gap-0.5 pt-3 text-[12px] text-ink-muted">
        <span>Label</span>
        <input
          value={label.value}
          maxLength={80}
          placeholder="No label"
          spellCheck={false}
          aria-invalid={label.problem !== null ? true : undefined}
          onChange={(event) => label.type(event.target.value)}
          onBlur={() => label.editing && label.commit()}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              label.commit();
            } else if (event.key === "Escape" && label.editing) {
              event.preventDefault();
              event.stopPropagation();
              label.revert();
            }
          }}
          className="box-border h-8 w-full min-w-0 rounded-control border border-line bg-surface px-2 text-[13px] text-ink"
        />
      </label>
      {label.problem !== null ? (
        <p role="alert" className="text-[12px] leading-4 text-[#B3362B]">
          {label.problem}
        </p>
      ) : null}
      <div className="pt-3">
        <SelectField
          id="arrow-kind"
          label="Kind"
          value={a.kind}
          choices={[
            { value: "next", label: "Next step" },
            { value: "return", label: "Returns to an earlier step" },
          ]}
          onPick={(value) => void run((b) => kindOps(b, a.id, value === "return" ? "return" : "next"))}
        />
      </div>
      <h3 className={`${sectionHead} mt-2`}>Joins</h3>
      <ul className="-mx-2 flex flex-col">
        <li>
          <button type="button" onClick={() => onSelectStep(flow.artboardIndex, a.from)} className={rowButton}>
            <span className="shrink-0 text-ink-muted">From</span>
            <span className="min-w-0 flex-1 truncate">{plain(from, 60)}</span>
          </button>
        </li>
        <li>
          <button type="button" onClick={() => onSelectStep(flow.artboardIndex, a.to)} className={rowButton}>
            <span className="shrink-0 text-ink-muted">To</span>
            <span className="min-w-0 flex-1 truncate">{plain(to, 60)}</span>
          </button>
        </li>
      </ul>
      <button
        type="button"
        onClick={onDelete}
        className="mt-4 h-8 w-full cursor-pointer rounded-control border border-line bg-surface text-[13px] font-medium text-[#B3362B] hover:bg-ground"
      >
        Delete arrow
      </button>
      <p className="pt-2 text-[12px] text-ink-muted">Delete or Backspace also removes it. Escape clears the selection.</p>
    </div>
  );
}

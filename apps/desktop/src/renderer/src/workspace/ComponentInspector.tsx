import type { ReactNode, Ref } from "react";
import type { ComponentInfo, ComponentInstance, InstanceDraw } from "@atelier/schema";
import { plain } from "../canvas/plain.ts";
import { SelectField, TextContentField } from "./fields.tsx";
import { instancesWord, usedBy } from "./componentView.ts";
import type { ComponentPicks } from "./componentView.ts";
import type { CommitOutcome } from "./inputs.tsx";
import { stateWord } from "./stateOps.ts";
import type { NodeStateName } from "@atelier/schema";

// The inspector's parts for components: an instance's own section, the Components board's Properties block (State and
// Size pickers, Used by), the note that says which state is being edited, and the Usage tab. All text that came from
// the file is shown as plain text.

const btn =
  "h-8 cursor-pointer rounded-control border border-line bg-surface px-2.5 text-[13px] font-medium text-ink hover:bg-ground";
const btnOff = "h-8 cursor-not-allowed rounded-control border border-line bg-surface px-2.5 text-[13px] font-medium text-ink opacity-60";

/** Says which state's cell is being edited, so a change is never taken for a change to the node itself. */
export function StateNote({ state, variant, onDefault }: { state: NodeStateName; variant: string; onDefault?: () => void }) {
  return (
    <div data-testid="state-note" role="note" className="mt-2 rounded-control border border-line bg-ground px-3 py-2 text-[12px] leading-4 text-ink">
      Editing the <b className="font-semibold">{stateWord(state)}</b> state of <b className="font-semibold">{plain(variant, 60)}</b>. A change here applies only
      to {stateWord(state)}. Width and height are saved together, and a layout change is saved whole, so those two stay as they are now when Default changes.
      {onDefault ? (
        <>
          {" "}
          <button type="button" onClick={onDefault} className="cursor-pointer font-medium underline">
            Edit Default instead
          </button>
        </>
      ) : null}
    </div>
  );
}

/** The Component section of an instance: what it points at, its variant and label, and how to get to the component. */
export function InstanceSection({
  refName,
  wantedVariant,
  draw,
  label,
  labelRef,
  onLabel,
  onVariant,
  onGoTo,
}: {
  refName: string;
  /** The variant the instance asks for, shown as written when it can't be drawn. */
  wantedVariant: string;
  draw: InstanceDraw | null;
  label: string;
  /** Where F2 and Enter put the cursor. */
  labelRef?: Ref<HTMLTextAreaElement>;
  onLabel: (text: string) => Promise<CommitOutcome> | CommitOutcome;
  onVariant: (name: string) => void;
  onGoTo?: (component: ComponentInfo) => void;
}) {
  const ok = draw !== null && draw.ok ? draw : null;
  return (
    <div className="pb-2" data-testid="instance-section">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pb-1 text-[13px]">
        <dt className="text-ink-muted">Component</dt>
        <dd className="min-w-0 break-words" data-field="component-name">
          {ok ? plain(ok.component.name, 120) : plain(refName === "" ? "not set" : refName, 120)}
        </dd>
        {ok ? null : (
          <>
            <dt className="text-ink-muted">Variant</dt>
            <dd className="min-w-0 break-words">{plain(wantedVariant === "none" || wantedVariant === "" ? "none" : wantedVariant, 120)}</dd>
          </>
        )}
      </dl>
      {ok ? (
        <>
          <SelectField
            id="component-variant"
            label="Variant"
            value={String(ok.variant.name)}
            choices={ok.component.variants.map((v) => ({ value: v.name, label: plain(v.name, 60) }))}
            onPick={onVariant}
            className="w-full"
          />
          {ok.note !== undefined ? <p className="pt-1 text-[12px] leading-4 text-ink-muted">{ok.note}</p> : null}
        </>
      ) : (
        <p className="pb-1 text-[12px] leading-4 text-ink-muted" data-testid="instance-problem">
          {draw !== null && !draw.ok ? draw.reason : "This isn't drawn from a component."}
        </p>
      )}
      <TextContentField content={label} onCommit={onLabel} label="Label" placeholder="The component's own words" inputRef={labelRef} />
      {ok ? (
        <button type="button" onClick={() => onGoTo?.(ok.component)} aria-disabled={onGoTo ? undefined : "true"} className={`${onGoTo ? btn : btnOff} mt-1`} title={onGoTo ? "Show the component on its board" : "There is no board to go to"}>
          Go to component
        </button>
      ) : (
        <button type="button" aria-disabled="true" className={`${btnOff} mt-1`} title="There is no component to go to until the name above matches one on a Components board">
          Go to component
        </button>
      )}
    </div>
  );
}

/** The Components board's State and Size pickers: they move the selection, they don't edit anything. */
export function VariantProperties({
  picks,
  onState,
  onSize,
}: {
  picks: ComponentPicks;
  onState: (value: string) => void;
  onSize: (index: number) => void;
}) {
  if (picks.variantIndex === null) {
    return (
      <p className="pb-2 text-[12px] leading-4 text-ink-muted" data-testid="variant-hint">
        This component has {picks.sizeChoices.length} {picks.sizeChoices.length === 1 ? "size" : "sizes"}. Select one on the board to pick its state.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1 pb-2">
      <SelectField
        id="variant-state"
        label={`State · ${picks.stateChoices.length}`}
        value={picks.state ?? ""}
        choices={picks.stateChoices}
        onPick={onState}
        className="w-full"
      />
      <SelectField
        id="variant-size"
        label={`Size · ${picks.sizeChoices.length}`}
        value={String(picks.variantIndex)}
        choices={picks.sizeChoices}
        onPick={(v) => onSize(Number(v))}
        className="w-full"
      />
    </div>
  );
}

/** "14 instances on Screens · 3 on Handoff", and what changing the component does. The counts are the Usage list's. */
export function UsedByBlock({ instances }: { instances: readonly ComponentInstance[] }) {
  const groups = usedBy(instances);
  if (groups.length === 0) {
    return <p className="pb-2 text-[13px] leading-5 text-ink-muted" data-testid="used-by">No board uses this component yet.</p>;
  }
  return (
    <div className="pb-2 text-[13px] leading-5" data-testid="used-by">
      {groups.map((g, i) => (
        <span key={g.boardId}>
          {i > 0 ? " · " : ""}
          {i === 0 ? instancesWord(g.count) : g.count} on <b className="font-semibold">{plain(g.boardName, 60)}</b>
        </span>
      ))}
      <br />
      <span className="text-[12px] text-ink-muted">Changing this updates all of them.</span>
    </div>
  );
}

/** The Usage tab: every instance, by board and artboard. Choosing one goes there. */
export function UsagePanel({
  component,
  instances,
  onGo,
}: {
  component: ComponentInfo | null;
  instances: readonly ComponentInstance[];
  onGo: (instance: ComponentInstance) => void;
}): ReactNode {
  if (component === null) {
    return <p className="p-4 text-[13px] leading-5 text-ink-muted">Select a component on the board to see where it is used.</p>;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="usage-list">
      <h3 className="shrink-0 px-4 pt-3 pb-1 text-[13px] font-semibold">{plain(component.name, 120)}</h3>
      <p className="shrink-0 px-4 pb-2 text-[12px] text-ink-muted">{instances.length === 0 ? "No board uses it yet." : instancesWord(instances.length)}</p>
      <ul className="px-2 pb-3">
        {instances.slice(0, 500).map((i, n) => (
          <li key={`${i.boardId}:${i.artboardIndex}:${n}`}>
            <button type="button" onClick={() => onGo(i)} className="flex w-full cursor-pointer flex-col rounded-control px-2 py-1.5 text-left hover:bg-ground">
              <span className="truncate text-[13px] font-medium">{plain(typeof i.node.name === "string" && i.node.name.trim() !== "" ? i.node.name : i.node.id, 80)}</span>
              <span className="truncate text-[12px] text-ink-muted">
                {plain(i.boardName, 60)} · {plain(i.artboardName, 60)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {instances.length > 500 ? <p className="px-4 pb-3 text-[12px] text-ink-muted">and {instances.length - 500} more</p> : null}
    </div>
  );
}

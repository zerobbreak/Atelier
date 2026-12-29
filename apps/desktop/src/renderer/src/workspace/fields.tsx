import type { ReactNode } from "react";
import { CheckIcon, TwistyClosedIcon, TwistyOpenIcon, WarnIcon } from "../components/icons.tsx";
import type { Check, Row } from "../canvas/inspect.ts";
import { FieldInput, TextAreaInput } from "./inputs.tsx";
import type { CommitOutcome, FieldInputProps } from "./inputs.tsx";

// The inspector's building blocks. Each field is its own small component. They show a stored value and, given a
// `onCommit`, edit it: the draft rules live in inputs.tsx (Enter and blur save, Escape puts the old value back).

type Commit = (text: string) => Promise<CommitOutcome> | CommitOutcome;

/** A section with a 32px heading that folds. */
export function Section({
  id,
  title,
  folded,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  folded: boolean;
  onToggle: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <section role="group" aria-label={title} data-section={id}>
      <button
        type="button"
        aria-expanded={!folded}
        aria-label={`${folded ? "Expand" : "Collapse"} ${title}`}
        onClick={() => onToggle(id)}
        className="mt-1 flex h-8 w-full cursor-pointer items-center gap-1 text-left text-[12px] font-semibold text-ink-muted hover:text-ink"
      >
        {folded ? <TwistyClosedIcon /> : <TwistyOpenIcon />}
        {title}
      </button>
      {folded ? null : children}
    </section>
  );
}

/**
 * One of the X, Y, W, H cells. `hint` is hug or fill, shown small at the right. Without `onCommit` the cell can't be
 * changed and `title` says why (layout decides where a layer sits).
 */
export function CellField({
  id,
  label,
  value,
  hint,
  from,
  title,
  note = "set by layout",
  onCommit,
  step,
}: {
  id: string;
  label: string;
  value: string;
  hint?: "hug" | "fill" | null;
  from?: string | null;
  title?: string;
  /** What a screen reader hears when the cell can't be changed. */
  note?: string;
  onCommit?: Commit;
  step?: FieldInputProps["step"];
}) {
  const readOnly = onCommit === undefined;
  return (
    <div data-field={id} title={title} className="w-[calc(50%-4px)]">
      <FieldInput
        label={readOnly ? `${label} (${note})` : label}
        prefix={label}
        stored={value}
        readOnly={readOnly}
        title={title}
        from={from}
        right={hint ?? undefined}
        onCommit={onCommit ?? (() => true)}
        step={step}
        className="w-full"
      />
    </div>
  );
}

/** A labelled row: Fill, Radius, Opacity, Border, Shadow, Style, Color and the rest of the stored styles. */
export function ValueField({
  row,
  stored,
  onCommit,
  options,
  clearLabel,
  step,
  right,
  placeholder,
  label,
}: {
  row: Row;
  /** The stored value as text, to edit: what was saved, not what the inspector shows for it. */
  stored: string;
  onCommit: Commit;
  options?: FieldInputProps["options"];
  clearLabel?: string;
  step?: FieldInputProps["step"];
  /** Replaces the resolved value at the right (the contrast ratio). */
  right?: ReactNode;
  placeholder?: string;
  /** The name a screen reader gets, when the short label isn't clear enough ("Border color"). */
  label?: string;
}) {
  return (
    <div data-field={row.id} className="flex min-h-9 items-start gap-2 py-0.5 text-[13px]">
      <span className="mt-1.5 w-14 shrink-0 truncate text-ink-muted" title={row.label}>
        {row.label}
      </span>
      <FieldInput
        label={label ?? row.label}
        stored={stored}
        onCommit={onCommit}
        options={options}
        clearLabel={clearLabel}
        step={step}
        swatch={row.value.swatch}
        from={row.from}
        missing={row.value.missing}
        placeholder={placeholder}
        right={right !== undefined ? right : row.value.missing ? "not in this project" : row.value.resolved}
      />
    </div>
  );
}

/** The text's own words, exactly as stored. */
export function TextContentField({
  content,
  onCommit,
  inputRef,
  label = "Content",
  placeholder = "No text",
}: {
  content: string;
  onCommit: Commit;
  inputRef?: React.Ref<HTMLTextAreaElement>;
  /** "Label" for a component instance, whose words go in the component's first text. */
  label?: string;
  placeholder?: string;
}) {
  return (
    <div data-field="content" className="flex min-h-9 items-start gap-2 py-0.5 text-[13px]">
      <span className="mt-1.5 w-14 shrink-0 text-ink-muted">{label}</span>
      <TextAreaInput label={label === "Content" ? "Text content" : label} stored={content} onCommit={onCommit} placeholder={placeholder} inputRef={inputRef} />
    </div>
  );
}

/** A choice from a short list, saved as soon as it is picked. */
export function SelectField({
  id,
  label,
  value,
  choices,
  onPick,
  className,
}: {
  id: string;
  label: string;
  value: string;
  choices: { value: string; label: string }[];
  onPick: (value: string) => void;
  className?: string;
}) {
  return (
    <label data-field={id} className={`flex min-w-0 flex-col gap-0.5 text-[12px] text-ink-muted ${className ?? "flex-1"}`}>
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => onPick(event.target.value)}
        className="box-border h-8 w-full min-w-0 cursor-pointer rounded-control border border-line bg-surface px-1.5 text-[13px] font-medium text-ink"
      >
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** One line of Checks: an icon, what was checked, and the answer at the right. */
export function CheckRow({ check }: { check: Check }) {
  const colour = check.status === "pass" ? "#276A42" : check.status === "fail" ? "#B3362B" : "#5F5B52";
  return (
    <div data-check={check.id} className="flex min-h-6 items-center gap-2 text-[13px]">
      <span aria-hidden="true" className="flex w-3.5 shrink-0 justify-center" style={{ color: colour }}>
        {check.status === "pass" ? <CheckIcon size={14} /> : check.status === "fail" ? <WarnIcon size={14} /> : "?"}
      </span>
      <span style={{ color: check.status === "fail" ? colour : undefined }}>{check.label}</span>
      <span className="ml-auto shrink-0 text-[12px] font-medium" style={{ color: colour }}>
        {check.detail}
      </span>
    </div>
  );
}

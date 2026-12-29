import type { ReactNode } from "react";
import { CheckIcon, TwistyClosedIcon, TwistyOpenIcon, WarnIcon } from "../components/icons.tsx";
import type { Check, FieldValue, Row } from "../canvas/inspect.ts";

// The inspector's building blocks. Each field is its own small component with a clear value (and token), so the
// editing task can swap a field's display for an input one at a time. Values show only: nothing here edits.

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

/** One of the X, Y, W, H cells. `hint` is hug or fill, shown small at the right; `title` says why a cell can't be changed. */
export function CellField({
  id,
  label,
  value,
  hint,
  from,
  title,
  note = "set by layout",
}: {
  id: string;
  label: string;
  value: string;
  hint?: "hug" | "fill" | null;
  from?: string | null;
  title?: string;
  /** What a screen reader hears when the cell can't be changed. */
  note?: string;
}) {
  return (
    <div
      data-field={id}
      title={title}
      className="box-border flex h-8 w-[calc(50%-4px)] items-center gap-2 rounded-control border border-line bg-surface px-2 text-[13px]"
    >
      <span aria-hidden="true" className="w-3 text-ink-muted">
        {label}
      </span>
      <span className="sr-only">{`${label}${title ? ` (${note})` : ""}`}</span>
      <span className="font-medium">{value}</span>
      {from ? <span className="ml-auto text-[11px] text-ink-muted">from {from}</span> : null}
      {hint ? <span className={`${from ? "" : "ml-auto "}text-[11px] text-ink-muted`}>{hint}</span> : null}
    </div>
  );
}

/** The value box of a labelled row: swatch, token or raw value, an override note, and what it resolves to. */
export function ValueBox({ value, from }: { value: FieldValue; from?: string | null }) {
  return (
    <div className="box-border flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control border border-line bg-surface px-2">
      {value.swatch ? (
        <i aria-hidden="true" data-testid="swatch" className="size-4 shrink-0 rounded border border-line" style={{ backgroundColor: value.swatch }} />
      ) : null}
      <span className="min-w-0 truncate font-medium" title={value.text}>
        {value.text}
      </span>
      {from ? <span className="shrink-0 text-[11px] text-ink-muted">from {from}</span> : null}
      <span className={`ml-auto shrink-0 truncate text-[12px] ${value.missing ? "text-[#B3362B]" : "text-ink-muted"}`}>
        {value.missing ? "not in this project" : value.resolved}
      </span>
    </div>
  );
}

/** A labelled row: Fill, Radius, Opacity, Border, Shadow, Style, Color and the rest of the stored styles. */
export function ValueField({ row, right }: { row: Row; /** Replaces the resolved value at the right (the contrast ratio). */ right?: ReactNode }) {
  return (
    <div data-field={row.id} className="flex min-h-9 items-center gap-2 text-[13px]">
      <span className="w-14 shrink-0 truncate text-ink-muted" title={row.label}>
        {row.label}
      </span>
      {right === undefined ? (
        <ValueBox value={row.value} from={row.from} />
      ) : (
        <div className="box-border flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control border border-line bg-surface px-2">
          {row.value.swatch ? (
            <i aria-hidden="true" data-testid="swatch" className="size-4 shrink-0 rounded border border-line" style={{ backgroundColor: row.value.swatch }} />
          ) : null}
          <span className="min-w-0 truncate font-medium" title={row.value.text}>
            {row.value.text}
          </span>
          {row.from ? <span className="shrink-0 text-[11px] text-ink-muted">from {row.from}</span> : null}
          <span className="ml-auto shrink-0 text-[12px] text-ink-muted">{right}</span>
        </div>
      )}
    </div>
  );
}

/** The text's own words. */
export function TextContentField({ content }: { content: string }) {
  return (
    <div data-field="content" className="flex min-h-9 items-start gap-2 py-0.5 text-[13px]">
      <span className="mt-1.5 w-14 shrink-0 text-ink-muted">Content</span>
      <div className="box-border min-h-8 min-w-0 flex-1 rounded-control border border-line bg-surface px-2 py-1.5 break-words whitespace-pre-wrap">
        {content === "" ? <span className="text-ink-muted">No text</span> : content}
      </div>
    </div>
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

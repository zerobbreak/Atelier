import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { TokenOption } from "./tokenOptions.ts";
import { filterOptions } from "./tokenOptions.ts";

// The inspector's inputs. A field holds a local draft: Enter and blur save, Escape puts the old value back, and an
// unchanged value saves nothing (the commit function decides that). The draft is saved to the part it was typed for:
// a field belongs to one part (the inspector keys it by that part), and leaving it, by any route, saves what is in it.

/** `true`: saved (or nothing to save). A string: refused, shown under the field. `false`: failed, the message is elsewhere. */
export type CommitOutcome = boolean | string;

export type Draft = {
  /** What the field shows: the draft while there is one, else the stored value. */
  value: string;
  editing: boolean;
  problem: string | null;
  type: (text: string) => void;
  commit: () => void;
  revert: () => void;
};

export function useDraft(stored: string, onCommit: (text: string) => Promise<CommitOutcome> | CommitOutcome): Draft {
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // What the next commit would send. Null: nothing typed, or already on its way (so Enter then blur saves once).
  const pending = useRef<string | null>(null);
  const latest = useRef(onCommit);
  latest.current = onCommit;
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // A field going away (another part was chosen, a section folded, the panel closed) saves what was typed.
      const text = pending.current;
      pending.current = null;
      if (text !== null) void Promise.resolve(latest.current(text)).catch(() => undefined);
    };
  }, []);

  const type = (text: string) => {
    pending.current = text;
    setDraft(text);
    setProblem(null);
  };
  const revert = () => {
    pending.current = null;
    setDraft(null);
    setProblem(null);
  };
  const commit = () => {
    const text = pending.current;
    if (text === null) return;
    pending.current = null;
    void Promise.resolve(latest.current(text)).then(
      (outcome) => {
        if (!alive.current) return;
        if (outcome === true) {
          setDraft(null);
          setProblem(null);
          return;
        }
        // Kept, so nothing typed is lost; the person can fix it or press Escape.
        if (pending.current === null) pending.current = text;
        setDraft(pending.current);
        setProblem(typeof outcome === "string" ? outcome : null);
      },
      () => {
        if (!alive.current) return;
        if (pending.current === null) pending.current = text;
        setDraft(pending.current);
      },
    );
  };
  return { value: draft ?? stored, editing: draft !== null, problem, type, commit, revert };
}

/** Steps a number in text by `delta` (keeping a % or px written after it); null when the text isn't a number. */
export function stepNumberText(text: string, delta: number, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY): string | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(%|px)?\s*$/.exec(text);
  if (!m) return null;
  const next = Math.min(max, Math.max(min, Math.round((Number(m[1]) + delta) * 100) / 100));
  return `${next}${m[2] ?? ""}`;
}

const frame = "box-border flex min-w-0 items-center gap-2 rounded-control border bg-surface px-2 text-[13px]";
const problemText = "mt-0.5 text-[12px] leading-4 text-[#B3362B]";

export type FieldInputProps = {
  /** What a screen reader calls the field. */
  label: string;
  /** The stored value as text, shown when nothing is being typed. */
  stored: string;
  onCommit: (text: string) => Promise<CommitOutcome> | CommitOutcome;
  /** Up and Down: the next text for this one, or null for no step. `delta` is 1, or 10 with Shift. */
  step?: (text: string, delta: number) => string | null;
  swatch?: string | null;
  /** "md": says the value comes from that breakpoint's override. */
  from?: string | null;
  /** Small text at the right: what the value resolves to, hug or fill, a contrast ratio. */
  right?: ReactNode;
  placeholder?: string;
  /** Tokens to offer. Makes this a combobox. */
  options?: TokenOption[];
  /** The label of the entry that clears the value ("None"). Left out: no such entry. */
  clearLabel?: string;
  /** Wraps the box: the cell's width, for one. */
  className?: string;
  /** A short label drawn inside the box before the input (X, Y, W, H). */
  prefix?: string;
  title?: string;
  /** The text is shown but can't be changed. */
  readOnly?: boolean;
  /** Shown in red: the stored value names a token this project doesn't have. */
  missing?: boolean;
};

/** One-line input with a draft, optionally with a token list. */
export function FieldInput(props: FieldInputProps) {
  const { label, stored, onCommit, step, swatch, from, right, placeholder, options, clearLabel, className, prefix, title, readOnly, missing } = props;
  const draft = useDraft(stored, onCommit);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const combo = options !== undefined;

  const shown = useMemo(() => (combo ? filterOptions(options, draft.editing ? draft.value : "") : []), [combo, options, draft.editing, draft.value]);
  const entries: Array<{ key: string; text: string; option: TokenOption | null }> = [
    ...(clearLabel !== undefined && (!draft.editing || draft.value.trim() === "") ? [{ key: "none", text: clearLabel, option: null }] : []),
    ...shown.map((o) => ({ key: o.ref, text: o.label, option: o })),
  ];
  const optionId = (i: number) => `${listId}-o${i}`;

  const pick = (index: number) => {
    const entry = entries[index];
    if (!entry) return;
    setOpen(false);
    setActive(-1);
    draft.type(entry.option === null ? "" : entry.option.label);
    // The pick is the whole answer: save it now (typing set what is sent before this runs).
    draft.commit();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (combo && (event.key === "ArrowDown" || event.key === "ArrowUp") && (open || event.altKey || entries.length > 0)) {
      event.preventDefault();
      setOpen(true);
      if (entries.length > 0) setActive((i) => (event.key === "ArrowDown" ? (i + 1) % entries.length : (i <= 0 ? entries.length : i) - 1));
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (step === undefined) return;
      const next = step(draft.value, (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1));
      if (next !== null) {
        event.preventDefault();
        draft.type(next);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (combo && open && active >= 0) pick(active);
      else {
        setOpen(false);
        draft.commit();
      }
    } else if (event.key === "Escape") {
      // The list closes first; a second Escape puts the old value back. Either way the key stays here.
      event.preventDefault();
      event.stopPropagation();
      if (combo && open) setOpen(false);
      else draft.revert();
    }
  };

  const text = readOnly ? stored : draft.value;
  return (
    <div className={`relative min-w-0 ${className ?? "flex-1"}`}>
      <label
        title={title}
        className={`atelier-field h-8 ${frame} ${draft.problem !== null ? "border-[#B3362B]" : "border-line"} ${readOnly ? "bg-ground" : ""}`}
      >
        {prefix !== undefined ? (
          <span aria-hidden="true" className="w-3 shrink-0 text-ink-muted">
            {prefix}
          </span>
        ) : null}
        {swatch ? <i aria-hidden="true" data-testid="swatch" className="size-4 shrink-0 rounded border border-line" style={{ backgroundColor: swatch }} /> : null}
        <input
          type="text"
          aria-label={label}
          aria-invalid={draft.problem !== null ? true : undefined}
          aria-describedby={draft.problem !== null ? `${listId}-problem` : undefined}
          {...(combo
            ? {
                role: "combobox",
                "aria-expanded": open,
                "aria-controls": open ? listId : undefined,
                "aria-activedescendant": open && active >= 0 ? optionId(active) : undefined,
                "aria-autocomplete": "list" as const,
              }
            : {})}
          readOnly={readOnly}
          value={text}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            draft.type(event.target.value);
            if (combo) {
              setOpen(true);
              setActive(-1);
            }
          }}
          onFocus={() => {
            if (combo && !readOnly) setOpen(true);
          }}
          onBlur={() => {
            setOpen(false);
            setActive(-1);
            draft.commit();
          }}
          onKeyDown={readOnly ? undefined : onKeyDown}
          className={`atelier-bare-input min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] font-medium ${missing ? "text-[#B3362B]" : ""}`}
        />
        {from ? <span className="shrink-0 text-[11px] text-ink-muted">from {from}</span> : null}
        {right !== undefined && right !== null ? <span className="ml-auto shrink-0 truncate text-[12px] text-ink-muted">{right}</span> : null}
      </label>
      {combo && open && !readOnly ? (
        <div
          id={listId}
          role="listbox"
          aria-label={`${label} tokens`}
          data-popup=""
          className="absolute top-full left-0 z-30 mt-1 max-h-56 w-full min-w-48 overflow-y-auto rounded-card border border-line bg-surface py-1 shadow-float"
        >
          {entries.length === 0 ? <p className="px-3 py-2 text-[12px] text-ink-muted">No token matches. Press Enter to use what you typed.</p> : null}
          {entries.map((entry, i) => (
            <div
              key={entry.key}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(i)}
              className={`flex h-8 cursor-pointer items-center gap-2 px-3 text-[13px] ${i === active ? "bg-ground" : ""}`}
            >
              {entry.option?.swatch ? (
                <i aria-hidden="true" className="size-4 shrink-0 rounded border border-line" style={{ backgroundColor: entry.option.swatch }} />
              ) : null}
              <span className={`min-w-0 truncate ${entry.option === null ? "text-ink-muted" : "font-medium"}`}>{entry.text}</span>
              {entry.option ? <span className="ml-auto shrink-0 truncate text-[12px] text-ink-muted">{entry.option.detail}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
      {draft.problem !== null ? (
        <p id={`${listId}-problem`} role="alert" className={problemText}>
          {draft.problem}
        </p>
      ) : null}
    </div>
  );
}

/** A multi-line input for a text part's words. Enter saves, Shift+Enter adds a line, Escape puts the old words back. */
export function TextAreaInput({
  label,
  stored,
  onCommit,
  placeholder,
  inputRef,
}: {
  label: string;
  stored: string;
  onCommit: (text: string) => Promise<CommitOutcome> | CommitOutcome;
  placeholder?: string;
  inputRef?: React.Ref<HTMLTextAreaElement>;
}) {
  const draft = useDraft(stored, onCommit);
  const id = useId();
  return (
    <div className="min-w-0 flex-1">
      <textarea
        ref={inputRef}
        aria-label={label}
        aria-invalid={draft.problem !== null ? true : undefined}
        aria-describedby={draft.problem !== null ? `${id}-problem` : undefined}
        value={draft.value}
        placeholder={placeholder}
        rows={Math.min(8, Math.max(2, draft.value.split("\n").length))}
        onChange={(event) => draft.type(event.target.value)}
        onBlur={draft.commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            draft.commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            draft.revert();
          }
        }}
        className={`box-border block w-full resize-y rounded-control border bg-surface px-2 py-1.5 text-[13px] break-words ${
          draft.problem !== null ? "border-[#B3362B]" : "border-line"
        }`}
      />
      {draft.problem !== null ? (
        <p id={`${id}-problem`} role="alert" className={problemText}>
          {draft.problem}
        </p>
      ) : null}
    </div>
  );
}

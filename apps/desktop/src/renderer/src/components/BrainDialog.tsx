import { useEffect, useRef, useState } from "react";
import type { Project } from "@atelier/schema";
import { BRAIN_LIMITS, HEX_COLOR, TOKEN_NAME, type BrainEdit } from "../../../shared/ipc.ts";
import { userMessage } from "../lib/userMessage.ts";
import { PlusIcon } from "./icons.tsx";
import { btnPrimary, btnSecondaryControl, input } from "./ui.ts";

type Brain = Project["brain"];

type ColorRow = { key: number; name: string; light: string; dark: string };
type SizeRow = { key: number; name: string; value: string };
type TypeRow = { key: number; name: string; family: string; size: string; weight: string; lineHeight: string };

type Draft = {
  brand: string;
  audience: string;
  rules: string;
  color: ColorRow[];
  space: SizeRow[];
  radius: SizeRow[];
  type: TypeRow[];
};

let nextKey = 1;
const key = () => nextKey++;

export function toDraft(brain: Brain): Draft {
  return {
    brand: brain.brand,
    audience: brain.audience,
    rules: brain.rules.join("\n"),
    color: Object.entries(brain.tokens.color).map(([name, v]) => ({ key: key(), name, ...v })),
    space: Object.entries(brain.tokens.space).map(([name, v]) => ({ key: key(), name, value: String(v) })),
    radius: Object.entries(brain.tokens.radius).map(([name, v]) => ({ key: key(), name, value: String(v) })),
    type: Object.entries(brain.tokens.type).map(([name, v]) => ({
      key: key(),
      name,
      family: v.family,
      size: String(v.size),
      weight: String(v.weight),
      lineHeight: String(v.lineHeight),
    })),
  };
}

/** A problem with the draft: what to say, and which field to focus and mark invalid. */
type Problem = { message: string; field: string };
type Checked = { ok: true; brain: BrainEdit } | { ok: false; problem: Problem };

const GROUP_LABEL = { color: "Colour", space: "Spacing", radius: "Radius", type: "Type style" } as const;
const GROUP_PLURAL = { color: "colours", space: "spacing", radius: "radii", type: "type styles" } as const;

const fieldId = (group: string, rowKey: number, part: string) => `brain-${group}-${rowKey}-${part}`;

function number(raw: string, min: number, max: number, integer = false): number | null {
  if (raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) return null;
  return n;
}

/** Same limits main checks. Rows left completely blank are skipped. */
export function checkDraft(draft: Draft): Checked {
  const brand = draft.brand.trim();
  const audience = draft.audience.trim();
  if (brand.length > BRAIN_LIMITS.text) {
    return { ok: false, problem: { message: `Keep the brand under ${BRAIN_LIMITS.text} characters`, field: "brain-brand" } };
  }
  if (audience.length > BRAIN_LIMITS.text) {
    return {
      ok: false,
      problem: { message: `Keep the audience under ${BRAIN_LIMITS.text} characters`, field: "brain-audience" },
    };
  }
  const rules = draft.rules
    .split("\n")
    .map((r) => r.trim())
    .filter((r) => r !== "");
  if (rules.length > BRAIN_LIMITS.rules) {
    return { ok: false, problem: { message: `Use at most ${BRAIN_LIMITS.rules} rules`, field: "brain-rules" } };
  }
  const longRule = rules.findIndex((r) => r.length > BRAIN_LIMITS.rule);
  if (longRule !== -1) {
    return {
      ok: false,
      problem: { message: `Rule ${longRule + 1} is over ${BRAIN_LIMITS.rule} characters`, field: "brain-rules" },
    };
  }

  const tokens: BrainEdit["tokens"] = { color: {}, space: {}, radius: {}, type: {} };

  const checkName = (group: keyof typeof GROUP_LABEL, row: { key: number; name: string }, i: number, seen: Set<string>) => {
    const name = row.name.trim();
    const label = `${GROUP_LABEL[group]} ${i + 1}`;
    const field = fieldId(group, row.key, "name");
    if (name === "") return { message: `${label} needs a name`, field };
    if (name.length > BRAIN_LIMITS.tokenName || !TOKEN_NAME.test(name)) {
      return { message: `${label}: use letters, numbers and hyphens in the name, like "ink" or "space-4"`, field };
    }
    if (seen.has(name)) return { message: `${label}: "${name}" is already used in ${GROUP_PLURAL[group]}`, field };
    seen.add(name);
    return null;
  };

  const blank = (values: string[]) => values.every((v) => v.trim() === "");

  let seen = new Set<string>();
  for (const [i, row] of draft.color.entries()) {
    if (blank([row.name, row.light, row.dark])) continue;
    const bad = checkName("color", row, i, seen);
    if (bad) return { ok: false, problem: bad };
    for (const part of ["light", "dark"] as const) {
      if (!HEX_COLOR.test(row[part].trim())) {
        return {
          ok: false,
          problem: {
            message: `Colour ${i + 1}: use a hex value for ${part} mode, like #1d1c19`,
            field: fieldId("color", row.key, part),
          },
        };
      }
    }
    tokens.color[row.name.trim()] = { light: row.light.trim(), dark: row.dark.trim() };
  }

  for (const group of ["space", "radius"] as const) {
    seen = new Set<string>();
    for (const [i, row] of draft[group].entries()) {
      if (blank([row.name, row.value])) continue;
      const bad = checkName(group, row, i, seen);
      if (bad) return { ok: false, problem: bad };
      const value = number(row.value, 0, 2000);
      if (value === null) {
        return {
          ok: false,
          problem: { message: `${GROUP_LABEL[group]} ${i + 1}: enter a size from 0 to 2000 px`, field: fieldId(group, row.key, "value") },
        };
      }
      tokens[group][row.name.trim()] = value;
    }
  }

  seen = new Set<string>();
  for (const [i, row] of draft.type.entries()) {
    if (blank([row.name, row.family, row.size, row.weight, row.lineHeight])) continue;
    const bad = checkName("type", row, i, seen);
    if (bad) return { ok: false, problem: bad };
    const label = `Type style ${i + 1}`;
    const family = row.family.trim();
    if (family === "" || family.length > BRAIN_LIMITS.family) {
      return { ok: false, problem: { message: `${label} needs a font family`, field: fieldId("type", row.key, "family") } };
    }
    const size = number(row.size, 1, 400);
    if (size === null) {
      return { ok: false, problem: { message: `${label}: enter a size from 1 to 400 px`, field: fieldId("type", row.key, "size") } };
    }
    const weight = number(row.weight, 100, 900, true);
    if (weight === null) {
      return { ok: false, problem: { message: `${label}: pick a weight`, field: fieldId("type", row.key, "weight") } };
    }
    const lineHeight = number(row.lineHeight, 0, 800);
    if (lineHeight === null) {
      return {
        ok: false,
        problem: { message: `${label}: enter a line height from 0 to 800 px`, field: fieldId("type", row.key, "lineHeight") },
      };
    }
    tokens.type[row.name.trim()] = { family, size, weight, lineHeight };
  }

  for (const group of ["color", "space", "radius", "type"] as const) {
    if (Object.keys(tokens[group]).length > BRAIN_LIMITS.tokensPerGroup) {
      return {
        ok: false,
        problem: { message: `Use at most ${BRAIN_LIMITS.tokensPerGroup} ${GROUP_PLURAL[group]} tokens`, field: `brain-add-${group}` },
      };
    }
  }

  return { ok: true, brain: { brand, audience, rules, tokens } };
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4 L14 14 M14 4 L4 14" />
    </svg>
  );
}

const label = "text-[13px] font-medium";
const help = "text-[13px] leading-5 text-ink-muted";
const textarea =
  "w-full min-w-0 resize-y rounded-control border border-line-control bg-surface px-3 py-2.5 text-[14px] leading-[22px] text-ink placeholder:text-ink-muted aria-[invalid=true]:border-accent";
const cellInput = `${input} border-line-control aria-[invalid=true]:border-accent`;
const colHead = "text-[12px] font-medium text-ink-muted";
const removeBtn =
  "flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink disabled:cursor-not-allowed disabled:opacity-60";
const addBtn =
  "inline-flex min-h-9 cursor-pointer items-center gap-1.5 self-start rounded-control px-2 -ml-2 text-[13px] font-medium text-ink hover:bg-ground disabled:cursor-not-allowed disabled:opacity-60";

function Swatch({ value }: { value: string }) {
  const valid = HEX_COLOR.test(value.trim());
  return (
    <span
      aria-hidden="true"
      className="size-6 shrink-0 rounded-full border border-line-strong"
      style={valid ? { background: value.trim() } : { background: "repeating-linear-gradient(45deg,#fff 0 3px,#e4e0d5 3px 6px)" }}
    />
  );
}

export function BrainDialog({
  open,
  brain,
  save,
  onSaved,
  onClose,
}: {
  open: boolean;
  /** The brain on screen when the dialog opens. The draft starts from it each time. */
  brain: Brain;
  save: (brain: BrainEdit) => Promise<Project>;
  onSaved: (project: Project) => void;
  /** Fires after the native dialog has closed, however it closed. */
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const brandRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<Draft>(() => toDraft(brain));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const closeAllowed = useRef(false);
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      setDraft(toDraft(brain));
      setProblem(null);
      setError(null);
      el.showModal();
      brandRef.current?.focus();
    } else if (!open && el.open) {
      closeAllowed.current = true;
      el.close();
    }
    // `brain` is read only when the dialog opens.
  }, [open]);

  // Focus a field after the render that created it (a new row, or the field with a problem).
  useEffect(() => {
    const id = focusNext.current;
    if (id === null) return;
    focusNext.current = null;
    document.getElementById(id)?.focus();
  });

  const requestClose = () => {
    closeAllowed.current = true;
    dialogRef.current?.close();
  };

  const set = <K extends keyof Draft>(field: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [field]: value }));
    setProblem(null);
  };

  const updateRow = <G extends "color" | "space" | "radius" | "type">(
    group: G,
    rowKey: number,
    patch: Partial<Draft[G][number]>,
  ) => {
    setDraft((d) => ({
      ...d,
      [group]: (d[group] as Draft[G][number][]).map((r) => (r.key === rowKey ? { ...r, ...patch } : r)),
    }));
    setProblem(null);
  };

  const addRow = (group: "color" | "space" | "radius" | "type") => {
    const k = key();
    const row =
      group === "color"
        ? { key: k, name: "", light: "", dark: "" }
        : group === "type"
          ? { key: k, name: "", family: "", size: "", weight: "400", lineHeight: "" }
          : { key: k, name: "", value: "" };
    setDraft((d) => ({ ...d, [group]: [...d[group], row] }));
    focusNext.current = fieldId(group, k, "name");
  };

  const removeRow = (group: "color" | "space" | "radius" | "type", rowKey: number) => {
    setDraft((d) => ({ ...d, [group]: (d[group] as { key: number }[]).filter((r) => r.key !== rowKey) }));
    setProblem(null);
    focusNext.current = `brain-add-${group}`;
  };

  const submit = async () => {
    if (busyRef.current) return;
    const checked = checkDraft(draft);
    if (!checked.ok) {
      setProblem(checked.problem);
      setError(null);
      focusNext.current = checked.problem.field;
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    setError(null);
    try {
      const saved = await save(checked.brain);
      onSaved(saved);
      requestClose();
    } catch (err) {
      setError(userMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const invalid = (id: string) => (problem?.field === id ? true : undefined);
  const describedBy = (id: string, extra?: string) =>
    [problem?.field === id ? "brain-problem" : null, extra ?? null].filter(Boolean).join(" ") || undefined;

  const sizeGroup = (group: "space" | "radius", title: string, hint: string) => (
    <section aria-labelledby={`brain-${group}-h`} className="flex flex-col gap-2">
      <h4 id={`brain-${group}-h`} className="text-[14px] font-semibold">
        {title}
      </h4>
      {draft[group].length > 0 ? (
        <div className="grid grid-cols-[minmax(0,1fr)_120px_36px] items-center gap-x-2 gap-y-2">
          <span className={colHead}>Name</span>
          <span className={colHead}>Size (px)</span>
          <span />
          {draft[group].map((row, i) => (
            <div key={row.key} className="contents">
              <input
                id={fieldId(group, row.key, "name")}
                aria-label={`${title} ${i + 1} name`}
                className={cellInput}
                value={row.name}
                maxLength={BRAIN_LIMITS.tokenName}
                placeholder={group === "space" ? "e.g. 4" : "e.g. md"}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={invalid(fieldId(group, row.key, "name"))}
                aria-describedby={describedBy(fieldId(group, row.key, "name"))}
                onChange={(e) => updateRow(group, row.key, { name: e.target.value })}
                disabled={busy}
              />
              <input
                id={fieldId(group, row.key, "value")}
                aria-label={`${title} ${i + 1} size in pixels`}
                className={cellInput}
                inputMode="decimal"
                value={row.value}
                placeholder="16"
                aria-invalid={invalid(fieldId(group, row.key, "value"))}
                aria-describedby={describedBy(fieldId(group, row.key, "value"))}
                onChange={(e) => updateRow(group, row.key, { value: e.target.value })}
                disabled={busy}
              />
              <button
                type="button"
                aria-label={`Remove ${title.toLowerCase()} ${i + 1}`}
                className={removeBtn}
                onClick={() => removeRow(group, row.key)}
                disabled={busy}
              >
                <CloseIcon />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className={help}>{hint}</p>
      )}
      <button id={`brain-add-${group}`} type="button" className={addBtn} onClick={() => addRow(group)} disabled={busy}>
        <PlusIcon size={14} />
        Add {title.toLowerCase()}
      </button>
    </section>
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="brain-title"
      onClose={() => {
        const allowed = closeAllowed.current;
        closeAllowed.current = false;
        // A save in flight must not lose its dialog (Chromium force-closes on a repeated Escape).
        if (!allowed && busyRef.current) {
          dialogRef.current?.showModal();
          return;
        }
        onClose();
      }}
      onCancel={(event) => {
        if (busyRef.current) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && busyRef.current) event.preventDefault();
      }}
      className="m-auto flex max-h-[calc(100vh-32px)] w-[760px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-card border border-line bg-surface p-0 text-ink shadow-[0_24px_64px_rgba(29,28,25,0.20)] backdrop:bg-[rgba(29,28,25,0.4)] [&:not([open])]:hidden"
    >
      <div className="flex items-center justify-between border-b border-line px-7 py-4">
        <h2 id="brain-title" className="text-[20px] leading-7 font-semibold">
          Edit project brain
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={requestClose}
          disabled={busy}
          className="-mr-2.5 flex size-11 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground disabled:cursor-not-allowed disabled:opacity-60"
        >
          <CloseIcon />
        </button>
      </div>

      <form
        id="brain-form"
        className="flex min-h-0 flex-1 flex-col gap-8 overflow-auto px-7 py-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p className={help}>Every board and agent in this project reads the brain. It's saved in atelier.json.</p>

        <div className="grid grid-cols-1 gap-5 min-[720px]:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="brain-brand" className={label}>
              Brand
            </label>
            <textarea
              id="brain-brand"
              ref={brandRef}
              rows={4}
              className={textarea}
              value={draft.brand}
              maxLength={BRAIN_LIMITS.text}
              aria-invalid={invalid("brain-brand")}
              aria-describedby={describedBy("brain-brand", "brain-brand-help")}
              onChange={(e) => set("brand", e.target.value)}
              disabled={busy}
            />
            <p id="brain-brand-help" className={help}>
              Voice, values and look, in a few sentences.
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="brain-audience" className={label}>
              Audience
            </label>
            <textarea
              id="brain-audience"
              rows={4}
              className={textarea}
              value={draft.audience}
              maxLength={BRAIN_LIMITS.text}
              aria-invalid={invalid("brain-audience")}
              aria-describedby={describedBy("brain-audience", "brain-audience-help")}
              onChange={(e) => set("audience", e.target.value)}
              disabled={busy}
            />
            <p id="brain-audience-help" className={help}>
              Who the designs are for and what they need.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="brain-rules" className={label}>
            Rules
          </label>
          <textarea
            id="brain-rules"
            rows={4}
            className={textarea}
            value={draft.rules}
            aria-invalid={invalid("brain-rules")}
            aria-describedby={describedBy("brain-rules", "brain-rules-help")}
            onChange={(e) => set("rules", e.target.value)}
            disabled={busy}
          />
          <p id="brain-rules-help" className={help}>
            One rule per line, like "Buttons use sentence case". Agents follow these on every board.
          </p>
        </div>

        <section aria-labelledby="brain-tokens-h" className="flex flex-col gap-6 border-t border-line pt-6">
          <div>
            <h3 id="brain-tokens-h" className="text-[16px] font-semibold">
              Design tokens
            </h3>
            <p className={`${help} mt-0.5`}>Named values that designs and exported code share.</p>
          </div>

          <section aria-labelledby="brain-color-h" className="flex flex-col gap-2">
            <h4 id="brain-color-h" className="text-[14px] font-semibold">
              Colours
            </h4>
            {draft.color.length > 0 ? (
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_36px] items-center gap-x-2 gap-y-2">
                <span className={colHead}>Name</span>
                <span className={colHead}>Light mode</span>
                <span className={colHead}>Dark mode</span>
                <span />
                {draft.color.map((row, i) => (
                  <div key={row.key} className="contents">
                    <input
                      id={fieldId("color", row.key, "name")}
                      aria-label={`Colour ${i + 1} name`}
                      className={cellInput}
                      value={row.name}
                      maxLength={BRAIN_LIMITS.tokenName}
                      placeholder="e.g. ink"
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={invalid(fieldId("color", row.key, "name"))}
                      aria-describedby={describedBy(fieldId("color", row.key, "name"))}
                      onChange={(e) => updateRow("color", row.key, { name: e.target.value })}
                      disabled={busy}
                    />
                    {(["light", "dark"] as const).map((part) => (
                      <div key={part} className="flex min-w-0 items-center gap-2">
                        <Swatch value={row[part]} />
                        <input
                          id={fieldId("color", row.key, part)}
                          aria-label={`Colour ${i + 1} ${part} mode`}
                          className={cellInput}
                          value={row[part]}
                          maxLength={9}
                          placeholder={part === "light" ? "#1d1c19" : "#f6f4ee"}
                          autoComplete="off"
                          spellCheck={false}
                          aria-invalid={invalid(fieldId("color", row.key, part))}
                          aria-describedby={describedBy(fieldId("color", row.key, part))}
                          onChange={(e) => updateRow("color", row.key, { [part]: e.target.value })}
                          disabled={busy}
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      aria-label={`Remove colour ${i + 1}`}
                      className={removeBtn}
                      onClick={() => removeRow("color", row.key)}
                      disabled={busy}
                    >
                      <CloseIcon />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className={help}>No colours yet. Each colour has a light and a dark mode value.</p>
            )}
            <button id="brain-add-color" type="button" className={addBtn} onClick={() => addRow("color")} disabled={busy}>
              <PlusIcon size={14} />
              Add colour
            </button>
          </section>

          {sizeGroup("space", "Spacing", "No spacing steps yet, like 4 = 16 px.")}
          {sizeGroup("radius", "Radius", "No corner radii yet, like md = 8 px.")}

          <section aria-labelledby="brain-type-h" className="flex flex-col gap-2">
            <h4 id="brain-type-h" className="text-[14px] font-semibold">
              Type styles
            </h4>
            {draft.type.length > 0 ? (
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_72px_96px_84px_36px] items-center gap-x-2 gap-y-2">
                <span className={colHead}>Name</span>
                <span className={colHead}>Font family</span>
                <span className={colHead}>Size</span>
                <span className={colHead}>Weight</span>
                <span className={colHead}>Line height</span>
                <span />
                {draft.type.map((row, i) => (
                  <div key={row.key} className="contents">
                    <input
                      id={fieldId("type", row.key, "name")}
                      aria-label={`Type style ${i + 1} name`}
                      className={cellInput}
                      value={row.name}
                      maxLength={BRAIN_LIMITS.tokenName}
                      placeholder="e.g. body"
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={invalid(fieldId("type", row.key, "name"))}
                      aria-describedby={describedBy(fieldId("type", row.key, "name"))}
                      onChange={(e) => updateRow("type", row.key, { name: e.target.value })}
                      disabled={busy}
                    />
                    <input
                      id={fieldId("type", row.key, "family")}
                      aria-label={`Type style ${i + 1} font family`}
                      className={cellInput}
                      value={row.family}
                      maxLength={BRAIN_LIMITS.family}
                      placeholder="e.g. Inter"
                      autoComplete="off"
                      aria-invalid={invalid(fieldId("type", row.key, "family"))}
                      aria-describedby={describedBy(fieldId("type", row.key, "family"))}
                      onChange={(e) => updateRow("type", row.key, { family: e.target.value })}
                      disabled={busy}
                    />
                    <input
                      id={fieldId("type", row.key, "size")}
                      aria-label={`Type style ${i + 1} size in pixels`}
                      className={cellInput}
                      inputMode="decimal"
                      value={row.size}
                      placeholder="14"
                      aria-invalid={invalid(fieldId("type", row.key, "size"))}
                      aria-describedby={describedBy(fieldId("type", row.key, "size"))}
                      onChange={(e) => updateRow("type", row.key, { size: e.target.value })}
                      disabled={busy}
                    />
                    <select
                      id={fieldId("type", row.key, "weight")}
                      aria-label={`Type style ${i + 1} weight`}
                      className={cellInput}
                      value={row.weight}
                      aria-invalid={invalid(fieldId("type", row.key, "weight"))}
                      aria-describedby={describedBy(fieldId("type", row.key, "weight"))}
                      onChange={(e) => updateRow("type", row.key, { weight: e.target.value })}
                      disabled={busy}
                    >
                      {[100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => (
                        <option key={w} value={String(w)}>
                          {w}
                        </option>
                      ))}
                    </select>
                    <input
                      id={fieldId("type", row.key, "lineHeight")}
                      aria-label={`Type style ${i + 1} line height in pixels`}
                      className={cellInput}
                      inputMode="decimal"
                      value={row.lineHeight}
                      placeholder="20"
                      aria-invalid={invalid(fieldId("type", row.key, "lineHeight"))}
                      aria-describedby={describedBy(fieldId("type", row.key, "lineHeight"))}
                      onChange={(e) => updateRow("type", row.key, { lineHeight: e.target.value })}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      aria-label={`Remove type style ${i + 1}`}
                      className={removeBtn}
                      onClick={() => removeRow("type", row.key)}
                      disabled={busy}
                    >
                      <CloseIcon />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className={help}>No type styles yet, like body = Inter 14 px.</p>
            )}
            <button id="brain-add-type" type="button" className={addBtn} onClick={() => addRow("type")} disabled={busy}>
              <PlusIcon size={14} />
              Add type style
            </button>
          </section>
        </section>
      </form>

      <div className="flex flex-col gap-3 border-t border-line px-7 py-4">
        {problem ? (
          <p id="brain-problem" role="alert" className="rounded-control border border-warn-border bg-warn-bg px-4 py-3 text-[14px]">
            {problem.message}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-control border border-warn-border bg-warn-bg px-4 py-3 text-[14px]">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2">
          <p role="status" className="mr-auto text-[13px] text-ink-muted empty:hidden">
            {busy ? "Saving…" : ""}
          </p>
          <button type="button" className={btnSecondaryControl("lg")} onClick={requestClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="brain-form" className={btnPrimary("lg")} disabled={busy}>
            Save
          </button>
        </div>
      </div>
    </dialog>
  );
}

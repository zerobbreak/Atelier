import { MODELS, modelInfo, type ModelId } from "../../../shared/models.ts";

const modelGroup = "flex h-8 shrink-0 items-center rounded-control border border-line bg-surface p-0.5";
const modelOption =
  "h-6 cursor-pointer rounded-[6px] px-2 text-[12px] font-medium text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent aria-checked:bg-ground aria-checked:text-ink";

/**
 * Which model runs a request: Haiku, Sonnet or Opus, as one group of radio buttons (arrow keys move the choice). The
 * prompt bar and the Requests panel both show this, with the one choice kept by `useModelChoice`.
 */
export function ModelPicker({ model, onChange, compact = false }: { model: ModelId; onChange: (model: ModelId) => void; compact?: boolean }) {
  // In a narrow place the three buttons give way to one small menu with the same name and the same choice.
  if (compact) {
    return (
      <select
        aria-label="Model for this request"
        title={modelInfo(model).hint}
        value={model}
        onChange={(event) => {
          const next = MODELS.find((m) => m.id === event.target.value);
          if (next !== undefined) onChange(next.id);
        }}
        className="h-8 shrink-0 cursor-pointer rounded-control border border-line bg-surface px-1.5 text-[12px] font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
      >
        {MODELS.map((m) => (
          <option key={m.id} value={m.id} title={m.hint}>
            {m.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <div
      role="radiogroup"
      aria-label="Model for this request"
      title={modelInfo(model).hint}
      className={modelGroup}
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
        if (step === 0) return;
        event.preventDefault();
        const next = MODELS[(MODELS.findIndex((m) => m.id === model) + step + MODELS.length) % MODELS.length];
        if (next === undefined) return;
        onChange(next.id);
        const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
        buttons[MODELS.indexOf(next)]?.focus();
      }}
    >
      {MODELS.map((m) => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={m.id === model}
          tabIndex={m.id === model ? 0 : -1}
          title={m.hint}
          onClick={() => onChange(m.id)}
          className={modelOption}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

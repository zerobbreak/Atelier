import { WarnIcon } from "../components/icons.tsx";

/**
 * A quiet warning: atelier.json can't be read right now, so the screen shows the last version that worked.
 * The message comes from main (plain words, possibly several lines); it is only ever a text child.
 */
export function IssueBanner({ message, className = "" }: { message: string; className?: string }) {
  return (
    <div
      role="group"
      aria-label="Problem with atelier.json"
      aria-live="polite"
      className={`flex items-start gap-3 rounded-card border border-warn-border bg-warn-bg px-4 py-3 ${className}`}
    >
      <WarnIcon className="mt-0.5 shrink-0 text-warn-icon" />
      <div className="min-w-0">
        <p className="text-[14px] leading-5 break-words whitespace-pre-line">{message}</p>
        <p className="mt-0.5 text-[13px] text-ink-muted">Showing the last version that worked.</p>
      </div>
    </div>
  );
}

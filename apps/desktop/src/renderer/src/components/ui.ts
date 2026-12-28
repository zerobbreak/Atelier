// Shared class strings. Height and padding travel together in `sizes` so two competing utilities
// (e.g. px-4 and px-5) are never on one element. Every control is at least 36px tall.
const base =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-control text-[14px] no-underline aria-disabled:cursor-not-allowed disabled:cursor-not-allowed";
const sizes = { md: "min-h-9 px-4", lg: "min-h-11 px-5", xl: "min-h-12 px-5" } as const;
export type BtnSize = keyof typeof sizes;

export const btnSecondary = (size: BtnSize = "md") =>
  `${base} ${sizes[size]} border border-line bg-surface font-medium text-ink hover:bg-ground disabled:opacity-60`;
export const btnPrimary = (size: BtnSize = "md") =>
  `${base} ${sizes[size]} border border-transparent bg-accent font-semibold text-white hover:brightness-95 disabled:bg-line disabled:text-ink-muted`;
export const card = "rounded-card border border-line bg-surface";
export const input =
  "h-9 w-full min-w-0 rounded-control border border-line bg-surface px-3 text-[14px] text-ink placeholder:text-ink-muted";

// Dialog controls: 44px tall, with the darker `line-control` border (3.71:1 on white).
export const inputControl =
  "h-11 w-full min-w-0 rounded-control border border-line-control bg-surface px-3 text-[14px] text-ink placeholder:text-ink-muted";
export const inputControlReadonly =
  "h-11 w-full min-w-0 rounded-control border border-line-control bg-ground px-3 text-[14px] text-ink-muted placeholder:text-ink-muted";
export const btnSecondaryControl = (size: BtnSize = "lg") =>
  `${base} ${sizes[size]} border border-line-control bg-surface font-medium text-ink hover:bg-ground disabled:opacity-60`;

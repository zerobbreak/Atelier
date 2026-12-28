import { formatPlan } from "../lib/formatPlan.ts";
import type { Account } from "../app/reducer.ts";

function PersonIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="6" r="3" />
      <path d="M3 15.5 C3.5 12.5 6 11.5 9 11.5 C12 11.5 14.5 12.5 15 15.5" />
    </svg>
  );
}

/** Read-only account pill (no menu exists yet). The same pill sits in the landing and project headers. */
export function AccountChip({ account }: { account: Account }) {
  const plan = formatPlan(account.plan);
  const email = account.email?.trim() ? account.email.trim() : null;
  return (
    <div
      role="group"
      aria-label={email ? `Account: ${email}` : "Account"}
      className="flex h-11 min-w-0 items-center gap-2.5 rounded-full border border-line bg-surface py-1 pr-3 pl-1.5"
    >
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold text-white"
      >
        {email ? email.charAt(0).toUpperCase() : <PersonIcon />}
      </span>
      {email ? <span className="max-w-[220px] truncate text-[13px] text-ink-muted">{email}</span> : null}
      {plan ? (
        <span className="flex h-[22px] shrink-0 items-center rounded-full border border-line bg-ground px-2 text-[12px] font-semibold text-ink-muted">
          {plan}
        </span>
      ) : null}
    </div>
  );
}

import type { Account } from "../app/reducer.ts";
import { AccountChip } from "./AccountChip.tsx";
import { Logo } from "./Logo.tsx";

/** Logo and wordmark on the left; the read-only account pill on the right. */
export function LandingHeader({ account }: { account: Account }) {
  return (
    <header className="flex h-16 shrink-0 items-center justify-between bg-ground px-8">
      <div className="flex items-center gap-2.5">
        <Logo size={28} decorative />
        <span className="text-[16px] font-semibold tracking-[-0.01em]">Atelier</span>
      </div>
      <AccountChip account={account} />
    </header>
  );
}

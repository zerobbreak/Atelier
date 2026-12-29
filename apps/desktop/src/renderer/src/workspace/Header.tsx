import { formatPlan } from "../lib/formatPlan.ts";
import type { Account } from "../app/reducer.ts";
import { ChevronDownIcon, SearchIcon } from "../components/icons.tsx";
import { ActionMenu } from "./ActionMenu.tsx";
import { KEY_MAP } from "./keymap.ts";

const pill = "flex h-8 min-w-0 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-ground";
const control = "h-8 rounded-control border border-line bg-surface text-[13px] font-medium text-ink";

/** One circle with the person's initial, where the design has collaborators. The account details are its tooltip. */
function AccountCircle({ account }: { account: Account }) {
  const email = account.email?.trim() ? account.email.trim() : null;
  const plan = formatPlan(account.plan);
  const detail = [email ?? "Signed in", plan].filter(Boolean).join(" · ");
  return (
    <span
      role="img"
      aria-label={email ? `Account: ${email}` : "Account"}
      title={detail}
      className="flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-surface bg-ink text-[12px] font-medium text-white"
    >
      {email ? email.charAt(0).toUpperCase() : "?"}
    </span>
  );
}

/**
 * The workspace's top bar, 48px: the project (a menu back to Project home or the project list), where you are,
 * the search box, History (the whole project's edits, in a window) and the account.
 */
export function WorkspaceHeader({
  projectName,
  context,
  account,
  onHome,
  onProjects,
  onSearch,
  searchReason,
  requestsLabel,
  suggestionsLabel,
  onRequests,
  onSuggestions,
  onHistory,
  historyReason,
}: {
  projectName: string;
  /** "Screens board · Cart · Editing", "Focus mode" and so on. */
  context: string;
  account: Account;
  onHome: () => void;
  onProjects: () => void;
  onSearch: () => void;
  /** When the search can't be used, why. */
  searchReason?: string;
  /** "1 request waiting": shown only when there is something to say, and it opens the request list. */
  requestsLabel?: string | null;
  /** "2 suggestions": shown only when there is something to say, and it opens the Suggested tab. */
  suggestionsLabel?: string | null;
  onRequests?: () => void;
  onSuggestions?: () => void;
  /** Opens the History window. */
  onHistory?: () => void;
  /** When History can't be opened, why. */
  historyReason?: string;
}) {
  const search = KEY_MAP.search;
  const searchDisabled = searchReason !== undefined;
  const historyOff = historyReason !== undefined || onHistory === undefined;
  return (
    <header className="@container flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-4">
      <ActionMenu
        label={projectName}
        buttonTitle={projectName}
        buttonClassName={`${control} flex max-w-[260px] min-w-0 cursor-pointer items-center gap-2 px-3 text-[14px] font-semibold hover:bg-ground`}
        items={[
          { id: "home", label: "Project home", onSelect: onHome },
          { id: "projects", label: "All projects", onSelect: onProjects },
        ]}
      >
        <span className="truncate">{projectName}</span>
        <ChevronDownIcon className="shrink-0 text-ink-muted" />
      </ActionMenu>
      <span className="min-w-0 flex-1 truncate text-[13px] text-ink-muted" title={context}>
        {context}
      </span>
      {requestsLabel ? (
        <button type="button" onClick={onRequests} title="Show the requests you have sent" className={pill}>
          <i aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent" />
          <span className="truncate">{requestsLabel}</span>
        </button>
      ) : null}
      {suggestionsLabel ? (
        <button type="button" onClick={onSuggestions} title="Show the suggestions waiting for you" className={pill}>
          <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: "#8A5A9E" }} />
          <span className="truncate">{suggestionsLabel}</span>
        </button>
      ) : null}
      <button
        type="button"
        aria-label={`${search.label} (${search.keys})`}
        aria-disabled={searchDisabled ? "true" : undefined}
        title={searchReason ?? `${search.label} (${search.keys})`}
        onClick={() => {
          if (!searchDisabled) onSearch();
        }}
        className={`flex h-8 min-w-8 shrink items-center justify-center gap-2 overflow-hidden rounded-control border border-line bg-ground px-2 text-[13px] text-ink-muted @[760px]:w-[220px] @[760px]:shrink-0 @[760px]:justify-between @[760px]:px-3 ${
          searchDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-line-strong"
        }`}
      >
        <SearchIcon className="shrink-0 @[760px]:hidden" />
        <span className="hidden truncate @[760px]:inline">{search.label}</span>
        <kbd className="hidden rounded-[4px] border border-line bg-surface px-1.5 py-px font-sans text-[12px] @[760px]:inline">
          Ctrl K
        </kbd>
      </button>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-disabled={historyOff ? "true" : undefined}
        title={historyReason ?? (onHistory === undefined ? "History isn't available here" : "Every edit in this project, and a way to revert it")}
        onClick={() => {
          if (!historyOff) onHistory?.();
        }}
        className={`${control} shrink-0 px-3 ${historyOff ? "cursor-not-allowed text-ink-muted opacity-60" : "cursor-pointer hover:bg-ground"}`}
      >
        History
      </button>
      <AccountCircle account={account} />
    </header>
  );
}

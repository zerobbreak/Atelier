import { useState } from "react";
import type { ReactNode } from "react";
import type { HandoffPackage, HandoffRow, HandoffSummary } from "@atelier/schema";
import { PROMPT_LIMIT } from "@atelier/schema";
import { plain } from "../canvas/plain.ts";
import { ChevronRightIcon } from "../components/icons.tsx";
import { KEY_MAP } from "./keymap.ts";
import { BUILDER_WHY, COPIED, NOT_TRACKED, NOT_TRACKED_WHY } from "./handoffView.ts";
import type { RecentItem } from "./activityView.ts";
import { RecentEdits } from "./RecentEdits.tsx";

// The Handoff board's inspector: Status, Package and Activity of the screen chosen in the table. Every value here is worked
// out from the project right now; nothing is saved. What Atelier does not track is said as "Not tracked yet", never a made-up value.

export type HandoffTab = "status" | "package" | "activity";

const TABS: readonly { id: HandoffTab; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "package", label: "Package" },
  { id: "activity", label: "Activity" },
];

const tabBase = "flex flex-1 cursor-pointer items-center justify-center gap-1.5 border-b-2 text-[13px]";
const tabOn = "border-accent font-semibold text-ink";
const tabOff = "border-transparent font-medium text-ink-muted hover:text-ink";
const GREEN = "#276A42";

function Field({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className="flex items-start gap-3 py-1.5 text-[13px] leading-5">
      <dt className="w-[92px] shrink-0 text-ink-muted">{label}</dt>
      <dd title={title} className="m-0 min-w-0 flex-1 break-words">
        {children}
      </dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-b border-line px-4 py-3">
      <h3 className="mb-1 text-[12px] font-semibold text-ink-muted">{title}</h3>
      {children}
    </section>
  );
}

/** A control that is visibly off: dimmed, `aria-disabled`, with the reason as its tooltip and in words beside it. */
function OffControl({ label, why, kind }: { label: string; why: string; kind: "field" | "button" }) {
  return (
    <div className="flex flex-col gap-0.5">
      {kind === "field" ? (
        <input
          aria-label={label}
          aria-disabled="true"
          readOnly
          tabIndex={-1}
          title={why}
          value=""
          placeholder="Not tracked yet"
          className="h-8 w-full cursor-not-allowed rounded-control border border-line bg-ground px-2 text-[13px] text-ink-muted opacity-70"
        />
      ) : (
        <button
          type="button"
          aria-disabled="true"
          title={why}
          onClick={(event) => event.preventDefault()}
          className="h-8 w-full cursor-not-allowed rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink-muted opacity-70"
        >
          {label}
        </button>
      )}
      <span className="text-[12px] leading-4 text-ink-muted">{why}</span>
    </div>
  );
}

function Counts({ pack, pictures }: { pack: HandoffPackage; pictures: { screens: number; components: number } | null }) {
  const n = pictures === null ? 0 : pictures.screens + pictures.components;
  return (
    <dl className="m-0">
      <Field label="Build prompt">{pack.prompts}</Field>
      <Field label="Screen images" title={pictures === null ? undefined : `${pictures.screens} of the screen and ${pictures.components} of the components it uses, as PNG files`}>
        {n}
      </Field>
      <Field label="Tokens used">{pack.tokens.length}</Field>
      <Field label="Component links">{pack.components.length}</Field>
    </dl>
  );
}

export function HandoffInspector({
  row,
  summary,
  pack,
  prompt,
  note,
  onPreview,
  onCopy,
  onHandoff,
  pictures,
  onOpenScreen,
  activity,
  agentBroken,
  now,
  reverting,
  onRevert,
  onCollapse,
}: {
  row: HandoffRow | null;
  summary: HandoffSummary;
  pack: HandoffPackage | null;
  prompt: { cut: boolean; fullLength: number } | null;
  /** What the copy button last said, for this screen. */
  note: string | null;
  onPreview: () => void;
  onCopy: () => void;
  /** Opens the Hand off window. */
  onHandoff: () => void;
  /** What a package of this screen holds; null with no screen. */
  pictures: { screens: number; components: number } | null;
  onOpenScreen: () => void;
  /** The B9 activity lines for the screen; null with no screen chosen. */
  activity: readonly RecentItem[] | null;
  agentBroken: boolean;
  now: number;
  reverting: ReadonlySet<string>;
  onRevert: (id: string) => void;
  onCollapse: () => void;
}) {
  const [tab, setTab] = useState<HandoffTab>("status");
  const keys = KEY_MAP["inspector-panel"].keys;
  const gone = row !== null && pack !== null && !pack.found;
  const live = row !== null && pack !== null && pack.found;
  const choose = <p className="px-4 py-3 text-[13px] leading-5 text-ink-muted">Choose a screen in the table to see its {tab === "status" ? "status" : tab === "package" ? "package" : "activity"}.</p>;

  const copyBox = (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-disabled={live ? undefined : "true"}
          title={live ? "Show the build prompt in a window you can read and select" : "Choose a screen first"}
          onClick={() => live && onPreview()}
          className={`h-8 flex-1 whitespace-nowrap rounded-control border border-line bg-surface px-3 text-[13px] font-medium ${live ? "cursor-pointer hover:bg-ground" : "cursor-not-allowed text-ink-muted opacity-70"}`}
        >
          Preview prompt
        </button>
        <button
          type="button"
          aria-disabled={live ? undefined : "true"}
          title={live ? "Copy the build prompt to the clipboard" : "Choose a screen first"}
          onClick={() => live && onCopy()}
          className={`h-8 flex-1 whitespace-nowrap rounded-control border border-line bg-surface px-3 text-[13px] font-medium ${live ? "cursor-pointer hover:bg-ground" : "cursor-not-allowed text-ink-muted opacity-70"}`}
        >
          Copy prompt
        </button>
        <button
          type="button"
          aria-disabled={live ? undefined : "true"}
          title={live ? "Give this screen to another agent, with pictures and every detail" : "Choose a screen first"}
          onClick={() => live && onHandoff()}
          className={`h-8 w-full whitespace-nowrap rounded-control border border-transparent px-3 text-[13px] font-semibold ${live ? "cursor-pointer bg-accent text-white hover:brightness-95" : "cursor-not-allowed border-line bg-surface font-medium text-ink-muted opacity-70"}`}
        >
          Hand off…
        </button>
      </div>
      <p role="status" className={`min-h-4 text-[12px] leading-4 ${note === COPIED ? "font-medium" : "text-ink-muted"}`} style={note === COPIED ? { color: GREEN } : undefined}>
        {note ?? ""}
      </p>
      {prompt?.cut ? (
        <p className="text-[12px] leading-4 text-[#8A5A12]">
          The prompt is cut at {PROMPT_LIMIT.toLocaleString("en-US")} characters: the whole text has {prompt.fullLength.toLocaleString("en-US")}.
        </p>
      ) : null}
    </div>
  );

  const status =
    row === null ? (
      <div>
        <Section title="Overview">
          <dl className="m-0">
            <Field label="Screens">{summary.total}</Field>
            <Field label="With content">{summary.withContent}</Field>
            <Field label="Empty">{summary.empty}</Field>
          </dl>
        </Section>
        {choose}
      </div>
    ) : (
      <div>
        <div className="mx-4 border-b border-line pt-4 pb-3">
          <h2 className="truncate text-[14px] leading-5 font-semibold" title={row.name}>
            {plain(row.name, 80)}
          </h2>
          <p className="truncate text-[12px] leading-4 text-ink-muted">
            {plain(row.boardName, 60)} · {plain(row.size, 40)}
          </p>
        </div>
        <Section title="Screen">
          <dl className="m-0">
            <Field label="Board">{plain(row.boardName, 80)}</Field>
            <Field label="Size">{plain(row.size, 40)}</Field>
            <Field label="Design">
              {gone ? (
                <span className="text-ink-muted">This screen is not in the project any more</span>
              ) : row.hasContent ? (
                <span style={{ color: GREEN }}>Has content</span>
              ) : (
                <span className="text-ink-muted">Empty</span>
              )}
            </Field>
            <Field label="Differences" title={NOT_TRACKED_WHY.differences}>
              <span className="text-ink-muted">{NOT_TRACKED} yet</span>
            </Field>
          </dl>
          <div className="mt-2">
            <button
              type="button"
              aria-disabled={gone ? "true" : undefined}
              title={gone ? "This screen is not in the project any more" : "Go to this screen on its board"}
              onClick={() => !gone && onOpenScreen()}
              className={`h-8 rounded-control border border-line bg-surface px-3 text-[13px] font-medium ${gone ? "cursor-not-allowed text-ink-muted opacity-70" : "cursor-pointer hover:bg-ground"}`}
            >
              Open screen
            </button>
          </div>
        </Section>
        <Section title="Builder">
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-1 text-[12px] text-ink-muted">
              Agent
              <OffControl label="Agent" why={BUILDER_WHY.agent} kind="field" />
            </div>
            <div className="flex flex-col gap-1 text-[12px] text-ink-muted">
              Branch
              <OffControl label="Branch" why={BUILDER_WHY.branch} kind="field" />
            </div>
            <OffControl label="Open in Design to code" why={BUILDER_WHY.open} kind="button" />
          </div>
        </Section>
      </div>
    );

  const packageTab =
    row === null || pack === null ? (
      choose
    ) : gone ? (
      <p className="px-4 py-3 text-[13px] leading-5 text-ink-muted">This screen is not in the project any more, so it has no package.</p>
    ) : (
      <div>
        <Section title={`Export package · ${plain(row.name, 60)}`}>
          <Counts pack={pack} pictures={pictures} />
          <div className="mt-2">{copyBox}</div>
        </Section>
        <Section title="Tokens used">
          {pack.tokens.length === 0 ? (
            <p className="text-[13px] leading-5 text-ink-muted">This screen uses no tokens.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {pack.tokens.map((t) => (
                <li key={t.ref} className="flex items-baseline gap-2 py-0.5 text-[13px] leading-5">
                  <span className="min-w-0 flex-1 break-words">{plain(t.ref, 60)}</span>
                  <span className="max-w-[45%] shrink-0 break-words text-[12px] text-ink-muted">{plain(t.value, 60)}</span>
                </li>
              ))}
            </ul>
          )}
          {pack.missingTokens.length > 0 ? (
            <p className="mt-1 text-[12px] leading-4 text-[#8A5A12]">Not defined in this project: {pack.missingTokens.map((n) => plain(n, 40)).join(", ")}</p>
          ) : null}
        </Section>
        <Section title="Components used">
          {pack.components.length === 0 ? (
            <p className="text-[13px] leading-5 text-ink-muted">This screen uses no components.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {pack.components.map((c) => (
                <li key={c.id} className="text-[13px] leading-5">
                  <span className="break-words">{plain(c.name, 60)}</span>
                  <span className="text-ink-muted"> · used {c.uses} {c.uses === 1 ? "time" : "times"}</span>
                  <span className="block text-[12px] leading-4 break-words text-ink-muted">
                    {c.codePath !== null ? `${plain(c.codePath, 120)}${c.exportName !== null ? ` · ${plain(c.exportName, 40)}` : ""}` : "No code path in the project's component map"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {pack.unresolved.length > 0 ? (
            <p className="mt-1 text-[12px] leading-4 text-[#8A5A12]">Can't be found: {pack.unresolved.map((n) => plain(n, 40)).join(", ")}</p>
          ) : null}
        </Section>
      </div>
    );

  const activityTab =
    row === null || activity === null ? (
      choose
    ) : agentBroken ? (
      <p className="px-4 py-3 text-[13px] leading-5 text-ink-muted">The file that holds requests and suggestions can't be used, so there is no activity to show.</p>
    ) : activity.length === 0 ? (
      <p className="px-4 py-3 text-[13px] leading-5 text-ink-muted">No agent has changed or suggested anything on this screen yet.</p>
    ) : (
      <div className="px-4 pt-2">
        <RecentEdits key={row.key} items={activity} now={now} reverting={reverting} onRevert={onRevert} />
      </div>
    );

  return (
    <aside aria-label="Inspector" className="flex w-[328px] shrink-0 flex-col border-l border-line bg-surface">
      <div className="flex shrink-0 border-b border-line">
        <div role="tablist" aria-label="Inspector sections" className="flex h-10 flex-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`handoff-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`handoff-panel-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`${tabBase} ${tab === t.id ? tabOn : tabOff}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label={`Collapse inspector (${keys})`}
          title={`Collapse inspector (${keys})`}
          onClick={onCollapse}
          className="flex size-10 shrink-0 cursor-pointer items-center justify-center border-l border-line text-ink-muted hover:bg-ground hover:text-ink"
        >
          <ChevronRightIcon />
        </button>
      </div>
      {TABS.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`handoff-panel-${t.id}`}
          aria-labelledby={`handoff-tab-${t.id}`}
          hidden={tab !== t.id}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {t.id === "status" ? status : t.id === "package" ? packageTab : activityTab}
        </div>
      ))}
      <div data-testid="handoff-footer" className="shrink-0 border-t border-line px-4 py-3 text-[12px] leading-4 text-ink-muted">
        {summary.withContent} of {summary.total} have content
      </div>
    </aside>
  );
}

import type { ReactNode } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "../components/icons.tsx";
import { KEY_MAP } from "./keymap.ts";
import type { KeyId } from "./keymap.ts";
import type { LeftTab } from "./state.ts";

/**
 * A panel folded into a 40px strip: the expand button and the panel's name written down the side. The dark
 * tooltip beside the button shows on hover and focus, as in the design.
 */
export function CollapsedStrip({
  side,
  panelLabel,
  title,
  keyId,
  onExpand,
}: {
  side: "left" | "right";
  /** "Layers", "Inspector": the name the button and the tooltip use. */
  panelLabel: string;
  /** The text written down the strip. */
  title: string;
  keyId: KeyId;
  onExpand: () => void;
}) {
  const keys = KEY_MAP[keyId].keys;
  return (
    <div
      role="region"
      aria-label={`${panelLabel} (hidden)`}
      className={`flex w-10 shrink-0 flex-col items-center bg-surface pt-1 ${side === "left" ? "border-r" : "border-l"} border-line`}
    >
      <div className="group relative">
        <button
          type="button"
          aria-label={`Expand ${panelLabel.toLowerCase()} panel (${keys})`}
          onClick={onExpand}
          className="flex size-8 cursor-pointer items-center justify-center rounded-control text-ink hover:bg-ground"
        >
          {side === "left" ? <ChevronRightIcon /> : <ChevronLeftIcon />}
        </button>
        <span
          role="tooltip"
          className={`pointer-events-none absolute top-1 z-30 hidden h-7 items-center gap-2 rounded-md bg-ink px-2.5 text-[12px] font-medium whitespace-nowrap text-white group-focus-within:flex group-hover:flex ${
            side === "left" ? "left-full ml-1.5" : "right-full mr-1.5"
          }`}
        >
          Expand {panelLabel.toLowerCase()}
          <span className="text-line">{keys}</span>
        </span>
      </div>
      <div className="mt-3 max-h-[calc(100%-56px)] overflow-hidden text-[12px] font-medium text-ink-muted [writing-mode:vertical-rl] whitespace-nowrap text-ellipsis">
        {title}
      </div>
    </div>
  );
}

const tabClass = (on: boolean) =>
  `flex h-10 cursor-pointer items-center border-b-2 px-2.5 text-[13px] ${
    on ? "border-accent font-semibold text-ink" : "border-transparent font-medium text-ink-muted hover:text-ink"
  }`;

/** The left panel, 248px: Layers and Assets tabs with a collapse button, and the slot below them. */
export function LeftPanel({
  tab,
  onTab,
  onCollapse,
  layers,
  assets,
  layersLabel = "Layers",
}: {
  tab: LeftTab;
  onTab: (tab: LeftTab) => void;
  onCollapse: () => void;
  layers: ReactNode;
  assets: ReactNode;
  /** What the first tab is called: "Flows" on a Flows board in its flow view. */
  layersLabel?: string;
}) {
  const keys = KEY_MAP["layers-panel"].keys;
  return (
    <aside aria-label="Layers and assets" className="flex w-[248px] shrink-0 flex-col border-r border-line bg-surface">
      <div className="flex h-10 shrink-0 items-end border-b border-line pr-2 pl-2">
        <div role="tablist" aria-label="Left panel" className="flex h-10 items-end">
          {(["layers", "assets"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`left-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="left-panel-body"
              tabIndex={tab === id ? 0 : -1}
              onClick={() => onTab(id)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                  event.preventDefault();
                  onTab(id === "layers" ? "assets" : "layers");
                  requestAnimationFrame(() => document.getElementById(`left-tab-${id === "layers" ? "assets" : "layers"}`)?.focus());
                }
              }}
              className={tabClass(tab === id)}
            >
              {id === "layers" ? layersLabel : "Assets"}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button
          type="button"
          aria-label={`Collapse layers panel (${keys})`}
          title={`Collapse layers panel (${keys})`}
          onClick={onCollapse}
          className="mb-1 flex size-8 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
        >
          <ChevronLeftIcon />
        </button>
      </div>
      <div
        id="left-panel-body"
        role="tabpanel"
        aria-labelledby={`left-tab-${tab}`}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {/* Layers stays mounted while Assets is shown, so the tree keeps its folds, filter and scroll. */}
        <div hidden={tab !== "layers"} className="flex min-h-0 flex-1 flex-col">
          {layers}
        </div>
        {tab === "assets" ? assets : null}
      </div>
    </aside>
  );
}

export type InspectorTab = "design" | "usage" | "links" | "checks" | "suggested";

/** What the Suggested tab shows. B9 fills it; until then the tab says so and has no count. */
export type SuggestedSlot = { count: number; content: ReactNode };

/** The Usage tab of a Components board: the instances of the selected component. Only that board has the tab. */
export type UsageSlot = { count: number; content: ReactNode };

/** The Checks tab of a Flows board: the flows' checks, with the number of warnings. */
export type ChecksSlot = { count: number; content: ReactNode };

/** The Links tab of a Research board: the board's links to other boards. */
export type LinksSlot = { count: number; content: ReactNode };

/**
 * The inspector's frame, 328px and full height below the header: a 40px tab row and the slot below it. Prototype is
 * shown but off: there is nothing behind it yet. Both panels stay mounted so each keeps its own scroll.
 */
export function InspectorFrame({
  onCollapse,
  tab,
  onTab,
  suggested,
  usage,
  links,
  checks,
  designLabel,
  children,
}: {
  onCollapse: () => void;
  tab: InspectorTab;
  onTab: (tab: InspectorTab) => void;
  suggested?: SuggestedSlot;
  /** Given on a Components board: the tabs are then Properties, Usage and Suggested (there is no Prototype there). */
  usage?: UsageSlot;
  /** Given on a Research board: the tabs are then Cluster (or Note), Links and Suggested. */
  links?: LinksSlot;
  /** Given on a Flows board: the tabs are then Step (or Arrow), Checks and Suggested. */
  checks?: ChecksSlot;
  /** What the first tab is called: "Design" unless a board says otherwise ("Cluster", "Note"). */
  designLabel?: string;
  children: ReactNode;
}) {
  const keys = KEY_MAP["inspector-panel"].keys;
  const count = suggested?.count ?? 0;
  const tabBase = "flex flex-1 cursor-pointer items-center justify-center gap-1.5 border-b-2 text-[13px]";
  const tabOn = "border-accent font-semibold text-ink";
  const tabOff = "border-transparent font-medium text-ink-muted hover:text-ink";
  return (
    <aside aria-label="Inspector" className="flex w-[328px] shrink-0 flex-col border-l border-line bg-surface">
      <div className="flex shrink-0 border-b border-line">
        <div role="tablist" aria-label="Inspector sections" className="flex h-10 flex-1">
          <button
            type="button"
            role="tab"
            id="inspector-tab-design"
            aria-selected={tab === "design"}
            aria-controls="inspector-panel-design"
            onClick={() => onTab("design")}
            className={`${tabBase} ${tab === "design" ? tabOn : tabOff}`}
          >
            {designLabel ?? (usage ? "Properties" : "Design")}
          </button>
          {checks ? (
            <button
              type="button"
              role="tab"
              id="inspector-tab-checks"
              aria-selected={tab === "checks"}
              aria-controls="inspector-panel-checks"
              onClick={() => onTab("checks")}
              className={`${tabBase} ${tab === "checks" ? tabOn : tabOff}`}
            >
              Checks
              <span className="rounded-full bg-ground px-1.5 text-[11px] leading-4 font-semibold text-ink">{checks.count}</span>
            </button>
          ) : links ? (
            <button
              type="button"
              role="tab"
              id="inspector-tab-links"
              aria-selected={tab === "links"}
              aria-controls="inspector-panel-links"
              onClick={() => onTab("links")}
              className={`${tabBase} ${tab === "links" ? tabOn : tabOff}`}
            >
              Links
              <span className="rounded-full bg-ground px-1.5 text-[11px] leading-4 font-semibold text-ink">{links.count}</span>
            </button>
          ) : usage ? (
            <button
              type="button"
              role="tab"
              id="inspector-tab-usage"
              aria-selected={tab === "usage"}
              aria-controls="inspector-panel-usage"
              onClick={() => onTab("usage")}
              className={`${tabBase} ${tab === "usage" ? tabOn : tabOff}`}
            >
              Usage
              <span className="rounded-full bg-ground px-1.5 text-[11px] leading-4 font-semibold text-ink">{usage.count}</span>
            </button>
          ) : (
            <button
              type="button"
              role="tab"
              aria-selected="false"
              aria-disabled="true"
              title="Prototype comes with flows"
              className={`${tabBase} cursor-not-allowed border-transparent font-medium text-ink-muted opacity-60`}
            >
              Prototype
            </button>
          )}
          <button
            type="button"
            role="tab"
            id="inspector-tab-suggested"
            aria-selected={tab === "suggested"}
            aria-controls="inspector-panel-suggested"
            onClick={() => onTab("suggested")}
            className={`${tabBase} ${tab === "suggested" ? tabOn : tabOff}`}
          >
            Suggested
            {count > 0 || usage || links || checks ? (
              <span className="rounded-full bg-ground px-1.5 text-[11px] leading-4 font-semibold text-ink">{count}</span>
            ) : null}
          </button>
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
      <div
        role="tabpanel"
        id="inspector-panel-design"
        aria-labelledby="inspector-tab-design"
        hidden={tab !== "design"}
        className="flex min-h-0 flex-1 flex-col"
      >
        {children}
      </div>
      {usage ? (
        <div
          role="tabpanel"
          id="inspector-panel-usage"
          aria-labelledby="inspector-tab-usage"
          hidden={tab !== "usage"}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {usage.content}
        </div>
      ) : null}
      {checks ? (
        <div
          role="tabpanel"
          id="inspector-panel-checks"
          aria-labelledby="inspector-tab-checks"
          hidden={tab !== "checks"}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {checks.content}
        </div>
      ) : null}
      {links ? (
        <div
          role="tabpanel"
          id="inspector-panel-links"
          aria-labelledby="inspector-tab-links"
          hidden={tab !== "links"}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {links.content}
        </div>
      ) : null}
      <div
        role="tabpanel"
        id="inspector-panel-suggested"
        aria-labelledby="inspector-tab-suggested"
        hidden={tab !== "suggested"}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {suggested?.content ?? (
          <p className="p-4 text-[13px] leading-5 text-ink-muted">
            Nothing is suggested right now. Changes an agent proposes will wait here for you to accept or decline.
          </p>
        )}
      </div>
    </aside>
  );
}

import { useMemo, useState } from "react";
import type { Board, Project, Theme } from "@atelier/schema";
import { ComponentLayerIcon, SearchIcon } from "../components/icons.tsx";
import { componentAssets, filterByName, tokenAssets } from "./assets.ts";
import type { ComponentAsset } from "./assets.ts";

/** What the Assets slot receives. `onJump` goes to a component's artboard (open its board, select it, fit it). */
export type AssetsPanelProps = {
  project: Project;
  board: Board;
  theme?: Theme;
  onJump?: (asset: { boardId: string; selection: NonNullable<ComponentAsset["selection"]> }) => void;
};

const groupTitle = "px-4 pt-3 pb-1 text-[12px] font-semibold text-ink-muted";

/** The project's components and the brain's tokens, from the file only. Dragging and inserting come with editing. */
export function AssetsPanel({ project, theme = "light", onJump }: AssetsPanelProps) {
  const [query, setQuery] = useState("");
  const components = useMemo(() => componentAssets(project), [project]);
  const groups = useMemo(() => tokenAssets(project.brain.tokens, theme), [project.brain.tokens, theme]);
  const shownComponents = filterByName(components, query);
  const shownGroups = groups.map((g) => ({ ...g, tokens: filterByName(g.tokens, query) })).filter((g) => g.tokens.length > 0);
  const nothingAtAll = components.length === 0 && groups.length === 0;
  const nothingMatches = !nothingAtAll && shownComponents.length === 0 && shownGroups.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 py-2">
        <label className="atelier-field flex h-8 items-center gap-2 rounded-control border border-line bg-ground px-2 text-[13px] text-ink-muted">
          <SearchIcon className="shrink-0" />
          <input
            aria-label="Filter assets"
            placeholder="Filter assets"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="atelier-bare-input min-w-0 flex-1 border-0 bg-transparent text-ink"
          />
        </label>
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto pb-3">
        {nothingAtAll ? (
          <div className="px-4 py-3 text-[13px] leading-5 text-ink-muted">
            <p className="font-medium text-ink">No assets yet</p>
            <p className="mt-1">
              Components on a Components board and the colours, spacing and type in the project brain are listed here.
            </p>
          </div>
        ) : null}
        {nothingMatches ? <p className="px-4 py-3 text-[13px] text-ink-muted">Nothing here has that name.</p> : null}
        {shownComponents.length > 0 ? (
          <section aria-label="Components">
            <h3 className={groupTitle}>Components · {shownComponents.length}</h3>
            <ul>
              {shownComponents.map((asset) => {
                const jump = asset.boardId !== null && asset.selection !== null ? { boardId: asset.boardId, selection: asset.selection } : null;
                return (
                  <li key={asset.key}>
                    <button
                      type="button"
                      aria-disabled={jump === null ? "true" : undefined}
                      title={
                        jump === null
                          ? "This component is only in the project brain: no artboard on a Components board shows it"
                          : "Jump to this component. Dragging it onto a board comes with editing."
                      }
                      onClick={() => {
                        if (jump !== null) onJump?.(jump);
                      }}
                      className={`flex h-8 w-full items-center gap-2 px-4 text-left text-[13px] ${
                        jump === null ? "cursor-default text-ink-muted" : "cursor-pointer hover:bg-ground"
                      }`}
                    >
                      <ComponentLayerIcon className={jump === null ? "shrink-0 text-ink-muted" : "shrink-0 text-accent"} />
                      <span className="min-w-0 truncate">{asset.name}</span>
                      {jump === null ? <span className="ml-auto shrink-0 text-[12px] text-ink-muted">code only</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {shownGroups.map((group) => (
          <section key={group.id} aria-label={`${group.title} tokens`}>
            <h3 className={groupTitle}>
              {group.title} · {group.tokens.length}
            </h3>
            <ul>
              {group.tokens.map((token) => (
                <li key={token.key} className="flex h-8 items-center gap-2 px-4 text-[13px]" title={`${token.name}: ${token.value}`}>
                  {token.swatch ? (
                    <i aria-hidden="true" data-testid="swatch" className="size-4 shrink-0 rounded border border-line" style={{ backgroundColor: token.swatch }} />
                  ) : null}
                  <span className="min-w-0 truncate">{token.name}</span>
                  <span className="ml-auto shrink-0 text-[12px] text-ink-muted">{token.value}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

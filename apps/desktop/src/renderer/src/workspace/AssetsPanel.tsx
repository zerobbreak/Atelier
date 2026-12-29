import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { Board, ComponentInfo, Project, Theme } from "@atelier/schema";
import { ComponentLayerIcon, PlusIcon, SearchIcon } from "../components/icons.tsx";
import type { DropSpec, PointerSpot } from "../canvas/intents.ts";
import { CLICK_SLOP_PX } from "../canvas/view.ts";
import { componentAssets, filterByName, tokenAssets } from "./assets.ts";
import { groupComponents, shortName } from "./componentView.ts";
import type { ComponentAsset } from "./assets.ts";

/** What the Assets slot receives. `onJump` goes to a component's artboard (open its board, select it, fit it). */
export type AssetsPanelProps = {
  project: Project;
  board: Board;
  theme?: Theme;
  onJump?: (asset: { boardId: string; selection: NonNullable<ComponentAsset["selection"]> }) => void;
  /** The Insert button: adds the component to the board. */
  onInsert?: (component: string) => void;
  /** Why Insert can't be used right now (nothing is selected to put it in), or null when it can. */
  insertReason?: string | null;
  /** A component is being dragged: where the pointer is (null when the drag ended or was cancelled). */
  onDragOver?: (spot: PointerSpot | null, spec: DropSpec) => void;
  /** The drag was let go at this spot. */
  onDrop?: (spot: PointerSpot, spec: DropSpec) => void;
  /** The project's components (see componentsOf). Given, a Components board lists them in groups, with a count line at the foot. */
  components?: readonly ComponentInfo[];
};

const groupTitle = "px-4 pt-3 pb-1 text-[12px] font-semibold text-ink-muted";

type Dragging = { name: string; x: number; y: number };

/** The key of the group for names that exist only in code: no file name can be it. */
const CODE_ONLY = "\u0000code";

/** The project's components and the brain's tokens, from the file only. A component can be inserted or dragged onto a board. */
export function AssetsPanel({ project, board, theme = "light", onJump, onInsert, insertReason = null, onDragOver, onDrop, components: indexed }: AssetsPanelProps) {
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const suppressClick = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);
  const handlers = useRef({ onDragOver, onDrop });
  handlers.current = { onDragOver, onDrop };
  useEffect(() => () => cleanup.current?.(), []);

  /** A press on a component: past the slop it becomes a drag, shown with a ghost and previewed on the canvas under it. */
  const press = (event: ReactPointerEvent<HTMLElement>, name: string) => {
    if (onDrop === undefined || event.button !== 0 || (event.target instanceof Element && event.target.closest("[data-insert]") !== null)) return;
    cleanup.current?.();
    const spec: DropSpec = { what: "component", component: name };
    const start = { x: event.clientX, y: event.clientY };
    let started = false;
    const spot = (e: PointerEvent): PointerSpot => ({ x: e.clientX, y: e.clientY, target: e.target });
    const move = (e: PointerEvent) => {
      if (!started) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) <= CLICK_SLOP_PX) return;
        started = true;
      }
      setDragging({ name, x: e.clientX, y: e.clientY });
      handlers.current.onDragOver?.(spot(e), spec);
    };
    const finish = (e: PointerEvent | null) => {
      cleanup.current?.();
      cleanup.current = null;
      setDragging(null);
      if (!started) return;
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      handlers.current.onDragOver?.(null, spec);
      if (e !== null) handlers.current.onDrop?.(spot(e), spec);
    };
    const up = (e: PointerEvent) => finish(e);
    const cancel = () => finish(null);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      finish(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    cleanup.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
    };
  };
  const components = useMemo(() => componentAssets(project), [project]);
  const groups = useMemo(() => tokenAssets(project.brain.tokens, theme), [project.brain.tokens, theme]);
  const shownComponents = filterByName(components, query);
  const shownGroups = groups.map((g) => ({ ...g, tokens: filterByName(g.tokens, query) })).filter((g) => g.tokens.length > 0);
  // On a Components board the components are listed under their groups; the foot counts what is listed, not what is shown after a filter.
  const grouped = useMemo(() => {
    if (board.kind !== "components" || indexed === undefined) return null;
    const groups = groupComponents(indexed).map((g) => ({
      key: g.group,
      label: g.label,
      items: g.components.map((c) => ({
        key: `${c.boardId}:${c.artboardIndex}`,
        name: c.name,
        title: shortName(c),
        boardId: c.boardId as string | null,
        selection: { id: String(c.artboard.id), artboardId: String(c.artboard.id), artboardIndex: c.artboardIndex } as ComponentAsset["selection"],
      })),
    }));
    const codeOnly = components.filter((a) => a.boardId === null);
    if (codeOnly.length > 0) groups.push({ key: CODE_ONLY, label: "Code only", items: codeOnly.map((a) => ({ key: a.key, name: a.name, title: a.name, boardId: null, selection: null })) });
    return groups;
  }, [board.kind, indexed, components]);
  const groupedCount = grouped === null ? 0 : grouped.reduce((n, g) => n + g.items.length, 0);
  // The foot counts what is on the boards, like the board's tab: names that exist only in code are listed but not counted.
  const drawnGroups = (grouped ?? []).filter((g) => g.key !== CODE_ONLY);
  const drawnCount = drawnGroups.reduce((n, g) => n + g.items.length, 0);
  const shownGrouped = grouped === null ? null : grouped.map((g) => ({ ...g, items: filterByName(g.items, query) })).filter((g) => g.items.length > 0);
  const nothingAtAll = (grouped === null ? components.length === 0 : groupedCount === 0) && groups.length === 0;
  const nothingMatches = !nothingAtAll && (shownGrouped === null ? shownComponents.length === 0 : shownGrouped.length === 0) && shownGroups.length === 0;

  const componentRow = (item: { key: string; name: string; title: string; boardId: string | null; selection: ComponentAsset["selection"] }) => {
    const jump = item.boardId !== null && item.selection !== null ? { boardId: item.boardId, selection: item.selection } : null;
    return (
      <li key={item.key} className="flex items-center" onPointerDown={(event) => press(event, item.name)}>
        <button
          type="button"
          aria-disabled={jump === null ? "true" : undefined}
          title={
            jump === null
              ? "This component is only in the project brain: no artboard on a Components board shows it. Drag it onto a frame, or use Insert."
              : "Jump to this component. Drag it onto a frame to add it."
          }
          onClick={() => {
            if (suppressClick.current) return;
            if (jump !== null) onJump?.(jump);
          }}
          className={`flex h-8 min-w-0 flex-1 items-center gap-2 pl-4 text-left text-[13px] ${jump === null ? "cursor-default text-ink-muted" : "cursor-pointer hover:bg-ground"}`}
        >
          <ComponentLayerIcon className={jump === null ? "shrink-0 text-ink-muted" : "shrink-0 text-accent"} />
          <span className="min-w-0 truncate">{item.title}</span>
          {jump === null ? <span className="ml-auto shrink-0 text-[12px] text-ink-muted">code only</span> : null}
        </button>
        <button
          type="button"
          data-insert=""
          aria-label={`Insert ${item.name}`}
          aria-disabled={insertReason !== null || onInsert === undefined ? "true" : undefined}
          title={insertReason ?? `Insert ${item.name} into the selected frame`}
          onClick={() => {
            if (insertReason === null) onInsert?.(item.name);
          }}
          className={`mr-2 flex size-8 shrink-0 items-center justify-center rounded-control text-ink-muted ${
            insertReason !== null || onInsert === undefined ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-ground hover:text-ink"
          }`}
        >
          <PlusIcon />
        </button>
      </li>
    );
  };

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
      <div className="atelier-assets relative min-h-0 flex-1 overflow-y-auto pb-3">
        {nothingAtAll ? (
          <div className="px-4 py-3 text-[13px] leading-5 text-ink-muted">
            <p className="font-medium text-ink">No assets yet</p>
            <p className="mt-1">
              Components on a Components board and the colours, spacing and type in the project brain are listed here.
            </p>
          </div>
        ) : null}
        {nothingMatches ? <p className="px-4 py-3 text-[13px] text-ink-muted">Nothing here has that name.</p> : null}
        {shownGrouped !== null ? (
          shownGrouped.map((g) => (
            <section key={g.key} aria-label={`${g.label} components`}>
              <h3 className={groupTitle}>
                {g.label} · {g.items.length}
              </h3>
              <ul>{g.items.map(componentRow)}</ul>
            </section>
          ))
        ) : shownComponents.length > 0 ? (
          <section aria-label="Components">
            <h3 className={groupTitle}>Components · {shownComponents.length}</h3>
            <ul>
              {shownComponents.map((asset) => componentRow({ key: asset.key, name: asset.name, title: asset.name, boardId: asset.boardId, selection: asset.selection }))}
            </ul>
          </section>
        ) : null}
        {dragging !== null ? (
          <div
            aria-hidden="true"
            style={{ left: dragging.x + 12, top: dragging.y + 8 }}
            className="pointer-events-none fixed z-50 max-w-[220px] truncate rounded-control border border-line bg-surface px-2 py-1 text-[12px] font-medium text-ink shadow-md"
          >
            {dragging.name}
          </div>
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
      {drawnCount > 0 ? (
        <p data-testid="assets-count" className="shrink-0 border-t border-line px-4 py-2 text-[12px] text-ink-muted">
          {drawnCount} {drawnCount === 1 ? "component" : "components"} · {drawnGroups.length} {drawnGroups.length === 1 ? "group" : "groups"}
        </p>
      ) : null}
    </div>
  );
}

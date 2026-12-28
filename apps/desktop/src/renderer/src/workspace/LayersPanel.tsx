import { useMemo } from "react";
import type { Board, Node } from "@atelier/schema";
import { walkNodes } from "@atelier/schema";
import { ArtboardIcon, ComponentLayerIcon, TextLayerIcon, BoardIcon } from "../components/icons.tsx";
import { labelFor, selectionFor } from "../canvas/selection.ts";
import type { Located, Selection } from "../canvas/selection.ts";

/**
 * What the Layers slot receives. Task B3 replaces the body of `LayersPanel` and keeps these props.
 * `artboards` and `located` are for the focused pane's board; `onSelect(null)` clears the selection.
 */
export type LayersPanelProps = {
  board: Board;
  artboards: Node[];
  located: Located | null;
  onSelect: (selection: Selection | null) => void;
};

/** More rows than this are not drawn: a plain list isn't built for thousands of layers. */
const MAX_ROWS = 400;

type Row = { node: Node; artboardIndex: number; depth: number; key: string };

/** The layers of every artboard as a plain list, one button per layer, indented by depth. */
export function LayersPanel({ board, artboards, located, onSelect }: LayersPanelProps) {
  const { rows, total } = useMemo(() => {
    const rows: Row[] = [];
    let total = 0;
    artboards.forEach((artboard, artboardIndex) => {
      for (const { node, path } of walkNodes(artboard)) {
        total++;
        if (rows.length < MAX_ROWS) rows.push({ node, artboardIndex, depth: path.length, key: `${artboardIndex}:${path.join(".")}` });
      }
    });
    return { rows, total };
  }, [artboards]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ul aria-label={`Layers of ${board.name.trim() === "" ? "this board" : board.name}`} className="min-h-0 flex-1 overflow-y-auto py-1">
        {rows.map(({ node, artboardIndex, depth, key }) => {
          const selected = located !== null && located.node === node;
          const type = typeof node.type === "string" ? node.type : "";
          const Icon = depth === 0 ? ArtboardIcon : type === "text" ? TextLayerIcon : type === "component" ? ComponentLayerIcon : BoardIcon;
          return (
            <li key={key}>
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                onClick={() => onSelect(selectionFor(artboards, artboardIndex, node))}
                style={{ paddingLeft: 12 + Math.min(depth, 8) * 16 }}
                className={`flex h-8 w-full cursor-pointer items-center gap-1.5 pr-3 text-left text-[13px] ${
                  selected ? "bg-accent-soft font-semibold shadow-[inset_2px_0_0_var(--color-accent)]" : "hover:bg-ground"
                }`}
              >
                <Icon className="shrink-0 text-ink-muted" />
                <span className="truncate">{labelFor(node)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {total > rows.length ? <p className="px-4 py-1 text-[12px] text-ink-muted">and {total - rows.length} more layers</p> : null}
      <div className="border-t border-line px-4 py-3 text-[12px] leading-4 text-ink-muted">
        {total} {total === 1 ? "layer" : "layers"}
        {located ? " · 1 selected" : ""}
      </div>
    </div>
  );
}

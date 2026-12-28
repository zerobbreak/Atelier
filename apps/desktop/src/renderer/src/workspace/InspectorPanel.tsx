import type { Board, Node } from "@atelier/schema";
import { Inspector } from "../canvas/Inspector.tsx";
import type { MeasuredSize } from "../canvas/Outline.tsx";
import type { RenderContext } from "../canvas/render/index.ts";
import type { Located, Selection } from "../canvas/selection.ts";

/**
 * What the Inspector slot receives. Task B3 replaces the body of `InspectorPanel` and keeps these props.
 * `onSelect` is for a choice made inside the panel (it takes focus back to the panel's heading afterwards);
 * `onClear` clears the selection. `focusToken` goes up by one each time such a choice was made.
 */
export type InspectorPanelProps = {
  board: Board;
  artboards: Node[];
  located: Located | null;
  ctx: RenderContext;
  /** Size of the selected element as drawn, in design pixels; null when nothing is selected or not measured yet. */
  measured: MeasuredSize | null;
  onSelect: (selection: Selection) => void;
  onClear: () => void;
  focusToken: number;
};

/** Today's read-only inspector, unchanged, until B3 builds the real one. */
export function InspectorPanel(props: InspectorPanelProps) {
  return <Inspector {...props} />;
}

import { memo, useCallback, useContext, useLayoutEffect, useMemo } from "react";
import { useViewportStore } from "@xyflow/react";
import type { Node as FlowNode, NodeProps } from "@xyflow/react";
import type { Node } from "@atelier/schema";
import { renderArtboard } from "./render/index.ts";
import type { RenderContext } from "./render/index.ts";
import { CanvasBusContext } from "./bus.ts";
import { labelFor } from "./selection.ts";

export type ArtboardData = { node: Node; ctx: RenderContext };
export type ArtboardFlowNode = FlowNode<ArtboardData, "artboard">;

/** Attribute on the artboard's name; a click on it selects the artboard. The value is the React Flow id. */
export const LABEL_ATTR = "data-artboard-label";
/** Attribute on the element that holds the rendered artboard. The value is the React Flow id. */
export const BODY_ATTR = "data-artboard-key";

/**
 * The name above an artboard, kept the same size on screen at every zoom: the box is scaled by 1/zoom and made
 * zoom times as wide, so it still lines up with the artboard's edge. It is its own component so that a zoom
 * re-renders this label and nothing else.
 */
function ArtboardLabel({ id, name }: { id: string; name: string }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return (
    <div
      aria-hidden="true"
      {...{ [LABEL_ATTR]: id }}
      className="absolute bottom-full left-0 cursor-default truncate pb-1.5 text-[13px] leading-4 font-medium text-ink-muted"
      style={{ width: `${z * 100}%`, transform: `scale(${1 / z})`, transformOrigin: "left bottom" }}
    >
      {name}
    </div>
  );
}

/**
 * One artboard on the canvas. The rendered output is the only child of its wrapper (renderArtboard may change
 * the root's key), and it is computed only when the node or the tokens/theme change, not when the view moves.
 */
function ArtboardNodeView({ id, data }: NodeProps<ArtboardFlowNode>) {
  const bus = useContext(CanvasBusContext);
  const { node, ctx } = data;
  const element = useMemo(() => renderArtboard(node, ctx), [node, ctx]);
  const body = useCallback((el: HTMLDivElement | null) => bus?.setBody(id, el), [bus, id]);
  // After the DOM has been written: whatever is outlined may have moved or changed size.
  useLayoutEffect(() => {
    bus?.notify();
  }, [bus, element]);
  return (
    <>
      <ArtboardLabel id={id} name={labelFor(node)} />
      <div ref={body} {...{ [BODY_ATTR]: id }}>
        {element}
      </div>
    </>
  );
}

export const ArtboardNode = memo(ArtboardNodeView);

/** Module-level, so React Flow never sees a new `nodeTypes` object. */
export const nodeTypes = { artboard: ArtboardNode };

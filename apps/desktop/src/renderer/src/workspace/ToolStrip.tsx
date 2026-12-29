import type { ComponentType } from "react";
import {
  CommentToolIcon,
  FrameToolIcon,
  HandToolIcon,
  ImageToolIcon,
  MoveToolIcon,
  PenToolIcon,
  ShapeToolIcon,
  SparkleIcon,
  TextToolIcon,
} from "../components/icons.tsx";
import { withKeys } from "./keymap.ts";
import type { KeyId } from "./keymap.ts";
import type { ToolId } from "./state.ts";

type Tool = {
  key: KeyId;
  Icon: ComponentType<{ size?: number }>;
  /** Present for a tool that works today. */
  live?: ToolId;
  /** Why the tool can't be used, for one that doesn't work yet. */
  reason?: string;
};

const TOOLS: Tool[] = [
  { key: "tool-move", Icon: MoveToolIcon, live: "move" },
  { key: "tool-frame", Icon: FrameToolIcon, live: "frame" },
  { key: "tool-shape", Icon: ShapeToolIcon, live: "shape" },
  { key: "tool-text", Icon: TextToolIcon, live: "text" },
  { key: "tool-pen", Icon: PenToolIcon, reason: "Atelier has no pen shapes, so there is nothing to draw with it" },
  { key: "tool-image", Icon: ImageToolIcon, reason: "Atelier has no images yet" },
  { key: "tool-comment", Icon: CommentToolIcon, reason: "Atelier has no comments yet" },
  { key: "tool-hand", Icon: HandToolIcon, live: "hand" },
];

const button = "flex size-10 shrink-0 items-center justify-center rounded-control";

/**
 * The vertical tool strip, 48px wide. Move, Frame, Shape, Text and Hand work. The others are disabled and say why. It scrolls when
 * the window is too short for all of it.
 */
export function ToolStrip({
  tool,
  onTool,
  onAsk,
  askReason,
  disabled,
}: {
  tool: ToolId;
  onTool: (tool: ToolId) => void;
  /** The sparkle: asks an agent about the selection (the prompt bar takes focus). */
  onAsk?: () => void;
  /** Why asking can't be done right now; the sparkle is then off. */
  askReason?: string;
  /** Tools that can't be used on this board, with why (the flow view has no Shape or Text). */
  disabled?: Partial<Record<ToolId, string>>;
}) {
  const askOn = onAsk !== undefined && askReason === undefined;
  return (
    <div
      role="toolbar"
      aria-label="Tools"
      aria-orientation="vertical"
      className="atelier-hide-scrollbar flex w-12 shrink-0 flex-col gap-1 overflow-x-hidden overflow-y-auto border-r border-line bg-surface px-1 py-2"
    >
      {TOOLS.map(({ key, Icon, live, reason }) => {
        const name = withKeys(key);
        const off = live !== undefined ? disabled?.[live] : undefined;
        if (live !== undefined && off === undefined) {
          const pressed = tool === live;
          return (
            <button
              key={key}
              type="button"
              aria-label={name}
              aria-pressed={pressed}
              title={name}
              onClick={() => onTool(live)}
              className={`${button} cursor-pointer ${pressed ? "bg-ground text-ink" : "text-ink-muted hover:bg-ground hover:text-ink"}`}
            >
              <Icon />
            </button>
          );
        }
        return (
          <button
            key={key}
            type="button"
            aria-label={name}
            aria-disabled="true"
            title={`${name}: ${off ?? reason ?? ""}`}
            onClick={(event) => event.preventDefault()}
            className={`${button} cursor-not-allowed text-ink-muted opacity-60`}
          >
            <Icon />
          </button>
        );
      })}
      <div role="separator" className="mx-1.5 my-1 h-px shrink-0 bg-line" />
      <button
        type="button"
        aria-label={withKeys("ask-agent")}
        aria-disabled={askOn ? undefined : "true"}
        title={askOn ? withKeys("ask-agent") : `${withKeys("ask-agent")}: ${askReason ?? "Asking an agent isn't available here"}`}
        onClick={() => {
          if (askOn) onAsk();
        }}
        className={`${button} bg-accent-soft text-accent ${askOn ? "cursor-pointer hover:brightness-95" : "cursor-not-allowed opacity-60"}`}
      >
        <SparkleIcon />
      </button>
    </div>
  );
}

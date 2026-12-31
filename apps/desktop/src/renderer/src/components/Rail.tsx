import type { ComponentType } from "react";
import {
  BoardsIcon,
  BrainIcon,
  CodeIcon,
  GraphIcon,
  HomeIcon,
  RunIcon,
  SkillsIcon,
} from "./icons.tsx";
import { Logo } from "./Logo.tsx";

export type RailItem = "home" | "graph" | "boards";

const ITEMS: { label: string; Icon: ComponentType<{ size?: number }>; id?: RailItem }[] = [
  { label: "Project home", Icon: HomeIcon, id: "home" },
  { label: "Board graph", Icon: GraphIcon, id: "graph" },
  { label: "Boards and chat", Icon: BoardsIcon, id: "boards" },
  { label: "Skills", Icon: SkillsIcon },
  { label: "Project brain", Icon: BrainIcon },
  { label: "Team run", Icon: RunIcon },
  { label: "Design to code", Icon: CodeIcon },
];

/**
 * The rail. `current` is the screen being shown; an item with a handler goes there. Everything else is aria-disabled (still
 * focusable, so the tooltip is reachable) and says why in its title: `inactiveTitle` for what isn't built yet, `reasons`
 * for an item that is built but can't be used right now (the graph's "Boards and chat" in a project with no boards).
 *
 * The `workspace` variant is the rail of the screens next to a header of 48px: a 48px logo row.
 */
export function Rail({
  current,
  inactiveTitle,
  variant = "default",
  onHome,
  onGraph,
  onBoards,
  reasons = {},
}: {
  current: RailItem | null;
  inactiveTitle: string;
  variant?: "default" | "workspace";
  onHome?: () => void;
  onGraph?: () => void;
  onBoards?: () => void;
  reasons?: Partial<Record<RailItem, string>>;
}) {
  const workspace = variant === "workspace";
  const goes: Record<RailItem, (() => void) | undefined> = { home: onHome, graph: onGraph, boards: onBoards };
  return (
    <nav aria-label="Primary" className="flex w-14 shrink-0 flex-col items-center border-r border-line bg-surface">
      <div className={`flex items-center justify-center ${workspace ? "h-12" : "h-16"}`}>
        <Logo />
      </div>
      <div className="flex flex-col gap-2 pt-3">
        {ITEMS.map(({ label, Icon, id }) => {
          const isCurrent = id !== undefined && id === current;
          const go = id === undefined ? undefined : goes[id];
          const reason = id === undefined ? undefined : reasons[id];
          // The current item can't be pressed again; an item with a reason is off; one with no handler isn't built here.
          const live = !isCurrent && go !== undefined && reason === undefined;
          const inactive = !isCurrent && !live;
          return (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-current={isCurrent ? "page" : undefined}
              aria-disabled={inactive ? "true" : undefined}
              title={inactive ? (reason ?? inactiveTitle) : label}
              onClick={(event) => {
                event.preventDefault();
                if (live) go();
              }}
              className={`flex h-10 w-10 items-center justify-center rounded-control ${
                isCurrent
                  ? "bg-ground text-ink"
                  : live
                    ? "cursor-pointer text-ink-muted hover:bg-ground hover:text-ink"
                    : "cursor-not-allowed text-ink-muted opacity-60"
              }`}
            >
              <Icon />
            </button>
          );
        })}
      </div>
    </nav>
  );
}

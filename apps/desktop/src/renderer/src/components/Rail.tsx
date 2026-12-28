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

const ITEMS: { label: string; Icon: ComponentType<{ size?: number }>; home?: boolean }[] = [
  { label: "Project home", Icon: HomeIcon, home: true },
  { label: "Board graph", Icon: GraphIcon },
  { label: "Boards and chat", Icon: BoardsIcon },
  { label: "Skills", Icon: SkillsIcon },
  { label: "Project brain", Icon: BrainIcon },
  { label: "Team run", Icon: RunIcon },
  { label: "Design to code", Icon: CodeIcon },
];

/**
 * Only Home can ever be the current item. Everything else is aria-disabled (still focusable, so
 * the tooltip is reachable) with `inactiveTitle` explaining why.
 */
export function Rail({ homeCurrent, inactiveTitle }: { homeCurrent: boolean; inactiveTitle: string }) {
  return (
    <nav
      aria-label="Primary"
      className="flex w-14 shrink-0 flex-col items-center border-r border-line bg-surface"
    >
      <div className="flex h-16 items-center justify-center">
        <Logo />
      </div>
      <div className="flex flex-col gap-2 pt-3">
        {ITEMS.map(({ label, Icon, home }) => {
          const current = Boolean(home) && homeCurrent;
          const inactive = !current;
          return (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-current={current ? "page" : undefined}
              aria-disabled={inactive ? "true" : undefined}
              title={inactive ? inactiveTitle : label}
              onClick={(event) => event.preventDefault()}
              className={`flex h-10 w-10 items-center justify-center rounded-control ${
                current
                  ? "bg-ground text-ink"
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

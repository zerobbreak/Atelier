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
 * On Project home and the picker only Home can be the current item: everything else is aria-disabled (still
 * focusable, so the tooltip is reachable) with `inactiveTitle` explaining why.
 *
 * The `workspace` variant is the board workspace's rail: a 48px logo row, "Boards and chat" is the current
 * item, Home goes back to Project home through `onHome`, and the rest stay disabled.
 */
export function Rail({
  homeCurrent,
  inactiveTitle,
  variant = "default",
  onHome,
}: {
  homeCurrent: boolean;
  inactiveTitle: string;
  variant?: "default" | "workspace";
  onHome?: () => void;
}) {
  const workspace = variant === "workspace";
  return (
    <nav
      aria-label="Primary"
      className={`flex w-14 shrink-0 flex-col items-center bg-surface ${workspace ? "" : "border-r border-line"}`}
    >
      <div className={`flex items-center justify-center ${workspace ? "h-12" : "h-16"}`}>
        <Logo />
      </div>
      <div className="flex flex-col gap-2 pt-3">
        {ITEMS.map(({ label, Icon, home }) => {
          const goesHome = workspace && Boolean(home) && onHome !== undefined;
          const current = workspace ? label === "Boards and chat" : Boolean(home) && homeCurrent;
          const inactive = !current && !goesHome;
          return (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-current={current ? "page" : undefined}
              aria-disabled={inactive ? "true" : undefined}
              title={inactive ? inactiveTitle : label}
              onClick={(event) => {
                event.preventDefault();
                if (goesHome) onHome();
              }}
              className={`flex h-10 w-10 items-center justify-center rounded-control ${
                current
                  ? "bg-ground text-ink"
                  : goesHome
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

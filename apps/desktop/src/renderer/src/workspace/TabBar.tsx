import { useEffect, useRef } from "react";
import type { BoardKind } from "@atelier/schema";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { CloseIcon, PlusIcon } from "../components/icons.tsx";
import { ActionMenu } from "./ActionMenu.tsx";
import type { MenuItem } from "./ActionMenu.tsx";
import { useWheelToScroll } from "./useWheelToScroll.ts";

/** A board as the tab bar and the All boards menu show it. */
export type BoardTab = { id: string; name: string; kind: string; count: number };

const ADD_KINDS: { kind: BoardKind; label: string }[] = [
  { kind: "screens", label: "New screens board" },
  { kind: "components", label: "New components board" },
  { kind: "research", label: "New research board" },
  { kind: "flow", label: "New flow board" },
  { kind: "handoff", label: "New handoff board" },
];

/**
 * One tab per open board with its count. The tabs scroll sideways when there are too many; the current one is
 * scrolled into view. A tab closes from its × (shown on hover and focus) or with a middle click, never the last.
 * What is to the right of the tabs (All boards, Single | Split) comes in as children and stays put.
 */
export function TabBar({
  tabs,
  activeId,
  onSelect,
  onClose,
  onNewBoard,
  children,
}: {
  tabs: BoardTab[];
  activeId: string;
  onSelect: (boardId: string) => void;
  onClose: (boardId: string) => void;
  /** The "+" menu: a new board of this kind. */
  onNewBoard: (kind: BoardKind) => void;
  children?: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  useWheelToScroll(list);
  const canClose = tabs.length > 1;

  const tabButtons = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
  // The current tab is always in view, however many are open.
  useEffect(() => {
    const active = tabButtons().find((el) => el.getAttribute("aria-selected") === "true");
    if (active && typeof active.scrollIntoView === "function") active.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, tabs.length]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const all = tabButtons();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at === -1) return;
    let next = -1;
    if (event.key === "ArrowRight") next = (at + 1) % all.length;
    else if (event.key === "ArrowLeft") next = (at - 1 + all.length) % all.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = all.length - 1;
    else if (event.key === "Delete" && canClose) {
      const id = tabs[at]?.id;
      if (id !== undefined) {
        event.preventDefault();
        onClose(id);
      }
      return;
    }
    if (next === -1) return;
    event.preventDefault();
    all[next]?.focus();
  };

  return (
    <nav aria-label="Boards in this project" className="flex h-10 shrink-0 items-end border-b border-line bg-surface pr-2 pl-2">
      <div
        ref={list}
        role="tablist"
        aria-label="Open boards"
        onKeyDown={onKeyDown}
        className="atelier-hide-scrollbar flex h-10 min-w-0 items-end overflow-x-auto overflow-y-hidden"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div key={tab.id} role="presentation" className="group relative flex h-10 shrink-0">
              <button
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                title={tab.name}
                onClick={() => onSelect(tab.id)}
                onAuxClick={(event) => {
                  if (event.button === 1 && canClose) {
                    event.preventDefault();
                    onClose(tab.id);
                  }
                }}
                className={`flex h-10 max-w-[200px] cursor-pointer items-center gap-1.5 border-b-2 px-3 text-[13px] whitespace-nowrap ${
                  active ? "border-accent font-semibold text-ink" : "border-transparent font-medium text-ink-muted hover:text-ink"
                }`}
              >
                <span className="truncate">{tab.name}</span>
                <span
                  className={`text-[12px] font-normal text-ink-muted ${canClose ? "group-focus-within:invisible group-hover:invisible" : ""}`}
                >
                  {tab.count}
                </span>
              </button>
              {canClose ? (
                <button
                  type="button"
                  aria-label={`Close ${tab.name} tab`}
                  onClick={() => onClose(tab.id)}
                  className="absolute top-1/2 right-1.5 hidden size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-ink-muted group-focus-within:flex group-hover:flex hover:bg-ground hover:text-ink"
                >
                  <CloseIcon size={12} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="mb-1 ml-1 shrink-0">
        <ActionMenu
          label="New board"
          items={ADD_KINDS.map(({ kind, label }): MenuItem => ({ id: kind, label, onSelect: () => onNewBoard(kind) }))}
          buttonClassName="flex size-8 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
        >
          <PlusIcon size={16} />
        </ActionMenu>
      </div>
      <div className="min-w-2 flex-1" />
      <div className="mb-1 flex shrink-0 items-center gap-2">{children}</div>
    </nav>
  );
}

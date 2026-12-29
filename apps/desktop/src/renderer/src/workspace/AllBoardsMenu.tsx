import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArtboardIcon, BoardIcon, ChevronDownSmallIcon, SearchIcon } from "../components/icons.tsx";
import { usePopupDismiss } from "./ActionMenu.tsx";
import { KEY_MAP } from "./keymap.ts";
import type { BoardTab } from "./TabBar.tsx";

const kbd = "font-sans text-ink-muted";
const miniButton =
  "flex h-8 cursor-pointer items-center gap-1.5 rounded-control border border-line bg-surface px-2.5 text-[12px] font-medium whitespace-nowrap text-ink hover:bg-ground";

/**
 * "All boards · N": every board of the project, the ones in the tab bar first. Type to find one, arrows move,
 * Enter opens it in the focused pane and Alt+Enter opens it beside (in the other pane). Escape closes.
 */
export function AllBoardsMenu({
  boards,
  openIds,
  onOpen,
  canSplit,
  onNewBoard,
}: {
  boards: BoardTab[];
  /** Board ids that have a tab. */
  openIds: string[];
  onOpen: (boardId: string, beside: boolean) => void;
  /** False when a second pane makes no sense (one board in the whole project). */
  canSplit: boolean;
  /** "New board" at the foot of the menu. */
  onNewBoard: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) button.current?.focus({ preventScroll: true });
  }, []);
  usePopupDismiss(open, () => close(false), popup, button);

  // The same board never appears twice; the lists are in the project's order within each group.
  const { inTabs, others, flat } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = boards.filter((b) => q === "" || b.name.toLowerCase().includes(q));
    const inTabs = matches.filter((b) => openIds.includes(b.id));
    const others = matches.filter((b) => !openIds.includes(b.id));
    return { inTabs, others, flat: [...inTabs, ...others] };
  }, [boards, openIds, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      input.current?.focus({ preventScroll: true });
    }
  }, [open]);
  useEffect(() => {
    setActive((i) => Math.min(i, Math.max(flat.length - 1, 0)));
  }, [flat.length]);

  const optionId = (index: number) => `${listId}-o${index}`;
  const pick = (index: number, beside: boolean) => {
    const board = flat[index];
    if (!board) return;
    if (beside && !canSplit) return;
    close();
    onOpen(board.id, beside);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActive((i) => (flat.length === 0 ? 0 : (i + 1) % flat.length));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActive((i) => (flat.length === 0 ? 0 : (i - 1 + flat.length) % flat.length));
        break;
      case "Enter":
        event.preventDefault();
        pick(active, event.altKey);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case "Tab":
        close(false);
        break;
    }
  };

  const row = (board: BoardTab, index: number, isOpen: boolean) => {
    const highlighted = index === active;
    return (
      <div
        key={board.id}
        id={optionId(index)}
        role="option"
        aria-selected={highlighted}
        onMouseEnter={() => setActive(index)}
        onClick={() => pick(index, false)}
        className={`flex h-10 cursor-pointer items-center gap-2 px-3 text-[13px] ${highlighted ? "bg-ground" : ""}`}
      >
        {/* The hash marks boards that are in the tab bar, the square the others. */}
        {isOpen ? <ArtboardIcon className="shrink-0 text-ink-muted" /> : <BoardIcon className="shrink-0 text-ink-muted" />}
        <span className={`min-w-0 truncate ${isOpen ? "font-semibold" : "font-medium"}`} title={board.name}>
          {board.name}
        </span>
        {isOpen && !highlighted ? <span className="ml-1 shrink-0 text-[12px] text-ink-muted">Open</span> : null}
        <div className="flex-1" />
        {highlighted ? (
          <>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.stopPropagation();
                pick(index, false);
              }}
              className={miniButton}
              title={`${KEY_MAP["all-boards-open"].label} (${KEY_MAP["all-boards-open"].keys})`}
            >
              Open <kbd className={kbd}>Enter</kbd>
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-disabled={canSplit ? undefined : "true"}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.stopPropagation();
                pick(index, true);
              }}
              className={`${miniButton} ${canSplit ? "" : "cursor-not-allowed opacity-60"}`}
              title={canSplit ? `${KEY_MAP["all-boards-beside"].label} (${KEY_MAP["all-boards-beside"].keys})` : "Beside needs a second board"}
            >
              Beside <kbd className={kbd}>Alt Enter</kbd>
            </button>
          </>
        ) : (
          <span className="shrink-0 text-[12px] text-ink-muted">{board.count}</span>
        )}
      </div>
    );
  };

  const groupTitle = "flex h-7 items-end px-3 pb-1 text-[12px] font-semibold text-ink-muted";
  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-control border border-line bg-surface px-2.5 text-[13px] font-medium whitespace-nowrap text-ink hover:bg-ground"
      >
        All boards · {boards.length}
        <ChevronDownSmallIcon className="text-ink-muted" />
      </button>
      {open ? (
        <div
          ref={popup}
          data-popup=""
          onKeyDown={onKeyDown}
          className="absolute top-full right-0 z-30 mt-1 w-[344px] max-w-[calc(100vw-16px)] rounded-card border border-line bg-surface py-2 shadow-menu"
        >
          <div className="px-2 pb-1">
            <label className="atelier-field flex h-8 items-center gap-2 rounded-control border border-ink px-2 text-[13px]">
              <SearchIcon className="shrink-0 text-ink-muted" />
              <input
                ref={input}
                role="combobox"
                aria-label="Find a board"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={flat.length > 0 ? optionId(active) : undefined}
                aria-autocomplete="list"
                placeholder="Find a board"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                className="atelier-bare-input min-w-0 flex-1 border-0 bg-transparent text-[13px]"
              />
            </label>
          </div>
          <div id={listId} role="listbox" aria-label="All boards" className="max-h-[min(60vh,420px)] overflow-y-auto">
            {inTabs.length > 0 ? (
              <div role="group" aria-label="Open">
                <div aria-hidden="true" className={groupTitle}>
                  Open
                </div>
                {inTabs.map((board, i) => row(board, i, true))}
              </div>
            ) : null}
            {others.length > 0 ? (
              <div role="group" aria-label="Not in the tab bar">
                <div aria-hidden="true" className={groupTitle}>
                  Not in the tab bar
                </div>
                {others.map((board, i) => row(board, inTabs.length + i, false))}
              </div>
            ) : null}
            {flat.length === 0 ? <p className="px-3 py-3 text-[13px] text-ink-muted">No board has that name.</p> : null}
          </div>
          <div className="mx-0 my-1.5 h-px bg-line" />
          <div className="flex items-center justify-between gap-2 px-3">
            <p className="min-w-0 truncate text-[12px] text-ink-muted">
              {boards.length} {boards.length === 1 ? "board" : "boards"} · {openIds.length} in the tab bar
            </p>
            <button
              type="button"
              onClick={() => {
                close(false);
                onNewBoard();
              }}
              className={miniButton}
            >
              New board
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

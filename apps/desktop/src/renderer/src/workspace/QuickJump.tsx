import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Project } from "@atelier/schema";
import { artboardsOf, walkNodes } from "@atelier/schema";
import { labelFor, selectionFor } from "../canvas/selection.ts";
import type { Selection } from "../canvas/selection.ts";
import { SearchIcon } from "../components/icons.tsx";
import { boardTitle } from "./Pane.tsx";

export type JumpResult = {
  key: string;
  kind: "board" | "artboard" | "layer";
  /** What was matched, and where it is. */
  name: string;
  where: string;
  boardId: string;
  selection: Selection | null;
};

const MAX_RESULTS = 40;
/** A project this large is searched only this far, so typing never freezes the window. */
const MAX_SCANNED = 20_000;

/** Boards, artboards and layers of the project whose name holds `query` (any case), boards first. */
export function findJumpTargets(project: Project, query: string): JumpResult[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [];
  const boards: JumpResult[] = [];
  const artboardHits: JumpResult[] = [];
  const layers: JumpResult[] = [];
  let scanned = 0;
  for (const board of project.boards) {
    const title = boardTitle(board);
    if (title.toLowerCase().includes(q)) {
      boards.push({ key: `b:${board.id}`, kind: "board", name: title, where: "Board", boardId: board.id, selection: null });
    }
    const artboards = artboardsOf(board);
    artboards.forEach((artboard, artboardIndex) => {
      for (const { node, path } of walkNodes(artboard)) {
        if (++scanned > MAX_SCANNED) return;
        const name = labelFor(node);
        if (!name.toLowerCase().includes(q)) continue;
        const selection = selectionFor(artboards, artboardIndex, node);
        if (selection === null) continue;
        const isArtboard = path.length === 0;
        (isArtboard ? artboardHits : layers).push({
          key: `${isArtboard ? "a" : "l"}:${board.id}:${artboardIndex}:${path.join(".")}`,
          kind: isArtboard ? "artboard" : "layer",
          name,
          where: isArtboard ? `Artboard in ${title}` : `Layer in ${labelFor(artboard)}, ${title}`,
          boardId: board.id,
          selection,
        });
      }
    });
  }
  return [...boards, ...artboardHits, ...layers].slice(0, MAX_RESULTS);
}

/**
 * "Search or jump to": a dialog that finds boards, artboards and layers by name across the project and goes
 * there. Arrow keys choose, Enter goes, Escape closes (the browser's own dialog handling, which also returns
 * focus to the button that opened it).
 */
export function QuickJump({
  project,
  onGo,
  onClose,
}: {
  project: Project;
  onGo: (result: JumpResult) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const results = useMemo(() => findJumpTargets(project, query), [project, query]);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    input.current?.focus();
    return () => {
      if (el?.open) el.close();
    };
  }, []);
  useEffect(() => setActive(0), [query]);

  const finish = (result: JumpResult | null) => {
    if (result) onGo(result);
    onClose();
    if (opener.current instanceof HTMLElement && !result) opener.current.focus({ preventScroll: true });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (results.length === 0 ? 0 : (i + 1) % results.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (results.length === 0 ? 0 : (i - 1 + results.length) % results.length));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const picked = results[active];
      if (picked) finish(picked);
    } else if (event.key === "Tab") {
      event.preventDefault(); // the field is the only stop
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Search or jump to"
      onCancel={(event) => {
        event.preventDefault();
        finish(null);
      }}
      onClick={(event) => {
        if (event.target === dialog.current) finish(null); // the backdrop
      }}
      className="m-0 mx-auto mt-[12vh] w-[560px] max-w-[calc(100vw-32px)] rounded-card border border-line bg-surface p-0 text-ink shadow-menu backdrop:bg-ink/25"
    >
      <label className="atelier-field flex h-12 items-center gap-2 border-b border-line px-4">
        <SearchIcon size={18} className="shrink-0 text-ink-muted" />
        <input
          ref={input}
          role="combobox"
          aria-label="Search boards, artboards and layers"
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={results.length > 0 ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          placeholder="Search boards, artboards and layers"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          className="atelier-bare-input min-w-0 flex-1 border-0 bg-transparent text-[14px]"
        />
      </label>
      <div id={listId} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto py-1">
        {results.map((result, index) => (
          <div
            key={result.key}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            onMouseEnter={() => setActive(index)}
            onClick={() => finish(result)}
            className={`flex min-h-10 cursor-pointer flex-col justify-center px-4 py-1 ${index === active ? "bg-ground" : ""}`}
          >
            <span className="truncate text-[13px] font-medium" title={result.name}>
              {result.name}
            </span>
            <span className="truncate text-[12px] text-ink-muted">{result.where}</span>
          </div>
        ))}
      </div>
      <p aria-live="polite" className="px-4 py-2 text-[12px] text-ink-muted">
        {query.trim() === ""
          ? "Type a name. Enter goes there, Esc closes."
          : results.length === 0
            ? "Nothing has that name."
            : `${results.length} ${results.length === 1 ? "result" : "results"}`}
      </p>
    </dialog>
  );
}

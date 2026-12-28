import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project, Theme } from "@atelier/schema";
import { artboardsOf } from "@atelier/schema";
import type { Account } from "../app/reducer.ts";
import { AccountChip } from "../components/AccountChip.tsx";
import { AppShell } from "../components/AppShell.tsx";
import { FocusHeading } from "../components/FocusHeading.tsx";
import { btnSecondary } from "../components/ui.ts";
import { CanvasSurface } from "./CanvasSurface.tsx";
import { Inspector } from "./Inspector.tsx";
import { IssueBanner } from "./IssueBanner.tsx";
import type { MeasuredSize } from "./Outline.tsx";
import type { RenderContext } from "./render/index.ts";
import { isEmptyRoot, labelFor, locate, selectionFor } from "./selection.ts";
import type { Selection } from "./selection.ts";

const crumbButton =
  "inline-flex h-9 max-w-[360px] cursor-pointer items-center truncate text-ink-muted underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-ink";

/**
 * A board on the canvas: its artboards on a pan and zoom surface, with an inspector. Read-only. The project it
 * shows is whatever the app last read from atelier.json, so it follows the file as it changes. The selection is
 * stored as a node id, so it survives a reload; when the node is gone it clears and says so.
 */
export function CanvasScreen({
  project,
  account,
  boardId,
  issue,
  onSwitch,
  onBack,
}: {
  project: Project;
  account: Account;
  boardId: string;
  issue: string | null;
  onSwitch: () => void;
  onBack: () => void;
}) {
  const board = project.boards.find((b) => b.id === boardId);
  const [theme, setTheme] = useState<Theme>("light");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [lost, setLost] = useState(false);
  const [measured, setMeasured] = useState<MeasuredSize | null>(null);
  const [focusToken, setFocusToken] = useState(0);

  const empty = board === undefined || isEmptyRoot(board.root);
  const artboards = useMemo(() => (board === undefined || empty ? [] : artboardsOf(board)), [board, empty]);
  const tokens = project.brain.tokens;
  const ctx = useMemo<RenderContext>(() => ({ tokens, theme }), [tokens, theme]);
  const located = useMemo(() => locate(artboards, selection), [artboards, selection]);

  const select = useCallback((next: Selection | null, fromInspector = false) => {
    setSelection(next);
    setLost(false);
    if (fromInspector) setFocusToken((n) => n + 1);
  }, []);

  // The node was removed by a change to the file.
  useEffect(() => {
    if (selection !== null && located === null) {
      setSelection(null);
      setLost(true);
    }
  }, [selection, located]);

  // Escape selects the parent; on an artboard it clears.
  const latest = useRef({ located, artboards, select });
  latest.current = { located, artboards, select };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const { located: at, artboards: all, select: choose } = latest.current;
      if (at === null) return;
      event.preventDefault();
      choose(at.parent ? selectionFor(all, at.artboardIndex, at.parent) : null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const announcement = lost
    ? "The selected element is no longer on the board."
    : located
      ? `Selected ${labelFor(located.node)}`
      : "";

  const boardName = board === undefined ? "" : board.name.trim() === "" ? "Untitled board" : board.name;
  const header = (
    <>
      <nav aria-label="Breadcrumb" className="min-w-0">
        <ol className="flex min-w-0 items-center gap-2 text-[14px]">
          <li className="shrink-0">
            <button type="button" onClick={onSwitch} className={crumbButton}>
              Projects
            </button>
          </li>
          <li aria-hidden="true" className="text-line-strong">
            /
          </li>
          <li className="min-w-0">
            <button type="button" onClick={onBack} className={crumbButton} title={project.name}>
              {project.name}
            </button>
          </li>
          <li aria-hidden="true" className="text-line-strong">
            /
          </li>
          <li className="min-w-0" aria-current="page">
            {board === undefined ? (
              <span className="block max-w-[360px] truncate font-semibold">Board not found</span>
            ) : (
              <FocusHeading className="max-w-[360px] truncate text-[14px] font-semibold">{boardName}</FocusHeading>
            )}
          </li>
        </ol>
      </nav>
      <div className="flex-1" />
      <AccountChip account={account} />
    </>
  );

  if (board === undefined) {
    return (
      <AppShell homeCurrent inactiveTitle="Coming soon" header={header} flush>
        {issue !== null ? <IssueBanner message={issue} className="mx-8 mt-2" /> : null}
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="max-w-[46ch]">
            <FocusHeading className="text-[20px] leading-7 font-semibold">This board is no longer in the project</FocusHeading>
            <p className="mt-1 text-[14px] leading-[22px] text-ink-muted">
              atelier.json no longer has it. It may have been removed or renamed outside Atelier.
            </p>
            <button type="button" onClick={onBack} className={`${btnSecondary("lg")} mt-4`}>
              Back to {project.name}
            </button>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell homeCurrent inactiveTitle="Coming soon" header={header} flush>
      {issue !== null ? <IssueBanner message={issue} className="mx-8 mt-2 mb-3" /> : null}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div className="flex min-h-0 flex-1">
        {empty ? (
          <div className="flex flex-1 items-center justify-center bg-canvas p-8">
            <div className="max-w-[40ch] text-center">
              <p className="text-[16px] font-semibold">There's nothing on this board yet</p>
              <p className="mt-1 text-[14px] leading-[22px] text-ink-muted">
                Screens added to this board in atelier.json will appear here.
              </p>
            </div>
          </div>
        ) : (
          <CanvasSurface
            board={board}
            artboards={artboards}
            ctx={ctx}
            onTheme={setTheme}
            located={located}
            onSelect={select}
            onMeasured={setMeasured}
          />
        )}
        <Inspector
          board={board}
          artboards={artboards}
          located={located}
          ctx={ctx}
          measured={located ? measured : null}
          onSelect={(next) => select(next, true)}
          onClear={() => select(null, true)}
          focusToken={focusToken}
        />
      </div>
    </AppShell>
  );
}

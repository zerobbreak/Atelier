import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildComponentIndex } from "@atelier/schema";
import type { BoardLink, Project } from "@atelier/schema";
import type { Account, OpenTarget } from "../app/reducer.ts";
import { IssueBanner } from "../canvas/IssueBanner.tsx";
import { FocusHeading } from "../components/FocusHeading.tsx";
import { MinusIcon, PlusSmallIcon } from "../components/icons.tsx";
import { Rail } from "../components/Rail.tsx";
import { boardWithSuggestions, headerCounts, okState, pendingSuggestions, requestsLabel, suggestionsLabel } from "../workspace/agentView.ts";
import { WorkspaceHeader } from "../workspace/Header.tsx";
import { HistoryWindow } from "../workspace/HistoryWindow.tsx";
import { loadSaved } from "../workspace/persist.ts";
import { QuickJump } from "../workspace/QuickJump.tsx";
import type { JumpResult } from "../workspace/QuickJump.tsx";
import { selectionForId, useEditing } from "../workspace/useEditing.ts";
import type { EditSession } from "../workspace/useEditing.ts";
import { useAgent } from "../workspace/useAgent.ts";
import { useMinuteClock } from "../workspace/useClock.ts";
import { FilterBar } from "./FilterBar.tsx";
import { GraphCanvas } from "./GraphCanvas.tsx";
import type { GraphController } from "./GraphCanvas.tsx";
import { GraphPanel, Swatch } from "./GraphPanel.tsx";
import type { AgentHere } from "./GraphPanel.tsx";
import { graphKeyFor, keysAreBusy } from "./keys.ts";
import { LinkDialog } from "./LinkDialog.tsx";
import { ListView } from "./ListView.tsx";
import { boardFacts, buildGraph, componentsUsed, linkSentence } from "./model.ts";
import type { Card, GraphLink, KindFilter, LinkKind } from "./model.ts";

const zoomButton = "flex h-8 w-8 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-[12px] font-medium text-ink hover:bg-ground";

/**
 * The Board graph screen: the project's boards as cards, the links between them as arrows, a panel for the board that is
 * picked, and the same things as a list. Edits (a link added, removed, undo, redo) go through the project's shared edit
 * queue, the same one the workspace uses, so what is saved is never reordered when the person goes back and forth.
 */
export function BoardGraph({
  project,
  account,
  path,
  lastBoardId,
  issue,
  session,
  onSwitch,
  onHome,
  onOpenBoard,
}: {
  project: Project;
  account: Account;
  path: string;
  /** The board the workspace had in front when the person came here, if any. */
  lastBoardId: string | null;
  issue: string | null;
  session: EditSession;
  onSwitch: () => void;
  onHome: () => void;
  onOpenBoard: (boardId: string, target?: OpenTarget) => void;
}) {
  const graph = useMemo(() => buildGraph(project), [project]);
  const components = useMemo(() => buildComponentIndex(project), [project]);
  const agent = useAgent({ path, project, report: session.report });
  const editing = useEditing({ path, project, session, onAgentState: agent.applyState, onAgentRefused: agent.refresh });
  const now = useMinuteClock();

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // The chosen link is held by what it is, not by its place in the file: removing an earlier link must not move the choice.
  const [linkKey, setLinkKey] = useState<string | null>(null);
  // Something to tell the person that is about this screen only (not a failed save): it must not follow them to another one.
  const [hint, setHint] = useState<string | null>(null);
  const [filter, setFilter] = useState<KindFilter>("all");
  const [listView, setListView] = useState(false);
  const [linking, setLinking] = useState<{ from: number; to: number | null } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reverting, setReverting] = useState<ReadonlySet<string>>(() => new Set());
  const [announcement, setAnnouncement] = useState("");
  const controller = useRef<GraphController | null>(null);
  const listRegion = useRef<HTMLDivElement>(null);

  const card: Card | null = selectedKey === null ? null : (graph.cards.find((c) => c.key === selectedKey) ?? null);
  const link: GraphLink | null = linkKey === null ? null : (graph.links.find((l) => l.key === linkKey) ?? null);
  const linkId = link === null ? null : link.index;
  const facts = card === null ? "" : boardFacts(project, card, components);
  const used = useMemo(() => (card === null ? [] : componentsUsed(project, card, components)), [project, card, components]);
  const agentsHere = useMemo<AgentHere[]>(() => {
    const ok = okState(agent.state);
    if (ok === null || card === null) return [];
    return ok.requests
      .filter((r) => r.boardId === card.id && r.status === "working")
      .map((r) => ({ id: r.id, by: r.by !== undefined && r.by.trim() !== "" ? r.by : "An agent", text: r.text }));
  }, [agent.state, card]);
  const counts = useMemo(() => headerCounts(agent.state, project), [agent.state, project]);

  const say = (text: string) => setAnnouncement(text);

  const selectCard = useCallback(
    (index: number | null) => {
      setLinkKey(null);
      setHint(null);
      setSelectedKey(index === null ? null : (graph.cards[index]?.key ?? null));
      if (index !== null) controller.current?.reveal(index);
    },
    [graph],
  );
  const selectLink = useCallback((index: number | null) => setLinkKey(index === null ? null : (graph.links.find((l) => l.index === index)?.key ?? null)), [graph]);

  const open = useCallback(
    (c: Card, target?: OpenTarget) => {
      onOpenBoard(c.id, target);
    },
    [onOpenBoard],
  );

  // Where "Boards and chat" goes: the board the workspace had, else the one it remembers for this project, else the first.
  const boardsTarget = (): string | null => {
    const has = (id: string | null | undefined): id is string => typeof id === "string" && project.boards.some((b) => b.id === id);
    if (has(lastBoardId)) return lastBoardId;
    const remembered = loadSaved(project.id)?.panes[0];
    if (has(remembered)) return remembered;
    return project.boards[0]?.id ?? null;
  };
  const noBoards = project.boards.length === 0;

  const startLink = useCallback(
    (from: Card | null, to: number | null = null) => {
      if (from === null) return setHint("Pick a board first, then press L to link it to another.");
      if (graph.cards.every((c) => c.index === from.index || c.twin || c.id === from.id)) return setHint("There is no other board to link to.");
      setHint(null);
      setLinking({ from: from.index, to });
    },
    [graph],
  );

  const addLink = async (made: BoardLink): Promise<boolean> => {
    const name = (id: string) => graph.cards.find((c) => c.id === id)?.title ?? id;
    const saved = await editing.addLink(made);
    if (saved) {
      say(`Linked: ${name(made.from)} ${made.kind} ${name(made.to)}`);
      // A link of a kind the filter hides would seem not to have happened.
      if (filter !== "all" && filter !== made.kind) setFilter("all");
    }
    return saved;
  };

  const removeLink = async (l: GraphLink) => {
    // Sent exactly as the file has it, so a link with a target part is matched too.
    const raw = project.links[l.index];
    if (raw === undefined) return;
    const sentence = linkSentence(graph, l);
    const removed = await editing.removeLink(raw);
    if (!removed) return;
    say(`Removed link: ${sentence}`);
    setLinkKey((current) => (current === l.key ? null : current));
    // The button that was pressed is gone: put focus somewhere the person can carry on from.
    requestAnimationFrame(() => {
      if (listView) listRegion.current?.focus({ preventScroll: true });
      else if (card !== null) controller.current?.focusCard(card.index);
      else controller.current?.focus();
    });
  };

  const undo = async () => {
    if (await editing.undo()) say("Undone");
  };
  const redo = async () => {
    if (await editing.redo()) say("Redone");
  };

  const toggleList = () => setListView((on) => !on);

  // Keys. They stay out of the way while something else has the keyboard (a field, a menu, any open dialog).
  const live = useRef({ card, editing, listView, linkKey });
  live.current = { card, editing, listView, linkKey };
  const actions = useRef({ startLink, undo, redo });
  actions.current = { startLink, undo, redo };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || keysAreBusy(event.target, document)) return;
      const key = graphKeyFor(event);
      if (key === null) return;
      const { editing: e, card: current, listView: list } = live.current;
      const picture = list ? null : controller.current;
      switch (key) {
        case "link":
          event.preventDefault();
          actions.current.startLink(current);
          return;
        case "list":
          event.preventDefault();
          setListView((on) => !on);
          return;
        case "undo":
          event.preventDefault();
          if (e.history.undo !== null || e.busy) void actions.current.undo();
          return;
        case "redo":
          event.preventDefault();
          if (e.history.redo !== null || e.busy) void actions.current.redo();
          return;
        case "search":
          event.preventDefault();
          setSearchOpen(true);
          return;
        case "fit":
          if (picture) {
            event.preventDefault();
            picture.fit();
          }
          return;
        case "zoom-in":
          if (picture) {
            event.preventDefault();
            picture.zoomIn();
          }
          return;
        case "zoom-out":
          if (picture) {
            event.preventDefault();
            picture.zoomOut();
          }
          return;
        case "zoom-100":
          if (picture) {
            event.preventDefault();
            picture.oneToOne();
          }
          return;
        case "escape":
          setHint(null);
          if (live.current.linkKey !== null) setLinkKey(null);
          else setSelectedKey(null);
          return;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const goTo = (result: JumpResult) => {
    setSearchOpen(false);
    if (result.kind === "board") {
      const target = graph.cards.find((c) => c.id === result.boardId);
      if (target !== undefined) {
        selectCard(target.index);
        // Closing the search gives focus back to what had it, which would pick that card again: put it on this one.
        setTimeout(() => controller.current?.focusCard(target.index), 0);
      }
      return;
    }
    onOpenBoard(result.boardId, { selection: result.selection });
  };

  const revertEdit = async (id: string) => {
    setReverting((set) => new Set(set).add(id));
    editing.dismissError();
    try {
      return await editing.revert(id);
    } finally {
      setReverting((set) => {
        const next = new Set(set);
        next.delete(id);
        return next;
      });
    }
  };

  const showRequests = () => {
    const id = boardsTarget();
    if (id !== null) onOpenBoard(id, { selection: null, show: "requests" });
  };
  const showSuggestions = () => {
    const id = boardWithSuggestions(project, pendingSuggestions(agent.state, project), lastBoardId ?? project.boards[0]?.id ?? "");
    if (id !== null) onOpenBoard(id, { selection: null, show: "suggestions" });
  };

  const historyReason =
    agent.state === null ? "The history is still loading" : agent.state.status === "broken" ? "The notes file can't be used, so there is no history to show." : undefined;

  const linkFrom = linking === null ? null : (graph.cards[linking.from] ?? null);

  return (
    <div className="flex h-full overflow-hidden">
      <Rail
        variant="workspace"
        current="graph"
        inactiveTitle="Coming soon"
        onHome={onHome}
        onBoards={() => {
          const id = boardsTarget();
          if (id !== null) onOpenBoard(id);
        }}
        reasons={noBoards ? { boards: "There are no boards to open yet." } : {}}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <WorkspaceHeader
          projectName={project.name}
          context="Board graph"
          account={account}
          onHome={onHome}
          onProjects={onSwitch}
          onSearch={() => setSearchOpen(true)}
          {...(noBoards ? { searchReason: "There are no boards to search yet" } : {})}
          requestsLabel={requestsLabel(counts)}
          suggestionsLabel={suggestionsLabel(counts)}
          onRequests={showRequests}
          onSuggestions={showSuggestions}
          onHistory={() => setHistoryOpen(true)}
          {...(historyReason !== undefined ? { historyReason } : {})}
        />
        <FocusHeading className="sr-only">Board graph</FocusHeading>
        <p role="status" className="sr-only">
          {announcement}
        </p>
        {issue !== null ? <IssueBanner message={issue} className="mx-4 my-2" /> : null}
        {hint !== null ? (
          <div role="status" className="flex shrink-0 items-center gap-3 border-b border-line bg-ground px-4 py-2 text-[13px] text-ink">
            <span className="min-w-0 flex-1">{hint}</span>
            <button
              type="button"
              onClick={() => setHint(null)}
              className="h-7 shrink-0 cursor-pointer rounded-control border border-line bg-surface px-2.5 text-[12px] font-medium hover:bg-ground"
            >
              Dismiss
            </button>
          </div>
        ) : null}
        {editing.error !== null ? (
          <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-[#E9C4BF] bg-[#FBEDEB] px-4 py-2 text-[13px] text-ink">
            <span className="min-w-0 flex-1">{editing.error}</span>
            <button
              type="button"
              onClick={editing.dismissError}
              className="h-7 shrink-0 cursor-pointer rounded-control border border-line bg-surface px-2.5 text-[12px] font-medium hover:bg-ground"
            >
              Dismiss
            </button>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1">
          <div ref={listRegion} tabIndex={-1} className="relative min-w-0 flex-1 overflow-hidden bg-ground outline-none">
            {listView ? (
              <ListView
                graph={graph}
                filter={filter}
                selectedKey={selectedKey}
                linkId={linkId}
                busy={editing.busy}
                onSelectCard={selectCard}
                onOpen={(c) => open(c)}
                onLinkFrom={(c) => startLink(c)}
                onSelectLink={selectLink}
                onRemove={(l) => void removeLink(l)}
              />
            ) : (
              <>
                <GraphCanvas
                  graph={graph}
                  filter={filter}
                  selectedKey={selectedKey}
                  selectedLink={linkId}
                  onSelectCard={selectCard}
                  onOpenCard={(index) => {
                    const c = graph.cards[index];
                    if (c !== undefined) open(c);
                  }}
                  onSelectLink={selectLink}
                  onLinkDrawn={(from, to) => startLink(graph.cards[from] ?? null, to)}
                  onController={(c) => {
                    controller.current = c;
                  }}
                />
                <div role="group" aria-label="Zoom" className="absolute bottom-1.5 left-4 z-10 flex w-8 flex-col overflow-hidden rounded-control border border-line bg-surface">
                  <button type="button" aria-label="Zoom in" title="Zoom in (Ctrl+=)" onClick={() => controller.current?.zoomIn()} className={zoomButton}>
                    <PlusSmallIcon size={16} />
                  </button>
                  <button type="button" aria-label="Zoom out" title="Zoom out (Ctrl+-)" onClick={() => controller.current?.zoomOut()} className={`${zoomButton} border-t border-line`}>
                    <MinusIcon size={16} />
                  </button>
                  <button type="button" aria-label="Fit all" title="Fit every board (Shift+1)" onClick={() => controller.current?.fit()} className={`${zoomButton} border-t border-line`}>
                    Fit
                  </button>
                  <button type="button" aria-label="Reset to 100 percent" title="Actual size (Ctrl+0)" onClick={() => controller.current?.oneToOne()} className={`${zoomButton} border-t border-line`}>
                    1:1
                  </button>
                </div>
                <div
                  role="group"
                  aria-label="What the lines mean"
                  className="absolute bottom-6 left-16 z-10 flex h-10 w-[470px] max-w-[calc(100%-288px)] items-center gap-5 overflow-hidden rounded-control border border-line bg-surface px-4 text-[12px] text-ink"
                >
                  {(
                    [
                      ["references", "References"],
                      ["uses", "Uses"],
                      ["exports", "Exports"],
                    ] as [LinkKind, string][]
                  ).map(([kind, label]) => (
                    <span key={kind} className="flex shrink-0 items-center gap-2 whitespace-nowrap">
                      <Swatch kind={kind} />
                      <span className="font-medium">{label}</span>
                    </span>
                  ))}
                </div>
              </>
            )}
            <FilterBar
              filter={filter}
              onFilter={setFilter}
              listView={listView}
              onList={toggleList}
              history={editing.history}
              busy={editing.busy}
              onUndo={() => void undo()}
              onRedo={() => void redo()}
            />
          </div>
          <GraphPanel
            graph={graph}
            card={card}
            facts={facts}
            linkId={link === null ? null : link.index}
            used={used}
            agents={agentsHere}
            busy={editing.busy}
            onOpen={(c) => open(c)}
            onLinkFrom={(c) => startLink(c)}
            onSelectLink={selectLink}
            onRemove={(l) => void removeLink(l)}
          />
        </div>
      </div>
      {searchOpen ? <QuickJump project={project} onGo={goTo} onClose={() => setSearchOpen(false)} /> : null}
      {historyOpen ? (
        <HistoryWindow
          state={agent.state}
          project={project}
          now={now}
          reverting={reverting}
          problem={editing.error}
          onDismissProblem={editing.dismissError}
          onRevert={revertEdit}
          onGoTo={(entry, nodeId) => {
            setHistoryOpen(false);
            const board = project.boards.find((b) => b.id === entry.boardId);
            if (board === undefined) return editing.report("That board isn't in the project any more.");
            const selection = nodeId === null ? null : selectionForId(board, nodeId);
            if (nodeId !== null && selection === null) editing.report("That part isn't on the board any more.");
            onOpenBoard(entry.boardId, { selection });
          }}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}
      {linking !== null && linkFrom !== null ? (
        <LinkDialog
          graph={graph}
          project={project}
          from={linking.from}
          initialTo={linking.to}
          problem={editing.error}
          onAdd={addLink}
          onClose={() => setLinking(null)}
        />
      ) : null}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Board, BoardKind, ComponentInfo, ComponentInstance, Project, Theme } from "@atelier/schema";
import type { BoardFlowReport } from "@atelier/schema";
import { artboardOfRow, artboardsOf, buildComponentIndex, buildPrompt, checkFlows, findNode, flowCountsLine, handoffImages, handoffRows, handoffSummary, instancesByComponent, packageFor, walkNodes } from "@atelier/schema";
import type { HandoffRow } from "@atelier/schema";
import type { AgentActivityInfo, AgentSuggestionInfo, EditResult } from "../../../shared/ipc.ts";
import type { Account, OpenTarget } from "../app/reducer.ts";
import { FocusHeading } from "../components/FocusHeading.tsx";
import { Rail } from "../components/Rail.tsx";
import { btnSecondary } from "../components/ui.ts";
import type { CanvasController, CanvasViewport } from "../canvas/CanvasSurface.tsx";
import type { AgentCanvas } from "../canvas/AgentLayer.tsx";
import type { HandoffCanvas } from "../canvas/handoffCanvas.ts";
import { IssueBanner } from "../canvas/IssueBanner.tsx";
import type { DropSpec, InsertKind, Intent, PointerSpot } from "../canvas/intents.ts";
import type { Measured } from "../canvas/inspect.ts";
import { isSheetArtboard } from "../canvas/render/index.ts";
import type { RenderContext } from "../canvas/render/index.ts";
import { domIdOf, isEmptyRoot, labelFor, locate, selectionFor } from "../canvas/selection.ts";
import { PROMPT_BAR_RESERVE_PX } from "../canvas/view.ts";
import type { Selection } from "../canvas/selection.ts";
import { AllBoardsMenu } from "./AllBoardsMenu.tsx";
import { countOf } from "./boardCount.ts";
import { AssetsPanel } from "./AssetsPanel.tsx";
import { CanvasToolbar, Segmented } from "./CanvasToolbar.tsx";
import { WorkspaceHeader } from "./Header.tsx";
import { UsagePanel } from "./ComponentInspector.tsx";
import { plain } from "../canvas/plain.ts";
import { LinksPanel, QuotesSwitch, ResearchBlock, clusterSubtitle, noteSubtitle } from "./ResearchInspector.tsx";
import { addClusterOps, addNoteOps, newTail } from "./researchOps.ts";
import { boardStats, clusterFor, clustersOf, linksOf, noteFor, statsLine } from "./researchView.ts";
import type { BoardLinkRow, Note } from "./researchView.ts";
import { componentPicks, scopeName } from "./componentView.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { FlowChecksPanel, FlowInspector } from "./FlowInspector.tsx";
import type { RunFlow } from "./FlowInspector.tsx";
import { addArrowOps, addStepOps, removeArrowOps } from "./flowOps.ts";
import type { FlowPlan } from "./flowOps.ts";
import { arrowEnds, findArrow, flowViewOn, stepHolding, stepOf } from "./flowView.ts";
import type { FlowPane } from "./Pane.tsx";
import { LayersPanel } from "./LayersPanel.tsx";
import { boardTitle, Pane } from "./Pane.tsx";
import type { PaneModel } from "./Pane.tsx";
import { CollapsedStrip, InspectorFrame, LeftPanel } from "./Panels.tsx";
import type { InspectorTab } from "./Panels.tsx";
import { QuickJump } from "./QuickJump.tsx";
import type { JumpResult } from "./QuickJump.tsx";
import { Separator } from "./Separator.tsx";
import { TabBar } from "./TabBar.tsx";
import type { BoardTab } from "./TabBar.tsx";
import { ToolStrip } from "./ToolStrip.tsx";
import { own, visibleBoardIds } from "./state.ts";
import type { PaneIndex, ToolId } from "./state.ts";
import { useWorkspace } from "./useWorkspace.ts";
import { useWorkspaceKeys } from "./useWorkspaceKeys.ts";
import { KEY_MAP } from "./keymap.ts";
import { artboardPlace, findInBoard, nameOps, positionOps, textOps } from "./fieldOps.ts";
import { freshNodeId, insertProblem, pinUnplaced, planIntent } from "./gestureOps.ts";
import { NewBoardDialog } from "./NewBoardDialog.tsx";
import { deleteOps, duplicateOps, parentOf } from "./nodeOps.ts";
import { EditRefused, selectionForId, useEditing } from "./useEditing.ts";
import type { EditSession } from "./useEditing.ts";
import { useFollowRun } from "./useFollowRun.ts";
import type { CommitOutcome } from "./inputs.tsx";
import { anyPickedUp, boardWithSuggestions, groupByPart, headerCounts, isOpen, layerMarks, onBoard, onPart, pendingSuggestions, requestsLabel, starterChips, suggestionsLabel } from "./agentView.ts";
import { BrokenAgentNotice, PromptBar } from "./PromptBar.tsx";
import type { PromptScope } from "./PromptBar.tsx";
import { RequestsPanel } from "./RequestsPanel.tsx";
import { buildThread } from "./requestsModel.ts";
import { useRequestsPanel } from "./useRequestsPanel.ts";
import type { ModelId } from "../../../shared/models.ts";
import { SuggestedTab, SuggestionItem } from "./SuggestedTab.tsx";
import type { PartInfo } from "./SuggestedTab.tsx";
import { SuggestionCard } from "./SuggestionCard.tsx";
import { useAgent } from "./useAgent.ts";
import { useMinuteClock } from "./useClock.ts";
import { activityOf, agentPartKeys, appliedMarks, editsOnPart, emptySeen, loadSeen, saveSeen, seenKey } from "./activityView.ts";
import type { SeenAt } from "./activityView.ts";
import { AppliedNotice } from "./AppliedNotice.tsx";
import { HistoryWindow } from "./HistoryWindow.tsx";
import { HandoffDialog } from "./HandoffDialog.tsx";
import { HandoffInspector } from "./HandoffInspector.tsx";
import { HandoffStatusGroup } from "./HandoffStatusGroup.tsx";
import { PromptDialog } from "./PromptDialog.tsx";
import { COPIED, copyText, editsOnScreen, idsInScreen } from "./handoffView.ts";
import { RecentEdits } from "./RecentEdits.tsx";
import { useAppliedNotices } from "./useAppliedNotices.ts";

const kindLabel = (kind: string) => (kind === "" ? "" : kind.charAt(0).toUpperCase() + kind.slice(1));

function modelFor(board: Board | undefined, selection: Selection | null, asFlow: boolean): (PaneModel & { layerCount: number }) | null {
  if (board === undefined) return null;
  const empty = isEmptyRoot(board.root);
  const artboards = empty ? [] : artboardsOf(board);
  let layerCount = 0;
  for (const artboard of artboards) for (const _ of walkNodes(artboard)) layerCount++;
  let located = locate(artboards, selection);
  // On the flow view a step is one box: a part inside it (found by search, or chosen by an agent) is the step. Everything
  // that acts on the selection (the inspector, Delete, a request to an agent, the outline) then acts on the step.
  if (asFlow && located !== null && located.ancestors.length >= 2) {
    located = { ...located, node: located.ancestors[1]!, ancestors: [located.artboard], parent: located.artboard };
  }
  return { board, artboards, empty, located, layerCount };
}

/**
 * The board workspace: header, tabs, tools, layers, one or two canvases, and the inspector. The boards open in it,
 * the layout and what is collapsed are remembered per project on this computer (never in atelier.json). It is not
 * keyed by board, so switching tabs keeps the panels, the open tabs and each board's own view.
 */
export function Workspace({
  project,
  account,
  boardId,
  path,
  onEdited,
  issue,
  onSwitch,
  onBack,
  onFocusBoard,
  onGraph,
  session,
  target,
}: {
  project: Project;
  account: Account;
  /** The focused board, as the app knows it. */
  boardId: string;
  /** The project's folder, as main knows it: edits, undo and redo are sent for it. */
  path: string;
  /**
   * A save, undo or redo finished: the app puts the new project on screen. It says false when something newer was
   * already applied (the result is then older than what is shown).
   */
  onEdited: (path: string, result: EditResult) => boolean;
  issue: string | null;
  /** Back to the project list. */
  onSwitch: () => void;
  /** Back to Project home. */
  onBack: () => void;
  /** The focused board changed here; the app keeps it as the screen's current board. */
  onFocusBoard: (boardId: string) => void;
  /** The rail's "Board graph". */
  onGraph?: () => void;
  /** The app's edit queue for this project, shared with the board graph (so a save that is running isn't lost when the screen changes). */
  session?: EditSession;
  /** Where to land when this opens from the graph or from search: a part to select, or the list of suggestions or requests. Taken once. */
  target?: OpenTarget;
}) {
  const { state, dispatch, focusedId, viewportStore } = useWorkspace(project, boardId);
  const [theme, setTheme] = useState<Theme>("light");
  const [lost, setLost] = useState(false);
  // Set when the board being looked at disappeared from the file and another open board took its place.
  const [movedTo, setMovedTo] = useState<string | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("design");
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [zooms, setZooms] = useState<[number, number]>([100, 100]);
  const [measured, setMeasured] = useState<[Measured | null, Measured | null]>([null, null]);
  const controllers = useRef<[CanvasController | null, CanvasController | null]>([null, null]);
  const panesBox = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<{ boardId: string; artboardIndex: number | null; n: number } | null>(null);
  const [newBoard, setNewBoard] = useState<BoardKind | null>(null);
  // Enter and F2 ask the inspector to focus its text or name field; the panel clears the request when it has.
  const [focusRequest, setFocusRequest] = useState<{ kind: "name" | "content"; n: number } | null>(null);
  const requestCount = useRef(0);
  // "Show quotes only" on a Research board: a view switch for reading. It is kept here, in memory, per board. Nothing
  // is saved, and it is off again the next time the app starts.
  // Flows boards drawn as steps and arrows because the person asked (a board with arrows saved is drawn so anyway). Not saved.
  const [flowOn, setFlowOn] = useState<ReadonlySet<string>>(() => new Set());
  // The arrow that is selected: by board and id, so it follows the file (an arrow that is gone selects nothing).
  const [arrowSel, setArrowSel] = useState<{ boardId: string; id: string; index: number | null } | null>(null);
  // The Handoff board: the row of its status table that is chosen (by the handoff board and the row's key), the last word the
  // copy button said, the prompt window, and a request to bring a row into view. A view only: none of it is saved.
  const [handoffSel, setHandoffSel] = useState<{ boardId: string; key: string } | null>(null);
  const [handoffNote, setHandoffNote] = useState<{ key: string; text: string } | null>(null);
  const [promptDialog, setPromptDialog] = useState<{ refused: boolean } | null>(null);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [handoffReveal, setHandoffReveal] = useState<{ key: string; n: number } | null>(null);
  const revealCount = useRef(0);
  const [quotesOnly, setQuotesOnly] = useState<ReadonlySet<string>>(() => new Set());
  const setQuotes = useCallback((id: string, on: boolean) => {
    setQuotesOnly((before) => {
      if (before.has(id) === on) return before;
      const next = new Set(before);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  // The app follows the focused board; a board the app sets from outside becomes the focused one here.
  const appBoardId = useRef(boardId);
  appBoardId.current = boardId;
  useEffect(() => {
    if (focusedId !== appBoardId.current && project.boards.some((b) => b.id === focusedId)) onFocusBoard(focusedId);
    // Only a change of the focused board is reported, so the other values are read, not depended on.
  }, [focusedId]);
  const lastFocused = useRef(focusedId);
  useEffect(() => {
    const before = lastFocused.current;
    lastFocused.current = focusedId;
    if (before === focusedId) return;
    const stillThere = project.boards.some((b) => b.id === before);
    const now = project.boards.find((b) => b.id === focusedId);
    setMovedTo(!stillThere && now ? boardTitle(now) : null);
  }, [focusedId]);
  const lastProp = useRef(boardId);
  useEffect(() => {
    if (lastProp.current === boardId) return;
    lastProp.current = boardId;
    if (boardId !== focusedId && project.boards.some((b) => b.id === boardId)) dispatch({ type: "open-board", boardId });
  }, [boardId]);

  const boardsById = useMemo(() => {
    const map = new Map<string, Board>();
    for (const board of project.boards) if (!map.has(board.id)) map.set(board.id, board);
    return map;
  }, [project.boards]);

  const visible = visibleBoardIds(state);
  const split = state.layout === "split" && visible.length === 2 && boardsById.has(visible[1]!);
  const focusIndex: PaneIndex = split ? state.focus : 0;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const board0 = boardsById.get(visible[0]!);
  const board1 = split ? boardsById.get(visible[1]!) : undefined;
  const selection0 = board0 ? (own(state.selections, board0.id) ?? null) : null;
  const selection1 = board1 ? (own(state.selections, board1.id) ?? null) : null;
  const view0 = board0 !== undefined && flowViewOn(board0, flowOn);
  const view1 = board1 !== undefined && flowViewOn(board1, flowOn);
  const model0 = useMemo(() => modelFor(board0, selection0, view0), [board0, selection0, view0]);
  const model1 = useMemo(() => modelFor(board1, selection1, view1), [board1, selection1, view1]);
  const models = [model0, model1] as const;
  const focusedModel = models[focusIndex] ?? model0;

  // ---- the flow view: a Flows board drawn as steps and arrows. One report per pane; every number on screen reads it. ----
  const report0 = useMemo(() => (board0 && flowViewOn(board0, flowOn) ? checkFlows(project, board0) : null), [project, board0, flowOn]);
  const report1 = useMemo(() => (board1 && flowViewOn(board1, flowOn) ? checkFlows(project, board1) : null), [project, board1, flowOn]);
  const reports = [report0, report1] as const;
  // Once a board has been shown as steps and arrows it stays so: the file forgets its `flow` when the last arrow or screen goes.
  useEffect(() => {
    const now = [board0, board1].filter((b): b is Board => b !== undefined && b.kind === "flow" && flowViewOn(b, flowOn) && !flowOn.has(b.id));
    if (now.length > 0) setFlowOn((before) => new Set([...before, ...now.map((b) => b.id)]));
  }, [board0, board1, flowOn]);
  // An arrow that is not on the board any more selects nothing.
  useEffect(() => {
    if (arrowSel === null) return;
    const report = board0?.id === arrowSel.boardId ? report0 : board1?.id === arrowSel.boardId ? report1 : null;
    if (report !== null && findArrow(report, arrowSel.id, arrowSel.index) === null) setArrowSel(null);
  }, [arrowSel, board0, board1, report0, report1]);
  // What each pane's canvas is given. The actions are read from a ref, so these keep their identity while only the prompt bar
  // or the zoom changes, and thousands of steps are not drawn again for it.
  const flowActs = useRef<{
    selectArrow: (boardId: string, flowIndex: number, arrow: { id: string; index: number }) => void;
    connect: (boardId: string, from: string, to: string) => Promise<CommitOutcome>;
    add: (boardId: string, at: number | null) => void;
  } | null>(null);
  const focusReport = reports[focusIndex] ?? report0;
  // The selected arrow, when it is on the focused board and still there.
  const liveArrow = focusReport !== null && arrowSel !== null && focusedModel?.board.id === arrowSel.boardId && findArrow(focusReport, arrowSel.id, arrowSel.index) !== null;
  const flowTools: Partial<Record<ToolId, string>> | undefined =
    focusReport === null
      ? undefined
      : {
          shape: "The flow view only has steps and arrows. Draw shapes on a screen.",
          text: "The flow view only has steps and arrows. A step's words are its name: rename it in the inspector.",
        };
  // A tool that is off on this board is not the tool in use (Shape chosen on a screen, then a flow board opened).
  const activeTool: ToolId = flowTools?.[state.tool] !== undefined ? "move" : state.tool;

  const tokens = project.brain.tokens;
  // The components are looked up once per project change, not once per drawn node.
  const components = useMemo(() => buildComponentIndex(project), [project]);
  const ctx = useMemo<RenderContext>(() => ({ tokens, theme, components }), [tokens, theme, components]);
  // Where each component is used, worked out once per project change: "Used by" and the Usage tab read the same lists.
  const usage = useMemo(() => instancesByComponent(project, components), [project, components]);
  const usageOf = useCallback((component: ComponentInfo): readonly ComponentInstance[] => usage.get(component) ?? [], [usage]);

  // ---- the Handoff board: a panel worked out from the project's screens ----
  const anyHandoff = board0?.kind === "handoff" || board1?.kind === "handoff";
  const handoffAll = useMemo(() => (anyHandoff ? handoffRows(project) : []), [project, anyHandoff]);
  const handoffTotals = useMemo(() => handoffSummary(handoffAll), [handoffAll]);
  const handoffByKey = useMemo(() => {
    const map = new Map<string, HandoffRow>();
    for (const row of handoffAll) map.set(row.key, row);
    return map;
  }, [handoffAll]);
  const handoffRow = handoffSel === null ? null : (handoffByKey.get(handoffSel.key) ?? null);
  const handoffPack = useMemo(() => (handoffRow === null ? null : packageFor(project, handoffRow, components)), [project, handoffRow, components]);
  const handoffPrompt = useMemo(
    () => (handoffRow === null || handoffPack === null || !handoffPack.found ? null : buildPrompt(project, handoffRow, components)),
    [project, handoffRow, handoffPack, components],
  );
  // A row that is not there any more (or a board that is not shown) selects nothing, and the prompt window closes with it.
  useEffect(() => {
    if (handoffSel === null) return;
    const shown = (board0?.id === handoffSel.boardId && board0.kind === "handoff") || (board1?.id === handoffSel.boardId && board1.kind === "handoff");
    if (!shown || !handoffByKey.has(handoffSel.key)) setHandoffSel(null);
  }, [handoffSel, handoffByKey, board0, board1]);
  useEffect(() => {
    if (handoffRow === null && promptDialog !== null) setPromptDialog(null);
  }, [handoffRow, promptDialog]);
  useEffect(() => {
    if (handoffNote === null) return;
    const timer = setTimeout(() => setHandoffNote(null), 3000);
    return () => clearTimeout(timer);
  }, [handoffNote]);
  // What the panel's buttons do is read from here when pressed, so the panels keep their identity between renders.
  const rowActs = useRef<{ select: (boardId: string, key: string, fromLayers: boolean) => void; preview: () => void; copy: () => void; open: () => void; handoff: () => void }>({
    select: () => undefined,
    preview: () => undefined,
    copy: () => undefined,
    open: () => undefined,
    handoff: () => undefined,
  });
  const onRowSelect = useCallback((boardId: string, key: string) => rowActs.current.select(boardId, key, false), []);
  const onRowPreview = useCallback(() => rowActs.current.preview(), []);
  const onRowCopy = useCallback(() => rowActs.current.copy(), []);
  const onRowHandoff = useCallback(() => rowActs.current.handoff(), []);
  // How many pictures a package of the chosen screen will hold: the screen and the components it uses (the plan main draws).
  const handoffPictures = useMemo(() => {
    if (handoffRow === null || handoffPack === null || !handoffPack.found) return null;
    const plan = handoffImages(project, [handoffRow], components);
    return { screens: plan.screens.length, components: plan.components.length };
  }, [project, handoffRow, handoffPack, components]);
  const handoffCut = handoffPrompt?.cut ?? false;
  const handoffFull = handoffPrompt?.fullLength ?? 0;
  const handoffHasPrompt = handoffPrompt !== null;
  const handoffNoteText = handoffNote !== null && handoffSel !== null && handoffNote.key === handoffSel.key ? handoffNote.text : null;
  const makeHandoff = (board: Board | undefined): HandoffCanvas | null => {
    if (board === undefined || board.kind !== "handoff") return null;
    const key = handoffSel !== null && handoffSel.boardId === board.id ? handoffSel.key : null;
    return {
      rows: handoffAll,
      summary: handoffTotals,
      selectedKey: key,
      onSelect: (rowKey) => onRowSelect(board.id, rowKey),
      pack: key === null ? null : handoffPack,
      prompt: key === null || !handoffHasPrompt ? null : { cut: handoffCut, fullLength: handoffFull },
      note: key === null ? null : handoffNoteText,
      onPreview: onRowPreview,
      onCopy: onRowCopy,
      onHandoff: onRowHandoff,
      pictures: key === null ? null : handoffPictures,
      reveal: key !== null && handoffReveal !== null && handoffReveal.key === key ? handoffReveal : null,
    };
  };
  const handoffDeps = [handoffAll, handoffTotals, handoffSel, handoffPack, handoffHasPrompt, handoffCut, handoffFull, handoffNoteText, handoffReveal, handoffPictures];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handoff0 = useMemo(() => makeHandoff(board0), [board0?.id, board0?.kind, ...handoffDeps]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handoff1 = useMemo(() => makeHandoff(board1), [board1?.id, board1?.kind, ...handoffDeps]);
  const handoffPanes = [handoff0, handoff1] as const;

  // A selected node that a change to the file removed: clear it and say so.
  useEffect(() => {
    for (const [model, selection] of [
      [model0, selection0],
      [model1, selection1],
    ] as const) {
      if (model && selection !== null && model.located === null) {
        dispatch({ type: "select", boardId: model.board.id, selection: null });
        setLost(true);
      }
    }
  }, [model0, model1, selection0, selection1, dispatch]);

  const select = useCallback(
    (id: string, selection: Selection | null, fromPanel = false) => {
      dispatch({ type: "select", boardId: id, selection });
      // A part and a row of the handoff table are never both selected.
      if (selection !== null) setHandoffSel(null);
      setArrowSel(null);
      setLost(false);
      setMovedTo(null);
      if (fromPanel) setFocusToken((n) => n + 1);
    },
    [dispatch],
  );

  // What the person's Claude Code left in the notes file. It asks again after every applied project change.
  const reportRef = useRef<(message: string) => void>(() => undefined);
  const agent = useAgent({ path, project, report: (message) => reportRef.current(message) });
  const editing = useEditing({
    path,
    project,
    ...(session !== undefined ? { session } : {}),
    onSaved: onEdited,
    onSelect: (id, selection) => select(id, selection),
    onCreated: (id) => dispatch({ type: "open-board", boardId: id }),
    onAgentState: agent.applyState,
    onAgentRefused: agent.refresh,
  });
  const editingRef = useRef(editing);
  editingRef.current = editing;
  reportRef.current = editing.report;
  const now = useMinuteClock();

  // After a jump to an artboard or a layer, the pane fits just that artboard, so what was found is in view. A jump to a
  // board only opens it, and the view remembered for that board stays as it was.
  useEffect(() => {
    if (jump === null || jump.artboardIndex === null) return;
    const artboardIndex = jump.artboardIndex;
    const frame = requestAnimationFrame(() => {
      const index = visibleRef.current.indexOf(jump.boardId);
      controllers.current[index === -1 ? 0 : index]?.fit(artboardIndex);
    });
    return () => cancelAnimationFrame(frame);
  }, [jump]);

  const onViewport = useCallback(
    (id: string, viewport: CanvasViewport) => {
      viewportStore.set(id, viewport);
      const index = visibleRef.current.indexOf(id);
      if (index === -1) return;
      const percent = Math.round(viewport.zoom * 100);
      setZooms((prev) => {
        if (prev[index] === percent) return prev;
        const next: [number, number] = [prev[0], prev[1]];
        next[index] = percent;
        return next;
      });
    },
    [viewportStore],
  );
  const onController = useCallback((index: PaneIndex, controller: CanvasController | null) => {
    controllers.current[index] = controller;
  }, []);
  const onMeasured = useCallback((index: PaneIndex, size: Measured | null) => {
    setMeasured((prev) => {
      const before = prev[index];
      const same =
        before !== null &&
        size !== null &&
        before.w === size.w &&
        before.h === size.h &&
        before.x === size.x &&
        before.y === size.y &&
        before.radius === size.radius &&
        before.lines === size.lines;
      if (before === size || same) return prev;
      const next: [Measured | null, Measured | null] = [prev[0], prev[1]];
      next[index] = size;
      return next;
    });
  }, []);
  const onActivate = useCallback((index: PaneIndex) => dispatch({ type: "focus-pane", pane: index }), [dispatch]);
  // A click that selects something in a pane also focuses that pane.
  const onSelectFromCanvas = useCallback(
    (id: string, selection: Selection | null) => {
      const index = visibleRef.current.indexOf(id);
      if (index === 0 || index === 1) dispatch({ type: "focus-pane", pane: index });
      // Choosing the empty ground puts the table's row down too.
      if (selection === null) setHandoffSel(null);
      select(id, selection);
    },
    [select, dispatch],
  );
  const closePane = useCallback((pane: PaneIndex) => dispatch({ type: "close-pane", pane }), [dispatch]);
  const swapPanes = useCallback(() => dispatch({ type: "swap-panes" }), [dispatch]);

  const focused = () => controllers.current[focusIndex];
  const allIds = project.boards.map((b) => b.id);

  // ---- editing keys ----
  const selectedModel = focusedModel;
  const selectedLocated = selectedModel?.located ?? null;
  const selectedBoard = selectedModel?.board ?? null;

  // A run of arrow keys on an artboard is saved once, after 400 ms without a key or when focus leaves.
  const nudgeRun = useRef<{
    boardId: string;
    nodeId: string;
    x: number;
    y: number;
    drawn: { x: number; y: number } | null;
    /** Where every artboard was drawn when the run began: the ones with no saved place are pinned there. */
    placements: { x: number; y: number }[];
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const flushNudge = useCallback(() => {
    const run = nudgeRun.current;
    if (run === null) return;
    nudgeRun.current = null;
    clearTimeout(run.timer);
    void editingRef.current.send(run.boardId, (b) => {
      const r = positionOps(b, run.nodeId, { x: run.x, y: run.y }, run.drawn);
      if (!r.ok) throw new EditRefused(r.reason);
      // Saving one place would make the artboards that have none jump: they are kept where they are drawn.
      return r.ops.length === 0 ? r.ops : [...r.ops, ...pinUnplaced(b, run.placements, run.nodeId)];
    });
  }, []);
  const flushRef = useRef(flushNudge);
  flushRef.current = flushNudge;
  const selectedKey = selectedLocated ? `${selectedBoard?.id}\u0000${selectedLocated.node.id}` : "";
  // Choosing something else, or leaving the workspace, ends the run.
  useEffect(() => () => flushRef.current(), [selectedKey]);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      if (nudgeRun.current !== null && !(event.target instanceof Element && event.target.closest(".atelier-canvas"))) flushRef.current();
    };
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("blur", () => flushRef.current());
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  const nudge = (dx: number, dy: number): boolean => {
    // A preview is only a picture: a key that would edit ends it instead.
    if (compareRef.current !== null) {
      endCompare();
      return true;
    }
    // On the flow view the flows are placed by the view, so an arrow key pans instead of moving one.
    if (focusReport !== null) return false;
    if (selectedBoard === null || selectedLocated === null || selectedLocated.ancestors.length !== 0) return false;
    const nodeId = selectedLocated.node.id;
    const found = findInBoard(selectedBoard, nodeId);
    if (found === null) return false;
    const drawn = measured[focusIndex] ? { x: measured[focusIndex]!.x, y: measured[focusIndex]!.y } : null;
    let run = nudgeRun.current;
    if (run !== null && (run.boardId !== selectedBoard.id || run.nodeId !== nodeId)) {
      flushNudge();
      run = null;
    }
    if (run === null) {
      const here = artboardPlace(selectedBoard, found, drawn);
      const placements = controllers.current[focusIndex]?.placements() ?? [];
      run = { boardId: selectedBoard.id, nodeId, x: here.x, y: here.y, drawn, placements, timer: setTimeout(() => undefined, 0) };
    }
    clearTimeout(run.timer);
    run.x += dx;
    run.y += dy;
    run.timer = setTimeout(() => flushRef.current(), 400);
    nudgeRun.current = run;
    return true;
  };

  /** Opens the inspector on its Design tab and asks it to focus the name or the text field. */
  const requestField = (kind: "name" | "content") => {
    // The inspector is under the Requests panel while it is open: the panel gives way, and the keyboard goes to the field.
    if (state.requestsOpen) panelUi.close(false);
    if (state.inspectorCollapsed) dispatch({ type: "toggle-inspector" });
    setInspectorTab("design");
    setFocusRequest({ kind, n: ++requestCount.current });
  };

  const wholePart = (make: (board: Board, id: string) => ReturnType<typeof deleteOps>): boolean => {
    // A preview is only a picture: a key that would edit ends it instead.
    if (compareRef.current !== null) {
      endCompare();
      return true;
    }
    if (selectedBoard === null || selectedLocated === null) return false;
    if (selectedLocated.state !== undefined) {
      // A state cell is a copy of the variant, not a part of its own: Delete and Duplicate would act on the variant.
      editing.report("This is one state of a variant, not a part of its own. Select the variant on the Default row to delete or duplicate it.");
      return true;
    }
    const id = selectedLocated.node.id;
    const boardId = selectedBoard.id;
    flushNudge();
    const first = make(selectedBoard, id);
    if (!first.ok) {
      editing.report(first.reason);
      return true;
    }
    void editing.send(
      boardId,
      (b) => {
        const r = make(b, id);
        if (!r.ok) throw new EditRefused(r.reason);
        return r.ops;
      },
      { select: first.select },
    );
    return true;
  };

  // ---- gestures on the canvas, the layers and the assets ----
  const tokensRef = useRef(project.brain.tokens);
  tokensRef.current = project.brain.tokens;
  const boardsRef = useRef(boardsById);
  boardsRef.current = boardsById;

  /**
   * Saves what a gesture made. The operations are built from the board as it is when the save's turn comes, so
   * two quick gestures never undo each other. One gesture is one save, so one undo step.
   */
  const onIntent = useCallback((id: string, intent: Intent): Promise<boolean> => {
    flushRef.current();
    const select =
      intent.kind === "insert" || intent.kind === "new-artboard"
        ? intent.id
        : intent.kind === "move" || intent.kind === "move-artboard"
          ? intent.nodeId
          : undefined;
    return editingRef.current.send(
      id,
      (board) => {
        const planned = planIntent(board, intent, tokensRef.current);
        if (!planned.ok) throw new EditRefused(planned.reason);
        return planned.ops;
      },
      select === undefined ? undefined : { select },
    );
  }, []);
  const onRefuse = useCallback((message: string) => editingRef.current.report(message), []);

  /** A part drawn with a tool is saved: the tool goes back to Move, and a new text opens for typing. */
  const onInserted = useCallback(
    (id: string, what: InsertKind, nodeId: string) => {
      dispatch({ type: "set-tool", tool: "move" });
      if (what !== "text") return;
      const index = visibleRef.current.indexOf(id);
      controllers.current[index === -1 ? 0 : index]?.editText(nodeId, true);
    },
    [dispatch],
  );

  // ---- the flow view: steps and arrows ----
  /** Saves what a plan makes as one edit (one undo step). A string says why it was refused; nothing to save is fine. */
  const runFlow = useCallback(
    async (id: string, build: (board: Board) => FlowPlan, options?: { select?: string }): Promise<CommitOutcome> => {
      flushRef.current();
      const board = boardsRef.current.get(id);
      if (board === undefined) return "That board isn't in the project any more.";
      const pre = build(board);
      if (!pre.ok) return pre.reason;
      if (pre.ops.length === 0) return true;
      return editingRef.current.send(
        id,
        (b) => {
          const r = build(b);
          if (!r.ok) throw new EditRefused(r.reason);
          return r.ops;
        },
        options,
      );
    },
    [],
  );
  /** A step on the flow view: the Frame tool's click, the Add step button, or the empty board's first flow. */
  const addStep = useCallback(
    async (id: string, artboardIndex: number | null) => {
      const tail = newTail();
      // A board that has steps is drawn as steps (its first arrow is what makes the file say so).
      setFlowOn((before) => (before.has(id) ? before : new Set(before).add(id)));
      const outcome = await runFlow(id, (b) => addStepOps(b, tokensRef.current, artboardIndex, tail), { select: `step-${tail}` });
      if (typeof outcome === "string") editingRef.current.report(outcome);
      else if (outcome) dispatch({ type: "set-tool", tool: "move" });
    },
    [runFlow, dispatch],
  );
  /** An arrow drawn from one step onto another: it is saved, and selected so its label can be typed. */
  const connectSteps = async (id: string, from: string, to: string, report = true): Promise<CommitOutcome> => {
    if (compareRef.current !== null) {
      endCompare();
      return true;
    }
    let edge: string | null = null;
    const outcome = await runFlow(id, (b) => {
      const r = addArrowOps(b, from, to);
      if (r.ok) edge = r.edge ?? null;
      return r;
    });
    if (typeof outcome === "string") {
      if (report) editingRef.current.report(outcome);
      return outcome;
    }
    if (outcome && edge !== null) {
      dispatch({ type: "select", boardId: id, selection: null });
      setArrowSel({ boardId: id, id: edge, index: null });
    }
    return outcome;
  };
  const selectArrow = (id: string, _flowIndex: number, arrow: { id: string; index: number }) => {
    if (compareRef.current !== null) endCompare();
    dispatch({ type: "select", boardId: id, selection: null });
    setArrowSel({ boardId: id, id: arrow.id, index: arrow.index });
    setLost(false);
    const at = visibleRef.current.indexOf(id);
    if (at === 0 || at === 1) dispatch({ type: "focus-pane", pane: at });
  };
  /** Delete on a selected arrow: it goes, and the keyboard stays on the canvas. */
  const deleteArrow = (): boolean => {
    if (!liveArrow || arrowSel === null) return false;
    if (compareRef.current !== null) {
      endCompare();
      return true;
    }
    const { boardId: id, id: arrowId } = arrowSel;
    void runFlow(id, (b) => removeArrowOps(b, arrowId)).then((outcome) => {
      if (typeof outcome === "string") editingRef.current.report(outcome);
      else {
        setArrowSel(null);
        controllers.current[focusIndex]?.focus();
      }
    });
    return true;
  };

  flowActs.current = {
    selectArrow,
    connect: (id, from, to) => connectSteps(id, from, to),
    add: (id, at) => void addStep(id, at ?? own(state.selections, id)?.artboardIndex ?? null),
  };

  /** The empty board's first frame: no place of its own, the canvas puts it. */
  const addFirstFrame = useCallback(
    (id: string) => {
      const board = boardsRef.current.get(id);
      if (board === undefined) return;
      // A Flows board starts with a flow holding a first step, not with a plain frame.
      if (board.kind === "flow") return void addStep(id, null);
      const nodeId = freshNodeId(board, "frame");
      const intent: Intent = { kind: "new-artboard", id: nodeId, x: 0, y: 0, placements: [] };
      // A second press (a double click, a held key) finds the board no longer empty and adds nothing.
      void editingRef.current
        .send(
          id,
          (b) => {
            if (!isEmptyRoot(b.root)) return [];
            const planned = planIntent(b, intent, tokensRef.current);
            if (!planned.ok) throw new EditRefused(planned.reason);
            return planned.ops;
          },
          { select: nodeId },
        )
        .then((saved) => {
          if (saved) dispatch({ type: "set-tool", tool: "move" });
        });
    },
    [dispatch, addStep],
  );

  /** Frame (F) on a board with nothing on it adds the first frame at once: there is no canvas to draw on yet. */
  const chooseTool = (tool: ToolId) => {
    const why = flowTools?.[tool];
    if (why !== undefined) return void editing.report(why);
    if (focusedModel?.empty && (tool === "frame" || tool === "shape" || tool === "text")) {
      if (tool === "frame") addFirstFrame(focusedModel.board.id);
      else editing.report("This board has no frame yet. Add one first with Frame (F): shapes and text go inside a frame.");
      return;
    }
    dispatch({ type: "set-tool", tool });
  };

  const renameLayer = useCallback((id: string, nodeId: string, name: string): Promise<boolean> => {
    flushRef.current();
    return editingRef.current.send(id, (board) => {
      const r = nameOps(board, nodeId, name);
      if (!r.ok) throw new EditRefused(r.reason);
      return r.ops;
    });
  }, []);

  /** Where the Insert button would put a component: inside the selected frame, else after the selected part. */
  const insertSpot = (board: Board, located: ReturnType<typeof locate>): { parentId: string; index: number } | null => {
    if (located === null) return null;
    const node = located.node;
    if (node.type === "frame") return { parentId: node.id, index: node.children.length };
    const found = parentOf(board, node.id);
    return found === null ? null : { parentId: found.parent.id, index: found.index + 1 };
  };
  const insertAt = focusedModel ? insertSpot(focusedModel.board, focusedModel.located) : null;
  const onSheet =
    focusedModel?.located != null &&
    insertAt !== null &&
    (focusedModel.located.state !== undefined || (insertAt.parentId === String(focusedModel.located.artboard.id) && isSheetArtboard(focusedModel.located.artboard, ctx)));
  const filteringFocused = focusedModel != null && focusedModel.board.kind === "research" && quotesOnly.has(focusedModel.board.id);
  const insertReason: string | null =
    focusedModel === null || focusedModel === undefined
      ? "There is no board to add it to"
      : focusReport !== null
        ? "The flow view only has steps and arrows. Add components to a screen"
        : filteringFocused
        ? "Only the quotes are shown. Turn off Show quotes only first, so you can see where it goes"
        : insertAt === null
        ? "Select a frame on the board first: the component goes inside it"
        : onSheet
          ? "This is a component's variant sheet. Select a variant on the Default row, then add the component inside it"
          : insertProblem(focusedModel.board, insertAt.parentId, "component");
  const insertComponent = (component: string) => {
    if (focusedModel === null || focusedModel === undefined || insertAt === null) return;
    const id = freshNodeId(focusedModel.board, "component");
    void onIntent(focusedModel.board.id, { kind: "insert", what: "component", id, parentId: insertAt.parentId, index: insertAt.index, component });
  };

  // A drag from the Assets panel: the canvas under the pointer shows where it would go, and takes it when let go.
  const dropPane = useRef<PaneIndex | null>(null);
  const paneAt = (target: EventTarget | null): PaneIndex | null => {
    const value = target instanceof Element ? target.closest("[data-pane]")?.getAttribute("data-pane") : null;
    return value === "0" ? 0 : value === "1" ? 1 : null;
  };
  const dragOver = (spot: PointerSpot | null, spec: DropSpec) => {
    if (compareRef.current !== null || filteringFocused) return;
    const pane = spot === null ? null : paneAt(spot.target);
    if (pane !== null && reports[pane] !== null) return;
    if (dropPane.current !== null && dropPane.current !== pane) controllers.current[dropPane.current]?.previewDrop(null, spec);
    dropPane.current = pane;
    if (pane !== null && spot !== null) controllers.current[pane]?.previewDrop(spot, spec);
  };
  const dropOn = (spot: PointerSpot, spec: DropSpec) => {
    if (compareRef.current !== null) {
      endCompare();
      editing.report("The preview ended. Drop the component again.");
      return;
    }
    const pane = paneAt(spot.target);
    if (pane === null) return; // let go over a panel: nothing to say
    if (reports[pane] !== null) {
      editing.report("The flow view only has steps and arrows. Drop the component on a screen.");
      return;
    }
    if (filteringFocused) {
      editing.report("Only the quotes are shown. Turn off Show quotes only first, so you can see where the component goes.");
      return;
    }
    const controller = controllers.current[pane];
    if (controller === null || controller === undefined) {
      editing.report("This board has no frame yet. Add one first, then drop the component inside it.");
      return;
    }
    dispatch({ type: "focus-pane", pane });
    if (!controller.commitDrop(spot, spec)) editing.report("Drop it on a frame: a component goes inside one.");
  };

  const doUndo = (): boolean => {
    if (editing.history.undo === null && !editing.busy) return false;
    endCompare();
    flushNudge();
    void editing.undo();
    return true;
  };
  const doRedo = (): boolean => {
    if (editing.history.redo === null && !editing.busy) return false;
    endCompare();
    flushNudge();
    void editing.redo();
    return true;
  };

  // ---- the agent: requests, suggestions, the prompt bar ----
  // Only what is in atelier.agent.json: the app can't start Claude or see whether it runs.
  const pending = useMemo(() => pendingSuggestions(agent.state, project), [agent.state, project]);
  const counts = useMemo(() => headerCounts(agent.state, project), [agent.state, project]);
  const agentBroken = agent.state !== null && agent.state.status === "broken" ? agent.state.message : null;
  const agentBoard = (focusedModel ?? model0)?.board ?? null;
  const agentLocated = focusedModel?.located ?? null;
  const activity = useMemo(() => activityOf(agent.state), [agent.state]);
  const notices = useAppliedNotices(agent.state);
  const [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => {
    if (board0 === undefined) setHistoryOpen(false);
  }, [board0]);

  // When the person last selected each part an agent changed (kept on this computer): with the age of the edit, it
  // decides when the blue dot goes. Only parts that have an agent edit are remembered.
  const seen = useRef<SeenAt>(emptySeen());
  const seenFor = useRef<string | null>(null);
  if (seenFor.current !== project.id) {
    seenFor.current = project.id;
    seen.current = loadSeen(project.id);
  }
  const [seenVersion, setSeenVersion] = useState(0);
  const seenSelectedKey = agentBoard !== null && agentLocated !== null ? seenKey(agentBoard.id, agentLocated.node.id) : null;
  const selectedHasEdit = seenSelectedKey !== null && agentPartKeys(activity).has(seenSelectedKey);
  useEffect(() => {
    if (seenSelectedKey === null || !selectedHasEdit) return;
    seen.current[seenSelectedKey] = Date.now();
    saveSeen(project.id, seen.current, agentPartKeys(activity));
    setSeenVersion((v) => v + 1);
    // Looking at a part is the event: the list is read when it happens, not depended on.
  }, [seenSelectedKey, selectedHasEdit]);

  // The text and the scope live here, not in the bar, so they survive the bar moving to the other pane.
  const [draft, setDraft] = useState("");
  const [removedFor, setRemovedFor] = useState<string | null>(null);
  const [focusBar, setFocusBar] = useState(0);
  const barWanted = useRef(false);
  const scopeKey = agentBoard !== null && agentLocated !== null ? `${agentBoard.id}\u0000${agentLocated.node.id}` : null;
  const scopeSelected = agentLocated !== null && scopeKey !== removedFor;

  /** Sparkle (tool strip or quick bar) and Shift+A: the bar takes the keyboard, about what is selected now. */
  const askAgent = (): boolean => {
    if (agentBroken !== null) {
      editing.report("The file that holds requests can't be used. Start a new one in the bar at the bottom first.");
      return true;
    }
    setRemovedFor(null);
    // With the Requests panel open, the composer in it is the field to ask in.
    if (state.requestsOpen) panelUi.focusComposer();
    else setFocusBar((n) => n + 1);
    return true;
  };
  const askReason = agentBroken !== null ? "The file that holds requests can't be used. Start a new one in the bar at the bottom." : undefined;
  // A row of the Handoff table is a screen of another board: a request about it names that board and that artboard, not the Handoff board.
  const rowOnBar = handoffRow !== null && handoffSel !== null && agentBoard !== null && handoffSel.boardId === agentBoard.id ? handoffRow : null;
  const rowScopeKey = rowOnBar === null ? null : `row\u0000${rowOnBar.key}`;
  const rowScoped = rowOnBar !== null && rowScopeKey !== removedFor;
  // What agents did to the chosen screen (or suggested for it): the same lines as "Recent edits", for the whole screen.
  const handoffActivity = useMemo(() => {
    if (rowOnBar === null) return null;
    const artboard = artboardOfRow(project, rowOnBar);
    return artboard === null ? [] : editsOnScreen(agent.state, rowOnBar.boardId, idsInScreen(artboard));
  }, [rowOnBar, project, agent.state]);
  const sendRequest = (text: string, model: ModelId): Promise<string | null> =>
    agentBoard === null
      ? Promise.resolve("There is no board to ask about.")
      : rowScoped && rowOnBar !== null
        ? agent.ask({ boardId: rowOnBar.boardId, nodeId: rowOnBar.artboardId, text, model })
        : agent.ask({ boardId: agentBoard.id, nodeId: scopeSelected && agentLocated !== null ? agentLocated.node.id : null, text, model });

  // Compare: the board as it would be, read only, on the canvas. Any edit, selection change or Escape ends it.
  const [compare, setCompare] = useState<{ id: string; boardId: string; board: Board } | null>(null);
  const epoch = useRef(0);
  const endCompare = useCallback(() => {
    epoch.current += 1;
    setCompare(null);
  }, []);
  const compareRef = useRef(compare);
  compareRef.current = compare;
  const handoffKeyRef = useRef<string | null>(null);
  handoffKeyRef.current = handoffSel === null ? null : handoffSel.key;
  rowActs.current = {
    select: (boardId, key, fromLayers) => {
      endCompare();
      const index = visibleRef.current.indexOf(boardId);
      if (index === 0 || index === 1) dispatch({ type: "focus-pane", pane: index });
      // The board's own parts give way: a part and a row are never both selected.
      dispatch({ type: "select", boardId, selection: null });
      setArrowSel(null);
      setLost(false);
      setMovedTo(null);
      setHandoffSel({ boardId, key });
      if (fromLayers) {
        setHandoffReveal({ key, n: ++revealCount.current });
        requestAnimationFrame(() => controllers.current[index === 1 ? 1 : 0]?.revealPanel());
      }
    },
    preview: () => {
      if (handoffPrompt !== null) setPromptDialog({ refused: false });
    },
    copy: () => {
      const text = handoffPrompt?.text;
      const key = handoffSel?.key;
      if (text === undefined || key === undefined) return;
      void copyText(text).then((ok) => {
        // "Copied" is said only when the clipboard took it. A refusal opens the text, selected, to copy by hand.
        if (ok) setHandoffNote({ key, text: COPIED });
        else if (handoffKeyRef.current === key) {
          setHandoffNote(null);
          setPromptDialog({ refused: true });
        }
      });
    },
    handoff: () => {
      if (handoffRow !== null && handoffPack !== null && handoffPack.found) setHandoffOpen(true);
    },
    open: () => {
      const artboard = handoffRow === null ? null : artboardOfRow(project, handoffRow);
      if (handoffRow === null || artboard === null) return editing.report("That screen isn't on its board any more.");
      goToIn(handoffRow.boardId, handoffRow.artboardIndex, String(artboard.id));
    },
  };
  // The previewed board draws its instances from the project as it would be, not as it is.
  const compareCtx = useMemo<RenderContext | undefined>(
    () =>
      compare === null
        ? undefined
        : { tokens, theme, components: buildComponentIndex({ ...project, boards: project.boards.map((b) => (b.id === compare.boardId ? compare.board : b)) }) },
    [compare, project, tokens, theme],
  );
  // The flow view of the previewed board: its report, from the project as it would be (so a step's screen is judged there too).
  const comparedReport = useMemo(
    () =>
      compare === null || !((board0?.id === compare.boardId && report0 !== null) || (board1?.id === compare.boardId && report1 !== null))
        ? null
        : checkFlows({ ...project, boards: project.boards.map((b) => (b.id === compare.boardId ? compare.board : b)) }, compare.board),
    [compare, project, board0, board1, report0, report1],
  );
  const comparedFor = (board: Board | undefined): BoardFlowReport | null => (board !== undefined && compare !== null && compare.boardId === board.id ? comparedReport : null);
  const paneOf = (board: Board | undefined, report: BoardFlowReport | null): FlowPane | null => {
    if (board === undefined || report === null) return null;
    const found = arrowSel !== null && arrowSel.boardId === board.id ? findArrow(report, arrowSel.id, arrowSel.index) : null;
    return {
      report,
      previewReport: comparedFor(board),
      selectedArrow: found === null ? null : { flowIndex: found.flowIndex, index: found.arrow.index, id: found.arrow.id },
      onSelectArrow: (id, flowIndex, arrow) => flowActs.current?.selectArrow(id, flowIndex, arrow),
      onConnect: (id, _flowIndex, from, to) => void flowActs.current?.connect(id, from, to),
      onAddStep: (id, at) => flowActs.current?.add(id, at),
    };
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const flowPane0 = useMemo(() => paneOf(board0, report0), [board0, report0, arrowSel, compare, comparedReport]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const flowPane1 = useMemo(() => paneOf(board1, report1), [board1, report1, arrowSel, compare, comparedReport]);
  const flowPanes = [flowPane0, flowPane1] as const;
  // The flow view's layers: a step is one row with nothing under it (its parts are drawn inside it, not listed).
  const flowLayerArtboards = useMemo(
    () => (focusReport === null ? null : (focusedModel?.artboards ?? []).map((a) => ({ ...a, children: Array.isArray(a.children) ? a.children.map((c) => ({ ...c, children: [] })) : [] }))),
    [focusReport, focusedModel],
  );
  useEffect(() => {
    epoch.current += 1;
    setCompare(null);
  }, [project, selection0, selection1, focusedId, state.tool, editing.busy]);
  // A suggestion that is gone (accepted or dismissed from somewhere else) can't stay on show.
  useEffect(() => {
    if (compare !== null && !pending.some((s) => s.id === compare.id)) endCompare();
  }, [compare, pending, endCompare]);
  const startCompare = async (s: AgentSuggestionInfo) => {
    if (compareRef.current?.id === s.id) return endCompare();
    const mine = ++epoch.current;
    const result = await agent.preview(s.id);
    if (epoch.current !== mine) return; // the selection or the project moved on while it was being made
    if (typeof result === "string") return editing.report(result);
    setCompare({ id: s.id, boardId: s.boardId, board: result });
  };
  // Something chosen on the preview: it ends, and the part is selected only if the real board has it.
  const onPreviewSelect = useCallback(
    (id: string, selection: Selection | null) => {
      endCompare();
      const board = boardsRef.current.get(id);
      if (selection === null || board === undefined) return select(id, null);
      if (locate(artboardsOf(board), selection) !== null) select(id, selection);
    },
    [endCompare, select],
  );

  // Which of several suggestions on one part the card shows.
  const [cardAt, setCardAt] = useState<{ key: string; index: number } | null>(null);

  // Accept and dismiss. A second press while one is on its way does nothing.
  const [deciding, setDeciding] = useState<ReadonlySet<string>>(() => new Set());
  const inFlight = useRef(new Set<string>());
  const decide = async (id: string, run: () => Promise<unknown>) => {
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setDeciding(new Set(inFlight.current));
    try {
      await run();
    } finally {
      inFlight.current.delete(id);
      setDeciding(new Set(inFlight.current));
    }
  };
  const acceptSuggestion = (s: AgentSuggestionInfo) => {
    flushRef.current();
    endCompare();
    return decide(s.id, () => editingRef.current.accept(s.id));
  };
  const dismissSuggestion = (s: AgentSuggestionInfo) => {
    endCompare();
    return decide(s.id, () => agent.dismiss(s.id));
  };
  // Revert an edit from the activity list (the inspector, the notice or History). Same queue as every edit. A refusal
  // (the part changed since, or it was too large to keep) is said by the same message as a refused save.
  const reverting = useMemo(() => new Set([...deciding].filter((k) => k.startsWith("revert:")).map((k) => k.slice("revert:".length))), [deciding]);
  const revertEdit = (id: string) => {
    flushRef.current();
    endCompare();
    editing.dismissError(); // an older message must not pass for this revert's answer
    return decide(`revert:${id}`, () => editingRef.current.revert(id));
  };

  /** Selects the part a suggestion is about and brings it into view (above the prompt bar). */
  const showPart = (boardId: string, nodeId: string) => {
    const board = boardsById.get(boardId);
    const selection = board === undefined ? null : selectionForId(board, nodeId);
    if (selection === null) return editing.report("That part isn't on the board any more.");
    endCompare();
    select(boardId, selection);
    const at = visibleRef.current.indexOf(boardId);
    // On the flow view a part inside a step is shown by the step's card.
    const report = reports[at === -1 ? focusIndex : at] ?? null;
    const shown = report === null ? selection.id : (stepHolding(report, selection.id)?.id ?? selection.id);
    controllers.current[at === -1 ? focusIndex : at]?.reveal(selection.artboardIndex, domIdOf({ id: shown }));
  };
  /** Goes to a part of any board: opens the board, selects the part and fits its artboard. With no part, just the board. */
  const goToPart = (boardId: string, nodeId: string | null) => {
    const board = boardsById.get(boardId);
    if (board === undefined) return editing.report("That board isn't in the project any more.");
    endCompare();
    const selection = nodeId === null ? null : selectionForId(board, nodeId);
    if (nodeId !== null && selection === null) {
      dispatch({ type: "open-board", boardId });
      return editing.report("That part isn't on the board any more.");
    }
    goTo({ key: `h:${boardId}:${nodeId ?? ""}`, kind: selection === null ? "board" : "layer", name: "", where: "", boardId, selection });
  };
  /** Goes to a part on a known artboard, so a part whose id is also on an earlier artboard isn't mistaken for it. */
  const goToIn = (boardId: string, artboardIndex: number, nodeId: string) => {
    const board = boardsById.get(boardId);
    const artboards = board === undefined ? [] : artboardsOf(board);
    const artboard = artboards[artboardIndex];
    const node = artboard === undefined ? null : (findNode(artboard, nodeId)?.node ?? null);
    const selection = node === null ? null : selectionFor(artboards, artboardIndex, node);
    if (board === undefined || selection === null) return editing.report("That part isn't on the board any more.");
    endCompare();
    goTo({ key: `h:${boardId}:${artboardIndex}:${nodeId}`, kind: "layer", name: "", where: "", boardId, selection });
  };
  /** Brings a part into view on its pane without selecting it (Claude is looking at it, the person's selection stays). */
  const revealPart = (boardId: string, nodeId: string) => {
    const board = boardsById.get(boardId);
    const selection = board === undefined ? null : selectionForId(board, nodeId);
    const at = visibleRef.current.indexOf(boardId);
    if (selection === null || at === -1) return;
    controllers.current[at]?.reveal(selection.artboardIndex, domIdOf({ id: selection.id }));
  };
  /** Watching Claude work: the step in the request's row, a ring on its part, the camera, and the first suggestion at the end. */
  const follow = useFollowRun({
    requests: agent.requests,
    pending,
    project,
    isVisible: (boardId) => visibleRef.current.includes(boardId),
    reveal: revealPart,
    // A part that has gone since is left alone here: nobody asked to open it.
    goTo: (boardId, nodeId) => {
      const board = boardsById.get(boardId);
      if (board !== undefined && (nodeId === null || selectionForId(board, nodeId) !== null)) goToPart(boardId, nodeId);
    },
  });
  /** The part an activity line is about that is still on its board, else the board. */
  const showActivity = (entry: AgentActivityInfo) => {
    const board = boardsById.get(entry.boardId);
    const there = board === undefined ? undefined : entry.nodeIds.find((id) => id !== board.root.id && selectionForId(board, id) !== null);
    goToPart(entry.boardId, there ?? null);
  };
  // The agents pill, OpenTarget.show "requests" and the bar's "Open as panel" all open the Requests panel.
  const panelUi = useRequestsPanel({
    open: state.requestsOpen,
    setOpen: (open) => dispatch({ type: "set-requests", open }),
    restoreFocus: () => {
      // The bar may not be back on screen yet: it takes the keyboard as it mounts.
      barWanted.current = true;
      setFocusBar((n) => n + 1);
    },
  });
  useEffect(() => {
    barWanted.current = false;
  }, [focusBar]);
  const showRequests = panelUi.openPanel;
  // Only worked out while the panel shows.
  const thread = useMemo(
    () => (state.requestsOpen ? buildThread({ requests: agent.requests, state: agent.state, project, boardTitle }) : { items: [], older: 0 }),
    [state.requestsOpen, agent.requests, agent.state, project],
  );
  const showSuggestions = () => {
    const target = boardWithSuggestions(project, pending, agentBoard?.id ?? "");
    if (target === null) return;
    // The Suggested tab is in the inspector, which the Requests panel covers while it is open.
    if (state.requestsOpen) panelUi.close(false);
    if (target !== agentBoard?.id) dispatch({ type: "open-board", boardId: target });
    if (state.inspectorCollapsed) dispatch({ type: "toggle-inspector" });
    setInspectorTab("suggested");
  };

  // What is selected is told to main, for the person's Claude Code to read. Keyed on ids, and cleared on the way out.
  // A chosen row of the Handoff table is reported as the screen it stands for.
  const reportedBoard = rowOnBar !== null ? rowOnBar.boardId : (agentBoard?.id ?? null);
  const reportedArtboard = rowOnBar !== null ? rowOnBar.artboardId : agentLocated !== null ? String(agentLocated.artboard.id) : null;
  const reportedNode = rowOnBar === null && agentLocated !== null && agentLocated.ancestors.length > 0 ? agentLocated.node.id : null;
  useEffect(() => {
    const api = window.atelier?.agent;
    if (!api) return;
    const input = reportedBoard === null ? { projectPath: path, boardId: null } : { projectPath: path, boardId: reportedBoard, artboardId: reportedArtboard, nodeId: reportedNode };
    void Promise.resolve(api.setSelection(input)).catch(() => undefined);
  }, [path, reportedBoard, reportedArtboard, reportedNode]);
  useEffect(
    () => () => {
      const api = window.atelier?.agent;
      if (api) void Promise.resolve(api.setSelection({ projectPath: path, boardId: null })).catch(() => undefined);
    },
    [path],
  );

  // ---- the Research board: clusters, notes, sources ----
  const research = focusedModel ?? model0;
  const researchBoard = research !== null && research !== undefined && research.board.kind === "research" ? research : null;
  const clusters = useMemo(() => (researchBoard === null ? [] : clustersOf(researchBoard.artboards)), [researchBoard]);
  const cluster = researchBoard === null ? null : clusterFor(clusters, researchBoard.located);
  const note = noteFor(cluster, researchBoard?.located ?? null);
  const filtering = researchBoard !== null && clusters.length > 0 && quotesOnly.has(researchBoard.board.id);

  /** Selects a note (from a source chip) and brings it into view. The keyboard stays where it is: on the chip. */
  const selectNote = (target: Note) => {
    if (researchBoard === null || cluster === null) return;
    const selection = selectionFor(researchBoard.artboards, cluster.artboardIndex, target.frame);
    if (selection === null) return;
    endCompare();
    select(researchBoard.board.id, selection);
    controllers.current[focusIndex]?.reveal(selection.artboardIndex, domIdOf(target.frame));
  };

  /** Add note: a copy of the shape of the cluster's last note, empty, saved in one edit; then its quote opens for typing. */
  const addNote = () => {
    if (researchBoard === null || cluster === null) return;
    const boardId = researchBoard.board.id;
    const at = cluster.artboardIndex;
    const artboardId = String(cluster.artboard.id);
    const tail = newTail();
    const first = addNoteOps(researchBoard.board, at, artboardId, tail);
    if (!first.ok) return editing.report(first.reason);
    flushNudge();
    void editingRef.current
      .send(
        boardId,
        (b) => {
          const planned = addNoteOps(b, at, artboardId, tail);
          if (!planned.ok) throw new EditRefused(planned.reason);
          return planned.ops;
        },
        { select: first.select },
      )
      .then((saved) => {
        if (!saved || first.edit === null) return;
        // The new note is selected (so its empty source shows in the inspector) and its quote opens where it is drawn.
        const pane = visibleRef.current.indexOf(boardId);
        controllers.current[pane === -1 ? 0 : pane]?.editText(first.edit, true);
      });
  };
  const addNoteReason: string | null = filtering
    ? "Only the quotes are shown. Turn off Show quotes only first, so you can see the new note"
    : compare !== null
      ? "Stop the preview first"
      : null;

  /** Add a cluster on a board with nothing on it: one edit. A second press finds the board no longer empty. */
  const addCluster = useCallback(
    (id: string) => {
      const board = boardsRef.current.get(id);
      if (board === undefined) return;
      const tail = newTail();
      const first = addClusterOps(board, tokensRef.current, tail);
      if (!first.ok) return editingRef.current.report(first.reason);
      void editingRef.current.send(
        id,
        (b) => {
          const planned = addClusterOps(b, tokensRef.current, tail);
          if (!planned.ok) throw new EditRefused(planned.reason);
          return planned.ops;
        },
        { select: first.select },
      );
    },
    [],
  );

  /** A commit for the quote or the source of the selected note: the words as typed, saved as one edit. */
  const commitWords = (nodeId: string) => async (text: string): Promise<boolean | string> => {
    if (researchBoard === null) return "There is no board to save to.";
    const pre = textOps(researchBoard.board, nodeId, text);
    if (!pre.ok) return pre.reason;
    if (pre.ops.length === 0) return true;
    return editingRef.current.send(researchBoard.board.id, (b) => {
      const r = textOps(b, nodeId, text);
      if (!r.ok) throw new EditRefused(r.reason);
      return r.ops;
    });
  };

  useWorkspaceKeys({
    tool: chooseTool,
    toggleLayers: () => dispatch({ type: "toggle-layers" }),
    // The Requests panel covers the inspector: the first press closes what is on screen.
    toggleInspector: () => (state.requestsOpen ? panelUi.close() : dispatch({ type: "toggle-inspector" })),
    focusPane: (pane) => {
      if (pane === 1 && !split) return;
      dispatch({ type: "focus-pane", pane });
      controllers.current[pane]?.focus();
    },
    search: () => setSearchOpen(true),
    fit: () => focused()?.fit(),
    zoom100: () => focused()?.zoomTo(1),
    zoomIn: () => focused()?.zoomIn(),
    zoomOut: () => focused()?.zoomOut(),
    escape: () => {
      if (compareRef.current !== null) {
        endCompare();
        return true;
      }
      if (state.tool === "frame" || state.tool === "shape" || state.tool === "text") {
        dispatch({ type: "set-tool", tool: "move" });
        return true;
      }
      if (liveArrow) {
        setArrowSel(null);
        return true;
      }
      if (handoffSel !== null) {
        setHandoffSel(null);
        return true;
      }
      const model = focusedModel;
      if (model?.located) {
        const { located, artboards } = model;
        const parent = located.parent ? selectionFor(artboards, located.artboardIndex, located.parent) : null;
        select(model.board.id, parent);
        return true;
      }
      if (state.layersCollapsed && state.inspectorCollapsed && !state.requestsOpen) {
        dispatch({ type: "show-panels" });
        return true;
      }
      return false;
    },
    space: setSpaceHeld,
    undo: doUndo,
    redo: doRedo,
    deleteSelection: () => (liveArrow ? deleteArrow() : wholePart(deleteOps)),
    duplicate: () => {
      if (liveArrow) {
        editing.report("An arrow can't be duplicated. Draw another one between two steps.");
        return true;
      }
      return wholePart(duplicateOps);
    },
    rename: () => {
      if (selectedLocated === null) return false;
      requestField("name");
      return true;
    },
    editText: () => {
      if (compareRef.current !== null) {
        endCompare();
        return true;
      }
      const controller = controllers.current[focusIndex];
      if (selectedLocated === null || selectedLocated.node.type !== "text" || !controller) return false;
      controller.editText(selectedLocated.node.id);
      return true;
    },
    nudge,
    askAgent,
  });

  const tabs = useMemo<BoardTab[]>(
    () =>
      project.boards.map((b) => ({ id: b.id, name: boardTitle(b), kind: b.kind, count: countOf(b) })),
    [project.boards],
  );
  const openTabs = useMemo(
    () => state.tabs.map((id) => tabs.find((t) => t.id === id)).filter((t): t is BoardTab => t !== undefined),
    [state.tabs, tabs],
  );

  const goTo = (result: JumpResult) => {
    dispatch({ type: "open-board", boardId: result.boardId });
    if (result.selection) select(result.boardId, result.selection);
    setJump((j) => ({ boardId: result.boardId, artboardIndex: result.selection ? result.selection.artboardIndex : null, n: (j?.n ?? 0) + 1 }));
  };

  // Opened from the graph or from search with somewhere to go: it is taken once, as this opens.
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current || target === undefined) return;
    landed.current = true;
    if (target.selection !== null) goTo({ key: "landing", kind: "layer", name: "", where: "", boardId, selection: target.selection });
    if (target.show === "suggestions") showSuggestions();
    else if (target.show === "requests") showRequests();
    // Only the first render's target counts: later renders must not move the person again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- the board is gone from the project ----
  if (board0 === undefined) {
    // Another open tab is still there: the tabs are being tidied this very moment, so show nothing for one frame.
    if (project.boards.some((b) => state.tabs.includes(b.id))) return null;
    return (
      <div className="flex h-full">
        <Rail variant="workspace" current="boards" inactiveTitle="Coming soon" onHome={onBack} {...(onGraph !== undefined ? { onGraph } : {})} />
        <div className="flex min-w-0 flex-1 flex-col">
          <WorkspaceHeader
            projectName={project.name}
            context=""
            account={account}
            onHome={onBack}
            onProjects={onSwitch}
            onSearch={() => undefined}
            searchReason="There is no board to search"
            historyReason="Open a board to see the history"
          />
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
        </div>
      </div>
    );
  }

  const focusBoard = (focusedModel ?? model0)!.board;
  const located = focusedModel?.located ?? null;
  // Both sides hidden. An open Requests panel stands where the inspector would, so that isn't focus mode.
  const both = state.layersCollapsed && state.inspectorCollapsed && !state.requestsOpen;
  const context =
    split && board1
      ? `${boardTitle(board0)} + ${boardTitle(board1)} · Split view`
      : `${kindLabel(focusBoard.kind)} board${located ? ` · ${labelFor(located.artboard)}` : ""} · ${both ? "Focus mode" : "Editing"}`;
  const announcement = lost
    ? "The selected element is no longer on the board."
    : movedTo !== null
      ? `The board you were on is no longer in the project. Showing ${movedTo}.`
      : located ? `Selected ${labelFor(located.node)}` : "";
  const zoomPercent = zooms[focusIndex];
  const handMode = activeTool === "hand" || spaceHeld;

  // ---- what the agent parts show for this board ----
  const boardPending = onBoard(pending, focusBoard.id);
  const appliedHere = appliedMarks(activity, focusBoard.id, now, seen.current);
  const marks = layerMarks(boardPending, appliedHere);
  void seenVersion; // a look at a part (re)draws the dots: the rule reads `seen`, which lives in a ref
  const historyReason =
    agentBroken !== null
      ? "The notes file can't be used, so there is no history to show. Start a new one in the bar at the bottom of the board."
      : agent.state === null
        ? "The history is still loading"
        : undefined;
  const recent = located === null ? [] : editsOnPart(agent.state, focusBoard.id, located.node.id);
  const partOf = (nodeId: string): PartInfo => {
    const found = selectionForId(focusBoard, nodeId);
    if (found !== null) {
      const node = findNode(focusedModel?.artboards[found.artboardIndex] ?? focusBoard.root, nodeId)?.node;
      return { kind: "part", name: node ? labelFor(node) : nodeId };
    }
    return nodeId === focusBoard.root.id ? { kind: "board" } : { kind: "gone" };
  };
  const others = project.boards
    .filter((b) => b.id !== focusBoard.id)
    .map((b) => ({ id: b.id, name: boardTitle(b), count: onBoard(pending, b.id).length }))
    .filter((o) => o.count > 0);
  // On a Components board the inspector has a Usage tab for the component the selection is in.
  const onComponents = focusBoard.kind === "components";
  const selectedComponent = onComponents ? (componentPicks(components, located)?.component ?? null) : null;
  const usageList = selectedComponent === null ? [] : usageOf(selectedComponent);
  const goToComponent = (component: ComponentInfo) => {
    goToIn(component.boardId, component.artboardIndex, String(component.artboard.id));
  };
  const usageSlot = onComponents
    ? {
        count: usageList.length,
        content: <UsagePanel component={selectedComponent} instances={usageList} onGo={(i) => goToIn(i.boardId, i.artboardIndex, String(i.node.id))} />,
      }
    : undefined;
  // A Research board has a Links tab: the project's links that start or end at it.
  const linkRows = focusBoard.kind === "research" ? linksOf(project, focusBoard.id) : [];
  const openLink = (row: BoardLinkRow) => (row.targetNode !== null ? goToPart(row.boardId, row.targetNode) : goToPart(row.boardId, null));
  const linksSlot = focusBoard.kind === "research" ? { count: linkRows.length, content: <LinksPanel rows={linkRows} onOpen={openLink} /> } : undefined;
  // A Flows board in its flow view: the inspector shows the step, or the arrow, and the Checks tab counts the board's warnings.
  const flowPicked = focusReport !== null ? stepOf(focusReport, located) : null;
  const flowArrow = focusReport !== null && arrowSel !== null && arrowSel.boardId === focusBoard.id ? findArrow(focusReport, arrowSel.id, arrowSel.index) : null;
  const flowSelected = focusReport !== null && located !== null && located.ancestors.length === 0 ? (focusReport.flows.find((f) => f.artboardIndex === located.artboardIndex) ?? null) : null;
  const flowInspector = focusReport !== null && (located === null || flowPicked !== null || flowSelected !== null);
  const checksSlot = focusReport !== null ? { count: focusReport.warnings.length, content: <FlowChecksPanel report={focusReport} /> } : undefined;
  const shownTab: InspectorTab =
    (inspectorTab === "usage" && usageSlot === undefined) ||
    (inspectorTab === "links" && linksSlot === undefined) ||
    (inspectorTab === "checks" && checksSlot === undefined)
      ? "design"
      : inspectorTab;
  const designLabel =
    focusReport !== null
      ? flowInspector
        ? flowArrow !== null
          ? "Arrow"
          : "Step"
        : "Flow"
      : researchBoard !== null && cluster !== null
        ? note !== null
          ? "Note"
          : "Cluster"
        : undefined;
  const flowStepSelection = (artboardIndex: number, stepId: string) => {
    const artboard = focusedModel?.artboards[artboardIndex];
    if (artboard === undefined) return;
    select(focusBoard.id, { id: stepId, artboardId: String(artboard.id), artboardIndex }, false);
    focused()?.reveal(artboardIndex, domIdOf({ id: stepId }));
  };
  const flowRun: RunFlow = (build, options) => runFlow(focusBoard.id, build, options);
  const renameStep = (text: string): Promise<CommitOutcome> => {
    const target = flowPicked !== null ? flowPicked.step.id : flowSelected !== null ? String(flowSelected.artboard.id) : null;
    return target === null
      ? Promise.resolve("There is nothing selected to rename.")
      : runFlow(focusBoard.id, (b) => {
          const r = nameOps(b, target, text);
          return r.ok ? { ok: true, ops: r.ops, select: null } : { ok: false, reason: r.reason };
        });
  };
  // The suggestions that are about this cluster: on the cluster itself or on a part inside it.
  const inCluster = (nodeId: string) => cluster !== null && findNode(cluster.artboard, nodeId) !== null;
  const mineHere = cluster === null ? [] : boardPending.filter((s) => inCluster(s.nodeId));
  const summary =
    mineHere.length === 0 ? (
      <p data-testid="summary-empty" className="pb-2 text-[12px] leading-4 text-ink-muted">
        {agentBroken !== null
          ? "The file that holds requests and suggestions can't be used, so there is no summary to show."
          : "There is no summary yet. A request can ask for one: it comes back here as a suggestion you can accept."}
      </p>
    ) : (
      <div data-testid="summary-list" className="flex flex-col gap-2 pb-2">
        {mineHere.map((s) => {
          const part = partOf(s.nodeId);
          return (
            <div key={s.id} className="flex flex-col gap-1">
              {cluster !== null && s.nodeId !== String(cluster.artboard.id) && part.kind === "part" ? (
                <p className="px-1 text-[12px] text-ink-muted">About {plain(part.name, 60)}</p>
              ) : null}
              <ul>
                <SuggestionItem
                  s={s}
                  part={part}
                  now={now}
                  comparing={compare?.id === s.id}
                  deciding={deciding.has(s.id)}
                  onShow={(x) => showPart(x.boardId, x.nodeId)}
                  onAccept={(x) => void acceptSuggestion(x)}
                  onDismiss={(x) => void dismissSuggestion(x)}
                  onCompare={(x) => void startCompare(x)}
                />
              </ul>
            </div>
          );
        })}
      </div>
    );
  const researchSlot =
    researchBoard !== null && cluster !== null
      ? {
          key: `${String(cluster.artboard.id)}:${cluster.artboardIndex}`,
          subtitle: note !== null && located?.node === note.frame ? noteSubtitle(note) : located?.node === cluster.artboard ? clusterSubtitle(cluster) : null,
          render: (section: (id: string, title: string, body: React.ReactNode) => React.ReactNode) => (
            <ResearchBlock
              section={section}
              cluster={cluster}
              note={note}
              currentOrder={note}
              commitQuote={note === null ? () => "There is no note selected." : commitWords(String(note.quote.id))}
              commitSource={note === null ? () => "There is no note selected." : commitWords(String(note.source.id))}
              summary={summary}
              onSelectNote={selectNote}
              onAddNote={addNote}
              addReason={addNoteReason}
              quotesOnly={filtering}
              onQuotesOnly={(on) => setQuotes(focusBoard.id, on)}
            />
          ),
        }
      : null;
  const overviewExtra = researchBoard !== null && clusters.length > 0 ? <QuotesSwitch on={filtering} onChange={(on) => setQuotes(focusBoard.id, on)} /> : undefined;
  const suggested = {
    count: boardPending.length,
    content:
      agentBroken !== null ? (
        <p className="p-4 text-[13px] leading-5 text-ink-muted">
          The file that holds requests and suggestions can't be used, so there is nothing to show here. Start a new one in the bar at the bottom of the board.
        </p>
      ) : (
        <SuggestedTab
          groups={groupByPart(boardPending)}
          partOf={partOf}
          others={others}
          now={now}
          comparingId={compare?.id ?? null}
          deciding={deciding}
          onShow={(s) => showPart(s.boardId, s.nodeId)}
          onAccept={(s) => void acceptSuggestion(s)}
          onDismiss={(s) => void dismissSuggestion(s)}
          onCompare={(s) => void startCompare(s)}
          onOpenBoard={(id) => dispatch({ type: "open-board", boardId: id })}
        />
      ),
  };
  /** The rings and the card over one pane's canvas. The ring of the selected part gives way to the card. */
  const canvasFor = (index: PaneIndex, model: PaneModel): AgentCanvas => {
    const here = onBoard(pending, model.board.id);
    const selectedId = model.located === null ? null : model.located.node.id;
    // On the flow view a part inside a step shows on the step's card, so everything is told by the step that holds it.
    const report = reports[index];
    const placeOf = (nodeId: string) => (report === null ? nodeId : (stepHolding(report, nodeId)?.id ?? nodeId));
    const seen = new Set<string>();
    const markers: AgentCanvas["markers"] = [];
    for (const s of here) {
      const place = placeOf(s.nodeId);
      if (place === selectedId || seen.has(place)) continue;
      seen.add(place);
      const node = model.artboards.map((a) => findNode(a, place)).find((f) => f !== null)?.node;
      if (node) markers.push({ nodeId: place, label: labelFor(node) });
    }
    const mine = selectedId === null ? [] : report === null ? onPart(here, selectedId) : here.filter((s) => placeOf(s.nodeId) === selectedId);
    const key = `${model.board.id}\u0000${selectedId ?? ""}`;
    const watching = follow.focus !== null && follow.focus.boardId === model.board.id ? { nodeId: placeOf(follow.focus.nodeId), label: follow.focus.label } : null;
    return {
      markers,
      focus: watching,
      onMarker: (nodeId) => showPart(model.board.id, nodeId),
      reserveBottom: index === focusIndex && !state.requestsOpen ? PROMPT_BAR_RESERVE_PX : 0,
      card:
        mine.length === 0 ? null : (
          <SuggestionCard
            suggestions={mine}
            index={cardAt !== null && cardAt.key === key ? cardAt.index : 0}
            onIndex={(i) => setCardAt({ key, index: i })}
            comparingId={compare?.id ?? null}
            deciding={deciding}
            onCompare={(s) => void startCompare(s)}
            onAccept={(s) => void acceptSuggestion(s)}
            onDismiss={(s) => void dismissSuggestion(s)}
          />
        ),
    };
  };
  // Whether the request would be about a whole cluster: the cluster's artboard itself is what is selected.
  // On the flow view: the step the request is about (a part inside a step is the step), or an arrow that is selected.
  const flowStepNow = focusReport !== null && agentBoard !== null && agentBoard.id === focusBoard.id ? stepOf(focusReport, agentLocated) : null;
  const flowStepName = flowStepNow === null ? null : flowStepNow.step.name;
  const flowPart: "step" | "arrow" | null =
    flowStepNow !== null ? "step" : focusReport !== null && arrowSel !== null && arrowSel.boardId === focusBoard.id && findArrow(focusReport, arrowSel.id, arrowSel.index) !== null ? "arrow" : null;
  const clusterSelected = cluster !== null && agentLocated !== null && agentLocated.ancestors.length === 0 && agentLocated.node === cluster.artboard;
  // What a new request is about: the bar and the Requests panel both say this, and both send it the same way.
  const promptScope: PromptScope =
    rowScoped && rowOnBar !== null
      ? { kind: "row", name: plain(rowOnBar.name, 60) }
      : scopeSelected && agentLocated !== null && flowPart === "step" && flowStepName !== null
        ? { kind: "step", name: flowStepName }
        : scopeSelected && agentLocated !== null
          ? clusterSelected
            ? { kind: "cluster", name: labelFor(agentLocated.node) }
            : { kind: "selection", name: agentBoard?.kind === "components" ? scopeName(componentPicks(components, agentLocated), agentLocated.node, labelFor(agentLocated.node)) : labelFor(agentLocated.node) }
          : { kind: "board", name: boardTitle(focusBoard) };
  const onRemoveScope = rowScoped ? () => setRemovedFor(rowScopeKey) : scopeSelected ? () => setRemovedFor(scopeKey) : null;
  const promptBar = (paneHeight: number) =>
    agentBroken !== null ? (
      <BrokenAgentNotice message={agentBroken} onReset={() => void agent.reset()} />
    ) : (
      <PromptBar
        scope={promptScope}
        onRemoveScope={onRemoveScope}
        draft={draft}
        onDraft={setDraft}
        chips={starterChips(
          scopeSelected && agentLocated !== null ? agentLocated.node : null,
          agentLocated !== null && agentLocated.ancestors.length === 0,
          agentBoard?.kind,
          rowScoped
            ? "row"
            : scopeSelected && clusterSelected
            ? "cluster"
            : scopeSelected && note !== null && agentLocated?.node === note.frame
              ? "note"
              : flowPart === "step" && scopeSelected
                ? "step"
                : flowPart === "arrow"
                  ? "arrow"
                  : null,
          flowPart === "arrow" && flowArrow !== null ? arrowEnds(flowArrow) : undefined,
        )}
        paneHeight={paneHeight}
        onSend={sendRequest}
        onRun={(id, model) => void agent.run(id, model)}
        onLeave={() => focused()?.focus()}
        focusToken={focusBar}
        requests={agent.requests}
        now={now}
        showHint={agent.requests.some((r) => r.status === "queued") && !anyPickedUp(agent.state !== null && agent.state.status === "ok" ? agent.state.requests : [])}
        onCancel={(id) => void agent.cancel(id)}
        onClear={agent.clearFinished}
        listToken={0}
        runInfo={follow.runInfo}
        onOpenPanel={panelUi.openPanel}
        focusOnMount={barWanted.current}
      />
    );

  const scopeBoardName = boardTitle((rowScoped && rowOnBar !== null ? boardsById.get(rowOnBar.boardId) : undefined) ?? focusBoard);

  const layers = (
    <LayersPanel
      board={focusBoard}
      artboards={flowLayerArtboards ?? focusedModel?.artboards ?? []}
      located={located}
      {...(focusReport !== null ? { flowCounts: flowCountsLine(focusReport) } : {})}
      onSelect={(selection) => select(focusBoard.id, selection)}
      onReveal={(selection) => focused()?.reveal(selection.artboardIndex, domIdOf({ id: selection.id }))}
      onMove={(nodeId, parentId, index) => {
        // A step is one box: nothing goes into it. Steps can be put in another order, or into another flow.
        // (Flows themselves can still be put in another order: their parent is the board's root.)
        const isFlow = focusReport !== null && focusReport.flows.some((f) => String(f.artboard.id) === nodeId);
        if (focusReport !== null && !focusReport.flows.some((f) => String(f.artboard.id) === parentId) && !(isFlow && parentId === focusBoard.root.id)) {
          onRefuse("A step is one box on the flow view and can't hold other parts. Drop it between steps.");
          return;
        }
        return onIntent(focusBoard.id, { kind: "move", nodeId, parentId, index });
      }}
      onRename={(nodeId, name) => renameLayer(focusBoard.id, nodeId, name)}
      onRefuse={onRefuse}
      marks={marks}
      footerNote={clusters.length > 0 ? statsLine(boardStats(clusters)) : null}
      {...(focusBoard.kind === "handoff"
        ? {
            statusGroup: (
              <HandoffStatusGroup
                rows={handoffAll}
                selectedKey={handoffSel !== null && handoffSel.boardId === focusBoard.id ? handoffSel.key : null}
                onSelect={(key) => rowActs.current.select(focusBoard.id, key, true)}
              />
            ),
            statusCount: `${handoffAll.length} ${handoffAll.length === 1 ? "screen" : "screens"}`,
          }
        : {})}
    />
  );
  const layersTitle = `Layers · ${focusedModel?.layerCount ?? 0}${located ? ` · ${labelFor(located.node)} selected` : ""}`;

  return (
    <div className="flex h-full overflow-hidden">
      <Rail variant="workspace" current="boards" inactiveTitle="Coming soon" onHome={onBack} {...(onGraph !== undefined ? { onGraph } : {})} />
      <div className="flex min-w-0 flex-1 flex-col">
        <WorkspaceHeader
          projectName={project.name}
          context={context}
          account={account}
          onHome={onBack}
          onProjects={onSwitch}
          onSearch={() => setSearchOpen(true)}
          requestsLabel={requestsLabel(counts)}
          suggestionsLabel={suggestionsLabel(counts)}
          onRequests={showRequests}
          onSuggestions={showSuggestions}
          onHistory={() => setHistoryOpen(true)}
          {...(historyReason !== undefined ? { historyReason } : {})}
        />
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <FocusHeading className="sr-only">{boardTitle(focusBoard)}</FocusHeading>
            <p role="status" className="sr-only">
              {announcement}
            </p>
            {issue !== null ? <IssueBanner message={issue} className="mx-4 my-2" /> : null}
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
            <TabBar
              tabs={openTabs}
              activeId={focusBoard.id}
              onSelect={(id) => dispatch({ type: "open-board", boardId: id })}
              onClose={(id) => dispatch({ type: "close-tab", boardId: id })}
              onNewBoard={(kind) => setNewBoard(kind)}
            >
              <AllBoardsMenu
                boards={tabs}
                openIds={state.tabs}
                canSplit={project.boards.length > 1}
                onOpen={(id, beside) => dispatch({ type: "open-board", boardId: id, beside })}
                onNewBoard={() => setNewBoard("screens")}
              />
              <Segmented
                label="Board layout"
                value={split ? "split" : "single"}
                options={[
                  { value: "single", label: "Single" },
                  {
                    value: "split",
                    label: "Split",
                    disabledReason: project.boards.length > 1 ? undefined : "Split view needs a second board",
                  },
                ]}
                onChange={(layout) => dispatch({ type: "set-layout", layout, boardIds: allIds })}
              />
            </TabBar>
            <div className="flex min-h-0 flex-1">
              <ToolStrip tool={activeTool} onTool={chooseTool} onAsk={askAgent} {...(flowTools !== undefined ? { disabled: flowTools } : {})} {...(askReason !== undefined ? { askReason } : {})} />
              {state.layersCollapsed ? (
                <CollapsedStrip
                  side="left"
                  panelLabel="Layers"
                  title={layersTitle}
                  keyId="layers-panel"
                  onExpand={() => dispatch({ type: "toggle-layers" })}
                />
              ) : (
                <LeftPanel
                  tab={state.leftTab}
                  onTab={(tab) => dispatch({ type: "set-left-tab", tab })}
                  onCollapse={() => dispatch({ type: "toggle-layers" })}
                  layers={layers}
                  {...(focusReport !== null ? { layersLabel: "Flows" } : {})}
                  assets={
                    <AssetsPanel
                      project={project}
                      board={focusBoard}
                      components={components.components}
                      theme={theme}
                      onInsert={insertComponent}
                      insertReason={insertReason}
                      onDragOver={dragOver}
                      onDrop={dropOn}
                      onJump={(asset) =>
                        goTo({ key: `a:${asset.boardId}:${asset.selection.id}`, kind: "artboard", name: "", where: "", boardId: asset.boardId, selection: asset.selection })
                      }
                    />
                  }
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <CanvasToolbar
                  zoomPercent={zoomPercent}
                  onZoomIn={() => focused()?.zoomIn()}
                  onZoomOut={() => focused()?.zoomOut()}
                  onZoom100={() => focused()?.zoomTo(1)}
                  onFit={() => focused()?.fit()}
                  theme={theme}
                  onTheme={setTheme}
                  viewDisabledReason={focusedModel?.empty ? "This board has nothing to zoom to yet" : undefined}
                  history={editing.history}
                  saving={editing.busy}
                  onUndo={() => void doUndo()}
                  onRedo={() => void doRedo()}
                  pendingCount={boardPending.length}
                  onPending={showSuggestions}
                />
                <div ref={panesBox} className="atelier-thin-scrollbar relative flex min-h-0 flex-1 overflow-x-auto overflow-y-hidden">
                  {[model0, split ? model1 : null].map((model, i) => {
                    if (model === null) return null;
                    const index = i as PaneIndex;
                    return (
                      <PaneSlot key={index} index={index} split={split} ratio={state.ratio} box={panesBox} dispatch={dispatch}>
                        <Pane
                          index={index}
                          model={model}
                          split={split}
                          focused={focusIndex === index}
                          count={countOf(model.board)}
                          ctx={ctx}
                          handMode={handMode}
                          initialViewport={viewportStore.get(model.board.id)}
                          onViewport={onViewport}
                          onController={onController}
                          onActivate={onActivate}
                          onSelect={onSelectFromCanvas}
                          onMeasured={onMeasured}
                          focusMode={
                            both && focusIndex === index ? { onOpenInspector: () => dispatch({ type: "toggle-inspector" }) } : null
                          }
                          onSwap={swapPanes}
                          onClose={closePane}
                          tool={activeTool}
                          onIntent={onIntent}
                          onRefuse={onRefuse}
                          onInserted={onInserted}
                          onAddFrame={addFirstFrame}
                          previewBoard={compare !== null && compare.boardId === model.board.id ? compare.board : null}
                          {...(compareCtx !== undefined ? { previewCtx: compareCtx } : {})}
                          onPreviewSelect={onPreviewSelect}
                          onEndPreview={endCompare}
                          agent={canvasFor(index, model)}
                          onAsk={askAgent}
                          {...(askReason !== undefined ? { askReason } : {})}
                          {...(focusIndex === index && !state.requestsOpen ? { renderOver: promptBar } : {})}
                          quotesOnly={quotesOnly.has(model.board.id)}
                          onShowAll={(id) => setQuotes(id, false)}
                          onAddCluster={addCluster}
                          flow={flowPanes[index]}
                          handoff={handoffPanes[index]}
                          onTurnOnFlow={(id) => setFlowOn((before) => new Set(before).add(id))}
                        />
                      </PaneSlot>
                    );
                  })}
                  <AppliedNotice
                    entries={notices.entries}
                    now={now}
                    reverting={reverting}
                    onShow={showActivity}
                    onRevert={(id) => void revertEdit(id)}
                    onHistory={() => setHistoryOpen(true)}
                    onDismiss={() => notices.dismiss()}
                    split={split}
                    hasBoard={(id) => boardsById.has(id)}
                  />
                  {both && !state.hintDismissed ? (
                    <div
                      role="status"
                      className="absolute top-3.5 left-1/2 z-20 flex h-8 max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-3 rounded-full border border-line bg-surface pr-1.5 pl-3.5 text-[12px] whitespace-nowrap text-ink-muted"
                    >
                      <span className="truncate">
                        Panels hidden · <b className="font-semibold text-ink">{KEY_MAP["layers-panel"].keys}</b> layers ·{" "}
                        <b className="font-semibold text-ink">{KEY_MAP["inspector-panel"].keys}</b> inspector ·{" "}
                        <b className="font-semibold text-ink">Esc</b> show both
                      </span>
                      <button
                        type="button"
                        aria-label="Dismiss hint"
                        onClick={() => dispatch({ type: "dismiss-hint" })}
                        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[14px] text-ink-muted hover:bg-ground"
                      >
                        ×
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
          {state.requestsOpen ? (
            <RequestsPanel
              thread={thread}
              now={now}
              broken={agentBroken}
              loaded={agent.state !== null}
              onReset={() => void agent.reset()}
              scope={promptScope}
              boardName={scopeBoardName}
              onRemoveScope={onRemoveScope}
              draft={draft}
              onDraft={setDraft}
              onSend={sendRequest}
              onRun={(id, model) => void agent.run(id, model)}
              onCancel={(id) => void agent.cancel(id)}
              onClear={agent.clearFinished}
              finished={agent.requests.filter((r) => !isOpen(r)).length}
              runInfo={follow.runInfo}
              showHint={agent.requests.some((r) => r.status === "queued") && !anyPickedUp(agent.state !== null && agent.state.status === "ok" ? agent.state.requests : [])}
              deciding={deciding}
              onAccept={(s) => void acceptSuggestion(s)}
              onDismiss={(s) => void dismissSuggestion(s)}
              onShow={(s) => showPart(s.boardId, s.nodeId)}
              reverting={reverting}
              onRevert={(id) => void revertEdit(id)}
              onClose={() => panelUi.close()}
              focusToken={panelUi.focusToken}
            />
          ) : state.inspectorCollapsed ? (
            <CollapsedStrip
              side="right"
              panelLabel="Inspector"
              title={`Inspector${located ? ` · ${labelFor(located.node)}` : ` · ${boardTitle(focusBoard)}`}`}
              keyId="inspector-panel"
              onExpand={() => dispatch({ type: "toggle-inspector" })}
            />
          ) : focusBoard.kind === "handoff" && located === null ? (
            <HandoffInspector
              row={rowOnBar}
              summary={handoffTotals}
              pack={rowOnBar === null ? null : handoffPack}
              prompt={rowOnBar === null || handoffPrompt === null ? null : { cut: handoffPrompt.cut, fullLength: handoffPrompt.fullLength }}
              note={rowOnBar === null ? null : handoffNoteText}
              onPreview={onRowPreview}
              onCopy={onRowCopy}
              onHandoff={onRowHandoff}
              pictures={rowOnBar === null ? null : handoffPictures}
              onOpenScreen={() => rowActs.current.open()}
              activity={handoffActivity}
              agentBroken={agentBroken !== null}
              now={now}
              reverting={reverting}
              onRevert={(id) => void revertEdit(id)}
              onCollapse={() => dispatch({ type: "toggle-inspector" })}
            />
          ) : (
            <InspectorFrame
              onCollapse={() => dispatch({ type: "toggle-inspector" })}
              tab={shownTab}
              onTab={setInspectorTab}
              suggested={suggested}
              {...(usageSlot !== undefined ? { usage: usageSlot } : {})}
              {...(linksSlot !== undefined ? { links: linksSlot } : {})}
              {...(checksSlot !== undefined ? { checks: checksSlot } : {})}
              {...(designLabel !== undefined ? { designLabel } : {})}
            >
              {flowInspector && focusReport !== null ? (
                <FlowInspector
                  project={project}
                  board={focusBoard}
                  report={focusReport}
                  picked={flowPicked}
                  selectedFlow={flowSelected}
                  arrow={flowArrow}
                  run={flowRun}
                  onAddArrow={(from, to) => connectSteps(focusBoard.id, from, to, false)}
                  rename={renameStep}
                  onSelectStep={flowStepSelection}
                  onSelectArrow={(a) => selectArrow(focusBoard.id, 0, a)}
                  onDeleteArrow={() => void deleteArrow()}
                  onSelectFlow={(artboardIndex) => {
                    const artboard = focusedModel?.artboards[artboardIndex];
                    const selection = artboard === undefined ? null : selectionFor(focusedModel?.artboards ?? [], artboardIndex, artboard);
                    if (selection !== null) select(focusBoard.id, selection, false);
                  }}
                  onOpenScreen={goToIn}
                  focusToken={focusToken}
                  focusRequest={focusRequest}
                  onFocusRequestHandled={() => setFocusRequest(null)}
                  recentEdits={
                    located === null || recent.length === 0 ? null : (
                      <RecentEdits key={`${focusBoard.id}\u0000${located.node.id}`} items={recent} now={now} reverting={reverting} onRevert={(id) => void revertEdit(id)} />
                    )
                  }
                />
              ) : (
              <InspectorPanel
                board={focusBoard}
                artboards={focusedModel?.artboards ?? []}
                located={located}
                ctx={ctx}
                measured={located ? measured[focusIndex] : null}
                onSelect={(selection, keepFocus) => select(focusBoard.id, selection, keepFocus !== true)}
                onClear={() => select(focusBoard.id, null, true)}
                focusToken={focusToken}
                layerCount={focusedModel?.layerCount}
                send={editing.send}
                canUndo={editing.history.undo !== null}
                focusRequest={focusRequest}
                onFocusRequestHandled={() => setFocusRequest(null)}
                usageOf={usageOf}
                onGoToComponent={goToComponent}
                research={researchSlot}
                overviewExtra={overviewExtra}
                recentEdits={
                  located === null || recent.length === 0 ? null : (
                    <RecentEdits key={`${focusBoard.id}\u0000${located.node.id}`} items={recent} now={now} reverting={reverting} onRevert={(id) => void revertEdit(id)} />
                  )
                }
              />
              )}
            </InspectorFrame>
          )}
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
          onRevert={(id) => revertEdit(id)}
          onGoTo={(entry, nodeId) => {
            setHistoryOpen(false);
            goToPart(entry.boardId, nodeId);
          }}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}
      {handoffOpen && handoffRow !== null ? (
        <HandoffDialog
          project={project}
          projectPath={path}
          rows={handoffAll}
          initialKey={handoffRow.key}
          index={components}
          copy={copyText}
          onClose={() => setHandoffOpen(false)}
        />
      ) : null}
      {promptDialog !== null && handoffRow !== null && handoffPrompt !== null ? (
        <PromptDialog
          key={handoffRow.key}
          name={handoffRow.name}
          text={handoffPrompt.text}
          cut={handoffPrompt.cut}
          fullLength={handoffPrompt.fullLength}
          refused={promptDialog.refused}
          onCopy={() => copyText(handoffPrompt.text)}
          onClose={() => setPromptDialog(null)}
        />
      ) : null}
      {newBoard !== null ? (
        <NewBoardDialog
          initialKind={newBoard}
          onCreate={async (kind, name) => (await editing.createBoard(kind, name)) !== null}
          onClose={() => setNewBoard(null)}
        />
      ) : null}
    </div>
  );
}

/** Sizes one pane: the first takes its share of the width in split view, the second the rest, with a separator between. */
function PaneSlot({
  index,
  split,
  ratio,
  box,
  dispatch,
  children,
}: {
  index: PaneIndex;
  split: boolean;
  ratio: number;
  box: React.RefObject<HTMLDivElement | null>;
  dispatch: (action: { type: "set-ratio"; ratio: number }) => void;
  children: React.ReactNode;
}) {
  const style = !split
    ? { flex: "1 1 0%" }
    : index === 0
      ? { flex: `0 1 calc((100% - 12px) * ${ratio})`, minWidth: 280 }
      : { flex: "1 1 0%", minWidth: 280 };
  return (
    <>
      <div className="flex min-h-0 min-w-0" style={style}>
        {children}
      </div>
      {split && index === 0 ? (
        <Separator ratio={ratio} containerRef={box} onRatio={(r) => dispatch({ type: "set-ratio", ratio: r })} />
      ) : null}
    </>
  );
}

import type { Board, BoardKind } from "@atelier/schema";
import type { Selection } from "../canvas/selection.ts";

/** Pure state of the board workspace: which boards are open, how they are laid out, what is collapsed. No React here. */

export type PaneIndex = 0 | 1;
export type LayoutMode = "single" | "split";
export type LeftTab = "layers" | "assets";
/** The tools that work today. The strip shows more, but those are disabled. */
export type ToolId = "move" | "hand" | "frame" | "shape" | "text";

export const MIN_RATIO = 0.1;
export const MAX_RATIO = 0.9;

export type WorkspaceState = {
  /** Open tabs, as board ids, in tab order. */
  tabs: string[];
  layout: LayoutMode;
  /** The board in each pane. The second is null unless the layout is split. */
  panes: [string, string | null];
  /** Share of the width the first pane takes in split view. */
  ratio: number;
  focus: PaneIndex;
  layersCollapsed: boolean;
  inspectorCollapsed: boolean;
  /** The Requests panel is open: it takes the inspector's place, whatever the board. */
  requestsOpen: boolean;
  hintDismissed: boolean;
  tool: ToolId;
  leftTab: LeftTab;
  /** What is selected, by board id. A board is in one pane at a time, so this is also per pane. */
  selections: Record<string, Selection | null>;
};

/** The parts that are remembered between visits (together with each board's viewport). */
export type RememberedState = Pick<
  WorkspaceState,
  "tabs" | "layout" | "panes" | "ratio" | "layersCollapsed" | "inspectorCollapsed" | "requestsOpen" | "hintDismissed"
>;

export type BoardRef = Pick<Board, "id" | "kind">;

export type WorkspaceAction =
  | { type: "open-board"; boardId: string; beside?: boolean }
  | { type: "close-tab"; boardId: string }
  | { type: "set-layout"; layout: LayoutMode; boardIds: string[] }
  | { type: "focus-pane"; pane: PaneIndex }
  | { type: "close-pane"; pane: PaneIndex }
  | { type: "swap-panes" }
  | { type: "set-ratio"; ratio: number }
  | { type: "toggle-layers" }
  | { type: "toggle-inspector" }
  | { type: "set-requests"; open: boolean }
  | { type: "show-panels" }
  | { type: "dismiss-hint" }
  | { type: "set-tool"; tool: ToolId }
  | { type: "set-left-tab"; tab: LeftTab }
  | { type: "select"; boardId: string; selection: Selection | null }
  /** The project changed: drop boards that are gone. */
  | { type: "reconcile"; boardIds: string[] };

/** The order the first board of each kind is opened in when nothing was remembered. */
const KIND_ORDER: BoardKind[] = ["screens", "components", "research", "flow", "handoff"];

export const clampRatio = (ratio: number): number =>
  Number.isFinite(ratio) ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio)) : 0.5;

/** A value of a record the file or storage may have filled: only the record's own keys count. */
export const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

export function defaultTabs(boards: readonly BoardRef[]): string[] {
  const tabs: string[] = [];
  for (const kind of KIND_ORDER) {
    const first = boards.find((b) => b.kind === kind);
    if (first) tabs.push(first.id);
  }
  return tabs;
}

export const focusedBoardId = (state: WorkspaceState): string =>
  state.layout === "split" && state.focus === 1 && state.panes[1] !== null ? state.panes[1] : state.panes[0];

/** The board ids on screen, one or two. */
export const visibleBoardIds = (state: WorkspaceState): string[] =>
  state.layout === "split" && state.panes[1] !== null ? [state.panes[0], state.panes[1]] : [state.panes[0]];

export const sameSelection = (a: Selection | null, b: Selection | null): boolean =>
  a === b || (a !== null && b !== null && a.id === b.id && a.artboardId === b.artboardId && a.artboardIndex === b.artboardIndex && a.state === b.state);

const withTab = (tabs: string[], id: string): string[] => (tabs.includes(id) ? tabs : [...tabs, id]);

/** A tab to show in place of a closed one: the one before it, else the one after, never one in `exclude`. */
function replacementFor(tabs: string[], removedAt: number, exclude: (string | null)[]): string | null {
  for (let i = removedAt - 1; i >= 0; i--) if (!exclude.includes(tabs[i]!)) return tabs[i]!;
  for (let i = removedAt; i < tabs.length; i++) if (!exclude.includes(tabs[i]!)) return tabs[i]!;
  return null;
}

/**
 * The starting state: what was remembered (minus boards that are gone), else the default tabs, and always with
 * the board that was asked for open and focused.
 */
export function initWorkspace(
  boards: readonly BoardRef[],
  openedId: string,
  remembered: RememberedState | null,
): WorkspaceState {
  const ids = boards.map((b) => b.id);
  const known = (id: string) => ids.includes(id);
  let tabs = remembered ? remembered.tabs.filter(known) : [];
  if (tabs.length === 0) tabs = defaultTabs(boards);
  let layout: LayoutMode = "single";
  let panes: [string, string | null] = [tabs[0] ?? openedId, null];
  let ratio = 0.5;
  if (remembered) {
    ratio = clampRatio(remembered.ratio);
    const first = known(remembered.panes[0]) ? remembered.panes[0] : null;
    const second = remembered.panes[1] !== null && known(remembered.panes[1]) ? remembered.panes[1] : null;
    if (first !== null) {
      panes = [first, null];
      if (remembered.layout === "split" && second !== null && second !== first) {
        layout = "split";
        panes = [first, second];
      }
    }
  }
  const base: WorkspaceState = {
    tabs: [...new Set([...tabs, ...panes.filter((p): p is string => p !== null && known(p))])],
    layout,
    panes,
    ratio,
    focus: 0,
    layersCollapsed: remembered?.layersCollapsed ?? false,
    inspectorCollapsed: remembered?.inspectorCollapsed ?? false,
    requestsOpen: remembered?.requestsOpen ?? false,
    hintDismissed: remembered?.hintDismissed ?? false,
    tool: "move",
    leftTab: "layers",
    selections: {},
  };
  // A board that isn't in the project can't be opened; the screen then says it is gone.
  return known(openedId) ? workspaceReducer(base, { type: "open-board", boardId: openedId }) : base;
}

export function rememberedOf(state: WorkspaceState): RememberedState {
  return {
    tabs: state.tabs,
    layout: state.layout,
    panes: state.panes,
    ratio: state.ratio,
    layersCollapsed: state.layersCollapsed,
    inspectorCollapsed: state.inspectorCollapsed,
    requestsOpen: state.requestsOpen,
    hintDismissed: state.hintDismissed,
  };
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "open-board": {
      const id = action.boardId;
      const tabs = withTab(state.tabs, id);
      const [first, second] = state.panes;
      if (action.beside === true) {
        const here = focusedBoardId(state);
        if (id === here) return tabs === state.tabs ? state : { ...state, tabs };
        // In the other pane. With one pane showing, that means going to split view.
        if (state.layout === "single") return { ...state, tabs, layout: "split", panes: [first, id], focus: 0 };
        const other: PaneIndex = state.focus === 0 ? 1 : 0;
        const panes: [string, string | null] = other === 1 ? [first, id] : [id, second];
        return { ...state, tabs, panes };
      }
      if (state.layout === "split") {
        // A board is in one pane at a time: asking for one that is showing just moves focus to it.
        if (first === id) return state.focus === 0 && tabs === state.tabs ? state : { ...state, tabs, focus: 0 };
        if (second === id) return state.focus === 1 && tabs === state.tabs ? state : { ...state, tabs, focus: 1 };
        return { ...state, tabs, panes: state.focus === 1 ? [first, id] : [id, second] };
      }
      if (first === id && tabs === state.tabs) return state;
      return { ...state, tabs, panes: [id, null], focus: 0 };
    }

    case "close-tab": {
      const at = state.tabs.indexOf(action.boardId);
      if (at === -1 || state.tabs.length <= 1) return state;
      const tabs = state.tabs.filter((t) => t !== action.boardId);
      const [first, second] = state.panes;
      let { layout, focus } = state;
      let panes: [string, string | null] = [first, second];
      if (first === action.boardId) {
        const next = replacementFor(state.tabs, at, [action.boardId, second]);
        if (next === null && second !== null) {
          // Nothing else to show beside it: the other pane takes the whole space.
          panes = [second, null];
          layout = "single";
          focus = 0;
        } else {
          panes = [next ?? first, second];
        }
      } else if (second === action.boardId) {
        const next = replacementFor(state.tabs, at, [action.boardId, first]);
        if (next === null) {
          panes = [first, null];
          layout = "single";
          focus = 0;
        } else {
          panes = [first, next];
        }
      }
      const selections = { ...state.selections };
      Reflect.deleteProperty(selections, action.boardId);
      return { ...state, tabs, panes, layout, focus, selections };
    }

    case "set-layout": {
      if (action.layout === state.layout) return state;
      if (action.layout === "single") {
        return { ...state, layout: "single", panes: [focusedBoardId(state), null], focus: 0 };
      }
      const first = state.panes[0];
      const at = state.tabs.indexOf(first);
      const candidates = [...state.tabs.slice(at + 1), ...state.tabs.slice(0, Math.max(at, 0)), ...action.boardIds];
      const other = candidates.find((id) => id !== first && action.boardIds.includes(id));
      if (other === undefined) return state; // only one board in the whole project
      return { ...state, layout: "split", panes: [first, other], tabs: withTab(state.tabs, other), focus: 0 };
    }

    case "focus-pane": {
      if (action.pane === 1 && (state.layout !== "split" || state.panes[1] === null)) return state;
      return state.focus === action.pane ? state : { ...state, focus: action.pane };
    }

    case "close-pane": {
      if (state.layout !== "split" || state.panes[1] === null) return state;
      const keep = action.pane === 0 ? state.panes[1] : state.panes[0];
      return { ...state, layout: "single", panes: [keep, null], focus: 0 };
    }

    case "swap-panes": {
      if (state.layout !== "split" || state.panes[1] === null) return state;
      return { ...state, panes: [state.panes[1], state.panes[0]], focus: state.focus === 0 ? 1 : 0 };
    }

    case "set-ratio": {
      const ratio = clampRatio(action.ratio);
      return ratio === state.ratio ? state : { ...state, ratio };
    }

    case "toggle-layers":
      return { ...state, layersCollapsed: !state.layersCollapsed };
    case "toggle-inspector":
      return { ...state, inspectorCollapsed: !state.inspectorCollapsed };
    case "set-requests":
      return state.requestsOpen === action.open ? state : { ...state, requestsOpen: action.open };
    case "show-panels":
      return state.layersCollapsed || state.inspectorCollapsed ? { ...state, layersCollapsed: false, inspectorCollapsed: false } : state;
    case "dismiss-hint":
      return state.hintDismissed ? state : { ...state, hintDismissed: true };
    case "set-tool":
      return state.tool === action.tool ? state : { ...state, tool: action.tool };
    case "set-left-tab":
      return state.leftTab === action.tab ? state : { ...state, leftTab: action.tab };

    case "select": {
      const before = own(state.selections, action.boardId) ?? null;
      if (sameSelection(before, action.selection)) return state;
      return { ...state, selections: { ...state.selections, [action.boardId]: action.selection } };
    }

    case "reconcile": {
      const known = new Set(action.boardIds);
      const tabs = state.tabs.filter((t) => known.has(t));
      let { layout, focus } = state;
      let [first, second] = state.panes;
      if (!known.has(first)) {
        const next = tabs.find((t) => t !== second) ?? null;
        if (next === null && second !== null && known.has(second)) {
          first = second;
          second = null;
          layout = "single";
          focus = 0;
        } else if (next !== null) {
          first = next;
        } // else: nothing left; the workspace says the board is gone
      }
      if (second !== null && (!known.has(second) || second === first)) {
        second = null;
        layout = "single";
        focus = 0;
      }
      const shown = [first, second].filter((p): p is string => p !== null && known.has(p));
      const selections: Record<string, Selection | null> = {};
      for (const [id, value] of Object.entries(state.selections)) if (known.has(id)) selections[id] = value;
      const nextTabs = [...new Set([...tabs, ...shown])];
      const unchanged =
        nextTabs.length === state.tabs.length &&
        nextTabs.every((t, i) => t === state.tabs[i]) &&
        first === state.panes[0] &&
        second === state.panes[1] &&
        Object.keys(selections).length === Object.keys(state.selections).length;
      if (unchanged) return state;
      return { ...state, tabs: nextTabs, panes: [first, second], layout, focus, selections };
    }
  }
}

import type { Board, FlowEdge, Node, Project, ScreenRef } from "./project.ts";
import { artboardsOf, flowsOf } from "./tree.ts";

// What a flow board holds and what is wrong with it. This file is the one place that says what a flow, a step, an
// arrow and a "designed" step are; the canvas, the layers, the inspector, the counts and the checks all read it.
//
// The rule, in short:
//   - A child of the board's root is one flow (when the root has no frame children, the root itself is the one flow).
//     The direct children of a flow are its steps. This is `flowsOf`, which the edit engine uses too, so an arrow the
//     engine accepts is an arrow drawn here.
//   - An id that was already used by an earlier step (in this flow or another) belongs to that earlier step. The later
//     step is drawn but takes no part in arrows or checks.
//   - An arrow counts when both ends are different steps of the same flow, and no earlier arrow joins the same two.
//     Anything else in `board.flow.edges` is ignored, never an error.
//   - A step is "designed" only when the screen it links to exists (an artboard of a board of kind "screens") and has
//     content. Anything else is "missing".
//
// The file is untrusted: nothing here throws on odd data, nothing recurses, and every table keyed by an id from the
// file is a Map (so an id like "__proto__" is an ordinary key).

export type ScreenGap = "none" | "gone" | "empty";

export type FlowStep = {
  node: Node;
  id: string;
  /** Position among the flow's step nodes (0-based), duplicates included: the order the layers show. */
  position: number;
  name: string;
  /** The screen this step links to, as saved, or null. */
  screen: ScreenRef | null;
  /** "designed": the screen exists and has content. */
  status: "designed" | "missing";
  /** Why the step is missing: nothing linked, the linked screen is gone, or it has nothing on it. Null when designed. */
  gap: ScreenGap | null;
  /** The id was used by an earlier step: drawn, but ignored by arrows and checks. */
  duplicate: boolean;
};

export type FlowArrow = {
  /** Index in `board.flow.edges`; with the id it names the arrow. */
  index: number;
  edge: FlowEdge;
  id: string;
  from: string;
  to: string;
  kind: "next" | "return";
  label: string;
};

export type FlowWarningKind = "orphan" | "unreachable" | "dead-end" | "missing-screen";

export type FlowWarning = {
  kind: FlowWarningKind;
  stepId: string;
  stepName: string;
  /** Position of the flow in `flows`. */
  flowIndex: number;
};

export type FlowCheckId = "reachable" | "orphans" | "dead-ends" | "missing-screens";

export type FlowCheckRow = {
  id: FlowCheckId;
  /** What the row says, with the real names, e.g. "1 dead end: Empty basket". */
  text: string;
  status: "pass" | "warning";
  /** Names of the steps that are the problem. */
  names: string[];
  stepIds: string[];
};

export type FlowReport = {
  artboard: Node;
  /** Position among the board's artboards. */
  artboardIndex: number;
  name: string;
  steps: FlowStep[];
  /** The arrows that count (see the rule above), in file order. */
  arrows: FlowArrow[];
  /** The first step: no arrow comes in and some goes out (the first such one). Null when there are no arrows. */
  start: string | null;
  /** From the start, the first arrow that is not a return and goes to a step not yet on the path, again and again. */
  mainPath: string[];
  /** The normal end: where the main path stops. */
  end: string | null;
  reachable: ReadonlySet<string>;
  warnings: FlowWarning[];
  checks: FlowCheckRow[];
};

export type BoardFlowReport = {
  flows: FlowReport[];
  /** Every step node of the board, duplicates included. */
  stepCount: number;
  /** All the warnings of the board: the number on the Checks tab, the pills and the footer all read this list. */
  warnings: FlowWarning[];
  checks: FlowCheckRow[];
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** A step's name for people: its own name, else "Unnamed step". Never empty. */
export function stepName(node: unknown): string {
  const name = isRecord(node) ? text(node["name"]).trim() : "";
  return name === "" ? "Unnamed step" : name;
}

/** An artboard has content when it holds a part, some text, or is a component. An empty frame is not a drawn screen. */
export function hasContent(node: unknown): boolean {
  if (!isRecord(node)) return false;
  const children = node["children"];
  return (Array.isArray(children) && children.length > 0) || text(node["text"]).trim() !== "" || node["type"] === "component";
}

type Look = { artboards: Map<string, Node>; kind: string };

function screenLookup(project: Project): (boardId: string) => Look | null {
  const cache = new Map<string, Look | null>();
  return (boardId) => {
    if (cache.has(boardId)) return cache.get(boardId) ?? null;
    const board = Array.isArray(project?.boards) ? project.boards.find((b) => isRecord(b) && b.id === boardId) : undefined;
    let look: Look | null = null;
    if (board !== undefined && board.kind === "screens") {
      const artboards = new Map<string, Node>();
      // Several artboards with one id: the first is the one a link means (as the engine finds nodes).
      for (const a of artboardsOf(board)) if (typeof a.id === "string" && !artboards.has(a.id)) artboards.set(a.id, a);
      look = { artboards, kind: board.kind };
    }
    cache.set(boardId, look);
    return look;
  };
}

function ownScreen(board: Board, stepId: string): ScreenRef | null {
  const screens: unknown = board.flow?.screens;
  if (!isRecord(screens) || !Object.hasOwn(screens, stepId)) return null;
  const ref = screens[stepId];
  return isRecord(ref) && typeof ref["boardId"] === "string" && typeof ref["nodeId"] === "string" ? { boardId: ref["boardId"], nodeId: ref["nodeId"] } : null;
}

/** Whether the screen a step links to is there and has content. Also what a screen picker should say about a link. */
export function screenStatus(project: Project, ref: ScreenRef | null): { status: "designed" | "missing"; gap: ScreenGap | null } {
  if (ref === null) return { status: "missing", gap: "none" };
  const artboard = screenLookup(project)(ref.boardId)?.artboards.get(ref.nodeId);
  if (artboard === undefined) return { status: "missing", gap: "gone" };
  return hasContent(artboard) ? { status: "designed", gap: null } : { status: "missing", gap: "empty" };
}

export function screenGapWords(gap: ScreenGap): string {
  return gap === "none" ? "No screen yet" : gap === "gone" ? "The linked screen is no longer on its board" : "The linked screen has nothing on it";
}

/** Whether a flow board with nothing on its root has any flows to draw. */
function emptyFlowRoot(board: Board): boolean {
  const kids = (board as { root?: { children?: unknown } } | null)?.root?.children;
  return !Array.isArray(kids) || kids.length === 0;
}

/**
 * The flows of a board and their steps, by the rule above, and nothing else: no arrows, no checks. It is the one answer
 * to "what is a flow here" for the layers, the counts and the checks. Other kinds of board have none.
 */
export function readFlows(board: Board): Array<{ artboard: Node; artboardIndex: number; steps: Array<{ node: Node; id: string; position: number; duplicate: boolean }> }> {
  if (!isRecord(board) || board.kind !== "flow" || emptyFlowRoot(board)) return [];
  const owner = new Set<string>();
  return flowsOf(board).map(({ artboard, steps }, artboardIndex) => ({
    artboard,
    artboardIndex,
    steps: steps.flatMap((node, position) => {
      const id = node.id;
      if (typeof id !== "string") return [];
      const duplicate = owner.has(id);
      owner.add(id);
      return [{ node, id, position, duplicate }];
    }),
  }));
}

/** "2 steps · 1 flow": the layers footer. */
export function flowCountsLine(report: Pick<BoardFlowReport, "flows" | "stepCount">): string {
  const s = report.stepCount;
  const f = report.flows.length;
  return `${s} ${s === 1 ? "step" : "steps"} · ${f} ${f === 1 ? "flow" : "flows"}`;
}

function listNames(names: string[]): string {
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function rows(warnings: FlowWarning[]): FlowCheckRow[] {
  const of = (kinds: FlowWarningKind[]) => warnings.filter((w) => kinds.includes(w.kind));
  const make = (id: FlowCheckId, kinds: FlowWarningKind[], pass: string, found: (n: number) => string): FlowCheckRow => {
    const hit = of(kinds);
    const names = hit.map((w) => w.stepName);
    return {
      id,
      status: hit.length === 0 ? "pass" : "warning",
      text: hit.length === 0 ? pass : `${found(hit.length)}: ${listNames(names)}`,
      names,
      stepIds: hit.map((w) => w.stepId),
    };
  };
  return [
    make("reachable", ["unreachable"], "Every step can be reached", (n) => `${count(n, "step", "steps")} can't be reached from the start`),
    make("orphans", ["orphan"], "No step is left on its own", (n) => `${count(n, "step", "steps")} with no arrows`),
    make("dead-ends", ["dead-end"], "No dead ends", (n) => count(n, "dead end", "dead ends")),
    make("missing-screens", ["missing-screen"], "Every step has a screen", (n) => count(n, "missing screen", "missing screens")),
  ];
}

/**
 * The flows of a board with their arrows, their main path and everything that is wrong. `project` is needed for the
 * screens the steps link to (for Compare, pass the project with the previewed board in place of the real one).
 *
 * Each step has at most one warning from the arrows: no arrows at all (orphan), not reachable from the start, or no way
 * on (dead end). A dead end is only a step that is reachable, has a screen and is not where the main path normally
 * stops. A missing screen is a warning of its own and is never also called a dead end.
 */
export function checkFlows(project: Project, board: Board): BoardFlowReport {
  const groups = readFlows(board);
  const edges: unknown = isRecord(board) && isRecord(board.flow) ? board.flow["edges"] : undefined;
  const edgeList: unknown[] = Array.isArray(edges) ? edges : [];

  // Which flow owns each step id (the first step with it).
  const flowOf = new Map<string, number>();
  groups.forEach((g, fi) => {
    for (const s of g.steps) if (!s.duplicate && !flowOf.has(s.id)) flowOf.set(s.id, fi);
  });

  const arrowsByFlow: FlowArrow[][] = groups.map(() => []);
  const pairs = new Set<string>();
  edgeList.forEach((raw, index) => {
    if (!isRecord(raw)) return;
    const from = raw["from"];
    const to = raw["to"];
    if (typeof from !== "string" || typeof to !== "string" || from === to) return;
    const a = flowOf.get(from);
    const b = flowOf.get(to);
    if (a === undefined || a !== b) return;
    // A string key from two ids: ids can hold any character, so length-prefix the first.
    const pair = `${from.length}:${from}${to}@${a}`;
    if (pairs.has(pair)) return;
    pairs.add(pair);
    arrowsByFlow[a]!.push({
      index,
      edge: raw as unknown as FlowEdge,
      id: text(raw["id"]),
      from,
      to,
      kind: raw["kind"] === "return" ? "return" : "next",
      label: text(raw["label"]),
    });
  });

  const flows: FlowReport[] = groups.map((g, flowIndex) => {
    const steps: FlowStep[] = g.steps.map((s) => {
      const ref = s.duplicate ? null : ownScreen(board, s.id);
      const shown = screenStatus(project, ref);
      return { node: s.node, id: s.id, position: s.position, name: stepName(s.node), screen: ref, status: shown.status, gap: shown.gap, duplicate: s.duplicate };
    });
    const live = steps.filter((s) => !s.duplicate);
    const arrows = arrowsByFlow[flowIndex]!;
    const out = new Map<string, FlowArrow[]>();
    const incoming = new Set<string>();
    for (const a of arrows) {
      const list = out.get(a.from);
      if (list) list.push(a);
      else out.set(a.from, [a]);
      incoming.add(a.to);
    }
    const connected = (id: string) => out.has(id) || incoming.has(id);

    // The start: nothing comes in and something goes out; else (everything is in a loop) the first that goes out.
    const withOut = live.filter((s) => out.has(s.id));
    const start = (withOut.find((s) => !incoming.has(s.id)) ?? withOut[0])?.id ?? null;

    const mainPath: string[] = [];
    if (start !== null) {
      const onPath = new Set<string>();
      let at: string | null = start;
      while (at !== null) {
        mainPath.push(at);
        onPath.add(at);
        const next: FlowArrow | undefined = (out.get(at) ?? []).find((a) => a.kind !== "return" && !onPath.has(a.to));
        at = next === undefined ? null : next.to;
      }
    }
    const end = mainPath.length > 0 ? mainPath[mainPath.length - 1]! : null;

    const reachable = new Set<string>();
    if (start !== null) {
      reachable.add(start);
      const queue = [start];
      for (let i = 0; i < queue.length; i++) {
        for (const a of out.get(queue[i]!) ?? []) {
          if (reachable.has(a.to)) continue;
          reachable.add(a.to);
          queue.push(a.to);
        }
      }
    }

    const warnings: FlowWarning[] = [];
    const warn = (kind: FlowWarningKind, s: FlowStep) => warnings.push({ kind, stepId: s.id, stepName: s.name, flowIndex });
    for (const s of live) {
      if (!connected(s.id)) {
        // One step on its own is not a loose end: there is nothing to join it to.
        if (live.length > 1) warn("orphan", s);
      } else if (start !== null && !reachable.has(s.id)) {
        warn("unreachable", s);
      } else if (!out.has(s.id) && s.id !== end && s.status === "designed") {
        warn("dead-end", s);
      }
      if (s.status === "missing") warn("missing-screen", s);
    }
    return { artboard: g.artboard, artboardIndex: g.artboardIndex, name: stepName(g.artboard) === "Unnamed step" ? "Unnamed flow" : stepName(g.artboard), steps, arrows, start, mainPath, end, reachable, warnings, checks: rows(warnings) };
  });

  const warnings = flows.flatMap((f) => f.warnings);
  return {
    flows,
    stepCount: flows.reduce((n, f) => n + f.steps.length, 0),
    warnings,
    checks: rows(warnings),
  };
}

/** The arrow's own words: "Pay to Card refused, labelled Refused". Used as its accessible name. */
export function arrowWords(arrow: Pick<FlowArrow, "label" | "kind">, fromName: string, toName: string): string {
  const base = `${arrow.kind === "return" ? "Return arrow" : "Arrow"} from ${fromName} to ${toName}`;
  return arrow.label.trim() === "" ? base : `${base}, labelled ${arrow.label.trim()}`;
}

/** What a warning says in a short pill under its step. */
export function warningPill(kind: FlowWarningKind): string {
  switch (kind) {
    case "orphan":
      return "Not joined to anything";
    case "unreachable":
      return "Not reachable from the start";
    case "dead-end":
      return "Dead end · no way on";
    case "missing-screen":
      return "Screen missing";
  }
}

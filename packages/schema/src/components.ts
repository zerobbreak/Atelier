import type { Board, Node, Project } from "./project.ts";
import { artboardsOf, walkNodes } from "./tree.ts";

// Components, as the project already holds them: an artboard on a board of kind "components" is a component, and its
// direct children (frames) are its variants. An instance is a node of type "component" whose `component.ref` names it.
// Everything here is pure and reads untrusted data: nothing throws on odd input, nothing recurses without a limit, and
// every lookup by an id or a name goes through a Map or Object.hasOwn, so "__proto__" and "constructor" are just names.

/** How many components deep one instance may draw (an instance inside a component that is inside an instance...). */
export const MAX_INSTANCE_DEPTH = 6;
/** The most parts all the instances of one drawn artboard may add together. */
export const MAX_INSTANCE_PARTS = 5000;
/** The most components, and the most instances, one project is read for. */
export const MAX_COMPONENTS = 2000;
export const MAX_INSTANCES = 10_000;
/** Detach copies at most this many parts. */
export const MAX_DETACH_PARTS = 2000;

export const NODE_STATES = ["hover", "focus", "disabled", "loading", "empty", "error"] as const;
export type NodeStateName = (typeof NODE_STATES)[number];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNodeLike = (v: unknown): v is Node => isRecord(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A node's name for people: its name, else its id. */
function nameOf(node: Node): string {
  const name = str(node.name).trim();
  return name !== "" ? name : str(node.id);
}

function kidsOf(node: Node): Node[] {
  const c = (node as { children?: unknown }).children;
  return Array.isArray(c) ? c.filter(isNodeLike) : [];
}

// ---- the components of a project ----

export type ComponentVariant = { id: string; name: string; node: Node };

export type ComponentInfo = {
  /** The artboard's id. */
  id: string;
  /** The artboard's name, as written ("Button / Primary"). */
  name: string;
  /** The name before " / ", or "" when there is none. */
  group: string;
  boardId: string;
  boardName: string;
  artboardIndex: number;
  artboard: Node;
  /** Its direct child frames, in order; an artboard with none has one variant: itself. */
  variants: ComponentVariant[];
};

export type ComponentIndex = {
  components: ComponentInfo[];
  byId: Map<string, ComponentInfo[]>;
  byName: Map<string, ComponentInfo[]>;
};

/** The group of a name: what is before the first " / ". */
export function groupOf(name: string): string {
  const at = name.indexOf(" / ");
  return at > 0 ? name.slice(0, at).trim() : "";
}

function variantsOf(artboard: Node): ComponentVariant[] {
  const frames = kidsOf(artboard).filter((k) => k.type === "frame");
  const nodes = frames.length > 0 ? frames : [artboard];
  return nodes.map((node) => ({ id: str(node.id), name: nameOf(node), node }));
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Every artboard of every board of kind "components", with its group and variants. */
export function componentsOf(project: Project): ComponentInfo[] {
  const out: ComponentInfo[] = [];
  const boards: unknown = (project as { boards?: unknown } | null)?.boards;
  if (!Array.isArray(boards)) return out;
  for (const board of boards as Board[]) {
    if (!isRecord(board) || board.kind !== "components") continue;
    const artboards = artboardsOf(board);
    // A board with nothing on it has no components: its empty root is not one.
    const root = board.root as unknown;
    if (artboards.length === 1 && artboards[0] === root && kidsOf(root as Node).length === 0 && str((root as Node).text) === "") continue;
    for (let i = 0; i < artboards.length; i++) {
      const artboard = artboards[i]!;
      if (out.length >= MAX_COMPONENTS) return out;
      const name = nameOf(artboard);
      out.push({
        id: str(artboard.id),
        name,
        group: groupOf(name),
        boardId: str(board.id),
        boardName: str(board.name).trim() === "" ? "Untitled board" : str(board.name),
        artboardIndex: i,
        artboard,
        variants: variantsOf(artboard),
      });
    }
  }
  return out;
}

/** The components by id and by exact name. Build it once per project, then look up as often as needed. */
export function buildComponentIndex(project: Project): ComponentIndex {
  const components = componentsOf(project);
  const byId = new Map<string, ComponentInfo[]>();
  const byName = new Map<string, ComponentInfo[]>();
  for (const c of components) {
    if (c.id !== "") push(byId, c.id, c);
    push(byName, str(c.artboard.name), c);
  }
  return { components, byId, byName };
}

type Source = Project | ComponentIndex;
const asIndex = (source: Source): ComponentIndex => ("byName" in source && "byId" in source ? source : buildComponentIndex(source));

export type Resolved =
  | { ok: true; component: ComponentInfo; variant: ComponentVariant; /** Set when the asked-for variant was missing and the first one is shown. */ note?: string }
  | { ok: false; reason: string };

const shown = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);

/** Finds a component by artboard id, then by exact name. Two with the same id or the same name is a reason, never a guess. */
export function findComponent(source: Source, ref: string): { ok: true; component: ComponentInfo } | { ok: false; reason: string } {
  const index = asIndex(source);
  if (ref === "") return { ok: false, reason: "This component has no name to look up." };
  const byId = index.byId.get(ref);
  if (byId !== undefined) {
    return byId.length === 1
      ? { ok: true, component: byId[0]! }
      : { ok: false, reason: `More than one component has the id "${shown(ref)}", so Atelier can't tell which one is meant.` };
  }
  const byName = index.byName.get(ref);
  if (byName === undefined) return { ok: false, reason: `No component is called "${shown(ref)}" on a Components board.` };
  return byName.length === 1
    ? { ok: true, component: byName[0]! }
    : { ok: false, reason: `More than one component is called "${shown(ref)}", so Atelier can't tell which one is meant.` };
}

/** The component an instance names, and the variant to draw: by id, then by name; a missing one falls back to the first. */
export function resolveComponent(source: Source, ref: string, variant?: string): Resolved {
  const found = findComponent(source, ref);
  if (!found.ok) return found;
  const { component } = found;
  const first = component.variants[0];
  if (first === undefined) return { ok: false, reason: `"${shown(component.name)}" has nothing to draw.` };
  if (variant === undefined || variant === "") return { ok: true, component, variant: first };
  const hit = component.variants.find((v) => v.id === variant) ?? component.variants.find((v) => v.name === variant);
  if (hit !== undefined) return { ok: true, component, variant: hit };
  return { ok: true, component, variant: first, note: `"${shown(component.name)}" has no variant "${shown(variant)}", so "${shown(first.name)}" is drawn.` };
}

/** The reference an instance holds, or null for a node that isn't an instance. */
export function instanceRef(node: unknown): { ref: string; variant: string | undefined } | null {
  if (!isRecord(node) || node["type"] !== "component") return null;
  const c = node["component"];
  if (!isRecord(c)) return { ref: "", variant: undefined };
  return { ref: str(c["ref"]), variant: typeof c["variant"] === "string" ? c["variant"] : undefined };
}

export type ComponentInstance = {
  boardId: string;
  boardName: string;
  artboardId: string;
  artboardName: string;
  artboardIndex: number;
  node: Node;
};

/** Every instance in the project, grouped by the component it names (one pass; the same resolver the drawing uses). */
export function instancesByComponent(project: Project, indexIn?: ComponentIndex): Map<ComponentInfo, ComponentInstance[]> {
  const index = indexIn ?? buildComponentIndex(project);
  const out = new Map<ComponentInfo, ComponentInstance[]>();
  let seen = 0;
  const boards: unknown = (project as { boards?: unknown } | null)?.boards;
  if (!Array.isArray(boards)) return out;
  for (const board of boards as Board[]) {
    if (!isRecord(board) || !isRecord(board.root)) continue;
    const artboards = artboardsOf(board);
    for (let artboardIndex = 0; artboardIndex < artboards.length; artboardIndex++) {
      const artboard = artboards[artboardIndex]!;
      for (const { node } of walkNodes(artboard)) {
        const held = instanceRef(node);
        if (held === null) continue;
        const r = resolveComponent(index, held.ref, held.variant);
        if (!r.ok) continue;
        if (++seen > MAX_INSTANCES) return out;
        push(out, r.component, {
          boardId: str(board.id),
          boardName: str(board.name).trim() === "" ? "Untitled board" : str(board.name),
          artboardId: str(artboard.id),
          artboardName: nameOf(artboard),
          artboardIndex,
          node,
        });
      }
    }
  }
  return out;
}

/** Every node that points at the component (an artboard id, or a ComponentInfo), with its board and artboard. */
export function instancesOf(project: Project, component: string | ComponentInfo, indexIn?: ComponentIndex): ComponentInstance[] {
  const index = indexIn ?? buildComponentIndex(project);
  let info: ComponentInfo | undefined;
  if (typeof component === "string") {
    const list = index.byId.get(component);
    info = list !== undefined && list.length === 1 ? list[0] : undefined;
  } else info = index.components.find((c) => c.boardId === component.boardId && c.artboardIndex === component.artboardIndex);
  if (info === undefined) return [];
  return instancesByComponent(project, index).get(info) ?? [];
}

// ---- states ----

const STATE_SET: ReadonlySet<string> = new Set(NODE_STATES);
export const isStateName = (v: unknown): v is NodeStateName => typeof v === "string" && STATE_SET.has(v);

/** The states a node has an override for, in the usual order. */
export function statesOf(node: unknown): NodeStateName[] {
  const states = isRecord(node) ? node["states"] : undefined;
  if (!isRecord(states)) return [];
  return NODE_STATES.filter((s) => Object.hasOwn(states, s) && isRecord(states[s]));
}

const LOCKED = new Set(["id", "type", "states", "responsive", "__proto__"]);

function mergeInto(base: unknown, extra: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = isRecord(base) ? { ...base } : {};
  for (const key of Object.keys(extra)) {
    if (key === "__proto__" || extra[key] === undefined) continue;
    out[key] = extra[key];
  }
  return out;
}

/**
 * The node as one of its states shows it: `style` and `size` merge key by key, every other field (including `children`)
 * replaces. `id` and `type` can't change. The result has no `states` or `responsive` of its own (they are folded in or
 * left behind), so it is safe to draw as it is. The input is never changed; a state the node doesn't have gives the node.
 */
export function applyState(node: Node, state: NodeStateName): Node {
  if (!isRecord(node)) return node;
  const states = node.states as unknown;
  if (!isRecord(states) || !Object.hasOwn(states, state) || !isRecord(states[state])) return node;
  const override = states[state] as Record<string, unknown>;
  const out: Record<string, unknown> = { ...node };
  delete out["states"];
  delete out["responsive"];
  for (const key of Object.keys(override)) {
    if (LOCKED.has(key) || override[key] === undefined) continue;
    const value = override[key];
    if ((key === "style" || key === "size") && isRecord(value)) out[key] = mergeInto(out[key], value);
    else out[key] = value;
  }
  return out as unknown as Node;
}

// ---- the variant sheet ----

export type VariantSheet = {
  /** "grid": a column per variant and a row per state. "row": one variant, a column per state. */
  mode: "grid" | "row";
  variants: Node[];
  /** The states drawn after Default: every state any variant has, in the usual order. */
  states: NodeStateName[];
};

/**
 * How a component's artboard is drawn as a sheet, or null when it keeps its normal drawing: every direct child is a
 * frame and at least one of them has a state. It is a view only; nothing here is written to the file.
 */
export function variantSheet(artboard: Node): VariantSheet | null {
  if (!isRecord(artboard)) return null;
  const raw = (artboard as { children?: unknown }).children;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  if (!raw.every((k) => isNodeLike(k) && k.type === "frame")) return null;
  const variants = raw as Node[];
  const present = new Set<NodeStateName>();
  for (const v of variants) for (const s of statesOf(v)) present.add(s);
  if (present.size === 0) return null;
  return { mode: variants.length === 1 ? "row" : "grid", variants, states: NODE_STATES.filter((s) => present.has(s)) };
}

/** Whether this variant has a cell for the state (Default, state null, always has one). */
export const hasCell = (variant: Node, state: NodeStateName | null): boolean => state === null || statesOf(variant).includes(state);

/** The cells a sheet draws: what "N variants" counts. */
export function sheetCellCount(sheet: VariantSheet): number {
  let n = 0;
  for (const v of sheet.variants) n += 1 + statesOf(v).length;
  return n;
}

// ---- drawing an instance ----

/** A copy of the tree with `text` in place of its first text part (pre-order). Only the path to it is copied. */
export function withFirstText(node: Node, text: string, depth = 0): { node: Node; done: boolean } {
  if (depth > 200 || !isRecord(node)) return { node, done: false };
  if (node.type === "text") return { node: { ...node, text }, done: true };
  const kids = (node as { children?: unknown }).children;
  if (!Array.isArray(kids)) return { node, done: false };
  for (let i = 0; i < kids.length; i++) {
    const r = withFirstText(kids[i] as Node, text, depth + 1);
    if (r.done) {
      const next = kids.slice();
      next[i] = r.node;
      return { node: { ...node, children: next as Node[] }, done: true };
    }
  }
  return { node, done: false };
}

/**
 * What an instance draws at its root: the variant's own tree, with the instance's id, size and style over it, its layout
 * and accessibility settings when it has them, and its `text` in place of the first text. `type` stays what the variant
 * is (a frame), so the drawing is not the placeholder box.
 */
export function instanceRoot(variant: Node, instance: Node): Node {
  const inst = instance as unknown as Record<string, unknown>;
  let root: Record<string, unknown> = { ...(variant as unknown as Record<string, unknown>), id: instance.id };
  if (isRecord(inst["size"])) root["size"] = { ...(inst["size"] as object) };
  if (isRecord(inst["style"])) root["style"] = mergeInto(root["style"], inst["style"] as Record<string, unknown>);
  if (isRecord(inst["layout"])) root["layout"] = inst["layout"];
  if (isRecord(inst["a11y"])) root["a11y"] = inst["a11y"];
  const label = inst["text"];
  if (typeof label === "string" && label !== "") {
    const r = withFirstText(root as unknown as Node, label);
    if (r.done) root = r.node as unknown as Record<string, unknown>;
  }
  return root as unknown as Node;
}

/** Parts in a tree, counted without recursion and without going past `limit` (it stops there). */
export function countParts(node: Node, limit: number): number {
  let n = 0;
  const stack: unknown[] = [node];
  while (stack.length > 0 && n <= limit) {
    const cur = stack.pop();
    if (!isNodeLike(cur)) continue;
    n++;
    for (const k of kidsOf(cur)) stack.push(k);
  }
  return n;
}

export type InstanceDraw =
  | { ok: true; component: ComponentInfo; variant: ComponentVariant; note?: string; root: Node }
  | { ok: false; reason: string };

/**
 * Resolves one instance for drawing. `stack` is the components being drawn around it (so a component that holds itself,
 * directly or through others, is refused instead of drawn forever), and `budget` is what is left for the whole artboard:
 * what an instance adds is taken off it, and one that would go past it is refused with a reason.
 */
export function resolveInstance(
  index: ComponentIndex,
  instance: Node,
  stack: readonly ComponentInfo[],
  budget: { left: number },
): InstanceDraw {
  const held = instanceRef(instance);
  if (held === null) return { ok: false, reason: "This is not a component instance." };
  const r = resolveComponent(index, held.ref, held.variant);
  if (!r.ok) return r;
  if (stack.includes(r.component)) return { ok: false, reason: `"${shown(r.component.name)}" is drawn inside itself, so it isn't drawn again here.` };
  if (stack.length >= MAX_INSTANCE_DEPTH) return { ok: false, reason: `Components are nested more than ${MAX_INSTANCE_DEPTH} deep here, so this one isn't drawn.` };
  const parts = countParts(r.variant.node, budget.left);
  if (parts > budget.left) return { ok: false, reason: `Too many nested components to draw (more than ${MAX_INSTANCE_PARTS} parts on this artboard), so this one isn't drawn.` };
  budget.left -= parts;
  return { ok: true, component: r.component, variant: r.variant, ...(r.note !== undefined ? { note: r.note } : {}), root: instanceRoot(r.variant.node, instance) };
}

// ---- detach ----

function relabel(node: Node, makeId: () => string, depth: number): Node {
  if (depth > 100 || !isRecord(node)) return node;
  const out: Record<string, unknown> = { ...(node as unknown as Record<string, unknown>), id: makeId() };
  const kids = out["children"];
  out["children"] = Array.isArray(kids) ? kids.filter(isNodeLike).map((k) => relabel(k, makeId, depth + 1)) : [];
  for (const group of ["states", "responsive"] as const) {
    const map = out[group];
    if (!isRecord(map)) continue;
    // fromEntries defines keys, so an own "__proto__" stays a plain key.
    out[group] = Object.fromEntries(
      Object.keys(map).map((key) => {
        const part = map[key];
        return [key, isRecord(part) && Array.isArray(part["children"]) ? { ...part, children: (part["children"] as unknown[]).filter(isNodeLike).map((k) => relabel(k, makeId, depth + 1)) } : part];
      }),
    );
  }
  return out as unknown as Node;
}

/**
 * A plain copy of what an instance draws, with new ids on every part (also those inside states and responsive
 * settings). The copy is of the variant as it is stored, never of what was cut short when drawing; nested instances stay
 * instances. `makeId` is called once per part and must give ids that are not in the board yet.
 */
export function detachInstance(index: ComponentIndex, instance: Node, makeId: () => string): { ok: true; node: Node } | { ok: false; reason: string } {
  const held = instanceRef(instance);
  if (held === null) return { ok: false, reason: "Only a component instance can be detached." };
  const r = resolveComponent(index, held.ref, held.variant);
  if (!r.ok) return { ok: false, reason: `${r.reason} Fix the name first, then detach.` };
  if (countParts(r.variant.node, MAX_DETACH_PARTS) > MAX_DETACH_PARTS) {
    return { ok: false, reason: `This component has more than ${MAX_DETACH_PARTS} parts, which is too many to copy.` };
  }
  const root = instanceRoot(r.variant.node, instance);
  const copy = relabel(root, makeId, 0) as unknown as Record<string, unknown>;
  copy["name"] = nameOf(instance);
  return { ok: true, node: copy as unknown as Node };
}

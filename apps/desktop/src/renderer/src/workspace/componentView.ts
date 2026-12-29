import { NODE_STATES, statesOf } from "@atelier/schema";
import type { ComponentInfo, ComponentIndex, ComponentInstance, Node, NodeStateName } from "@atelier/schema";
import type { Located } from "../canvas/selection.ts";
import { STATE_TITLE } from "../canvas/render/index.ts";

// What the Components board's inspector shows about a selection, worked out from the project and nothing else.

export type Choice = { value: string; label: string };

export type ComponentPicks = {
  component: ComponentInfo;
  /** The variant the selection is on, or null when the component itself (its artboard) is selected. */
  variantIndex: number | null;
  state: NodeStateName | null;
  /** Default, then the states the selected variant has. */
  stateChoices: Choice[];
  /** The component's variants. */
  sizeChoices: Choice[];
};

/** The component the selection is in, and which variant and state: null when the selection isn't in a component. */
export function componentPicks(index: ComponentIndex | undefined, located: Located | null): ComponentPicks | null {
  if (index === undefined || located === null) return null;
  const component = index.components.find((c) => c.artboard === located.artboard);
  if (component === undefined) return null;
  const chain: Node[] = [...located.ancestors, located.node];
  let variantIndex: number | null = null;
  if (!(component.variants.length === 1 && component.variants[0]!.node === component.artboard && located.node === component.artboard)) {
    const at = component.variants.findIndex((v) => chain.includes(v.node));
    variantIndex = at === -1 ? null : at;
  } else variantIndex = 0;
  const variant = variantIndex === null ? null : component.variants[variantIndex]!;
  const states = variant === null ? [] : statesOf(variant.node);
  return {
    component,
    variantIndex,
    state: located.state ?? null,
    stateChoices: [{ value: "", label: "Default" }, ...states.map((s) => ({ value: s, label: STATE_TITLE[s] }))],
    sizeChoices: component.variants.map((v, i) => ({ value: String(i), label: v.name })),
  };
}

/** The state to keep when moving to another variant: the same one if that variant has it, else Default. */
export function stateForVariant(variant: Node, state: NodeStateName | null): NodeStateName | null {
  return state !== null && statesOf(variant).includes(state) ? state : null;
}

export const isKnownState = (value: string): value is NodeStateName => (NODE_STATES as readonly string[]).includes(value);

export type UsedBy = { boardId: string; boardName: string; count: number };

/** How many instances there are on each board, in the order the boards first show up. The counts add up to the list. */
export function usedBy(instances: readonly ComponentInstance[]): UsedBy[] {
  const order: UsedBy[] = [];
  for (const i of instances) {
    const at = order.find((o) => o.boardId === i.boardId);
    if (at) at.count++;
    else order.push({ boardId: i.boardId, boardName: i.boardName, count: 1 });
  }
  return order;
}

/** The words for a count of instances: "14 instances", "1 instance". */
export const instancesWord = (n: number): string => `${n} instance${n === 1 ? "" : "s"}`;

export type ComponentGroup = { group: string; label: string; components: ComponentInfo[] };

/** The components under their groups (the name before " / "); those with no group go last under "Other". */
export function groupComponents(components: readonly ComponentInfo[]): ComponentGroup[] {
  const groups = new Map<string, ComponentInfo[]>();
  for (const c of components) {
    const list = groups.get(c.group);
    if (list) list.push(c);
    else groups.set(c.group, [c]);
  }
  const named = [...groups.entries()].filter(([g]) => g !== "").map(([group, list]) => ({ group, label: group, components: list }));
  const other = groups.get("");
  return other ? [...named, { group: "", label: "Other", components: other }] : named;
}

/** The component's name without its group: "Primary" for "Button / Primary". */
export function shortName(component: Pick<ComponentInfo, "name" | "group">): string {
  if (component.group === "") return component.name;
  const rest = component.name.slice(component.group.length).replace(/^\s*\/\s*/, "");
  return rest === "" ? component.name : rest;
}

/**
 * What the prompt bar's scope chip calls the selection on a Components board: "Primary, md". A state isn't named: a
 * request is about the variant (the agent is told the part, not the state), and the chip must not say more than that.
 */
export function scopeName(picks: ComponentPicks | null, node: Node, fallback: string): string {
  // Only the component or one of its variants is named so: a part inside a variant is named for itself, as it is sent.
  if (picks === null || !(node === picks.component.artboard || picks.component.variants.some((v) => v.node === node))) return fallback;
  const variant = picks.variantIndex === null ? null : picks.component.variants[picks.variantIndex];
  return variant === null || variant === undefined ? shortName(picks.component) : `${shortName(picks.component)}, ${variant.name}`;
}

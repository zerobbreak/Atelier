import type { Graph, GraphLink, KindFilter, LinkKind } from "./model.ts";
import { isLinkKind } from "./model.ts";
import { portAt, routeLink } from "./routes.ts";
import type { Route, Side } from "./routes.ts";

// Where every drawn link goes, and which ports are in use. Pure: the graph in, numbers out.

export type DrawnLink = { link: GraphLink; kind: LinkKind; route: Route; from: number; to: number };
export type Port = { card: number; side: Side; x: number; y: number };

const kindOf = (l: GraphLink): LinkKind => (isLinkKind(l.link.kind) ? l.link.kind : "references");

/**
 * Routes for the links that can be drawn. Lanes are worked out among all of them (so a link doesn't move when the filter changes)
 * and then the filter takes out the other kinds.
 */
export function layoutLinks(graph: Graph, filter: KindFilter): DrawnLink[] {
  const ok = graph.links.filter((l): l is GraphLink & { from: number; to: number } => l.problem === null && l.from !== null && l.to !== null);
  const groups = new Map<string, number>();
  const lane = new Map<GraphLink, { lane: number; lanes: number }>();
  const sizes = new Map<string, number>();
  const pairKey = (l: { from: number; to: number }) => (l.from < l.to ? `${l.from}:${l.to}` : `${l.to}:${l.from}`);
  for (const l of ok) sizes.set(pairKey(l), (sizes.get(pairKey(l)) ?? 0) + 1);
  for (const l of ok) {
    const key = pairKey(l);
    const n = groups.get(key) ?? 0;
    groups.set(key, n + 1);
    lane.set(l, { lane: n, lanes: sizes.get(key) ?? 1 });
  }
  const out: DrawnLink[] = [];
  for (const l of ok) {
    const kind = kindOf(l);
    if (filter !== "all" && kind !== filter) continue;
    const from = graph.cards[l.from]!;
    const to = graph.cards[l.to]!;
    const others = graph.cards.filter((c) => c.index !== l.from && c.index !== l.to).map((c) => c.place);
    const { lane: n, lanes } = lane.get(l)!;
    out.push({ link: l, kind, from: l.from, to: l.to, route: routeLink(from.place, to.place, { lane: n, lanes, others }) });
  }
  return out;
}

/** The ports to draw: where the visible links start and end, once each, plus all four sides of the card that is selected. */
export function portsFor(graph: Graph, drawn: readonly DrawnLink[], selectedCard: number | null): Port[] {
  const seen = new Set<string>();
  const ports: Port[] = [];
  const add = (card: number, side: Side) => {
    const key = `${card}:${side}`;
    if (seen.has(key)) return;
    seen.add(key);
    const place = graph.cards[card]!.place;
    const p = portAt(place, side);
    ports.push({ card, side, x: p.x, y: p.y });
  };
  for (const d of drawn) {
    add(d.from, d.route.fromSide);
    add(d.to, d.route.toSide);
  }
  if (selectedCard !== null && graph.cards[selectedCard] !== undefined) for (const side of ["right", "left", "top", "bottom"] as const) add(selectedCard, side);
  return ports;
}

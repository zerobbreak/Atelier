import type { BoardKind } from "@atelier/schema";

// Where the board cards sit on the graph. Pure and stable: the same boards in the same order always give the same
// places, they are never saved in the file, and cards never overlap. A column per kind, left to right:
//
//   research | flows | screens (then components below) | handoff under flows
//
// With one board of each kind the places are exactly the design's: Research 64,152; Flows 384,152; Screens 704,92;
// Components 704,332; Handoff 424,552.

export const CARD_W = 240;
export const CARD_H = 168;
/** The space between two cards of one column. */
export const STACK_GAP = 72;
const PITCH = CARD_H + STACK_GAP;

export type Place = { x: number; y: number; w: number; h: number };

const RESEARCH = { x: 64, y: 152 };
const FLOW = { x: 384, y: 152 };
const SCREENS = { x: 704, y: 92 };
/** Components start here, or below the screens when there are several of those. */
const COMPONENTS = { x: 704, y: 332 };
const HANDOFF = { x: 424, y: 552 };

/** One place per board, in the order given. A kind the file doesn't know is stacked with the screens. */
export function placeBoards(kinds: readonly BoardKind[]): Place[] {
  const counts = { research: 0, flow: 0, screens: 0, components: 0, handoff: 0 };
  const slotOf: number[] = [];
  const kindOf: BoardKind[] = [];
  for (const raw of kinds) {
    const kind: BoardKind = Object.hasOwn(counts, raw) ? raw : "screens";
    kindOf.push(kind);
    slotOf.push(counts[kind]++);
  }
  const bottom = (top: number, n: number) => (n === 0 ? -Infinity : top + (n - 1) * PITCH + CARD_H);
  const componentsTop = Math.max(COMPONENTS.y, counts.screens === 0 ? 0 : bottom(SCREENS.y, counts.screens) + STACK_GAP);
  // Handoff shares its columns with the flows (384 to 624 and 424 to 664), so it goes below the last of those.
  const handoffTop = Math.max(HANDOFF.y, counts.flow === 0 ? 0 : bottom(FLOW.y, counts.flow) + STACK_GAP);

  return kindOf.map((kind, i) => {
    const slot = slotOf[i]!;
    const at = (origin: { x: number }, top: number): Place => ({ x: origin.x, y: top + slot * PITCH, w: CARD_W, h: CARD_H });
    switch (kind) {
      case "research":
        return at(RESEARCH, RESEARCH.y);
      case "flow":
        return at(FLOW, FLOW.y);
      case "screens":
        return at(SCREENS, SCREENS.y);
      case "components":
        return at(COMPONENTS, componentsTop);
      case "handoff":
        return at(HANDOFF, handoffTop);
    }
  });
}

/** The smallest rectangle that holds every place, or null when there are none. */
export function boundsOf(places: readonly Place[]): { x: number; y: number; w: number; h: number } | null {
  if (places.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of places) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x + p.w);
    y1 = Math.max(y1, p.y + p.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

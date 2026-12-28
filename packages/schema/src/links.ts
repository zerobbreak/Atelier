import { BoardOpError } from "./board-ops.ts";
import { q } from "./board-util.ts";
import { BoardLink, type Project } from "./project.ts";

// Links join two boards (a flow that uses a screens board, a handoff that references a component board).
// Pure like the board operations: the project goes in, a new project comes out, and a refusal throws a BoardOpError.

/** Most links a project may get through addBoardLink. Files that already hold more still open. */
export const MAX_BOARD_LINKS = 1000;

const same = (a: BoardLink, b: BoardLink) => a.from === b.from && a.to === b.to && a.kind === b.kind && a.targetNode === b.targetNode;

function checked(link: BoardLink, what: string): BoardLink {
  const parsed = BoardLink.safeParse(link);
  if (!parsed.success) throw new BoardOpError(`${what}: the link isn't valid. It needs from, to and a kind of references, uses or exports.`);
  return parsed.data;
}

/** Adds a link between two different boards that exist. An exact copy of an existing link is refused. */
export function addBoardLink(project: Project, link: BoardLink): Project {
  const next = checked(link, "add link");
  for (const end of [next.from, next.to]) {
    if (!project.boards.some((b) => b.id === end)) throw new BoardOpError(`add link: board ${q(end)} doesn't exist in this project. List the boards to see their ids.`);
  }
  if (next.from === next.to) throw new BoardOpError(`add link: a board can't link to itself (${q(next.from)}).`);
  if (project.links.some((l) => same(l, next))) throw new BoardOpError(`add link: ${q(next.from)} already ${next.kind} ${q(next.to)}${next.targetNode === undefined ? "" : ` (${q(next.targetNode)})`}.`);
  if (project.links.length >= MAX_BOARD_LINKS) throw new BoardOpError(`add link: the project already has ${project.links.length} links; the limit is ${MAX_BOARD_LINKS}.`);
  return { ...project, links: [...project.links, next] };
}

/** Removes the link that matches exactly (from, to, kind and targetNode). Refuses one that isn't there. */
export function removeBoardLink(project: Project, link: BoardLink): Project {
  const target = checked(link, "remove link");
  const at = project.links.findIndex((l) => same(l, target));
  if (at < 0) throw new BoardOpError(`remove link: there is no link from ${q(target.from)} to ${q(target.to)} of kind ${target.kind}${target.targetNode === undefined ? "" : ` for ${q(target.targetNode)}`}.`);
  return { ...project, links: project.links.filter((_, i) => i !== at) };
}

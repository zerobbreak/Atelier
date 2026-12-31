import { CloseIcon } from "../components/icons.tsx";
import { isLinkKind, linkSentence } from "./model.ts";
import type { Card, ComponentUse, Graph, GraphLink, LinkKind } from "./model.ts";
import { GRAPH_KEYS } from "./keys.ts";

export type AgentHere = { id: string; by: string; text: string };

const section = "m-0 mb-2 text-[13px] font-semibold";
const ghost = "h-8 cursor-pointer rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-ground";
// Its own full list: a second background or text colour added to `ghost` would lose to the first one.
const solid = "h-8 cursor-pointer rounded-control border border-ink bg-ink px-3 text-[13px] font-medium text-white hover:brightness-110";

const STROKE: Record<LinkKind, { stroke: string; dash: string | undefined }> = {
  references: { stroke: "#5F5B52", dash: "4 3" },
  uses: { stroke: "#1D1C19", dash: undefined },
  exports: { stroke: "#B84A22", dash: undefined },
};

/** The small line before a link's name, drawn like the link is in the legend. */
export function Swatch({ kind }: { kind: LinkKind }) {
  const look = STROKE[isLinkKind(kind) ? kind : "references"];
  return (
    <svg width="22" height="8" viewBox="0 0 22 8" aria-hidden="true" className="shrink-0">
      <path d="M0 4 H22" stroke={look.stroke} strokeWidth="2" {...(look.dash !== undefined ? { strokeDasharray: look.dash } : {})} />
    </svg>
  );
}

const nameAt = (graph: Graph, card: number | null, id: string): string => (card === null ? `${id === "" ? "(no id)" : id} (not in the project)` : graph.cards[card]!.title);

/** Why a link can't be drawn, and why undo can't bring it back once it is removed. */
export function problemWords(link: GraphLink): { why: string; undo: string } {
  return link.problem === "self"
    ? { why: "Links a board to itself.", undo: "Undo can't bring this link back: a board can't link to itself." }
    : { why: "One of its boards isn't in the project any more.", undo: "Undo can't bring this link back, because its board is gone." };
}

/**
 * The panel on the right (304 wide): the selected board and its links, the components a screens board uses, the agents working
 * on it, and the links that can't be shown. With nothing selected it says what the graph holds.
 */
export function GraphPanel({
  graph,
  card,
  facts,
  linkId,
  used,
  agents,
  busy,
  onOpen,
  onLinkFrom,
  onSelectLink,
  onRemove,
}: {
  graph: Graph;
  card: Card | null;
  /** The line under the board's name. */
  facts: string;
  /** The link chosen on the picture or in the list. */
  linkId: number | null;
  used: ComponentUse[];
  agents: AgentHere[];
  busy: boolean;
  onOpen: (card: Card) => void;
  onLinkFrom: (card: Card) => void;
  onSelectLink: (index: number | null) => void;
  onRemove: (link: GraphLink) => void;
}) {
  const drawnLinks = graph.links.filter((l) => l.problem === null);
  const here = card === null ? [] : drawnLinks.filter((l) => l.from === card.index || l.to === card.index);
  const broken = graph.links.filter((l) => l.problem !== null);
  const chosen = linkId === null ? null : (graph.links.find((l) => l.index === linkId) ?? null);
  const removeLabel = (l: GraphLink) => `Remove link: ${linkSentence(graph, l)}`;

  return (
    <aside aria-label="Board inspector" className="box-border flex w-[304px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-line bg-surface p-6">
      {card !== null ? (
        <div>
          <div className="text-[12px] text-ink-muted">Selected board</div>
          <h2 className="mt-0.5 mb-0 text-[20px] leading-7 font-semibold [overflow-wrap:anywhere]">{card.title}</h2>
          <div className="mt-0.5 text-[13px] text-ink-muted [overflow-wrap:anywhere]">{facts}</div>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => onOpen(card)} className={solid}>
              Open board
            </button>
            <button type="button" title={`${GRAPH_KEYS.link.label} (${GRAPH_KEYS.link.keys})`} onClick={() => onLinkFrom(card)} className={ghost}>
              Link to…
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div className="text-[12px] text-ink-muted">Board graph</div>
          <h2 className="mt-0.5 mb-0 text-[20px] leading-7 font-semibold">{graph.cards.length === 1 ? "1 board" : `${graph.cards.length} boards`}</h2>
          <div className="mt-0.5 text-[13px] text-ink-muted">
            {drawnLinks.length === 1 ? "1 link" : `${drawnLinks.length} links`}
            {graph.cards.length === 0 ? " · Make a board in the workspace and it shows up here." : " · Select a board to see what it is linked to."}
          </div>
        </div>
      )}

      {chosen !== null && chosen.problem === null ? (
        <section aria-label="Selected link">
          <h3 className={section}>Selected link</h3>
          <div className="flex items-center gap-2.5 border-t border-line pt-2 text-[13px]">
            <Swatch kind={chosen.link.kind} />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{linkSentence(graph, chosen)}</span>
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" aria-disabled={busy ? "true" : undefined} onClick={() => !busy && onRemove(chosen)} className={ghost}>
              Remove link
            </button>
            <button type="button" onClick={() => onSelectLink(null)} className={ghost}>
              Done
            </button>
          </div>
        </section>
      ) : null}

      {card !== null ? (
        <section aria-label="Linked boards">
          <h3 className={section}>Linked boards</h3>
          {here.length === 0 ? (
            <p className="m-0 border-t border-line pt-2 text-[13px] text-ink-muted">Nothing is linked to this board yet. Press {GRAPH_KEYS.link.keys} to link it to another.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {here.map((l) => {
                const on = linkId === l.index;
                const kind = isLinkKind(l.link.kind) ? l.link.kind : "references";
                return (
                  <li key={l.index} className="flex h-9 items-center gap-1 border-t border-line text-[13px]">
                    <button
                      type="button"
                      aria-pressed={on}
                      title={linkSentence(graph, l)}
                      onClick={() => onSelectLink(on ? null : l.index)}
                      className={`flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[6px] border-0 bg-transparent p-0 text-left text-[13px] text-ink ${on ? "font-semibold" : ""}`}
                    >
                      <Swatch kind={kind} />
                      <span className="min-w-0 flex-1 truncate">
                        {nameAt(graph, l.from, l.link.from)} → {nameAt(graph, l.to, l.link.to)}
                      </span>
                      <span className="shrink-0 text-[12px] font-normal text-ink-muted">{kind}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={removeLabel(l)}
                      aria-disabled={busy ? "true" : undefined}
                      title="Remove this link"
                      onClick={() => !busy && onRemove(l)}
                      className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-ink-muted hover:bg-ground hover:text-ink"
                    >
                      <CloseIcon size={12} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      {card !== null && card.kind === "screens" ? (
        <section aria-label="Components used">
          <h3 className={section}>Components used</h3>
          {used.length === 0 ? (
            <p className="m-0 border-t border-line pt-2 text-[13px] text-ink-muted">This board doesn't use any component yet.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {used.map((u, i) => (
                <li key={i} className="flex h-10 items-center gap-2 border-t border-line text-[13px]">
                  <span className="min-w-0 flex-1 truncate" title={u.name}>
                    {u.name}
                  </span>
                  <span className="shrink-0 text-[12px] text-ink-muted">{u.instances === 1 ? "1 instance" : `${u.instances} instances`}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {card !== null && agents.length > 0 ? (
        <section aria-label="Agents here">
          <h3 className={section}>Agents here</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
            {agents.map((a) => (
              <li key={a.id} className="flex items-start gap-2" title={`${a.by}: ${a.text}`}>
                <i aria-hidden="true" className="mt-1.5 block size-2 shrink-0 rounded-full" style={{ background: "#3E6FB0" }} />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-medium">{a.by}</span> · <span className="line-clamp-3">{a.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {broken.length > 0 ? (
        <section aria-label="Broken links">
          <h3 className={section}>Broken links</h3>
          <ul className="m-0 list-none p-0">
            {broken.map((l) => {
              const words = problemWords(l);
              return (
                <li key={l.index} className="border-t border-line py-2 text-[13px]">
                  <div className="[overflow-wrap:anywhere]">{linkSentence(graph, l)}</div>
                  <div className="mt-0.5 text-[12px] text-ink-muted">{words.why}</div>
                  <div className="mt-2 flex items-start gap-2">
                    <button type="button" aria-label={removeLabel(l)} aria-disabled={busy ? "true" : undefined} onClick={() => !busy && onRemove(l)} className={ghost}>
                      Remove
                    </button>
                    <span className="min-w-0 pt-1.5 text-[12px] text-ink-muted">{words.undo}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </aside>
  );
}

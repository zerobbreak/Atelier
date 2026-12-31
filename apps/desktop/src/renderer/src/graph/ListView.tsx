import { CloseIcon } from "../components/icons.tsx";
import { Swatch, problemWords } from "./GraphPanel.tsx";
import { isLinkKind, linkSentence } from "./model.ts";
import type { Card, Graph, GraphLink, KindFilter } from "./model.ts";
import { GRAPH_KEYS } from "./keys.ts";

const KIND_NAME: Record<string, string> = { screens: "Screens", components: "Components", research: "Research", flow: "Flow", handoff: "Handoff" };

const th = "border-b border-line px-3 py-2 text-left text-[12px] font-medium text-ink-muted";
const td = "border-b border-line px-3 py-1.5 align-middle text-[13px]";
const ghost = "h-8 cursor-pointer rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-ground";

/**
 * The boards and the links as two tables: everything the picture does, from the keyboard. A board is picked with its name,
 * opened with Open, and linked with "Link to…"; a link is picked with its row and removed with its button.
 */
export function ListView({
  graph,
  filter,
  selectedKey,
  linkId,
  busy,
  onSelectCard,
  onOpen,
  onLinkFrom,
  onSelectLink,
  onRemove,
}: {
  graph: Graph;
  filter: KindFilter;
  selectedKey: string | null;
  linkId: number | null;
  busy: boolean;
  onSelectCard: (index: number) => void;
  onOpen: (card: Card) => void;
  onLinkFrom: (card: Card) => void;
  onSelectLink: (index: number | null) => void;
  onRemove: (link: GraphLink) => void;
}) {
  const links = graph.links.filter((l) => l.problem !== null || filter === "all" || l.link.kind === filter);
  return (
    <div className="absolute inset-0 overflow-auto bg-ground px-4 pt-[72px] pb-6">
      <div className="mx-auto flex max-w-[860px] flex-col gap-6">
        <section aria-label="Boards in the project">
          <h2 className="m-0 mb-2 text-[16px] font-semibold">Boards</h2>
          {graph.cards.length === 0 ? (
            <p className="m-0 text-[13px] text-ink-muted">There are no boards yet.</p>
          ) : (
            <table className="w-full border-collapse overflow-hidden rounded-card border border-line bg-surface">
              <thead>
                <tr>
                  <th scope="col" className={th}>Board</th>
                  <th scope="col" className={th}>Kind</th>
                  <th scope="col" className={th}>Contents</th>
                  <th scope="col" className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {graph.cards.map((card) => {
                  const on = card.key === selectedKey;
                  return (
                    <tr key={card.key} className={on ? "bg-ground" : undefined}>
                      <td className={td}>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => onSelectCard(card.index)}
                          className={`max-w-[320px] cursor-pointer truncate border-0 bg-transparent p-0 text-left text-[13px] text-ink ${on ? "font-semibold" : ""}`}
                          title={card.title}
                        >
                          {card.title}
                        </button>
                      </td>
                      <td className={`${td} text-ink-muted`}>{KIND_NAME[card.kind] ?? "Board"}</td>
                      <td className={`${td} text-ink-muted`}>{card.line}</td>
                      <td className={`${td} text-right`}>
                        <span className="inline-flex gap-2">
                          <button type="button" aria-label={`Open ${card.title}`} onClick={() => onOpen(card)} className={ghost}>
                            Open
                          </button>
                          <button
                            type="button"
                            aria-label={`Link ${card.title} to another board`}
                            title={`${GRAPH_KEYS.link.label} (${GRAPH_KEYS.link.keys})`}
                            onClick={() => onLinkFrom(card)}
                            className={ghost}
                          >
                            Link to…
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <section aria-label="Links between boards">
          <h2 className="m-0 mb-2 text-[16px] font-semibold">Links</h2>
          {links.length === 0 ? (
            <p className="m-0 text-[13px] text-ink-muted">
              {graph.links.length === 0 ? "No boards are linked yet." : "No link of this kind."} Pick a board and press {GRAPH_KEYS.link.keys} to link it to another.
            </p>
          ) : (
            <table className="w-full border-collapse overflow-hidden rounded-card border border-line bg-surface">
              <thead>
                <tr>
                  <th scope="col" className={th}>Link</th>
                  <th scope="col" className={th}>Kind</th>
                  <th scope="col" className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {links.map((l) => {
                  const on = linkId === l.index;
                  const kind = isLinkKind(l.link.kind) ? l.link.kind : "references";
                  const sentence = linkSentence(graph, l);
                  return (
                    <tr key={l.index} className={on ? "bg-ground" : undefined}>
                      <td className={td}>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => onSelectLink(on ? null : l.index)}
                          className={`flex max-w-[460px] cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0 text-left text-[13px] text-ink ${on ? "font-semibold" : ""}`}
                          title={sentence}
                        >
                          <Swatch kind={kind} />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{sentence}</span>
                        </button>
                        {l.problem !== null ? (
                          <div className="mt-0.5 text-[12px] text-ink-muted">
                            {problemWords(l).why} {problemWords(l).undo}
                          </div>
                        ) : null}
                      </td>
                      <td className={`${td} text-ink-muted`}>{kind}</td>
                      <td className={`${td} text-right`}>
                        <button
                          type="button"
                          aria-label={`Remove link: ${sentence}`}
                          aria-disabled={busy ? "true" : undefined}
                          title="Remove this link"
                          onClick={() => !busy && onRemove(l)}
                          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-control border border-line bg-surface text-ink-muted hover:bg-ground hover:text-ink"
                        >
                          <CloseIcon size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}

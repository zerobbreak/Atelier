import { memo } from "react";
import type { Node, NodeProps } from "@xyflow/react";
import type { Card } from "./model.ts";

export type CardData = {
  card: Card;
  selected: boolean;
  /** A link is being dragged and the pointer is over this card. */
  dropTarget: boolean;
  onSelect: (index: number) => void;
  onOpen: (index: number) => void;
};
export type CardNode = Node<CardData, "board">;

/** The attribute that says which card an element belongs to (by position in the file, never by the board's own id). */
export const CARD_ATTR = "data-card-index";

/**
 * One board as a card: a picture made of plain blocks with the proportions of its artboards, its name, and the number its
 * tab shows. One button: a press (or focus) selects it, Enter or a double click opens the board.
 */
function BoardCardView({ data }: NodeProps<CardNode>) {
  const { card, selected, dropTarget, onSelect, onOpen } = data;
  const border = selected ? "border-2 border-ink shadow-[0_4px_12px_rgba(29,28,25,0.10)]" : dropTarget ? "border-2 border-accent" : "border border-line";
  // The picture sits 1px closer to the corner on a card with the 2px border, so it stays where it was.
  const inset = selected || dropTarget ? 7 : 8;
  return (
    <button
      type="button"
      {...{ [CARD_ATTR]: card.index }}
      aria-pressed={selected}
      aria-label={`${card.title}, ${card.kind === "flow" ? "flow" : card.kind} board, ${card.line}`}
      title={`${card.title}. Press Enter to open it.`}
      onClick={() => onSelect(card.index)}
      onFocus={() => onSelect(card.index)}
      onDoubleClick={() => onOpen(card.index)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          onOpen(card.index);
        }
      }}
      className={`relative block h-[168px] w-[240px] cursor-pointer rounded-card bg-surface p-0 text-left text-ink ${border}`}
    >
      <span
        aria-hidden="true"
        className="absolute flex h-[104px] w-[224px] gap-2 overflow-hidden rounded-control bg-ground p-3"
        style={{ left: inset, top: inset }}
      >
        {card.thumb.map((w, i) => (
          <i key={i} className="block shrink-0 rounded-[3px] bg-line" style={{ width: w }} />
        ))}
      </span>
      <span className="absolute right-3.5 truncate text-[14px] leading-[17px] font-semibold" style={{ left: inset + 6, top: inset + 110 }}>
        {card.title}
      </span>
      <span className="absolute right-3.5 truncate text-[12px] leading-[15px] text-ink-muted" style={{ left: inset + 6, top: inset + 134 }}>
        {card.line}
      </span>
    </button>
  );
}

export const BoardCardNode = memo(BoardCardView);

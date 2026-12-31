import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { BoardLink, Project } from "@atelier/schema";
import { btnPrimary, btnSecondary, input } from "../components/ui.ts";
import { LINK_KINDS, takenKinds } from "./model.ts";
import type { Graph, LinkKind } from "./model.ts";

const ABOUT: Record<LinkKind, string> = {
  references: "draws on it",
  uses: "is built with it",
  exports: "hands its work to it",
};

/**
 * "Link to another board": which board, then how. Used by the L key, the panel's button, the list and a drag from a port (which
 * arrives with the other board already chosen). A kind that is already there between the two boards is off, with the reason.
 */
export function LinkDialog({
  graph,
  project,
  from,
  initialTo,
  problem,
  onAdd,
  onClose,
}: {
  graph: Graph;
  project: Project;
  /** The card the link starts at. */
  from: number;
  /** The card it was dropped on, if it was dragged. */
  initialTo: number | null;
  /** Why the last save was refused, said here because a modal window hides the page's own message. */
  problem: string | null;
  /** Saves it; resolves to whether it was saved. A refusal is said by the page. */
  onAdd: (link: BoardLink) => Promise<boolean>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  const source = graph.cards[from];
  // A board whose id an earlier board already has can't be told apart in a link, so it isn't offered.
  const targets = useMemo(() => graph.cards.filter((c) => c.index !== from && !c.twin && c.id !== source?.id), [graph.cards, from, source?.id]);
  const [to, setTo] = useState<number | null>(() => (initialTo !== null && targets.some((c) => c.index === initialTo) ? initialTo : (targets[0]?.index ?? null)));
  const target = to === null ? null : (graph.cards[to] ?? null);
  const taken = useMemo(() => (source === undefined || target === null ? new Set<LinkKind>() : takenKinds(project, source.id, target.id)), [project, source, target]);
  const firstFree = LINK_KINDS.find((k) => !taken.has(k)) ?? null;
  const [kind, setKind] = useState<LinkKind | null>(null);
  const chosen: LinkKind | null = kind !== null && !taken.has(kind) ? kind : firstFree;
  const [saving, setSaving] = useState(false);
  const selectId = useId();
  const kindId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    select.current?.focus();
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  const close = () => {
    onClose();
    if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
  };

  const reason = source === undefined ? "That board isn't there any more." : target === null ? "There is no other board to link to." : chosen === null ? "These two boards are already linked in every way." : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || reason !== null || source === undefined || target === null || chosen === null) return;
    setSaving(true);
    const saved = await onAdd({ from: source.id, to: target.id, kind: chosen });
    setSaving(false);
    if (saved) close();
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Link to another board"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-0 mx-auto mt-[12vh] w-[440px] max-w-[calc(100vw-32px)] rounded-card border border-line bg-surface p-0 text-ink shadow-menu backdrop:bg-ink/25"
    >
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4 p-5">
        <h2 className="m-0 text-[16px] font-semibold">Link to another board</h2>
        <p className="m-0 text-[13px] text-ink-muted [overflow-wrap:anywhere]">
          From <span className="font-medium text-ink">{source?.title ?? "a board that is gone"}</span>
        </p>
        <div className="flex flex-col gap-1">
          <label htmlFor={selectId} className="text-[13px] font-medium">
            To
          </label>
          <select
            id={selectId}
            ref={select}
            value={to ?? ""}
            onChange={(event) => setTo(event.target.value === "" ? null : Number(event.target.value))}
            className={input}
          >
            {targets.length === 0 ? <option value="">No other board</option> : null}
            {targets.map((c) => (
              <option key={c.index} value={c.index}>
                {c.title} ({c.kind === "flow" ? "flow" : c.kind})
              </option>
            ))}
          </select>
        </div>
        <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
          <legend id={kindId} className="mb-1 p-0 text-[13px] font-medium">
            How
          </legend>
          {LINK_KINDS.map((k) => {
            const off = taken.has(k);
            return (
              <label key={k} title={off ? "These two boards are already linked this way." : undefined} className={`flex items-center gap-2 text-[13px] ${off ? "opacity-60" : ""}`}>
                <input
                  type="radio"
                  name="link-kind"
                  value={k}
                  checked={chosen === k}
                  disabled={off}
                  onChange={() => setKind(k)}
                />
                <span className="font-medium">{k.charAt(0).toUpperCase() + k.slice(1)}</span>
                <span className="text-ink-muted">{off ? "already linked" : ABOUT[k]}</span>
              </label>
            );
          })}
        </fieldset>
        {reason !== null ? (
          <p role="status" className="m-0 text-[12px] text-ink-muted">
            {reason}
          </p>
        ) : null}
        {problem !== null ? (
          <p role="alert" className="m-0 text-[12px] text-[#B3362B]">
            {problem}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} className={btnSecondary()}>
            Cancel
          </button>
          <button type="submit" aria-disabled={saving || reason !== null ? "true" : undefined} title={reason ?? undefined} className={btnPrimary()}>
            {saving ? "Linking…" : "Add link"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

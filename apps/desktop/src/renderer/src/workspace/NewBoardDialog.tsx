import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { BOARD_LIMITS } from "@atelier/schema";
import type { BoardKind } from "@atelier/schema";
import { btnPrimary, btnSecondary, input } from "../components/ui.ts";

export const BOARD_KINDS: { kind: BoardKind; label: string; about: string }[] = [
  { kind: "screens", label: "Screens", about: "The screens of the product" },
  { kind: "components", label: "Components", about: "Reusable parts" },
  { kind: "research", label: "Research", about: "Notes and findings" },
  { kind: "flow", label: "Flow", about: "How people move between screens" },
  { kind: "handoff", label: "Handoff", about: "What developers need" },
];

/** Why a board name can't be used, in plain words, or null. The same rule main applies: 1 to 120 characters once trimmed. */
export function boardNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "") return "Give the board a name.";
  if (trimmed.length > BOARD_LIMITS.nameLength) return `Keep the name to ${BOARD_LIMITS.nameLength} characters or fewer.`;
  return null;
}

/**
 * "New board": the kind, then a name. Used by the "+" in the tab bar and by "New board" in the All boards menu.
 * Creating saves through `onCreate`, which resolves to whether the board was made; the dialog then closes (the
 * workspace opens the new board). A failure leaves the dialog as it is, and the page says why.
 */
export function NewBoardDialog({
  initialKind,
  onCreate,
  onClose,
}: {
  initialKind: BoardKind;
  onCreate: (kind: BoardKind, name: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  const [kind, setKind] = useState<BoardKind>(initialKind);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameId = useId();
  const kindId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    nameInput.current?.focus();
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  const close = () => {
    onClose();
    if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const why = boardNameProblem(name);
    if (why !== null) {
      setProblem(why);
      nameInput.current?.focus();
      return;
    }
    setSaving(true);
    const made = await onCreate(kind, name.trim());
    setSaving(false);
    if (made) onClose();
  };

  return (
    <dialog
      ref={dialog}
      aria-label="New board"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-0 mx-auto mt-[12vh] w-[420px] max-w-[calc(100vw-32px)] rounded-card border border-line bg-surface p-0 text-ink shadow-menu backdrop:bg-ink/25"
    >
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4 p-5">
        <h2 className="text-[16px] font-semibold">New board</h2>
        <div className="flex flex-col gap-1">
          <label htmlFor={kindId} className="text-[13px] font-medium">
            Kind
          </label>
          <select id={kindId} value={kind} onChange={(event) => setKind(event.target.value as BoardKind)} className={input}>
            {BOARD_KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
          <p className="text-[12px] text-ink-muted">{BOARD_KINDS.find((k) => k.kind === kind)?.about}</p>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={nameId} className="text-[13px] font-medium">
            Name
          </label>
          <input
            id={nameId}
            ref={nameInput}
            value={name}
            aria-invalid={problem !== null ? true : undefined}
            aria-describedby={problem !== null ? `${nameId}-problem` : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setProblem(null);
            }}
            className={input}
          />
          {problem !== null ? (
            <p id={`${nameId}-problem`} role="alert" className="text-[12px] text-[#B3362B]">
              {problem}
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} className={btnSecondary()}>
            Cancel
          </button>
          <button type="submit" aria-disabled={saving ? "true" : undefined} className={btnPrimary()}>
            {saving ? "Creating…" : "Create board"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

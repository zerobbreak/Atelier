import { useEffect, useRef, useState } from "react";
import { modelInfo, type ModelId } from "../../../shared/models.ts";

/** Puts the keyboard in a text field, after what is already typed there. A field that has it already keeps its cursor. */
export function focusAtEnd(el: HTMLInputElement | HTMLTextAreaElement | null): void {
  if (el === null || document.activeElement === el) return;
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
}

/**
 * Sending the shared draft as a request: one place for what the prompt bar and the Requests panel both do. A send that
 * works empties the draft and says (for screen readers) that Claude is starting; one that fails keeps the text and says why.
 */
export function useSendDraft({
  draft,
  onDraft,
  onSend,
  model,
}: {
  draft: string;
  onDraft: (text: string) => void;
  /** Resolves to null when it was sent, else to why not. */
  onSend: (text: string, model: ModelId) => Promise<string | null>;
  model: ModelId;
}) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const text = draft.trim();
  const canSend = text !== "" && !sending;
  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setProblem(null);
    const why = await onSend(text, model);
    if (!alive.current) return;
    setSending(false);
    if (why === null) {
      onDraft("");
      setSent(`Request sent. Claude is starting on it with ${modelInfo(model).label}.`);
    } else {
      setProblem(why);
    }
  };
  /** Typing clears an old answer. */
  const typed = () => {
    if (problem !== null) setProblem(null);
    if (sent !== "") setSent("");
  };
  return { text, canSend, sending, send, problem, sent, typed };
}

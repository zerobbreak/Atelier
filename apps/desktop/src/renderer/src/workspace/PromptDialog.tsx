import { useEffect, useRef, useState } from "react";
import { PROMPT_LIMIT } from "@atelier/schema";
import { plain } from "../canvas/plain.ts";
import { CloseIcon } from "../components/icons.tsx";
import { COPIED, COPY_REFUSED } from "./handoffView.ts";

/**
 * The build prompt of one screen in a window: scrollable and selectable text, with Copy. When the clipboard refused (the
 * window opens with `refused`), the text is already selected and the window says to press Ctrl+C. "Copied" is only ever
 * said after the clipboard said it worked.
 */
export function PromptDialog({
  name,
  text,
  cut,
  fullLength,
  refused,
  onCopy,
  onClose,
}: {
  name: string;
  text: string;
  cut: boolean;
  fullLength: number;
  /** Opened because the clipboard refused: select the text and say what to do. */
  refused: boolean;
  /** Tries to copy; resolves to whether the clipboard accepted it. */
  onCopy: () => Promise<boolean>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  const [message, setMessage] = useState(refused ? COPY_REFUSED : "");

  const select = () => {
    area.current?.focus({ preventScroll: true });
    area.current?.select();
  };
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    if (refused) select();
    else closeButton.current?.focus();
    return () => {
      if (el?.open) el.close();
    };
    // Opened once; a later refusal is handled by the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The workspace asked again while the window was open (the clipboard refused a second time from the panel).
  useEffect(() => {
    if (!refused) return;
    setMessage(COPY_REFUSED);
    select();
  }, [refused]);

  const close = () => {
    if (dialog.current?.open) dialog.current.close();
    onClose();
    if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
  };
  const copy = async () => {
    const ok = await onCopy();
    if (ok) setMessage(COPIED);
    else {
      setMessage(COPY_REFUSED);
      select();
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Build prompt"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-0 mx-auto mt-[8vh] w-[720px] max-w-[calc(100vw-32px)] rounded-card border border-line bg-surface p-0 text-ink shadow-menu backdrop:bg-ink/25"
    >
      <div className="flex max-h-[84vh] flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
          <h2 className="min-w-0 flex-1 truncate text-[16px] font-semibold" title={name}>
            Build prompt · {plain(name, 80)}
          </h2>
          <button
            ref={closeButton}
            type="button"
            aria-label="Close"
            onClick={close}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="flex min-h-0 flex-col gap-2 px-5 py-3">
          <p className="text-[12px] leading-4 text-ink-muted">
            Plain text made from this screen, ready to give to a builder. Nothing is generated and nothing is written to a file.{" "}
            {cut ? (
              <b className="font-semibold text-[#8A5A12]">
                It was cut: the whole text has {fullLength.toLocaleString("en-US")} characters and only the first {PROMPT_LIMIT.toLocaleString("en-US")} are here.
              </b>
            ) : (
              <span>{text.length.toLocaleString("en-US")} characters.</span>
            )}
          </p>
          <textarea
            ref={area}
            readOnly
            aria-label="Build prompt text"
            value={text}
            spellCheck={false}
            className="box-border h-[52vh] min-h-40 w-full resize-none rounded-control border border-line bg-ground p-3 font-mono text-[12px] leading-[18px] text-ink"
          />
        </div>
        <div className="flex shrink-0 items-center gap-3 border-t border-line px-5 py-3">
          <button type="button" onClick={() => void copy()} className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 text-[13px] font-medium hover:bg-ground">
            Copy prompt
          </button>
          <p role="status" className={`min-w-0 flex-1 text-[12px] leading-4 ${message === COPIED ? "font-medium text-[#276A42]" : "text-ink-muted"}`}>
            {message}
          </p>
          <button type="button" onClick={close} className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 text-[13px] font-medium hover:bg-ground">
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}

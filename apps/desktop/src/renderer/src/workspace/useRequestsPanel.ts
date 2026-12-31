import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Opening and closing the Requests panel with the keyboard in mind. Opening remembers where the keyboard was (the header's
 * pill, the button in the prompt bar) and moves it into the panel's composer; closing from the panel gives it back there,
 * or, when that control is gone (the prompt bar hides while the panel is open), to `restoreFocus`. Whether the panel is open
 * is the workspace's own state (it is remembered per project); this only adds the focus.
 */
export function useRequestsPanel({ open, setOpen, restoreFocus }: { open: boolean; setOpen: (open: boolean) => void; restoreFocus: () => void }) {
  const opener = useRef<HTMLElement | null>(null);
  const restore = useRef(false);
  const wasOpen = useRef(open);
  const [focusToken, setFocusToken] = useState(0);
  const latest = useRef(restoreFocus);
  latest.current = restoreFocus;

  useEffect(() => {
    if (wasOpen.current && !open) {
      const el = opener.current;
      opener.current = null;
      if (restore.current) {
        if (el !== null && el.isConnected) el.focus();
        else latest.current();
      }
      restore.current = false;
    }
    wasOpen.current = open;
  }, [open]);

  /** Opens the panel and puts the keyboard in its composer. When it is open already, only the keyboard moves. */
  const openPanel = useCallback(() => {
    if (!open) {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    setFocusToken((n) => n + 1);
    setOpen(true);
  }, [open, setOpen]);

  /** Closes it. `giveBack: false` is for when something else takes the keyboard next (the inspector's field, the Suggested tab). */
  const close = useCallback(
    (giveBack = true) => {
      if (open) restore.current = giveBack;
      setOpen(false);
    },
    [open, setOpen],
  );

  const focusComposer = useCallback(() => setFocusToken((n) => n + 1), []);
  return { open, openPanel, close, focusComposer, focusToken };
}

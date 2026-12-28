import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";

/** Closes a popup on a press outside it, and gives focus back to what opened it. Escape is the popup's own. */
export function usePopupDismiss(
  open: boolean,
  onClose: () => void,
  popup: React.RefObject<HTMLElement | null>,
  trigger: React.RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popup.current?.contains(target) || trigger.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, onClose, popup, trigger]);
}

export type MenuItem = {
  id: string;
  label: string;
  onSelect?: () => void;
  /** When set the item does nothing, looks muted and says why in its tooltip. */
  disabledReason?: string;
};

/**
 * A button that opens a small menu. Arrow keys move, Enter or Space picks, Escape closes and returns focus to the
 * button. An item that can't be used is aria-disabled with its reason as the tooltip, and stays reachable.
 */
export function ActionMenu({
  label,
  items,
  buttonClassName,
  buttonTitle,
  children,
  align = "left",
}: {
  /** Accessible name of the button. */
  label: string;
  items: MenuItem[];
  buttonClassName: string;
  buttonTitle?: string;
  children: ReactNode;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) button.current?.focus({ preventScroll: true });
  }, []);
  usePopupDismiss(open, () => close(false), menu, button);

  const itemButtons = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  useEffect(() => {
    if (open) itemButtons()[0]?.focus({ preventScroll: true });
  }, [open]);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const all = itemButtons();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (next: number) => {
      event.preventDefault();
      all[(next + all.length) % all.length]?.focus({ preventScroll: true });
    };
    switch (event.key) {
      case "ArrowDown":
        go(at + 1);
        break;
      case "ArrowUp":
        go(at === -1 ? all.length - 1 : at - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(all.length - 1);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case "Tab":
        close(false);
        break;
    }
  };

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={buttonTitle}
        className={buttonClassName}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {children}
      </button>
      {open ? (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={label}
          data-popup=""
          onKeyDown={onMenuKeyDown}
          className={`absolute top-full z-30 mt-1 min-w-48 rounded-card border border-line bg-surface py-1 shadow-float ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {items.map((item) => {
            const disabled = item.disabledReason !== undefined;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                aria-disabled={disabled ? "true" : undefined}
                title={item.disabledReason}
                onClick={() => {
                  if (disabled) return;
                  close();
                  item.onSelect?.();
                }}
                className={`flex h-8 w-full items-center px-3 text-left text-[13px] ${
                  disabled ? "cursor-not-allowed text-ink-muted opacity-60" : "cursor-pointer text-ink hover:bg-ground focus:bg-ground"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

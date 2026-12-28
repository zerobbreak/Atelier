import { useEffect, useRef, useState } from "react";
import type { OpenedProject } from "../../../shared/ipc.ts";
import { isNetworkPath, NETWORK_FOLDER_MESSAGE } from "../lib/paths.ts";
import { btnPrimary, btnSecondaryControl, inputControl, inputControlReadonly } from "./ui.ts";

export const NAME_MAX = 80;

export type Busy = null | "create" | "open" | "pick";

/** Runs one guarded task (the picker owns the re-entrancy guard) and reports its error through `onError`. */
export type RunTask = (
  kind: Exclude<Busy, null>,
  task: () => Promise<OpenedProject | null>,
  onError: (message: string | null) => void,
) => Promise<void>;

function CloseIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 4 L14 14 M14 4 L4 14" />
    </svg>
  );
}

export function NewProjectDialog({
  open,
  busy,
  run,
  onClose,
}: {
  open: boolean;
  busy: Busy;
  run: RunTask;
  /** Fires after the native dialog has closed, however it closed. */
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set only by our own close calls. A close we didn't ask for while a task runs is reverted.
  const closeAllowed = useRef(false);
  const wasBusy = useRef(false);

  // A control that disables itself while busy drops focus to <body>; bring it back into the dialog.
  useEffect(() => {
    const el = dialogRef.current;
    if (wasBusy.current && busy === null && el?.open) {
      const active = document.activeElement;
      if (active === null || active === document.body) nameRef.current?.focus();
    }
    wasBusy.current = busy !== null;
  }, [busy]);

  // `open` drives the native dialog. Fields reset each time it opens.
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      setName("");
      setParentDir(null);
      setError(null);
      el.showModal();
      // showModal focuses the first control (Close); the name is where typing starts.
      nameRef.current?.focus();
    } else if (!open && el.open) {
      closeAllowed.current = true;
      el.close();
    }
  }, [open]);

  const trimmed = name.trim();
  const canCreate = trimmed.length > 0 && parentDir !== null && busy === null;
  const showHint = busy === null && !canCreate;
  const hintId = "create-hint";

  const requestClose = () => {
    closeAllowed.current = true;
    dialogRef.current?.close();
  };

  const chooseFolder = () =>
    run(
      "pick",
      async () => {
        const dir = await window.atelier.projects.pickFolder();
        if (dir === null) return null;
        if (isNetworkPath(dir)) {
          setError(NETWORK_FOLDER_MESSAGE);
          return null;
        }
        setParentDir(dir);
        return null;
      },
      setError,
    );

  const create = () => {
    if (!canCreate || parentDir === null) return;
    void run(
      "create",
      async () => {
        const opened = await window.atelier.projects.create({ name: trimmed, parentDir });
        // Close first; the caller then lands on home.
        requestClose();
        return opened;
      },
      setError,
    );
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="new-project-title"
      onClose={() => {
        const allowed = closeAllowed.current;
        closeAllowed.current = false;
        // Chromium force-closes on a repeated Escape (CloseWatcher) even when `cancel` is prevented.
        // A create or folder pick in flight must not lose its dialog or its error, so reopen.
        if (!allowed && busy !== null) {
          dialogRef.current?.showModal();
          return;
        }
        onClose();
      }}
      onCancel={(event) => {
        // Escape. A create or folder pick in flight must not be abandoned.
        if (busy !== null) event.preventDefault();
      }}
      onKeyDown={(event) => {
        // Stopping the keydown stops the close request before CloseWatcher sees it.
        if (event.key === "Escape" && busy !== null) event.preventDefault();
      }}
      className="m-auto max-h-[calc(100vh-32px)] w-[520px] max-w-[calc(100vw-32px)] overflow-auto rounded-card border border-line bg-surface p-7 text-ink shadow-[0_24px_64px_rgba(29,28,25,0.20)] backdrop:bg-[rgba(29,28,25,0.4)]"
    >
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between">
          <h2 id="new-project-title" className="text-[20px] leading-7 font-semibold">
            New project
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={requestClose}
            disabled={busy !== null}
            className="-mr-2.5 flex size-11 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground disabled:cursor-not-allowed disabled:opacity-60"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="project-name" className="text-[13px] font-medium">
              Project name
            </label>
            <input
              id="project-name"
              ref={nameRef}
              type="text"
              className={inputControl}
              maxLength={NAME_MAX}
              value={name}
              placeholder="e.g. Checkout redesign"
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) create();
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="project-location" className="text-[13px] font-medium">
              Location
            </label>
            <div className="flex items-center gap-2">
              <input
                id="project-location"
                type="text"
                readOnly
                className={`${inputControlReadonly} flex-1`}
                value={parentDir ?? ""}
                placeholder="No folder chosen"
                aria-describedby="location-help"
              />
              <button
                type="button"
                className={`${btnSecondaryControl("lg")} shrink-0`}
                onClick={() => void chooseFolder()}
                disabled={busy !== null}
              >
                Choose folder
              </button>
            </div>
            <p id="location-help" className="text-[13px] leading-5 text-ink-muted">
              Atelier creates a folder named after your project, with an atelier.json file inside.
            </p>
          </div>
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded-control border border-warn-border bg-warn-bg px-4 py-3 text-[14px]"
          >
            {error}
          </p>
        ) : null}

        <div className="flex flex-col gap-3">
          <div role="status" className="empty:hidden">
            {busy === "create" ? (
              <p className="text-[13px] leading-5 text-ink-muted">Creating project…</p>
            ) : null}
          </div>
          {busy === "create" ? null : showHint ? (
            <p id={hintId} className="text-[13px] leading-5 text-ink-muted">
              Add a name and choose a folder to continue
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={btnSecondaryControl("lg")}
              onClick={requestClose}
              disabled={busy !== null}
            >
              Cancel
            </button>
            <button
              type="button"
              className={btnPrimary("lg")}
              onClick={create}
              disabled={!canCreate}
              aria-describedby={showHint ? hintId : undefined}
            >
              Create project
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

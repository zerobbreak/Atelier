import { useEffect, useRef, useState } from "react";
import { userMessage } from "../lib/userMessage.ts";
import { btnPrimary, btnSecondaryControl, inputControl } from "./ui.ts";

type Mode = "sign-in" | "sign-up";

const textButton =
  "inline-flex h-11 cursor-pointer items-center text-[14px] text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-60";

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

export function AccountDialog({
  open,
  onClose,
  onSignedIn,
}: {
  open: boolean;
  /** Fires after the native dialog has closed, however it closed. */
  onClose: () => void;
  /** Fires once the account is signed in, right after the dialog closes. */
  onSignedIn: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // State updates are async; the ref is what actually stops a second submit.
  const busyRef = useRef(false);
  // Set only by our own close calls. A close we didn't ask for while submitting is reverted.
  const closeAllowed = useRef(false);
  const wasBusy = useRef(false);

  const signUp = mode === "sign-up";
  const firstField = () => (signUp ? nameRef.current : emailRef.current) ?? emailRef.current;

  // A control that disables itself while busy drops focus to <body>; bring it back into the dialog.
  useEffect(() => {
    const el = dialogRef.current;
    if (wasBusy.current && !busy && el?.open) {
      const active = document.activeElement;
      if (active === null || active === document.body) firstField()?.focus();
    }
    wasBusy.current = busy;
  });

  // `open` drives the native dialog. Every field is reset each time it opens.
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      setMode("sign-in");
      setName("");
      setEmail("");
      setPassword("");
      setError(null);
      el.showModal();
      // showModal focuses the first control (Close); typing starts in the email field.
      emailRef.current?.focus();
    } else if (!open && el.open) {
      closeAllowed.current = true;
      el.close();
    }
  }, [open]);

  const canSubmit =
    !busy && email.trim() !== "" && password !== "" && (!signUp || name.trim() !== "");

  const requestClose = () => {
    closeAllowed.current = true;
    dialogRef.current?.close();
  };

  const submit = async () => {
    if (busyRef.current || !canSubmit) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const status = signUp
        ? await window.atelier.account.signUp({ name: name.trim(), email: email.trim(), password })
        : await window.atelier.account.signIn({ email: email.trim(), password });
      if (status.state === "signed-in") {
        setPassword("");
        requestClose();
        onSignedIn();
      } else if (status.state === "error") {
        setError(status.message);
      } else if (status.state === "not-configured") {
        setError("Atelier accounts aren't set up in this build");
      } else {
        setError("Couldn't sign you in. Try again.");
      }
    } catch (err) {
      setError(userMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const title = signUp ? "Create account" : "Sign in";
  const busyLabel = signUp ? "Creating account…" : "Signing in…";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="account-dialog-title"
      onClose={() => {
        const allowed = closeAllowed.current;
        closeAllowed.current = false;
        // Chromium force-closes on a repeated Escape (CloseWatcher) even when `cancel` is prevented.
        // A submit in flight must not lose its dialog or its error, so reopen.
        if (!allowed && busy) {
          dialogRef.current?.showModal();
          return;
        }
        // Never keep a password once the dialog is closed.
        setPassword("");
        onClose();
      }}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onKeyDown={(event) => {
        // Stopping the keydown stops the close request before CloseWatcher sees it.
        if (event.key === "Escape" && busy) event.preventDefault();
      }}
      className="m-auto max-h-[calc(100vh-32px)] w-[440px] max-w-[calc(100vw-32px)] overflow-auto rounded-card border border-line bg-surface p-7 text-ink shadow-[0_24px_64px_rgba(29,28,25,0.20)] backdrop:bg-[rgba(29,28,25,0.4)]"
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-6"
      >
        <div className="flex items-center justify-between">
          <h2 id="account-dialog-title" className="text-[20px] leading-7 font-semibold">
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={requestClose}
            disabled={busy}
            className="-mr-2.5 flex size-11 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground disabled:cursor-not-allowed disabled:opacity-60"
          >
            <CloseIcon />
          </button>
        </div>

        <p className="-mt-3 text-[13px] leading-5 text-ink-muted">
          Your Atelier account keeps your project links. It is separate from your Claude sign-in.
        </p>

        <div className="flex flex-col gap-5">
          {signUp ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="account-name" className="text-[13px] font-medium">
                Name
              </label>
              <input
                id="account-name"
                ref={nameRef}
                type="text"
                className={inputControl}
                maxLength={80}
                value={name}
                autoComplete="name"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="account-email" className="text-[13px] font-medium">
              Email
            </label>
            <input
              id="account-email"
              ref={emailRef}
              type="email"
              className={inputControl}
              maxLength={254}
              value={email}
              autoComplete="email"
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="account-password" className="text-[13px] font-medium">
              Password
            </label>
            <input
              id="account-password"
              type="password"
              className={inputControl}
              maxLength={128}
              value={password}
              autoComplete={signUp ? "new-password" : "current-password"}
              aria-describedby={signUp ? "account-password-help" : undefined}
              onChange={(event) => setPassword(event.target.value)}
            />
            {signUp ? (
              <p id="account-password-help" className="text-[13px] leading-5 text-ink-muted">
                Use 8 to 128 characters.
              </p>
            ) : null}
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
            {busy ? <p className="text-[13px] leading-5 text-ink-muted">{busyLabel}</p> : null}
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className={textButton}
              disabled={busy}
              onClick={() => {
                setMode(signUp ? "sign-in" : "sign-up");
                setPassword("");
                setError(null);
              }}
            >
              {signUp ? "I already have an account" : "Create an account"}
            </button>
            <div className="flex gap-2">
              <button type="button" className={btnSecondaryControl("lg")} onClick={requestClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className={btnPrimary("lg")} disabled={!canSubmit}>
                {title}
              </button>
            </div>
          </div>
        </div>
      </form>
    </dialog>
  );
}

import { useEffect, useState, type ReactNode } from "react";
import type { AuthStatus } from "../../../shared/ipc.ts";
import { FocusHeading } from "../components/FocusHeading.tsx";
import { Logo } from "../components/Logo.tsx";
import { Spinner } from "../components/Spinner.tsx";
import { WarnIcon } from "../components/icons.tsx";
import { btnPrimary, btnSecondary, card } from "../components/ui.ts";
import type { SignInIssue } from "../app/reducer.ts";

export const CLAUDE_CODE_URL = "https://claude.com/claude-code";
export const HINT_DELAY_MS = 60_000;

type Props =
  | { checking: true }
  | {
      checking?: false;
      status: SignInIssue;
      waiting: boolean;
      from: "check" | "login";
      onLogin: () => void;
      onCancel: () => void;
      onCheck: () => Promise<AuthStatus>;
    };

const TITLE = "text-[28px] leading-9 font-semibold";
const SUBTITLE = "text-[20px] leading-7 font-semibold";
const BODY = "text-[14px] leading-[22px] text-ink-muted";

function openExternal(url: string) {
  void window.atelier.openExternal(url).catch(() => undefined);
}

function Card({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return (
    <main className="flex h-full items-center justify-center overflow-auto p-6">
      <div
        className={`${card} ${warn ? "border-warn-border" : ""} flex w-full max-w-[480px] flex-col items-center p-10 text-center`}
      >
        {children}
      </div>
    </main>
  );
}

function Brand() {
  return (
    <>
      <Logo size={48} decorative />
      <div className="mt-3 text-[16px] font-semibold">Atelier</div>
    </>
  );
}

const Footnote = () => (
  <p className="mt-5 text-[12px] leading-[18px] text-ink-muted">
    Atelier never sees your password. Sign-in is handled by Claude Code.
  </p>
);

/** Result of a manual re-check, shown only when there is something to say. */
function Note({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="status" className="mt-3 text-[13px] text-ink-muted">
      {text}
    </p>
  );
}

export function SignIn(props: Props) {
  if (props.checking) {
    // The hidden app-level status announces "Checking your Claude sign-in".
    return (
      <Card>
        <Logo size={48} decorative />
        <div className="mt-6 flex items-center gap-3 text-ink-muted">
          <Spinner />
          <span>Checking your Claude sign-in…</span>
        </div>
      </Card>
    );
  }
  return <Active {...props} />;
}

function Active({
  status,
  waiting,
  from,
  onLogin,
  onCancel,
  onCheck,
}: Extract<Props, { status: SignInIssue }>) {
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [hint, setHint] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // Subscribe once, before any login starts, so an early URL is never missed.
  useEffect(() => window.atelier.auth.onLoginUrl((url) => setLoginUrl(url)), []);

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setHint(true), HINT_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setHint(false);
      setLoginUrl(null);
      setCancelling(false);
      setNote(null);
    };
  }, [waiting]);

  const check = async () => {
    if (checking) return;
    setChecking(true);
    setNote(null);
    try {
      const result = await onCheck();
      // Say something when the screen will not change by itself.
      if (waiting && result.state !== "signed-in") setNote("Not signed in yet.");
      else if (result.state === status.state) {
        if (result.state === "cli-missing") setNote("Still not found.");
        else if (result.state === "error") setNote("Still the same.");
      }
    } finally {
      setChecking(false);
    }
  };

  const cancel = () => {
    setCancelling(true);
    onCancel();
  };

  if (waiting) {
    const safeUrl = loginUrl !== null && /^https:\/\//i.test(loginUrl) ? loginUrl : null;
    const showHint = hint && !safeUrl;
    return (
      <Card>
        <Brand />
        <span aria-hidden="true" className="mt-6 h-2 w-2 rounded-full bg-accent" />
        <h1 className={`mt-3 ${SUBTITLE}`}>Finish signing in in your browser</h1>
        <p className={`mt-2 ${BODY}`}>
          Atelier will continue as soon as Claude Code reports you are signed in.
        </p>
        <div className="mt-5 flex flex-col items-center gap-3">
          <button
            type="button"
            autoFocus
            className={btnSecondary("lg")}
            onClick={cancel}
            disabled={cancelling}
          >
            Cancel
          </button>
          {safeUrl ? (
            <p className="text-[13px] text-ink-muted">
              Browser didn't open?{" "}
              <a
                href={safeUrl}
                className="font-medium text-accent underline"
                onClick={(event) => {
                  event.preventDefault();
                  openExternal(safeUrl);
                }}
              >
                Open the sign-in page
              </a>
            </p>
          ) : null}
        </div>
        {showHint || safeUrl ? (
          <div className="mt-5 flex w-full flex-col items-start gap-3 text-left">
            {showHint ? (
              <p className="rounded-control border border-warn-border bg-warn-bg p-3 text-[13px] leading-5">
                Still waiting? Use the terminal instead: run <code>claude auth login</code>, choose
                Claude subscription, then come back and click Check again.
              </p>
            ) : null}
            <button type="button" className={btnSecondary("lg")} onClick={check} disabled={checking}>
              Check again
            </button>
          </div>
        ) : null}
        <Note text={note} />
      </Card>
    );
  }

  switch (status.state) {
    case "cli-missing":
      return (
        <Card warn>
          <Brand />
          <WarnIcon className="mt-6 text-warn-icon" />
          <FocusHeading key="cli-missing" className={`mt-2 ${SUBTITLE}`}>
            Claude Code isn't installed
          </FocusHeading>
          <p className={`mt-2 ${BODY}`}>
            Atelier needs Claude Code to sign you in and run your agents. Install it, then check
            again.
          </p>
          <div className="mt-5 flex items-center gap-4">
            <a
              href={CLAUDE_CODE_URL}
              onClick={(event) => {
                event.preventDefault();
                openExternal(CLAUDE_CODE_URL);
              }}
              className="inline-flex min-h-11 items-center rounded-control border border-warn-border bg-warn-bg px-5 text-[14px] font-medium text-ink no-underline"
            >
              Get Claude Code
            </a>
            <button type="button" className={btnSecondary("lg")} onClick={check} disabled={checking}>
              Check again
            </button>
          </div>
          <Note text={note} />
        </Card>
      );

    case "wrong-method":
      return (
        <Card>
          <Brand />
          <FocusHeading key="wrong-method" className={`mt-6 ${SUBTITLE}`}>
            Not a Claude subscription
          </FocusHeading>
          <p className={`mt-2 ${BODY}`}>
            You're signed in to Claude Code with an API key or Console account. Atelier uses your
            Claude subscription.
          </p>
          <button type="button" className={`${btnPrimary("lg")} mt-5`} onClick={onLogin}>
            Sign in with Claude
          </button>
          <Footnote />
        </Card>
      );

    case "error":
      return (
        <Card>
          <Brand />
          <FocusHeading key="error" className={`mt-6 ${SUBTITLE}`}>
            Sign-in didn't finish
          </FocusHeading>
          <p role="alert" className={`mt-2 ${BODY}`}>
            {status.message}
          </p>
          <button
            type="button"
            className={`${btnSecondary("lg")} mt-5`}
            onClick={from === "login" ? onLogin : check}
            disabled={checking}
          >
            Try again
          </button>
          <Note text={note} />
          <Footnote />
        </Card>
      );

    case "signed-out":
      return (
        <Card>
          <Brand />
          <FocusHeading key="signed-out" className={`mt-6 ${TITLE}`}>
            Sign in with your Claude subscription
          </FocusHeading>
          <p className={`mt-3 ${BODY}`}>
            Atelier uses the Claude Code app already installed on this computer. Your Claude plan
            covers the work, so there is no separate account to create.
          </p>
          <button type="button" className={`${btnPrimary("xl")} mt-7 w-full`} onClick={onLogin}>
            Sign in with Claude
          </button>
          <Footnote />
        </Card>
      );
  }
}

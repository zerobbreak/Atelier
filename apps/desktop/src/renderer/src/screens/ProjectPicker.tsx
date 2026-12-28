import { useEffect, useRef, useState } from "react";
import type { OpenedProject, RecentProject } from "../../../shared/ipc.ts";
import type { Account } from "../app/reducer.ts";
import { EmptyBoardsArt } from "../components/EmptyBoardsArt.tsx";
import { FocusHeading } from "../components/FocusHeading.tsx";
import { LandingHeader } from "../components/LandingHeader.tsx";
import { NewProjectDialog, type Busy, type RunTask } from "../components/NewProjectDialog.tsx";
import { card } from "../components/ui.ts";
import { isNetworkPath, NETWORK_FOLDER_MESSAGE } from "../lib/paths.ts";
import { formatDate } from "../lib/project.ts";
import { userMessage } from "../lib/userMessage.ts";

const textButton =
  "inline-flex h-11 cursor-pointer items-center text-[14px] text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-60";

export function ProjectPicker({
  account,
  onOpened,
}: {
  account: Account;
  onOpened: (opened: OpenedProject) => void;
}) {
  const [recent, setRecent] = useState<RecentProject[] | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // State updates are async; the ref is what actually stops a second submit.
  const busyRef = useRef(false);
  const fabRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    window.atelier.projects.listRecent().then(
      (list) => live && setRecent(list),
      (err: unknown) => {
        if (!live) return;
        setRecent([]);
        setError(userMessage(err));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const run: RunTask = async (kind, task, onError) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    onError(null);
    try {
      const opened = await task();
      if (opened) onOpened(opened);
    } catch (err) {
      onError(userMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const openExisting = () =>
    run(
      "open",
      async () => {
        const dir = await window.atelier.projects.pickFolder();
        if (dir === null) return null;
        if (isNetworkPath(dir)) {
          setError(NETWORK_FOLDER_MESSAGE);
          return null;
        }
        return window.atelier.projects.open(dir);
      },
      setError,
    );

  const openRecent = (path: string) =>
    run("open", () => window.atelier.projects.open(path), setError);

  const openExistingButton = (
    <button type="button" className={textButton} onClick={() => void openExisting()} disabled={busy !== null}>
      Open an existing project
    </button>
  );

  return (
    <div className="flex h-full min-w-[960px] flex-col overflow-auto bg-ground">
      <LandingHeader account={account} />

      <main className="flex flex-1 flex-col items-center px-8 pb-14">
        {error ? (
          <p
            role="alert"
            className="w-full max-w-[640px] rounded-control border border-warn-border bg-warn-bg px-4 py-3 text-[14px]"
          >
            {error}
          </p>
        ) : null}

        {recent !== null && recent.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <EmptyBoardsArt />
            <FocusHeading className="mt-7 text-[28px] leading-9 font-semibold">No projects yet</FocusHeading>
            <p className="mt-2 max-w-[420px] text-[14px] leading-[22px] text-ink-muted">
              Choose <strong className="font-semibold text-ink">New project</strong> to start designing. Each
              project keeps its boards, brain and chats together.
            </p>
            <div className="mt-3">{openExistingButton}</div>
          </div>
        ) : (
          // Loading and the recent list share this tree position, so the h1 (and its focus) survives the load.
          <div
            className={`flex w-full max-w-[640px] flex-1 flex-col gap-4 ${
              recent === null ? "items-center justify-center text-center" : "pt-16"
            }`}
          >
            <FocusHeading className="text-[28px] leading-9 font-semibold">Projects</FocusHeading>
            {recent === null ? (
              <p className="text-[14px] text-ink-muted">Loading…</p>
            ) : (
              <>
                <ul className={`${card} flex flex-col px-2`}>
                  {recent.map((item) => {
                    const date = formatDate(item.openedAt);
                    return (
                      <li key={item.path} className="border-b border-line last:border-b-0">
                        <button
                          type="button"
                          onClick={() => void openRecent(item.path)}
                          disabled={busy !== null}
                          className="flex min-h-14 w-full cursor-pointer flex-col items-start justify-center gap-0.5 rounded-control px-2 py-2 text-left hover:bg-ground disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <span className="text-[14px] font-medium">{item.name}</span>
                          <span className="max-w-full truncate text-[12px] text-ink-muted">
                            {item.path}
                            {date ? ` · Opened ${date}` : ""}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <div>{openExistingButton}</div>
              </>
            )}
          </div>
        )}
      </main>

      <button
        ref={fabRef}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setDialogOpen(true)}
        disabled={busy !== null}
        className="fixed right-8 bottom-8 inline-flex h-[52px] cursor-pointer items-center gap-2 rounded-full bg-accent pr-6 pl-[18px] text-[14px] font-semibold text-white shadow-[0_2px_8px_rgba(29,28,25,0.14)] hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M9 3 V15 M3 9 H15" />
        </svg>
        New project
      </button>

      <NewProjectDialog
        open={dialogOpen}
        busy={busy}
        run={run}
        onClose={() => {
          setDialogOpen(false);
          fabRef.current?.focus();
        }}
      />
    </div>
  );
}

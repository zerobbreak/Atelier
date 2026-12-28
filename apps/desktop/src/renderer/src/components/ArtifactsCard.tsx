import { useCallback, useEffect, useRef, useState } from "react";
import type { ArtifactsList, LinkedArtifact } from "../../../shared/ipc.ts";
import { formatDate } from "../lib/project.ts";
import { userMessage } from "../lib/userMessage.ts";
import { btnPrimary, btnSecondary, card, input } from "./ui.ts";

const displayName = (item: LinkedArtifact) => item.title ?? `Claude artifact ${item.claudeId}`;

/**
 * Claude artifact links for one project, saved in the project's own atelier.json (no account needed).
 * `projectPath` is the project folder. Mount it with `key={projectPath}` so a project switch starts clean.
 */
export function ArtifactsCard({ projectPath }: { projectPath: string }) {
  const [list, setList] = useState<ArtifactsList | null>(null);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // The ref is what stops a second add/remove; state only drives the disabled look.
  const busyRef = useRef(false);
  // Only the newest list request may write. A stale response (older request, or after unmount) is dropped.
  const requestId = useRef(0);
  const alive = useRef(true);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const refocus = useRef(false);
  const urlRef = useRef<HTMLInputElement>(null);
  const refocusUrl = useRef(false);

  // `quiet` keeps the current content on screen (and focus where it is) while a refresh runs.
  const load = useCallback((quiet = false) => {
    const id = ++requestId.current;
    if (!quiet) setList(null);
    void window.atelier.artifacts.list(projectPath).then(
      (result): ArtifactsList => result,
      (err: unknown): ArtifactsList => ({ state: "error", message: userMessage(err) }),
    ).then((result) => {
      if (id !== requestId.current) return;
      setList(result);
    });
  }, [projectPath]);
  const tryAgain = () => {
    setActionError(null);
    load();
  };

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
      requestId.current += 1;
    };
  }, [load]);

  // After a removal the focused Remove button is gone; keep focus in the card instead of dropping it to <body>.
  useEffect(() => {
    if (!refocus.current || list === null) return;
    refocus.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) headingRef.current?.focus();
  }, [list]);

  // Chromium drops focus to <body> when the focused Add button disables itself while busy.
  useEffect(() => {
    if (busy || !refocusUrl.current) return;
    refocusUrl.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) urlRef.current?.focus();
  }, [busy]);

  const guarded = async (task: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    setAnnouncement("");
    try {
      await task();
    } catch (err) {
      if (alive.current) setActionError(userMessage(err));
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const trimmedUrl = url.trim();
  const trimmedTitle = title.trim();

  const add = () => {
    if (trimmedUrl === "") return;
    void guarded(async () => {
      refocusUrl.current = true;
      const added = await window.atelier.artifacts.add({
        projectPath,
        url: trimmedUrl,
        ...(trimmedTitle ? { title: trimmedTitle } : {}),
      });
      if (!alive.current) return;
      setAnnouncement(`Linked ${displayName(added)}`);
      setUrl("");
      setTitle("");
      load(true);
    });
  };

  const remove = (item: LinkedArtifact) =>
    void guarded(async () => {
      try {
        await window.atelier.artifacts.remove({ projectPath, artifactId: item.id });
        if (alive.current) setAnnouncement(`Removed ${displayName(item)}`);
      } finally {
        // Even when it was already gone, show what is really there.
        if (alive.current) {
          refocus.current = true;
          load(true);
        }
      }
    });

  const open = (item: LinkedArtifact) => {
    setActionError(null);
    window.atelier.openExternal(item.url).catch((err: unknown) => {
      if (alive.current) setActionError(userMessage(err));
    });
  };

  return (
    <section aria-labelledby="artifacts-h">
      <h2 id="artifacts-h" ref={headingRef} tabIndex={-1} className="text-[16px] font-semibold outline-none">
        Claude artifacts
      </h2>

      <p className="mt-0.5 text-[13px] text-ink-muted">Saved in this project's folder.</p>

      <div className={`${card} mt-3 p-4`}>
        {list === null ? (
          <p className="text-[13px] text-ink-muted">Loading…</p>
        ) : list.state === "error" ? (
          <div className="flex flex-col items-start gap-3">
            <p
              role="alert"
              className="w-full rounded-control border border-warn-border bg-warn-bg px-4 py-3 text-[14px]"
            >
              {list.message}
            </p>
            <button type="button" className={btnSecondary()} onClick={tryAgain}>
              Try again
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {list.items.length === 0 ? (
              <p className="text-[13px] text-ink-muted">No artifacts linked yet</p>
            ) : (
              <ul className="flex flex-col">
                {list.items.map((item) => {
                  const date = formatDate(item.addedAt);
                  const name = displayName(item);
                  return (
                    <li
                      key={item.id}
                      className="flex items-center gap-2 border-b border-line py-2 last:border-b-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[14px] font-medium" title={name}>
                          {name}
                        </div>
                        {date ? <div className="text-[12px] text-ink-muted">Added {date}</div> : null}
                      </div>
                      <button
                        type="button"
                        aria-label={`Open ${name}`}
                        className={btnSecondary()}
                        onClick={() => open(item)}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${name}`}
                        className={btnSecondary()}
                        onClick={() => remove(item)}
                        disabled={busy}
                      >
                        Remove
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <form
              className="flex flex-col gap-3 border-t border-line pt-3"
              onSubmit={(event) => {
                event.preventDefault();
                add();
              }}
            >
              <div className="flex flex-col gap-1.5">
                <label htmlFor="artifact-url" className="text-[13px] font-medium">
                  Claude artifact link
                </label>
                <input
                  id="artifact-url"
                  ref={urlRef}
                  type="text"
                  className={input}
                  value={url}
                  placeholder="https://claude.ai/artifact/…"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={2048}
                  onChange={(event) => setUrl(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="artifact-title" className="text-[13px] font-medium">
                  Title
                </label>
                <input
                  id="artifact-title"
                  type="text"
                  className={input}
                  value={title}
                  placeholder="Optional"
                  autoComplete="off"
                  maxLength={200}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>
              <div>
                <button type="submit" className={btnPrimary()} disabled={busy || trimmedUrl === ""}>
                  Add
                </button>
              </div>
            </form>
          </div>
        )}

        {actionError ? (
          <p
            role="alert"
            className="mt-3 rounded-control border border-warn-border bg-warn-bg px-4 py-3 text-[14px]"
          >
            {actionError}
          </p>
        ) : null}
      </div>

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}

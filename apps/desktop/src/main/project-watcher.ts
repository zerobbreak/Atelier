import { watch, type FSWatcher } from "node:fs";
import { readAgentFile, AGENT_FILE } from "@atelier/project-store";
import type { Project } from "@atelier/schema";
import type { ProjectChange } from "../shared/ipc.ts";
import type { ChangeSequence } from "./change-sequence.ts";
import { UserFacingError } from "./projects.ts";

const PROJECT_FILE = "atelier.json";
const DEFAULT_DEBOUNCE_MS = 100;
const DEFAULT_RETRY_MS = 150;

const READ_FAILED = "Couldn't read atelier.json";
const WATCH_FAILED = "Atelier can't watch this project folder for changes";

export interface ProjectWatcher {
  /** Reads the project now (same rules as a change) and remembers it as the last result, so it is not sent again. */
  current(): Promise<ProjectChange>;
  /** Stops watching. Nothing is sent afterwards, even from a read that is already running. */
  close(): void;
}

export interface ProjectWatcherDeps {
  /** The project and the revision (the exact file contents it came from). */
  readSnapshot(path: string): Promise<{ project: Project; revision: string }>;
  /** Orders this watcher's reports against the app's own saves: see change-sequence.ts. */
  sequence: Pick<ChangeSequence, "next" | "lastWrite">;
  /**
   * Called when atelier.agent.json changes (never for atelier.json, and atelier.json changes never call this).
   * Sent only when the file's contents really differ from the last report. Lock, temp, set-aside and selection files are ignored.
   */
  onAgentChange?: () => void;
  /** A key that changes when the agent file does. Default: its revision, or what is wrong with it. */
  readAgentKey?(path: string): Promise<string>;
  /** Wait after the last file event before reading. Default 100 ms. */
  debounceMs?: number;
  /** Wait before the one retry of a failed read. Default 150 ms. */
  retryMs?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Exact names only, so lock files, temp files, `atelier.agent.broken-*.json` and the selection file never count. */
function isNamed(filename: string | Buffer | null, wanted: string): boolean {
  if (filename === null) return true; // some platforms don't say which file changed
  const name = filename.toString();
  return process.platform === "win32" ? name.toLowerCase() === wanted : name === wanted;
}

const isProjectFile = (filename: string | Buffer | null): boolean => isNamed(filename, PROJECT_FILE);
const isAgentFile = (filename: string | Buffer | null): boolean => isNamed(filename, AGENT_FILE);

async function defaultAgentKey(path: string): Promise<string> {
  const read = await readAgentFile(path);
  return read.status === "ok" ? `ok:${read.revision}` : read.status === "missing" ? "missing" : `broken:${read.message}`;
}

/**
 * Watches the project folder (not the file: Atelier saves by renaming a temp file over atelier.json, which
 * would end a watch on the file) and calls `onChange` with the new project, or a plain error, when it changes.
 */
export function watchProject(
  path: string,
  onChange: (change: ProjectChange) => void,
  deps: ProjectWatcherDeps,
): ProjectWatcher {
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const retryMs = deps.retryMs ?? DEFAULT_RETRY_MS;

  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watcher: FSWatcher | undefined;
  let lastKey: string | undefined;
  let queued = false;
  let tail: Promise<unknown> = Promise.resolve();

  /** Runs tasks one at a time, so two reads never overlap. */
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  }

  /** `stale`: the app saved something while this read ran, so the read may show the file from before that save. */
  async function readOnce(): Promise<{ change: ProjectChange; stale: boolean }> {
    const seq = deps.sequence.next(); // numbered before the read starts: a later save outranks it
    const finish = (change: ProjectChange) => ({ change, stale: deps.sequence.lastWrite() > seq });
    for (let attempt = 0; ; attempt++) {
      try {
        const snap = await deps.readSnapshot(path);
        return finish({ path, state: "ok", project: snap.project, revision: snap.revision, seq });
      } catch (e) {
        // A replace can briefly show the file as missing or half written: look once more before reporting.
        if (attempt === 0 && !closed) {
          await sleep(retryMs);
          continue;
        }
        const message = e instanceof UserFacingError ? e.message : READ_FAILED;
        return finish({ path, state: "error", message, seq });
      }
    }
  }

  // What makes two reports "the same" for the renderer: the file contents, or the same message. Never `seq`.
  const keyOf = (change: ProjectChange): string => (change.state === "ok" ? `ok:${change.revision ?? ""}` : `error:${change.message}`);

  /** Sends `change` unless it is what the renderer already has, or the watcher is closed. */
  function emit(change: ProjectChange): void {
    if (closed) return;
    const key = keyOf(change);
    if (key === lastKey) return;
    lastKey = key;
    try {
      onChange(change);
    } catch {
      // The receiver failing must never take the watcher (or the main process) down.
    }
  }

  function check(): void {
    // Changes that arrive while a read runs queue exactly one more read after it.
    if (closed || queued) return;
    queued = true;
    void exclusive(async () => {
      queued = false;
      if (closed) return;
      const { change, stale } = await readOnce();
      // The renderer would ignore a report numbered below the app's own save, and remembering it as sent would then
      // hide the same file later. Look again instead, after the save.
      if (stale) schedule();
      else emit(change);
    });
  }

  function schedule(): void {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(check, debounceMs);
  }

  // The agent file has its own timer, its own reads and its own memory of what was reported.
  let agentTimer: ReturnType<typeof setTimeout> | undefined;
  let agentLastKey: string | undefined;
  let agentTail: Promise<unknown> = Promise.resolve();
  const agentKey = deps.readAgentKey ?? defaultAgentKey;

  function checkAgent(): void {
    if (closed || !deps.onAgentChange) return;
    agentTail = agentTail
      .then(async () => {
        if (closed) return;
        const key = await agentKey(path);
        if (closed || key === agentLastKey) return;
        agentLastKey = key;
        try {
          deps.onAgentChange?.();
        } catch {
          // The receiver failing must never take the watcher down.
        }
      })
      .catch(() => undefined);
  }

  function scheduleAgent(): void {
    if (closed || !deps.onAgentChange) return;
    clearTimeout(agentTimer);
    agentTimer = setTimeout(checkAgent, debounceMs);
  }

  function fail(): void {
    emit({ path, state: "error", message: WATCH_FAILED });
    close();
  }

  function close(): void {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    clearTimeout(agentTimer);
    try {
      watcher?.close();
    } catch {
      // Already closed.
    }
  }

  // Start watching before the first read so a change between the two is not missed.
  try {
    watcher = watch(path, { persistent: false }, (_event, filename) => {
      if (isProjectFile(filename)) schedule();
      if (isAgentFile(filename)) scheduleAgent();
    });
    watcher.on("error", fail);
  } catch {
    // Report asynchronously: the caller doesn't have the watcher yet.
    queueMicrotask(fail);
  }

  // What the agent file holds now counts as already reported, so the first real change is the first event.
  if (deps.onAgentChange) {
    void agentKey(path).then(
      (key) => {
        agentLastKey ??= key;
      },
      () => undefined,
    );
  }

  return {
    current: () =>
      exclusive(async () => {
        const { change, stale } = await readOnce();
        // A stale answer is still returned (the caller asked), but not remembered as sent, so a later event still goes out.
        if (!closed && !stale) lastKey = keyOf(change);
        return change;
      }),
    close,
  };
}

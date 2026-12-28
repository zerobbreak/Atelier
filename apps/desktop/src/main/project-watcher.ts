import { watch, type FSWatcher } from "node:fs";
import type { Project } from "@atelier/schema";
import type { ProjectChange } from "../shared/ipc.ts";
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
  readProject(path: string): Promise<Project>;
  /** Wait after the last file event before reading. Default 100 ms. */
  debounceMs?: number;
  /** Wait before the one retry of a failed read. Default 150 ms. */
  retryMs?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function isProjectFile(filename: string | Buffer | null): boolean {
  if (filename === null) return true; // some platforms don't say which file changed
  const name = filename.toString();
  return process.platform === "win32" ? name.toLowerCase() === PROJECT_FILE : name === PROJECT_FILE;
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

  async function readOnce(): Promise<ProjectChange> {
    for (let attempt = 0; ; attempt++) {
      try {
        return { path, state: "ok", project: await deps.readProject(path) };
      } catch (e) {
        // A replace can briefly show the file as missing or half written: look once more before reporting.
        if (attempt === 0 && !closed) {
          await sleep(retryMs);
          continue;
        }
        const message = e instanceof UserFacingError ? e.message : READ_FAILED;
        return { path, state: "error", message };
      }
    }
  }

  const keyOf = (change: ProjectChange): string => JSON.stringify(change);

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
      emit(await readOnce());
    });
  }

  function schedule(): void {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(check, debounceMs);
  }

  function fail(): void {
    emit({ path, state: "error", message: WATCH_FAILED });
    close();
  }

  function close(): void {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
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
    });
    watcher.on("error", fail);
  } catch {
    // Report asynchronously: the caller doesn't have the watcher yet.
    queueMicrotask(fail);
  }

  return {
    current: () =>
      exclusive(async () => {
        const change = await readOnce();
        if (!closed) lastKey = keyOf(change);
        return change;
      }),
    close,
  };
}

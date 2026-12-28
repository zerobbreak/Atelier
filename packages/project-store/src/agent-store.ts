import { randomUUID } from "node:crypto";
import { promises as fs, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicChecked } from "./atomic-write.ts";
import { clipText, cleanAgentName } from "./agent-text.ts";
import {
  AGENT_FILE,
  AGENT_LIMITS,
  AGENT_LOCK_FILE,
  SELECTION_FILE,
  emptyAgentFile,
  type ActivityInput,
  type AgentFile,
  type ReadAgentResult,
  type Selection,
} from "./agent-types.ts";
import { jsonTooDeep, parseAgentData, parseSelectionData } from "./agent-validate.ts";
import { UserFacingError } from "./errors.ts";
import { assertSafeAbsolutePath, errCode, fsReason, pathKey, retryTransient } from "./fs-helpers.ts";
import { acquireLock } from "./lock.ts";
import { saveLocked } from "./locked-save.ts";
import { enqueue } from "./queue.ts";
import { readBoundedBytes, type BytesResult } from "./read-bytes.ts";
import { revisionOf } from "./revision.ts";

// atelier.agent.json (requests, suggestions, activity) and atelier.selection.json (what is selected now).
// Both are untrusted. The agent file shares the project file's save loop, with its own lock file and its own queue,
// and the two locks are never held together: callers save the project first, then this file.

const DEFAULT_LOCK_TIMEOUT_MS = 5000;
const WHAT = "the agent notes";

export type AgentFileErrorKind = "broken" | "too-large" | "invalid";

/** A refusal with a plain message. `broken`: the file on disk can't be used and was left alone. */
export class AgentFileError extends UserFacingError {
  // Declared and assigned by hand: Node runs this source directly and can't strip parameter properties.
  readonly kind: AgentFileErrorKind;

  constructor(message: string, kind: AgentFileErrorKind) {
    super(message);
    this.name = "AgentFileError";
    this.kind = kind;
  }
}

const agentQueue = (folder: string): string => `${pathKey(folder)}\u0000agent`;
const selectionQueue = (folder: string): string => `${pathKey(folder)}\u0000selection`;
const safeFolder = (folder: string): string => assertSafeAbsolutePath(folder, "The project folder");

// ---- reading ----

function brokenMessage(detail: string): string {
  return `${AGENT_FILE} can't be used (${clipText(detail, 200)}).`;
}

/** Turns what was read into a result. The only place that decides what "broken" means. */
function interpret(read: BytesResult): ReadAgentResult {
  switch (read.status) {
    case "missing":
      return { status: "missing" };
    case "link":
      return { status: "broken", message: brokenMessage("it is a link, not a regular file") };
    case "not-file":
      return { status: "broken", message: brokenMessage("it isn't a regular file") };
    case "too-large":
      return { status: "broken", message: brokenMessage(`it is over ${AGENT_LIMITS.fileBytes / (1024 * 1024)} MB`) };
    case "unreadable":
      return { status: "broken", message: brokenMessage(`it couldn't be read: ${read.reason}`) };
    case "ok": {
      let raw: unknown;
      try {
        let text = read.bytes.toString("utf8");
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        raw = JSON.parse(text);
      } catch {
        return { status: "broken", message: brokenMessage("it isn't valid JSON") };
      }
      const parsed = parseAgentData(raw);
      if (parsed.ok) return { status: "ok", data: parsed.value, revision: revisionOf(read.bytes) };
      if (parsed.newer !== undefined) {
        return {
          status: "broken",
          message: `${AGENT_FILE} was made by a newer version of Atelier (version ${parsed.newer}). Update Atelier to use it; this version leaves it alone.`,
        };
      }
      return { status: "broken", message: brokenMessage(parsed.message) };
    }
  }
}

const readAgentBytes = (folder: string): Promise<BytesResult> =>
  readBoundedBytes(join(folder, AGENT_FILE), AGENT_LIMITS.fileBytes, { refuseLinks: true });

/** Reads and checks `<folder>/atelier.agent.json`. Takes no lock. Never throws for what is in the file. */
export async function readAgentFile(folder: string): Promise<ReadAgentResult> {
  return interpret(await readAgentBytes(safeFolder(folder)));
}

// ---- writing ----

const finished = {
  request: (r: { status: string }) => r.status === "done" || r.status === "cancelled",
  suggestion: (s: { status: string }) => s.status !== "pending",
};

/** Removes the oldest entry that `pick` accepts, never the last one (that is the entry just added). */
function dropOldest<T>(entries: T[], pick: (entry: T) => boolean): T | undefined {
  for (let i = 0; i < entries.length - 1; i++) {
    if (pick(entries[i]!)) return entries.splice(i, 1)[0];
  }
  return undefined;
}

const serialize = (data: AgentFile): string => JSON.stringify(data) + "\n";
const bytesOf = (text: string): number => Buffer.byteLength(text, "utf8");
const stepsBytes = (steps: unknown): number => bytesOf(JSON.stringify(steps));

/** Shortens what the caps say may be shortened, cleans names, and refuses what can't be kept. Mutates `data`. */
function tidy(data: AgentFile): void {
  for (const r of data.requests) {
    if (r.by !== undefined) r.by = cleanAgentName(r.by);
    if (r.note !== undefined) r.note = clipText(r.note, AGENT_LIMITS.note);
  }
  for (const s of data.suggestions) {
    s.by = cleanAgentName(s.by);
    s.title = clipText(s.title, AGENT_LIMITS.title);
    s.reason = clipText(s.reason, AGENT_LIMITS.reason);
    // A suggestion without its steps could never be accepted, so one that is too big is refused, not shortened.
    if (s.steps.length > AGENT_LIMITS.stepsPerEntry || stepsBytes(s.steps) > AGENT_LIMITS.stepsBytes) {
      throw new AgentFileError("That suggestion is too big to keep. Suggest the change in smaller parts.", "too-large");
    }
  }
  for (const a of data.activity) {
    if (a.by.kind === "agent") a.by = { kind: "agent", name: cleanAgentName(a.by.name) };
    a.summary = clipText(a.summary, AGENT_LIMITS.summary);
    a.nodeIds = a.nodeIds.slice(0, AGENT_LIMITS.nodeIds);
    // Too big to keep means the entry stays in the list, but it can't be reverted.
    if (a.steps !== null && (a.steps.length > AGENT_LIMITS.stepsPerEntry || stepsBytes(a.steps) > AGENT_LIMITS.stepsBytes)) a.steps = null;
  }
}

/**
 * Brings `data` under the caps by dropping the oldest entries: finished requests and suggestions first, then (only
 * if still needed) unfinished ones. The newest entry of each list is never the one dropped. Returns the text to write.
 */
function fit(data: AgentFile): string {
  const trim = <T>(entries: T[], max: number, isFinished: (e: T) => boolean) => {
    while (entries.length > max && (dropOldest(entries, isFinished) ?? dropOldest(entries, () => true)) !== undefined) {
      // each pass removes one
    }
  };
  trim(data.requests, AGENT_LIMITS.requests, finished.request);
  trim(data.suggestions, AGENT_LIMITS.suggestions, finished.suggestion);
  trim(data.activity, AGENT_LIMITS.activity, () => true);

  let text = serialize(data);
  while (bytesOf(text) > AGENT_LIMITS.fileBytes) {
    let excess = bytesOf(text) - AGENT_LIMITS.fileBytes;
    // Drop until the sizes of what went add up to the excess, then measure again for real.
    while (excess > 0) {
      const gone =
        dropOldest(data.activity, () => true) ??
        dropOldest(data.suggestions, finished.suggestion) ??
        dropOldest(data.requests, finished.request) ??
        dropOldest(data.suggestions, () => true) ??
        dropOldest(data.requests, () => true);
      if (gone === undefined) throw new AgentFileError("The agent notes are too big to keep this entry.", "too-large");
      excess -= bytesOf(JSON.stringify(gone)) + 1;
    }
    text = serialize(data);
  }
  return text;
}

/**
 * Reads the agent file under its own lock, applies `change` to a copy and writes the result atomically.
 * A missing file starts empty. A broken or newer one is never overwritten: this throws an AgentFileError with its
 * message (`resetAgentFile` is the way out). The result is trimmed to the caps, with the newest entry always kept.
 * If `change` leaves the data as it was, nothing is written. `change` may run more than once, so it must have no side effects.
 */
export async function updateAgentFile(
  folderPath: string,
  change: (data: AgentFile) => AgentFile,
  options: { lockTimeoutMs?: number } = {},
): Promise<AgentFile> {
  const folder = safeFolder(folderPath);
  return enqueue(agentQueue(folder), async () => {
    const saved = await saveLocked<ReadAgentResult, AgentFile>({
      folder,
      file: join(folder, AGENT_FILE),
      lockFile: AGENT_LOCK_FILE,
      what: WHAT,
      lockTimeoutMs: options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS,
      load: async () => {
        const read = interpret(await readAgentBytes(folder));
        return { revision: read.status === "ok" ? read.revision : null, state: read };
      },
      peek: async () => {
        const read = await readAgentBytes(folder);
        if (read.status === "missing") return null;
        if (read.status !== "ok") throw new Error("not readable"); // saveLocked then writes nothing
        return revisionOf(read.bytes);
      },
      build: (read) => {
        if (read.status === "broken") throw new AgentFileError(read.message, "broken");
        const before = read.status === "ok" ? read.data : emptyAgentFile();
        const beforeText = serialize(before);
        const next = change(structuredClone(before));
        const invalid = (why: string) => new AgentFileError(`Couldn't save the agent notes (${why}).`, "invalid");
        let text: string;
        try {
          // Plain data only: a callback that returned something strange can't reach the file.
          if (jsonTooDeep(next)) throw invalid("the data isn't valid");
          tidy(next);
          text = fit(next);
        } catch (e) {
          throw e instanceof UserFacingError ? e : invalid("the data isn't valid");
        }
        const checked = parseAgentData(JSON.parse(text));
        if (!checked.ok) throw invalid(clipText(checked.message, 160));
        return { text: text === beforeText ? null : text, result: checked.value };
      },
    });
    return saved.result;
  });
}

const BROKEN_STAMP = /[:.]/g;

/**
 * For a broken agent file only: moves it to `atelier.agent.broken-<time>.json` beside it and starts a new one.
 * A file that is fine (or missing) is not touched, so a double click can't move a good file away.
 */
export async function resetAgentFile(folderPath: string, options: { lockTimeoutMs?: number } = {}): Promise<void> {
  const folder = safeFolder(folderPath);
  await enqueue(agentQueue(folder), async () => {
    const lock = await acquireLock(folder, options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS, { lockFile: AGENT_LOCK_FILE, what: WHAT });
    try {
      // Looked at again under the lock: it may have been replaced by a good file since the person saw the message.
      if (interpret(await readAgentBytes(folder)).status !== "broken") return;
      const file = join(folder, AGENT_FILE);
      const stamp = new Date().toISOString().replace(BROKEN_STAMP, "-");
      let target = join(folder, `atelier.agent.broken-${stamp}.json`);
      for (let n = 2; await exists(target); n++) target = join(folder, `atelier.agent.broken-${stamp}-${n}.json`);
      try {
        await retryTransient(() => fs.rename(file, target));
      } catch (e) {
        if (errCode(e) !== "ENOENT") throw new UserFacingError(`Couldn't set the broken agent file aside (${fsReason(e)})`);
      }
      try {
        await writeFileAtomicChecked(file, serialize(emptyAgentFile()));
      } catch (e) {
        throw new UserFacingError(`Couldn't start a new agent file (${fsReason(e)})`);
      }
    } finally {
      await lock.release();
    }
  });
}

async function exists(path: string): Promise<boolean> {
  try {
    await fs.lstat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Adds one entry to the activity list. Returns false when it couldn't be written (a broken file, a busy lock, a full
 * disk) and never throws: a failed log must not fail the edit it describes.
 */
export async function logActivity(folder: string, entry: ActivityInput, options: { lockTimeoutMs?: number } = {}): Promise<boolean> {
  try {
    const full = { ...entry, id: entry.id ?? randomUUID(), at: entry.at ?? new Date().toISOString() };
    await updateAgentFile(folder, (data) => ({ ...data, activity: [...data.activity, full] }), options);
    return true;
  } catch {
    return false;
  }
}

// ---- the selection ----

/** What is selected now, or null when there is no file or it is unusable. Never throws. */
export async function readSelection(folderPath: string): Promise<Selection | null> {
  try {
    const read = await readBoundedBytes(join(safeFolder(folderPath), SELECTION_FILE), AGENT_LIMITS.selectionBytes, { refuseLinks: true });
    if (read.status !== "ok") return null;
    const parsed = parseSelectionData(JSON.parse(read.bytes.toString("utf8").replace(/^\ufeff/, "")));
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

/** Writes the selection (or removes the file with null). Writes to one project run one after another. */
export async function writeSelection(folderPath: string, selection: Selection | null): Promise<void> {
  const folder = safeFolder(folderPath);
  await enqueue(selectionQueue(folder), async () => {
    const file = join(folder, SELECTION_FILE);
    try {
      if (selection === null) {
        await retryTransient(() => fs.rm(file, { force: true }));
        return;
      }
      const clean: Selection = { ...selection, name: selection.name === null ? null : clipText(selection.name, AGENT_LIMITS.name) };
      const checked = parseSelectionData(clean);
      if (!checked.ok) throw new UserFacingError("Couldn't save the selection (it isn't valid)");
      await writeFileAtomicChecked(file, JSON.stringify(clean) + "\n");
    } catch (e) {
      if (e instanceof UserFacingError) throw e;
      throw new UserFacingError(`Couldn't save the selection (${fsReason(e)})`);
    }
  });
}

/** For quitting: removes the selection file at once, without waiting for anything. Never throws. */
export function clearSelectionSync(folderPath: string): void {
  try {
    rmSync(join(safeFolder(folderPath), SELECTION_FILE), { force: true });
  } catch {
    // Best effort: the next start of the app clears it, and a stale selection is only a hint to the agent.
  }
}

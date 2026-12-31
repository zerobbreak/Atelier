import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { artboardOfRow } from "@atelier/schema";
import type { ComponentIndex, HandoffRow, Node, Project } from "@atelier/schema";
import { plain } from "../canvas/plain.ts";
import { renderArtboard } from "../canvas/render/index.ts";
import { CloseIcon } from "../components/icons.tsx";
import { btnPrimary, btnSecondary } from "../components/ui.ts";
import { HANDOFF_TASK_MAX } from "../../../shared/handoff-ipc.ts";
import type { HandoffAgentId, HandoffAgentInfo, HandoffLaunchResult, HandoffMakeResult, PickedCodeFolder } from "../../../shared/handoff-ipc.ts";
import { clampTask, contentsOf, defaultTask, picturesLine, rowsFor } from "./handoffDialogModel.ts";
import type { Scope } from "./handoffDialogModel.ts";
import { COPIED } from "./handoffView.ts";

// The Hand off window: which screens, what the agent should do, who gets it and which code folder, then one button. Main draws
// the pictures and writes the package folder; the window only says which screens (by key), the task and its choices.

type Choice = HandoffAgentId | "none";
type Phase = { state: "form" } | { state: "working"; text: string } | { state: "done"; made: HandoffMakeResult; launch: HandoffLaunchResult | null };

const THUMB_W = 168;
const THUMB_H = 112;
const field = "box-border w-full min-w-0 rounded-control border border-line-control bg-surface px-3 text-[13px] text-ink placeholder:text-ink-muted";
const small = "h-8 cursor-pointer rounded-control border border-line bg-surface px-3 text-[13px] font-medium hover:bg-ground aria-disabled:cursor-not-allowed aria-disabled:opacity-70";

/** A small picture of one screen, drawn by the same renderer as the canvas, in the light theme. Never takes a click. */
function Thumbnail({ project, row, index }: { project: Project; row: HandoffRow | undefined; index: ComponentIndex }) {
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const element = useMemo(() => {
    const artboard = row === undefined ? null : artboardOfRow(project, row);
    return artboard === null ? null : renderArtboard(artboard as Node, { tokens: project.brain.tokens, theme: "light", components: index });
  }, [project, row, index]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // The window opens after this has mounted, and until then the picture has no size: so it is measured whenever it changes.
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w > 0 && h > 0) setFit(Math.min(1, THUMB_W / w, THUMB_H / h));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [element]);
  return (
    <div
      role="img"
      aria-label={row === undefined ? "No screen" : `Picture of ${plain(row.name, 80)}`}
      className="relative shrink-0 overflow-hidden rounded-control border border-line bg-ground"
      style={{ width: THUMB_W, height: THUMB_H }}
    >
      {element === null ? (
        <span className="absolute inset-0 flex items-center justify-center text-[12px] text-ink-muted">Nothing to draw</span>
      ) : (
        <div ref={box} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2 inline-block" style={{ transform: `translate(-50%, -50%) scale(${fit})`, transformOrigin: "center" }}>
          {element}
        </div>
      )}
    </div>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1 p-0 text-[13px] font-medium">{legend}</legend>
      {children}
    </fieldset>
  );
}

export function HandoffDialog({
  project,
  projectPath,
  rows,
  initialKey,
  index,
  copy,
  onClose,
}: {
  project: Project;
  projectPath: string;
  /** Every screen of the project (the Handoff table's rows). */
  rows: readonly HandoffRow[];
  /** The screen that was chosen in the table. */
  initialKey: string;
  index: ComponentIndex;
  /** Puts text on the clipboard; resolves to whether it worked. */
  copy: (text: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const taskBox = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  const withContent = rows.filter((r) => r.hasContent).length;
  const [scope, setScope] = useState<Scope>("one");
  const chosen = useMemo(() => rowsFor(scope, rows, initialKey), [scope, rows, initialKey]);
  const [edited, setEdited] = useState<string | null>(null);
  const task = edited ?? defaultTask(chosen);
  const [agents, setAgents] = useState<HandoffAgentInfo[] | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [folder, setFolder] = useState<PickedCodeFolder | null>(null);
  const [phase, setPhase] = useState<Phase>({ state: "form" });
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const ids = { task: useId(), taskNote: useId() };

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    taskBox.current?.focus();
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  useEffect(() => {
    let live = true;
    window.atelier.handoff.agents().then(
      (list) => {
        if (live) setAgents(list);
      },
      () => {
        if (live) setAgents([]);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  // The first installed agent is the starting choice; with none installed, only the package is made.
  const picked: Choice = choice ?? (agents === null ? "none" : (agents.find((a) => a.available)?.id ?? "none"));
  const contents = useMemo(() => contentsOf(project, chosen, index), [project, chosen, index]);
  const busy = phase.state === "working";
  const wantsFolder = picked !== "none";
  const reason: string | null =
    contents.screens === 0
      ? "None of the chosen screens has anything on it yet."
      : task.trim() === ""
        ? "Write what the agent should do."
        : wantsFolder && folder === null
          ? "Choose your code folder first."
          : null;

  const close = () => {
    if (busy) return;
    onClose();
    if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
  };

  const chooseFolder = async () => {
    setProblem(null);
    try {
      const f = await window.atelier.handoff.pickCodeFolder();
      if (f !== null) setFolder(f);
    } catch (e) {
      setProblem(e instanceof Error ? say(e.message) : "Atelier couldn't use that folder.");
    }
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || reason !== null || phase.state === "done") return;
    setProblem(null);
    setNote(null);
    setPhase({ state: "working", text: contents.screens > 1 ? `Drawing ${contents.screens} screens and writing the package. This can take a few seconds for each.` : "Drawing the screen and writing the package. This can take a few seconds." });
    let made: HandoffMakeResult;
    try {
      made = await window.atelier.handoff.make({ projectPath, rowKeys: chosen.map((r) => r.key), task: clampTask(task) });
    } catch (e) {
      setPhase({ state: "form" }); // the form stays as it was
      setProblem(e instanceof Error ? say(e.message) : "Atelier couldn't make the package.");
      return;
    }
    let launch: HandoffLaunchResult | null = null;
    if (picked !== "none" && folder !== null) {
      const name = agents?.find((a) => a.id === picked)?.name ?? "the agent";
      setPhase({ state: "working", text: `Package ready. Opening ${name}…` });
      try {
        launch = await window.atelier.handoff.launch({ packageId: made.packageId, agent: picked, folderId: folder.id });
      } catch (e) {
        launch = { state: "failed", message: e instanceof Error ? say(e.message) : `Atelier couldn't open ${name}.` };
      }
    }
    setPhase({ state: "done", made, launch });
  };

  const done = phase.state === "done" ? phase : null;

  return (
    <dialog
      ref={dialog}
      aria-label="Hand off to another agent"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-0 mx-auto mt-[4vh] w-[600px] max-w-[calc(100vw-32px)] rounded-card border border-line bg-surface p-0 text-ink shadow-menu backdrop:bg-ink/25"
    >
      <form
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.ctrlKey && done === null) void submit();
        }}
        className="flex max-h-[92vh] flex-col"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
          <h2 className="m-0 min-w-0 flex-1 truncate text-[16px] font-semibold">Hand off to another agent</h2>
          <button type="button" aria-label="Close" title={busy ? "Wait until it is done" : "Close"} aria-disabled={busy ? "true" : undefined} onClick={close} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:bg-ground hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-60">
            <CloseIcon />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {done !== null ? (
            <Done made={done.made} launch={done.launch} agentName={agents?.find((a) => a.id === picked)?.name ?? ""} note={note} onOpen={() => void openFolder(done.made.packageId, setNote)} onCopyPrompt={() => void copyPrompt(done.made.promptText, copy, setNote)} onCopyCommand={(c) => void copyPrompt(c, copy, setNote)} />
          ) : (
            <>
              <div className="flex items-start gap-4">
                <Thumbnail project={project} row={chosen[0]} index={index} />
                <Group legend="Which screens">
                  <label className="flex items-center gap-2 text-[13px]">
                    <input type="radio" name="handoff-scope" checked={scope === "one"} disabled={busy} onChange={() => { setScope("one"); setEdited(null); }} />
                    <span>This screen: <span className="font-medium">{plain(rows.find((r) => r.key === initialKey)?.name ?? "", 60)}</span></span>
                  </label>
                  <label className={`flex items-center gap-2 text-[13px] ${withContent === 0 ? "opacity-60" : ""}`} title={withContent === 0 ? "No screen has anything on it yet" : undefined}>
                    <input type="radio" name="handoff-scope" checked={scope === "all"} disabled={busy || withContent === 0} onChange={() => { setScope("all"); setEdited(null); }} />
                    <span>All screens that have content ({withContent})</span>
                  </label>
                </Group>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={ids.task} className="text-[13px] font-medium">What should the agent do?</label>
                <textarea
                  id={ids.task}
                  ref={taskBox}
                  value={task}
                  disabled={busy}
                  maxLength={HANDOFF_TASK_MAX}
                  rows={4}
                  aria-describedby={ids.taskNote}
                  title="Ctrl+Enter hands it off"
                  onChange={(event) => setEdited(clampTask(event.target.value))}
                  className={`${field} resize-y py-2 leading-5`}
                />
                <span id={ids.taskNote} className="text-[12px] leading-4 text-ink-muted">{task.length.toLocaleString("en-US")} of {HANDOFF_TASK_MAX.toLocaleString("en-US")} characters. The agent also gets the pictures and every detail of the design.</span>
              </div>

              <Group legend="Who gets it">
                {(agents ?? []).map((a) => (
                  <label key={a.id} title={a.why ?? undefined} className={`flex items-start gap-2 text-[13px] ${a.available ? "" : "opacity-60"}`}>
                    <input type="radio" name="handoff-agent" className="mt-0.5" checked={picked === a.id} disabled={busy || !a.available} onChange={() => setChoice(a.id)} />
                    <span>
                      <span className="font-medium">{a.name}</span>
                      {a.why !== null ? <span className="block text-[12px] leading-4 text-ink-muted">{a.why}</span> : null}
                    </span>
                  </label>
                ))}
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="radio" name="handoff-agent" checked={picked === "none"} disabled={busy} onChange={() => setChoice("none")} />
                  <span className="font-medium">Only make the package</span>
                </label>
                {agents === null ? <span role="status" className="text-[12px] text-ink-muted">Looking for installed agents…</span> : null}
              </Group>

              {wantsFolder ? (
                <div className="flex flex-col gap-1">
                  <span className="text-[13px] font-medium">Code folder</span>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate rounded-control border border-line bg-ground px-3 py-1.5 text-[13px]" title={folder?.path}>
                      {folder === null ? <span className="text-ink-muted">Not chosen yet</span> : plain(folder.path, 120)}
                    </span>
                    <button type="button" disabled={busy} onClick={() => void chooseFolder()} className={small}>
                      Choose…
                    </button>
                  </div>
                  <span className="text-[12px] leading-4 text-ink-muted">The agent opens in a terminal window in this folder. Your own approval settings apply.</span>
                </div>
              ) : null}

              <section aria-label="What will be in the package" className="rounded-control border border-line bg-ground px-3 py-2 text-[12px] leading-5">
                <h3 className="m-0 text-[12px] font-semibold text-ink-muted">In the package</h3>
                <ul className="m-0 list-disc pl-4">
                  <li>PROMPT.md: your task and the design in words</li>
                  <li>design.json: the exact parts, components and tokens</li>
                  <li>{picturesLine(contents)}, as PNG files</li>
                </ul>
                {contents.skipped > 0 ? <p className="m-0 mt-1 text-ink-muted">{contents.skipped === 1 ? "1 screen is left out because it is empty." : `${contents.skipped} screens are left out because they are empty.`}</p> : null}
              </section>

              {phase.state === "working" ? <p role="status" className="m-0 text-[13px] text-ink-muted">{phase.text}</p> : null}
              {problem !== null ? <p role="alert" className="m-0 text-[13px] text-[#B3362B]">{problem}</p> : null}
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
          {done !== null ? (
            <button type="button" onClick={close} className={btnPrimary()}>Done</button>
          ) : (
            <>
              {reason !== null && !busy ? <span className="mr-auto min-w-0 text-[12px] leading-4 text-ink-muted">{reason}</span> : null}
              <button type="button" onClick={close} aria-disabled={busy ? "true" : undefined} className={btnSecondary()}>Cancel</button>
              <button type="submit" aria-disabled={busy || reason !== null ? "true" : undefined} title={reason ?? undefined} className={btnPrimary()}>
                {busy ? "Working…" : picked === "none" ? "Make package" : "Hand off"}
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}

/** Main's messages are already plain words. Anything long or odd is cut. */
const say = (text: string): string => {
  const cleaned = text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "").trim();
  return cleaned === "" || cleaned.length > 300 ? "Atelier couldn't do that. Try again." : cleaned;
};

async function openFolder(packageId: string, setNote: (s: string | null) => void): Promise<void> {
  try {
    await window.atelier.handoff.openFolder({ packageId });
    setNote(null);
  } catch (e) {
    setNote(e instanceof Error ? say(e.message) : "Atelier couldn't open the folder.");
  }
}

async function copyPrompt(text: string, copy: (t: string) => Promise<boolean>, setNote: (s: string | null) => void): Promise<void> {
  setNote((await copy(text)) ? COPIED : "Atelier couldn't copy it. Select the text and press Ctrl+C.");
}

function Done({ made, launch, agentName, note, onOpen, onCopyPrompt, onCopyCommand }: { made: HandoffMakeResult; launch: HandoffLaunchResult | null; agentName: string; note: string | null; onOpen: () => void; onCopyPrompt: () => void; onCopyCommand: (command: string) => void }) {
  return (
    <div className="flex flex-col gap-3 text-[13px] leading-5">
      <p role="status" className="m-0 font-medium text-[#276A42]">
        Package ready: {picturesLine(made)}, PROMPT.md and design.json.
      </p>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-control border border-line bg-ground px-3 py-1.5" title={made.folder}>{plain(made.folder, 160)}</span>
        <button type="button" onClick={onOpen} className={small}>Open folder</button>
        <button type="button" onClick={onCopyPrompt} className={small}>Copy prompt</button>
      </div>
      {note !== null ? <p role="status" className={`m-0 text-[12px] ${note === COPIED ? "font-medium text-[#276A42]" : "text-ink-muted"}`}>{note}</p> : null}
      {launch !== null ? (
        launch.state === "opened" ? (
          <p className="m-0 font-medium">{launch.message}. It is running in its own window: Atelier doesn't see what it does.</p>
        ) : launch.state === "copy" ? (
          <div className="flex flex-col gap-1">
            <p className="m-0">{launch.message}</p>
            <textarea readOnly aria-label="Command to run" value={launch.command} rows={3} className={`${field} py-2 font-mono text-[12px] leading-[18px]`} onFocus={(e) => e.currentTarget.select()} />
            <div>
              <button type="button" onClick={() => onCopyCommand(launch.command)} className={small}>Copy command</button>
            </div>
          </div>
        ) : (
          <p role="alert" className="m-0 text-[#B3362B]">{launch.message} The package is ready{agentName !== "" ? `; you can start ${agentName} yourself from the folder above` : ""}.</p>
        )
      ) : null}
      {made.notDrawn.length > 0 ? (
        <div className="rounded-control border border-warn-border bg-warn-bg px-3 py-2 text-[12px] leading-4">
          <p className="m-0 font-semibold">Left out, because they couldn't be drawn:</p>
          <ul className="m-0 list-disc pl-4">
            {made.notDrawn.map((n, i) => (
              <li key={`${n.name}-${i}`}>{plain(n.name, 80)}: {plain(n.why, 160)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {made.scaled.length > 0 ? <p className="m-0 text-[12px] leading-4 text-ink-muted">Scaled down to fit: {made.scaled.map((s) => plain(s, 60)).join(", ")}. The prompt says so.</p> : null}
      {made.cut ? <p className="m-0 text-[12px] leading-4 text-[#8A5A12]">PROMPT.md was longer than its limit, so the end is cut. design.json holds everything.</p> : null}
    </div>
  );
}

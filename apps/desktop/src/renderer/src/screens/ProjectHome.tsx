import { useRef, useState } from "react";
import type { Project } from "@atelier/schema";
import type { Account } from "../app/reducer.ts";
import { AccountChip } from "../components/AccountChip.tsx";
import { ArtifactsCard } from "../components/ArtifactsCard.tsx";
import { AppShell } from "../components/AppShell.tsx";
import { BrainDialog } from "../components/BrainDialog.tsx";
import { EmptyBoardsArt } from "../components/EmptyBoardsArt.tsx";
import { PlusIcon } from "../components/icons.tsx";
import { FocusHeading } from "../components/FocusHeading.tsx";
import { IssueBanner } from "../canvas/IssueBanner.tsx";
import { btnSecondary, card } from "../components/ui.ts";
import { boardsLabel, countTokens, formatDate } from "../lib/project.ts";

const sectionHeading = "text-[16px] font-semibold";

/** One cell of the brain strip. The <dd> follows its <dt> directly (tests read it as nextElementSibling). */
function Fact({
  label,
  value,
  count = false,
  className = "",
}: {
  label: string;
  value: string;
  count?: boolean;
  className?: string;
}) {
  const unset = !count && value === "";
  const look = count
    ? "text-[24px] font-semibold tabular-nums"
    : unset
      ? "text-[15px] text-ink-muted"
      : "text-[15px] font-medium";
  return (
    <div className={`min-w-0 bg-surface px-5 py-4 ${className}`}>
      <dt className="text-[13px] text-ink-muted">{label}</dt>
      <dd
        className={`mt-1 leading-8 ${count ? "truncate" : "line-clamp-2 leading-6 pt-1"} ${look}`}
        title={unset ? undefined : value}
      >
        {unset ? "Not set yet" : value}
      </dd>
    </div>
  );
}

/** Not built yet: focusable (so the note is reachable) but aria-disabled, with the note as its description. */
function NewBoardButton() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button
        type="button"
        aria-disabled="true"
        aria-describedby="new-board-note"
        onClick={(event) => event.preventDefault()}
        className={`${btnSecondary()} aria-disabled:opacity-60`}
      >
        <PlusIcon size={16} />
        New board
      </button>
      <span id="new-board-note" className="text-[13px] text-ink-muted">
        Boards can't be created here yet
      </span>
    </div>
  );
}

/** A section whose feature arrives later: heading, what's missing, and when it comes. No box. */
function Upcoming({ id, title, message, detail }: { id: string; title: string; message: string; detail: string }) {
  return (
    <section aria-labelledby={id} className="border-t border-line pt-6">
      <h2 id={id} className={sectionHeading}>
        {title}
      </h2>
      <p className="mt-2 text-[14px] font-medium">{message}</p>
      <p className="mt-0.5 text-[13px] leading-5 text-ink-muted">{detail}</p>
    </section>
  );
}

export function ProjectHome({
  project,
  path,
  account,
  issue,
  onSwitch,
  onOpenBoard,
  onOpenGraph,
  onProjectUpdated,
}: {
  project: Project;
  path: string;
  account: Account;
  /** Why atelier.json can't be shown right now; the project on screen is then the last version that worked. */
  issue: string | null;
  onSwitch: () => void;
  onOpenBoard: (boardId: string) => void;
  /** The rail's "Board graph". */
  onOpenGraph: () => void;
  /** A save to this project's atelier.json finished; the saved project replaces the one on screen. */
  onProjectUpdated: (project: Project) => void;
}) {
  const created = formatDate(project.createdAt);
  const { brand, audience, rules, tokens, componentMap } = project.brain;
  const boardCount = project.boards.length;
  const [brainOpen, setBrainOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const editRef = useRef<HTMLButtonElement>(null);

  return (
    <AppShell
      homeCurrent
      inactiveTitle="Coming soon"
      onGraph={onOpenGraph}
      header={
        <>
          {/* Where you are, and the way back. "Projects" returns to the project list. */}
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="flex min-w-0 items-center gap-2 text-[14px]">
              <li className="shrink-0">
                <button
                  type="button"
                  onClick={onSwitch}
                  className="inline-flex h-9 cursor-pointer items-center text-ink-muted underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-ink"
                >
                  Projects
                </button>
              </li>
              <li aria-hidden="true" className="text-line-strong">
                /
              </li>
              <li className="min-w-0">
                <span aria-current="page" className="block max-w-[360px] truncate font-semibold" title={project.name}>
                  {project.name}
                </span>
              </li>
            </ol>
          </nav>
          <div className="flex-1" />
          <AccountChip account={account} />
        </>
      }
    >
      <div className="mx-auto flex max-w-[1180px] flex-col gap-10">
        {issue !== null ? <IssueBanner message={issue} /> : null}
        <div>
          <FocusHeading className="min-w-0 break-words text-[28px] leading-9 font-semibold">
            {project.name}
          </FocusHeading>
          <p className="mt-1 text-[13px] text-ink-muted">
            {created ? `Created ${created} · ` : ""}
            {boardsLabel(boardCount)}
          </p>
        </div>

        <div className="grid grid-cols-1 items-start gap-10 min-[960px]:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]">
          <div className="flex min-w-0 flex-col gap-10">
            <section aria-labelledby="brain-h">
              <div className="flex min-h-9 items-center justify-between gap-3">
                <h2 id="brain-h" className={sectionHeading}>
                  Project brain
                </h2>
                <button
                  ref={editRef}
                  type="button"
                  aria-haspopup="dialog"
                  aria-label="Edit project brain"
                  className={btnSecondary()}
                  onClick={() => {
                    setAnnouncement("");
                    setBrainOpen(true);
                  }}
                >
                  Edit
                </button>
              </div>
              {/* gap-px over the line colour draws the hairlines between cells. Brand and audience get the wide row. */}
              <dl className="mt-3 grid grid-cols-6 gap-px overflow-hidden rounded-card border border-line bg-line">
                <Fact label="Brand" value={brand.trim()} className="col-span-3" />
                <Fact label="Audience" value={audience.trim()} className="col-span-3" />
                <Fact label="Rules" value={String(rules.length)} count className="col-span-2" />
                <Fact label="Design tokens" value={String(countTokens(tokens))} count className="col-span-2" />
                <Fact label="Component map" value={String(componentMap.length)} count className="col-span-2" />
              </dl>
              <p role="status" className="sr-only">
                {announcement}
              </p>
              {/* Mounted only while open, so a closed dialog never holds a stale draft or duplicate text. */}
              {brainOpen ? (
                <BrainDialog
                  open
                  brain={project.brain}
                  save={(brain) =>
                    window.atelier.projects.saveBrain({
                      projectPath: path,
                      brain,
                    })
                  }
                  onSaved={(saved) => {
                    onProjectUpdated(saved);
                    setAnnouncement("Project brain saved");
                  }}
                  onClose={() => {
                    setBrainOpen(false);
                    editRef.current?.focus();
                  }}
                />
              ) : null}
            </section>

            <section aria-labelledby="boards-h" className="@container">
              <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
                <h2 id="boards-h" className={sectionHeading}>
                  Boards
                </h2>
                {boardCount > 0 ? <NewBoardButton /> : null}
              </div>
              {boardCount === 0 ? (
                <div className="mt-3 grid grid-cols-1 items-center justify-items-start gap-x-10 gap-y-5 rounded-card border border-dashed border-line-strong px-8 py-7 @2xl:grid-cols-[auto_minmax(0,1fr)]">
                  <EmptyBoardsArt />
                  <div className="min-w-0 max-w-[46ch]">
                    <p className="text-[16px] font-semibold">No boards yet</p>
                    <p className="mt-1 text-[14px] leading-[22px] text-ink-muted">
                      Boards hold this project's research, flows, screens and components, linked to each other.
                    </p>
                    <div className="mt-4">
                      <NewBoardButton />
                    </div>
                  </div>
                </div>
              ) : (
                <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
                  {project.boards.map((board, index) => (
                    <li key={`${index}:${board.id}`} className="flex">
                      <button
                        type="button"
                        onClick={() => onOpenBoard(board.id)}
                        className={`${card} flex h-[148px] w-full min-w-0 cursor-pointer flex-col items-start justify-end gap-1 p-4 text-left hover:border-line-strong hover:bg-ground`}
                      >
                        <span className="block w-full truncate text-[15px] font-semibold" title={board.name}>
                          {board.name === "" ? "Untitled board" : board.name}
                        </span>
                        <span className="text-[13px] text-ink-muted capitalize">{board.kind}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <aside aria-label="Project activity" className="flex min-w-0 flex-col gap-8">
            <ArtifactsCard key={path} projectPath={path} />
            <Upcoming
              id="chats-h"
              title="Recent chats"
              message="No chats yet"
              detail="Chats arrive in a later milestone. They aren't tied to a board; each shows the boards it can change."
            />
            <Upcoming
              id="act-h"
              title="Agent activity"
              message="No agent activity yet"
              detail="Agent runs will be listed here."
            />
          </aside>
        </div>
      </div>
    </AppShell>
  );
}

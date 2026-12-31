# Plan 004: Board design

Status: in progress (started 2026-12-28). Organiser: Opus 5.6. Workers: Sonnet 5.5.
Follows plans 001 to 003; their hard rules still apply.
Task briefs, progress and handovers: Notion "Atelier — Board design build", under the Design Doc.

## Goal

Build the board workspace to the board artboards (09, 10, 15, then 11 to 14, 02 and the chat panel of 03), make it a real editor, and connect it to the person's own Claude Code.

1. **Workspace shell:** tabs with counts, All boards menu, Single/Split, tool strip, Layers/Assets, zoom and fit, inspector, collapsible panels.
2. **Real editing:** values, text, insert, move, reorder, delete, undo and redo.
3. **Agent loop:** the prompt bar queues a request; the person's Claude Code reads it over MCP and posts suggestions or edits; the person accepts, dismisses or reverts.
4. **Board types:** Components, Research, Flows, Handoff, the board graph, and the chat panel.

**Out of scope:** artboards 04 to 08 (skills, brain, team run, verify, review log), code export, Neon, the sign-in screen, the Agent SDK, API keys. (The app's model picker and its own runs of the person's Claude came later: see D28. Handing a screen to another agent came later too: see D31 to D34.)

## Hard rules (on top of plans 001 to 003)

- **"Exact" means** layout, tokens, type, spacing and states. The artboards' sample content never ships or gets committed: no sample names, people, agents, versions or counts. The design reference (`.design-ref/`) is private and git-ignored. Don't copy its text or screenshots into docs, tests or fixtures.
- **Every control works on real data or is visibly disabled with a reason** (`aria-disabled` and a `title`). No dead buttons, fake data, fake collaborators or fake agents. A value with no data behind it (component version, "in sync", code status, last verified) is left out or shown as not tracked.
- **Shortcuts show Ctrl**, not the Mac symbols.
- **Old files must open.** `schemaVersion` stays 1; new fields are optional.
- `atelier.json`, `atelier.agent.json` and `atelier.selection.json` are all **untrusted input**.
- Workers stay inside their files, don't commit, don't push and start no subagents. One task at a time changes `package.json`, `pnpm-lock.yaml` or `shared/ipc.ts`.

## Design tokens of the workspace

The existing theme tokens in `styles.css` already hold the artboards' colours. New in this plan: the canvas is `ground` `#F6F4EE` with a 24 px dot grid (`radial-gradient(#E4E0D5 1px, transparent 1px)`); menus and cards that float use `0 6px 18px rgba(29,28,25,0.14)`; agent blue is `#3E6FB0`, suggestion purple `#8A5A9E`, warning icon `#B7791F`, danger `#B3362B`.

| Area | Size |
| --- | --- |
| Rail | 56 wide |
| Header | 48 high |
| Tab bar | 40 high |
| Tool strip | 48 wide, 40 px buttons |
| Layers panel | 248 wide, 40 when collapsed |
| Canvas toolbar | 40 high |
| Inspector | 328 wide, full height below the header, 40 when collapsed |
| Prompt bar | 64 high, up to 680 wide |
| Controls | 32 high, radius 8; text 13, secondary text 12 |

Project home and the picker keep their look. The workspace gets its own shell.

## Architecture

```text
Workspace (renderer) ──IPC──► main: ProjectSession (undo stack) ──► project-store ──► atelier.json
        │                              │                                  │
        │                              └────────► agent-store ────────────┴──► atelier.agent.json
        └─ selection (debounced) ───────────────► agent-store ───────────────► atelier.selection.json
                                                       ▲
Claude Code ──stdio──► packages/mcp-server ────────────┘  (and project-store for patch_board)
```

### One edit engine (`packages/schema/src/edit-steps.ts`)

Every change to a board, from anyone, goes through one pure function that applies operations and returns **steps**: a record with the exact value before and after.

```ts
type EditStep =
  | { t: "set"; nodeId: string; field: string; before?: Json; after?: Json; order?: string[] } // "name", "size.w", "style.color", ...
  | { t: "insert"; parentId: string; index: number; node: Node }
  | { t: "remove"; parentId: string; index: number; node: Node }
  | { t: "move"; nodeId: string; from: Place; to: Place }
  | { t: "position"; nodeId: string; before: BoardPosition | null; after: BoardPosition | null }
  | { t: "board-name"; before: string; after: string }
  | { t: "edge"; id: string; index: number; before: FlowEdge | null; after: FlowEdge | null }
  | { t: "step-screen"; nodeId: string; before: ScreenRef | null; after: ScreenRef | null };

applyBoardEdit(project, boardId, ops): { project, steps, warnings }
invertSteps(steps): EditStep[]
applySteps(project, boardId, steps): { project }   // throws StepConflictError, naming the node and field
```

- **Undo** and **Revert** apply the inverse; **Redo** applies the steps; **Accept** applies the suggestion's steps.
- `applySteps` checks each step against the **target's own current value**: it must equal `before`. A change elsewhere in the file never blocks it. A change to the same field does, with a plain message.
- `applySteps` is not reachable over MCP. It may restore ids an agent would not be allowed to create, because they were already in the file.
- Side effects count as steps: positions dropped when an artboard goes, flow edges dropped when a step goes.

### Schema additions (all optional)

- `Board.flow?: { edges: FlowEdge[]; screens?: Record<stepNodeId, { boardId, nodeId }> }`, with `FlowEdge = { id, from, to, label?, kind?: "next" | "return" }`. In a flow board, a flow is an artboard and its steps are its direct children.
- New operations: `add_edge`, `update_edge`, `remove_edge`, `set_step_screen`.
- Project-level helpers: `addBoardLink`, `removeBoardLink`.

### Sidecar files (`packages/project-store/src/agent-store.ts`)

`atelier.agent.json`, next to `atelier.json`:

```ts
{ version: 1,
  requests:    { id, createdAt, boardId, selection: { nodeId, name } | null, text, status: "queued" | "working" | "done" | "cancelled", by?, note?, updatedAt }[],
  suggestions: { id, requestId?, boardId, nodeId, title, reason, steps, status: "pending" | "accepted" | "dismissed", by, createdAt, decidedAt? }[],
  activity:    { id, at, by: { kind: "person" } | { kind: "agent", name }, boardId, nodeIds, summary, steps: EditStep[] | null, via: "edit" | "suggestion" | "patch", revertedAt? }[] }
```

- **Own lock and queue** (`atelier.agent.json.lock`), same code as the project lock. The two locks are never held together: the project is saved first, then the sidecar. If the sidecar write fails after a project save, the save still counts as a success.
- **Capped:** 100 requests, 100 suggestions, 200 activity entries, 4 MB. Oldest finished entries go first. Steps over 64 KB are stored as `null` and that entry can't be reverted.
- **A broken sidecar never blocks the project.** It opens and saves as usual, the agent parts say what is wrong, and nothing overwrites the broken file; the person can choose to start a new one (the old one is kept beside it).
- **Attribution comes from the writer.** The app logs "You", the MCP server logs its client's reported name. A hand edit is logged by nobody.
- `atelier.selection.json` holds what is selected now. Only the app writes it, debounced, and it is cleared when the project closes.
- The folder watcher also reports changes to `atelier.agent.json`. It ignores the lock files and the selection file.

### Undo

Main keeps one stack per open project (100 entries), for the person's own edits and accepted suggestions. An agent's direct edit isn't on it; it has its own Revert in Recent edits.

### IPC

`projects.edit`, `projects.undo`, `projects.redo`, and an `agent` group: `state`, `onChanged`, `ask`, `cancelRequest`, `accept`, `dismiss`, `revert`, `setSelection`, `reset`. All are Zod-validated and check the sender. The renderer never sends steps; main keeps them.

A `handoff` group: `agents`, `pickCodeFolder`, `make`, `launch`, `openFolder`. The renderer sends row keys, the task text and ids that main handed out, never a path. `handoff-draw:job` and `handoff-draw:done` answer only the hidden drawing window, and that window can call nothing else.

### Agent loop

- The app never calls a model itself and holds no API key. It can start the person's own signed-in `claude` for one request (D28). The MCP prompt `handle_requests` stays as the manual path: a stdio server can't start a turn, so the person can still run that one command in their own Claude Code.
- New tools: `get_selection`, `list_requests`, `update_request`, `suggest_change`. `patch_board` stays, and its edits are logged as an agent's with Revert.
- Request text is the person's, but it reaches the agent through a file that could be planted in a shared project. The prompt and tool text limit requests to design changes through Atelier's own tools: no shell commands, no other files, no web.

## Tasks

| ID | Task | Files owned | Depends on |
| --- | --- | --- | --- |
| B0 | Flaky watcher test, plan, tracking (organiser) | `project-watcher.test.ts`, this file | – |
| B1 | Edit steps, flow edges, links | `packages/schema/src/**` | B0 |
| B2 | Workspace shell: state, header, tabs, split, tool strip, panels, keys | renderer `workspace/**`, `canvas/**`, `app/**`, `components/{AppShell,Rail,icons}.tsx`, `styles.css` | B0 |
| B3 | Layers, assets, inspector, selection overlays | renderer `workspace/**`, `canvas/**` | B2 |
| B4 | Checkout-like fixture | `fixtures/**` | B1 |
| B5 | Store, IPC and undo in main | `packages/project-store/**`, `apps/desktop/src/{main,shared,preload}/**`, `test-utils.ts` | B1 |
| B6 | Editing in the workspace | renderer `workspace/**`, `canvas/**` | B3, B5 |
| B7 | Agent store and its IPC | as B5 | B5 |
| B8 | MCP tools, prompt, guide | `packages/mcp-server/**`, `docs/connect-claude-code.md` | B7 |
| B9 | Agent UI: prompt bar, suggestion card, recent edits, history | renderer `workspace/**` | B6, B7 |
| B10 | Components and Research boards, live component instances | renderer | B9 |
| B11 | Flows and Handoff boards | renderer | B10 |
| B12 | Board graph, chat panel | renderer, `app/**` | B11 |
| B14 | Handoff to another agent: prompt, pictures and design details as a folder, opened in Claude Code or Codex | `packages/schema/src/handoff.ts`, `apps/desktop/src/{main,shared,preload}/**`, renderer `draw/**`, `workspace/**` | B11 |

After each task the organiser reads the diff, re-runs typecheck and tests, and commits. Each phase ends with a look at the running app next to the artboards at 1440x900 and a usability check at 1280x672. The final state passes `pnpm test` three times in a row and `pnpm build`.

Status on 2026-12-31, tested commit 56367e6: every task is built. `pnpm build` passes and `pnpm test` passed twice in a row. The third run was stopped by a low battery with only the desktop package unfinished, so three in a row is still to be confirmed. No real Claude Code or Codex session has read a handoff package yet.

## Decision log

| ID | Decision | Why |
| --- | --- | --- |
| D12 | The canvas becomes an editor. Reverses D7 and "editing in the canvas" being out of scope in plan 003 | The person asked for the board design to be built as a working tool |
| D13 | Steps with before/after values, not whole-file revisions, decide whether undo, revert and accept may run | A revision changes on every save, so any other edit would have blocked them |
| D14 | Flow arrows live in `Board.flow`; `schemaVersion` stays 1 | `BoardLink` joins boards, not steps. Trade-off: a build from before this plan refuses a file that has `flow` |
| D15 | Requests, suggestions and activity live in a sidecar, not `atelier.json` | They change often, aren't design, and the project schema is strict |
| D16 | No agent roles in the UI. The "no model picker" half is reversed by D28 | Atelier knows only the client's name |
| D17 | X and Y in the inspector are measured and read-only; an artboard's X and Y are its canvas position and can be edited | Nodes have no coordinates: layout places them |
| D18 | Pen, image, hide and lock are disabled | No such node types or fields exist, and adding them would need a schema change nobody asked for |
| D19 | Workspace layout (tabs, split, panels, zoom) is remembered per project in the app, not in `atelier.json` | It is personal and not design |
| D20 | Only changes to a board's content can be reverted from Recent edits. A new board, a very large change and project-level edits are listed without Revert | Reverting needs the before values of every part, and those are kept small |
| D21 | Several direct edits that arrive together make one notice that opens History; there is no "Revert all" | Each edit is checked and reverted on its own, so a single button could half succeed |
| D22 | The variant sheet on a Components board is a view. State cells edit only style, size and layout, and can't be deleted or duplicated | A state is a set of overrides on a variant, not a node of its own |
| D23 | On the Research board a note is a frame of two or more texts whose last is one short line (the source), and a cluster is an artboard with notes | The file has no note type, and adding one would change the schema |
| D24 | Flow steps are placed automatically and their places aren't saved; the main path follows the first arrow that isn't a return | Stable without new fields. The longest path would move steps when any branch grows |
| D25 | A flow board without arrows keeps the normal canvas until the person turns the flow view on; it then stays for the session | Deleting the last arrow removes `flow` from the file, and the view shouldn't flip because of that |
| D26 | The Handoff table is a computed panel above the board's own frames, which aren't moved. The chosen row isn't saved | Moving them would make every drag save a wrong position. If the topmost frame is dragged, the panel follows it |
| D27 | A request about a Handoff row names the screen's own board and frame. Code, differences and last verified say "Not tracked" | The agent has to change the screen, not the table, and Atelier knows nothing about the built code |
| D28 | Atelier runs a request itself with the person's own signed-in `claude`, with a model picked in the prompt bar (Haiku, Sonnet, Opus; default Sonnet). Reverses "the app never starts Claude" and the "no model picker" half of D16 | The person asked that users not burn their tokens on bigger models, and only the app that starts the run can choose the model. Each run gets `--model`, a dollar cap per model (0.5, 1.5, 4), a 10 minute timeout, one request per run, runs one after another, and only the seven Atelier tools that read or suggest (no `patch_board`, no `create_board`, no shell, no web, no user plugins or `CLAUDE.md`). A failed or stopped run puts the request back in the queue with a note. Runs start only on Send or on a Run or Retry click, never from what a file says. While a run goes, the window shows the step (from a fixed list, read from the tools Claude calls, never its text), rings the part and follows it without touching the person's selection, and opens the first suggestion at the end unless the person has taken over. `ANTHROPIC_API_KEY` is dropped from the run so it uses the sign-in |
| D29 | Board graph: places are worked out from the boards' kinds and aren't saved; the filter is by link kind; "All agents" and "Stale only" are shown but off | The file has no place for a board on the graph, and Atelier doesn't know which boards are out of date |
| D30 | One edit queue per open project, shared by the workspace and the board graph | Going to the graph and back must keep undo and any save still running |
| D31 | A handoff is a folder in the project, `handoff/<screen>/`: `PROMPT.md`, `design.json`, and PNG pictures of the screens and the components they use. Atelier replaces only files it wrote itself and never follows a link out of the project | The person asked for a specific prompt, photos of the design and its details. A folder works with any agent, also ones Atelier can't start |
| D32 | Pictures are drawn by the same renderer as the canvas, in a hidden offscreen window with the app's own security settings, at 2x | A normal hidden window is slowed down by the system, and pictures timed out |
| D33 | Atelier opens Claude Code or Codex in a visible Windows Terminal with a short first message. It passes no flag that skips approvals or widens the sandbox, and doesn't follow what the agent does | The agent builds code in the person's own folder, so the person's own approval settings must apply. Without Windows Terminal the command is shown to copy |
| D34 | Codex gets the pictures but no `--add-dir` | For Codex that flag makes the folder writable. Trade-off: with strict settings Codex may ask before it reads `PROMPT.md` outside the code folder |
| D35 | The chat panel of artboard 03 is a Requests panel: the same queue, text, scope, model and sending as the prompt bar, in the inspector's place at 360 px. It never answers by itself, and its bar counts decided suggestions only | Atelier isn't an assistant, and Claude's own progress isn't known as a percentage |

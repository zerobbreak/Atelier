# Plan 003: Canvas and board tools

Status: done (2026-12-28), both milestones. Not yet tried: a live Claude session choosing and calling the tools. Organiser: Opus 5.6. Workers: Sonnet 5.5.
Follows plans 001 and 002; their hard rules still apply. Research behind it: `docs/research/design-canvas.md`.
Task briefs, progress and handovers: Notion "Atelier — Canvas build", under the Design Doc. https://app.notion.com/p/444d786eea898173996aead356fa8cb5

## Goal

1. **Milestone 1, read-only canvas.** Open a board from Project home, pan and zoom around its screens, click a node to inspect it, and see changes as soon as `atelier.json` changes on disk.
2. **Milestone 2, board tools.** The person's own Claude Code can read, create and patch boards through a local MCP server, and the open canvas follows along.

**Out of scope:** in-app agent chat, the Agent SDK, any change to the sign-in screen, screenshot or contrast checks, code export, Neon changes or deploys, editing in the canvas (dragging, resizing, inspector edits), undo.

## Hard rules (every task)

- **No credential handling.** Never read, copy or log anything under `~/.claude` or `~/.claude.json`. Never edit the person's Claude settings. Tests never run a real `claude` command that changes sign-in or MCP config.
- **Electron security stays as it is:** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, the CSP in `index.html`, blocked navigation and `window.open`. The renderer gets only `window.atelier`.
- **Every IPC handler** checks the sender and validates its input with Zod in main. Errors shown to people are `UserFacingError`s with plain words and no raw paths or stack traces.
- **No mock data ships.** Sample boards live in `fixtures/` only and nothing in `apps/*/src` or `packages/*/src` imports them (tests may).
- **`atelier.json` is untrusted input.** Agents and people write it by hand. Rendering must never load a remote resource, run code or crash the app because of it.
- **Old files must still open.** `schemaVersion` stays 1 and new fields are optional.
- **Versions:** install current releases with pnpm; don't pin from memory. Only one task at a time may change `package.json` or `pnpm-lock.yaml`.
- **Workers:** stay inside your files, don't commit, start no subagents. Need a change elsewhere? Say so in your report.

## Architecture

```text
Claude Code ──stdio──► packages/mcp-server ──┐
                                             ├─► packages/project-store ──► atelier.json
apps/desktop main (brain, artifacts) ────────┘    lock → read → change → validate → atomic rename
                                                                             │
                              fs.watch on the folder ◄───────────────────────┘
                                        │ projects:changed event
                                        ▼
             renderer: App state ─► CanvasScreen (React Flow) ─► one React Flow node per artboard
                                                               └► renderNode(node, tokens, theme)
```

### Packages

| Path | Holds | Added in |
| --- | --- | --- |
| `packages/schema/src/project.ts` | Zod schemas; now `Board.layout` | T1 |
| `packages/schema/src/tree.ts` | Pure tree helpers (find, walk, duplicate ids, artboards) | T1 |
| `packages/schema/src/style.ts` | Token lookup and the allow-list of style properties and values | T1 |
| `packages/schema/src/board-ops.ts` | Pure, all-or-nothing board operations | T6 |
| `packages/project-store/` | Node-only: read, lock, validate, atomic write, revision | T7 |
| `packages/mcp-server/` | stdio MCP server, bundled to one file | T8 |
| `apps/desktop/src/main/project-watcher.ts` | Watches the open project | T2 |
| `apps/desktop/src/renderer/src/canvas/render/` | `renderNode`. Imports only React and `@atelier/schema`, so it can move into an iframe later | T3 |
| `apps/desktop/src/renderer/src/canvas/` | Canvas screen, artboard node, selection, inspector | T5 |
| `fixtures/canvas-sample/atelier.json` | Dev fixture | T4 |

### Data model

- `Board.layout?: Record<nodeId, { x: number; y: number }>` holds artboard positions. Positions stay out of `Node` so canvas placement never reaches exported code. Unknown ids are ignored. An artboard with no entry is placed automatically to the right of the others.
- **Artboards of a board:** if `root` has at least one child of type `frame`, every direct child of `root` is an artboard. Otherwise `root` itself is the only artboard.
- Node ids should be unique inside a board. Old files with duplicates still open; the MCP tools refuse to write them.

### Rendering rules

| Data | Becomes |
| --- | --- |
| `layout.mode` `row` / `column` | `display: flex` with that direction |
| `layout.mode` `grid` | `display: grid`, columns from `style.gridTemplateColumns` or `repeat(auto-fill, minmax(min(160px, 100%), 1fr))` |
| `layout.align` | One or two words, `<items> [<content>]`: items `start center end stretch baseline`, content `start center end between around evenly`. Unknown words are ignored |
| `size` number / `hug` / `fill` | Fixed px that doesn't shrink / fits its content / takes the free space on the main axis, stretches on the cross axis |
| `style` value like `color.ink`, also inside a longer string (`1px solid color.line`) | The token's value; colours use the light or dark theme |
| `style.font: "type.body"` | Family, size, weight and line height (px) of that type token |
| Unknown token, property off the allow-list, unsafe value | Left out and listed as an issue in the inspector |
| `component`, empty `slot` | A labelled placeholder box |
| `a11y`, `states` | Shown in the inspector only. Never put live `role`s from a file into the app's own accessibility tree |

`responsive` overrides use the artboard's fixed width: `sm` below 768, `md` 768 to 1279, `lg` from 1280. No fixed width means no override.

**Style safety:** a fixed allow-list of properties (no `position`, `zIndex`, `inset`, `content`, `cursor`, `pointerEvents`, `animation`…); values refuse `url(`, `image(`, `image-set(`, `src(`, `var(`, `env(`, `attr(`, `expression(`, `@`, `\`, `;`, `{`, `}`, `<`, `/*` and control characters. Each artboard root is `all: initial` with `contain: layout paint style` and `isolation: isolate`.

### Live reload

Main watches the project **folder** (an atomic save replaces the file, so watching the file itself loses it), debounces, re-reads through the normal validated loader, and sends the renderer either the new project or a plain error message. The renderer keeps the last good project on screen and shows the message as a banner.

### Safe writes (milestone 2)

- **One writer at a time, across processes:** a lock file next to `atelier.json`, taken with an exclusive create, with a timeout and recovery from a crashed owner. The writer checks that the lock is still its own just before the rename.
- **No lost updates:** every read returns a `revision` (a hash of the file's bytes). `patch_board` must send the revision it read (`create_board` only adds, so it needs none); a different one on disk is refused with "read the board again". The bytes are compared once more just before the rename, which narrows the window for a program that ignores the lock (a text editor).
- **Never half-written:** write a temp file, then rename.
- **Nothing invalid:** the whole project is validated before the write. A batch of operations applies completely or not at all.

### MCP server

- **stdio**, started by Claude Code with `--project <folder>`. See decision D4.
- Tools take no paths, so an agent can only touch the project the person connected.
- Tools: `list_boards`, `get_brain`, `get_board`, `create_board`, `patch_board`. No delete-board tool.
- `get_board` returns an outline for a big board and full detail for one node at a time, because Claude Code moves results over 50,000 characters into a file.

## Tasks

| ID | Task | Owner | Files owned | Depends on | Acceptance |
| --- | --- | --- | --- | --- | --- |
| T1 | Schema: `Board.layout`, tree and style helpers | Sonnet 5.5 | `packages/schema/src/**` | – | Old files parse unchanged; schema tests pass |
| T2 | Live reload in main, IPC and preload | Sonnet 5.5 | `apps/desktop/src/main/{project-watcher*,ipc-handlers*,index}.ts`, `src/shared/*`, `src/preload/*`, renderer `test-utils.ts` | T1 | Watcher tests against real temp folders pass, including atomic replace and invalid file |
| T3 | `renderNode` | Sonnet 5.5 | `apps/desktop/src/renderer/src/canvas/render/**` | T1 | Unit tests for layout, size, tokens, unsafe styles |
| T4 | Sample project | Sonnet 5.5 | `fixtures/**` | T1 | Parses with `parseProjectJson`; about ten artboards; no style issues |
| T5 | Canvas screen, selection, inspector, entry from Project home | Sonnet 5.5 | `apps/desktop/package.json`, `pnpm-lock.yaml`, renderer `canvas/*`, `app/*`, `screens/ProjectHome.tsx`, `test-setup.ts` | T2, T3 | Component tests; organiser checks the running app |
| T6 | Board operations | Sonnet 5.5 | `packages/schema/src/board-ops*.ts`, `packages/schema/src/index.ts` | M1 | Unit tests for every operation, all-or-nothing |
| T7 | Project store with lock and revision; desktop uses it | Sonnet 5.5 | `packages/project-store/**`, `apps/desktop/src/main/projects*.ts`, `apps/desktop/{package.json,electron.vite.config.ts}`, lockfile | M1 | Two real processes writing at once lose nothing; existing desktop tests pass |
| T8 | MCP server | Sonnet 5.5 | `packages/mcp-server/**`, lockfile | T6, T7 | A real MCP client drives the built server over stdio |
| T9 | Connect guide and README | Sonnet 5.5 | `docs/connect-claude-code.md`, `README.md` | T8 | Commands match the built server; organiser runs them against a throwaway config |

Parallel: T2, T3 and T4. Everything else is sequential; T6 and T7 could overlap, but the computer is short of memory.

After each task the organiser reads the diff and re-runs `pnpm typecheck` and `pnpm test`, then commits locally. End of each milestone: `pnpm build`; milestone 1 also runs the app. On a computer short of memory, run suites one at a time with `--maxWorkers=1`.

## Decision log

| ID | Decision | Why |
| --- | --- | --- |
| D1 | `@xyflow/react` for the surface, our own renderer inside it | Research section 3: it is still a DOM canvas, and none of the existing products edits a typed tree with tokens |
| D2 | Positions in `Board.layout`, not on `Node`; `schemaVersion` stays 1 | Keeps placement out of exported code and old files open. Trade-off: a build from before this plan refuses a file that has `layout`, because schemas are strict |
| D3 | Artboards render in the app's own document, not an iframe | Atelier renders validated data through an allow-list, not arbitrary HTML. Revisit when real components run |
| D4 | MCP over **stdio**, not localhost HTTP | No open port, token or `Origin` check to get wrong; works with Atelier closed; Claude Code starts and stops it. Trade-off: it can't see in-app state such as the current selection. That would need a link to the running app later |
| D5 | Revision is a hash of the file, not a counter in the file | Also catches edits made by hand or by a tool that doesn't know about counters; no schema change |
| D6 | Click selects the deepest node; Escape goes to its parent; the inspector lists the path and children | Simplest to discover, and reachable from the keyboard. Research suggested outer-first with double-click, which suits an editor more |
| D7 | Milestone 1 has no artboard dragging | Read-only means the canvas never writes the file |
| D8 | The React Flow attribution link stays visible | The maintainers ask people who hide it to subscribe |
| D9 | MCP SDK v2 (`@modelcontextprotocol/server`), tested with a v1 client too | v2 is the stable line and replaces v1; the older client shows that other clients can connect |
| D10 | `get_board` gives an outline for big boards | The sample's main board is about 145,000 characters as JSON |
| D11 | `create_board` needs no revision, `patch_board` does | Creating only adds, so it can't overwrite anyone's work |

## Open decisions for the user

- **Anthropic's terms** for third-party apps offering claude.ai sign-in. The sign-in screen is untouched; decide before any public release.
- Whether the React Flow attribution should be hidden (with a subscription).
- Whether agents may edit the project brain (tokens, rules). Today `get_brain` only reads; the person edits the brain in the app.

# Plan 001: Sign in, project setup, project home

Status: T0–T5 done and verified by the lead (2026-12-18): typecheck clean, 255 tests pass on 5 consecutive runs, build clean, and the final build was run live with the real sign-in. It reached the project picker, and a test project created in a temp folder opened on Project home. Not committed. See "Follow-ups" at the end. Lead: Opus 5.5. Builders: Sonnet 5.5. Reviewer: Opus 5.5 (Fable 5.2 was the first choice but needs usage credits on this account, so the reviewer falls back to Opus 5.5).

## Goal

A person opens the Atelier desktop app and:

1. **Signs in with their own Claude subscription.** Atelier never sees a password or token. It drives the person's installed `claude` CLI, which handles sign-in.
2. **Creates or opens a project.** A project is a folder holding `atelier.json`, validated with Zod.
3. **Lands on the Project home.** The page matches the "01 Project home" artboard and shows the real project name and real (mostly empty) data.

## Sources (read these, don't re-derive)

- **Design doc (Notion), "Atelier — Design Doc":** https://app.notion.com/p/438d786eea89813c9ca4e1e2dfd9bd07
  - §8 data model
  - §10 architecture and stack
- **Design canvas, "Atelier concept design":** https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C
  - The home page is `project/Main.dc.html` ("01 Project home").
  - Sign in and New project artboards are added in T0.
- **Repo `README.md`:** layout and stack.

## Hard rules (every task)

- **No credential handling.**
  - Never read, copy or log anything under `~/.claude` (credentials, `.credentials.json`, config).
  - The only auth source is the output of `claude auth status --json`.
  - The only sign-in action is spawning `claude auth login --claudeai`.
- **Fields allowed out of the main process:** `loggedIn`, `authMethod`, `subscriptionType`/`planTier`, `loginExpiresAt` and `email`.
  - Never forward `orgId`, `orgName`, `storedLoginOrganizationUuid` or the raw JSON.
- **No sign-out in v0.** `claude auth logout` signs the person out of Claude Code on the whole machine. Leave it out.
- **Electron security:**
  - Settings: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` and `webSecurity: true`.
  - The renderer gets only the typed `window.atelier` API from preload.
  - Every IPC handler validates its input with Zod in main.
  - No `shell: true` on any spawn.
  - Block navigation and `window.open` to anything that isn't the app.
- **Spawning `claude`:**
  - Resolve the binary in this order:
    1. `ATELIER_CLAUDE_PATH` env.
    2. `where claude` on Windows, `which claude` elsewhere. Pick the `.exe`/`.cmd` result on Windows.
    3. `~/.local/bin/claude(.exe)`.
  - Spawn with `shell: false` and a timeout.
  - A missing binary is a normal `cli-missing` state, not a crash.
- **No fake data ships.**
  - The artboard's Northwind data, collaborators, agent runs and chats are mockup only.
  - Features that don't exist yet show an honest empty state.
- **Tests never run real `claude auth login`.** That would change the person's real sign-in. Mock `child_process` in tests.
- **Versions:** install current releases with pnpm and don't pin versions from memory. Record what you installed in your report.
- **Commits:** none. The lead decides about commits with the user.
- **Scope:** stay inside the files your task owns. If you need a change elsewhere, say so in your report; don't make it.

## Design tokens (from Main.dc.html; use exactly)

| Token | Value | Use |
| --- | --- | --- |
| `--color-ground` | `#F6F4EE` | page background |
| `--color-surface` | `#FFFFFF` | cards, header, rail |
| `--color-line` | `#E4E0D5` | borders |
| `--color-line-strong` | `#B9B3A4` | dashed "new" tiles |
| `--color-ink` | `#1D1C19` | text |
| `--color-ink-muted` | `#5F5B52` | secondary text |
| `--color-accent` | `#B84A22` | primary button, links, focus ring |
| `--color-accent-soft` | `#FBEAE3` / border `#E8C3B4` | running chip |
| `--color-warn-bg` | `#FBF1DC` / border `#E7CF9E` / icon `#B7791F` | out-of-date banner |
| `--color-ok-bg` | `#E9F3EC` / text `#276A42` | Active pill |

- **Type:** Inter 400/500/600. h1 is 28/36 600, h2 16 600, body 14, meta 12–13.
- **Radii:** 8 (controls), 12 (cards).
- **Layout:**
  - Rail 56px.
  - Header 48px.
  - Main padding 32.
  - Controls 32–36px high (buttons in the app are at least 36px; tap targets at least 44px where the layout allows).
- **Focus:** `outline: 2px solid #B84A22; outline-offset: 2px`.
- **Logo:** the SVG mark in Main.dc.html line 22.

## Architecture for this plan

```
Atelier/
  package.json            pnpm workspace root (scripts: typecheck, test, build, dev)
  pnpm-workspace.yaml
  tsconfig.base.json
  packages/schema/        @atelier/schema: Zod schemas + inferred types
    src/index.ts  src/project.ts  src/project.test.ts
  apps/desktop/           electron-vite app
    src/shared/ipc.ts     the IPC contract (types + channel names + Zod input schemas)
    src/main/index.ts     window, security, handler registration
    src/main/claude-cli.ts   resolve binary + run (T3)
    src/main/auth.ts         status/login/cancel (T3)
    src/main/projects.ts     create/open/list recent (T4)
    src/preload/index.ts  exposes window.atelier
    src/renderer/         React + Tailwind v4 (T5)
```

### IPC contract (`apps/desktop/src/shared/ipc.ts`, written in T2, then frozen)

```ts
export type AuthStatus =
  | { state: "cli-missing" }
  | { state: "signed-out" }
  | { state: "wrong-method"; authMethod: string }          // signed in, but not with a claude.ai subscription
  | { state: "signed-in"; email: string | null; plan: string | null; expiresAt: string | null }
  | { state: "error"; message: string };

export type RecentProject = { name: string; path: string; openedAt: string };

export interface AtelierApi {
  auth: {
    status(): Promise<AuthStatus>;
    login(): Promise<AuthStatus>;            // spawns `claude auth login --claudeai`, polls status, resolves on signed-in / cancel / 5 min timeout
    cancelLogin(): Promise<void>;
    onLoginUrl(cb: (url: string) => void): () => void; // if the CLI prints a sign-in URL, show it as a fallback link
  };
  projects: {
    listRecent(): Promise<RecentProject[]>;
    pickFolder(): Promise<string | null>;   // native folder dialog
    create(input: { name: string; parentDir: string }): Promise<Project>;
    open(path: string): Promise<Project>;   // path = project folder
  };
  openExternal(url: string): Promise<void>; // https only, validated in main
}
```

Channels: `auth:status`, `auth:login`, `auth:cancel-login`, `auth:login-url` (main to renderer event), `projects:list-recent`, `projects:pick-folder`, `projects:create`, `projects:open`, `app:open-external`.

### Project file (`<parentDir>/<slug>/atelier.json`)

This is a subset of design doc §8, defined in `@atelier/schema`:

```ts
Project = {
  schemaVersion: 1,
  id: string (uuid),
  name: string (1–80 chars, trimmed),
  createdAt: string (ISO), updatedAt: string (ISO),
  brain: { brand: string, audience: string, rules: string[], tokens: Tokens, componentMap: ComponentMapping[] },
  boards: Board[], links: BoardLink[], skills: { name: string; agents: string[] }[],
  repo?: { url: string; branch: string }
}
```

- `Board`, `BoardLink`, `Tokens`, `ComponentMapping` and `Node` follow §8. `Node` is recursive and needs `z.lazy`.
- New projects start with empty brain strings, empty tokens and no boards.
- **Slug:** lowercase, runs of non-alphanumerics become `-`, trimmed. Reject an empty slug. If the folder already exists, fail with a clear message; never overwrite.
- **Recent projects:** stored in `app.getPath("userData")/recent-projects.json`, max 10, newest first, validated on read. A missing or corrupt file means an empty list.

## Screens (T5)

The renderer state machine is `checking` → (`cli-missing` | `signed-out` | `wrong-method` | `error`) → `signed-in` → `project-picker` → `home`.

1. **Sign in.** Follows the T0 artboard.
   - Centered card on the ground colour, with the logo and "Sign in with your Claude subscription".
   - One primary button runs `auth.login`.
   - While it waits: "Finish signing in in your browser", a Cancel button, and the fallback URL link if one arrives.
   - `cli-missing`: explain that Claude Code is needed, link to https://claude.com/claude-code, and offer "Check again".
   - `wrong-method`: "You're signed in with an API key / Console. Atelier uses a Claude subscription", with "Sign in with Claude".
   - `error`: the message plus "Try again".
   - A small line says Atelier never sees the password; sign-in is handled by Claude Code.
2. **Project picker / New project.** Follows the T0 artboard.
   - A recent projects list, and a "New project" form: name input with label, folder chooser showing the chosen path, and a Create button disabled until both are set.
   - Also an "Open existing project" button that picks a folder.
   - Errors show inline.
   - An account chip shows the email and plan, e.g. "Pro".
3. **Project home.** Follows "01 Project home".
   - Uses flex/grid, not absolute positioning. It must work from 1024px to 1920px wide.
   - **Header:** a project switcher showing the real project name (it opens the picker) and the account chip. No fake agents, version or collaborators.
   - **h1:** the real project name, with "Created <date>" and "0 boards".
   - **Project brain card:** shows "Not set yet" for empty brand and audience, plus real counts for tokens and component map.
   - **Boards:** an empty state ("No boards yet") with a disabled "+ New board" tile labelled "Coming in the canvas milestone".
   - **Recent chats and Agent activity:** honest empty states.
   - **Rail:** only Home is active. The other icons are disabled with `aria-disabled` and a "Coming soon" tooltip.

## Tasks

Builders own only the files listed. Each task ends with its acceptance commands passing.

| ID | Task | Owner model | Depends on | Files owned |
| --- | --- | --- | --- | --- |
| T0 | Add "16 Sign in" and "17 New project" artboards to the design canvas | Sonnet | – | canvas `project/SignIn.dc.html`, `project/NewProject.dc.html`, `project/canvas.json` |
| T1 | pnpm workspace + `@atelier/schema` | Sonnet | – | root config files, `packages/schema/**` |
| T2 | Electron app scaffold, security, IPC contract, preload, stub handlers | Sonnet | T1 | `apps/desktop/**` except T3/T4/T5 files |
| T3 | Claude CLI resolution + auth | Sonnet | T2 | `src/main/claude-cli.ts`, `src/main/auth.ts`, their tests |
| T4 | Project store + recent projects | Sonnet | T2 | `src/main/projects.ts`, its tests |
| T5 | Renderer: Sign in, Project picker, Project home | Sonnet | T0, T2–T4 | `src/renderer/**` |

T0 and T1 run in parallel, and so do T3 and T4.

### Acceptance checks

- **T0**
  - Both artboards are listed in `canvas.json`, with the new row at y=5200 and a `title1` note at y=4940.
  - They use only the token table above.
  - Every existing board and note is unchanged.
- **T1**
  - `pnpm install && pnpm -r typecheck && pnpm --filter @atelier/schema test` passes.
  - A test proves a full `Project` round-trips through `JSON.stringify` and `parse`.
  - A test proves an invalid project (empty name, wrong `schemaVersion`) is rejected.
- **T2**
  - `pnpm --filter desktop typecheck && pnpm --filter desktop build` passes.
  - A test or grep proves the `webPreferences` security flags are set.
  - Every `ipcMain.handle` parses its input with a Zod schema from `shared/ipc.ts`.
- **T3**
  - Unit tests with a mocked `child_process`:
    - Parsing the real `auth status --json` shape covers signed-in, signed-out, console method and malformed JSON.
    - Non-display fields are stripped.
    - Binary resolution covers Windows `.exe`, env override and not-found.
    - The login timeout and cancel kill the child process.
  - A manual smoke test with `pnpm --filter desktop exec tsx scripts/auth-status.ts` prints the mapped `AuthStatus` (not the raw JSON) for the real machine.
- **T4**
  - Unit tests in a temp dir cover:
    - Create writes a valid `atelier.json`.
    - An existing folder is refused.
    - A bad name is refused.
    - Open validates, and a corrupt file gives a clear error.
    - Recent projects caps at 10, dedupes by path and survives a corrupt file.
- **T5**
  - `pnpm -r typecheck && pnpm --filter desktop build` passes.
  - Component tests (Vitest + Testing Library, with a mocked `window.atelier`) render each auth state, the picker validation and home with a real project name.
  - No Northwind, TM/AK/JR, "2 agents running" or "v14" strings appear anywhere in `src/renderer` (grep check).

## Review and grilling protocol

After each task:

1. The **builder** reports changed files, commands run with their output, versions installed and any open questions.
2. The **reviewer (Fable 5.2)**:
   - Reads the diff and this plan.
   - Runs the acceptance commands itself.
   - Returns findings ranked by severity, plus 3–5 adversarial questions aimed at breaking logic. Examples: what happens if `claude` hangs, if the folder has a trailing space, if the renderer calls `projects.open("../../")`, or if status JSON gains a field.
3. The **builder** answers every question and fixes every confirmed finding.
4. Repeat at most 2 rounds. After that the lead decides.
5. The **lead** re-runs the acceptance commands before marking the task done. A reviewer's "pass" alone doesn't count.

## Out of scope

- Boards, the canvas, chats, agents, skills panel, code export.
- Sign-out.
- Packaging and installers.
- Cloud sync.

## Open risks

- **Anthropic terms:** the design doc (§10, §12) still has an open item to check Anthropic's current terms for third-party apps that use subscription sign-in. That check should happen before any public release.
- **Sign-in without a terminal:** how `claude auth login` behaves when spawned with no TTY is unverified. T3 handles three cases: it opens a browser itself, it prints a URL, or it waits on stdin (close stdin; fall back to the URL link).

## Follow-ups (from review, not yet done)

- Unverified against the real CLI:
  - What `claude auth login` does when spawned with no terminal (opens a browser, prints a URL, or waits for a pasted code). The UI has a fallback link, a 60 s "use the terminal" hint and a "Check again" button.
  - How `claude auth status --json` reports a signed-out user.
  - Whether the CLI writes its credentials atomically.
- The `.cmd` launcher path and real `taskkill` behaviour have only been tested in mocks. This machine has `claude.exe`.
- `cancelLogin` does nothing during the 5 s grace period after sign-in succeeds, so quitting in that window may leave the CLI running briefly.
- `.bat` results from `where` are ignored.
- `projects.create` returns no folder path, so the renderer relies on the recent list. Consider returning `{ project, path }` in plan 002.
- Stale entries in the recent list can't be removed yet.
- The renderer bundle is unminified (about 600 kB). Revisit when packaging.
- Anthropic terms check for third-party apps that use subscription sign-in (design doc §12) is still open.

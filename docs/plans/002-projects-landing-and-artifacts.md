# Plan 002: Projects landing, New project dialog, and Neon artifacts

Status (2026-12-18): Parts A, B and C built and reviewed.

- **Migration:** `0001` was verified on a temporary branch (since deleted), then applied to `production`. The `api` Function was redeployed.
- **Live end-to-end run** against production in the built app:
  - signed up a smoke account; `/health` responded
  - linked the concept design artifact; a duplicate gives 409 and a bad host is rejected
  - listed it, removed it, and signed out
  - SQL confirmed the row's `owner_id` matched the account
- **Cleanup:** the smoke project rows are deleted. The smoke user `atelier-smoke-*@example.com` is left in `neon_auth`.
- **Follow-up:** `create`/`open` now return `{project, path}`, as plan 001 suggested.
Lead: Opus 5.5 (this session). Builders: Sonnet 5.5. Reviewer: Opus 5.5.
Follows: `001-sign-in-projects-home.md`. All of plan 001's hard rules still apply.

## Goal

1. **Part A (renderer only).** Replace the project picker with artboards 17 ("Projects, empty") and 18 ("New project modal") from the Atelier concept design canvas (https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C, `project/NewProject.dc.html`, `project/NewProjectModal.dc.html`).
2. **Part B (on hold).** Mirror projects into the Atelier Neon database (project `little-fog-40118307`, database `neondb`) and let each project hold links to Claude artifacts with their details.

## Coordination

A second session ("Set Up Neon Postgres for App") owns the database layer:

- `src/main/db.ts`
- `src/shared/ipc.ts`
- `src/shared/channels.ts`
- `src/preload/index.ts`
- `src/main/index.ts`
- `src/main/ipc-handlers(.test).ts`
- root `neon.ts`
- a possible `apps/api/` Neon Function

It is deciding with the user whether the database credentials move behind an HTTPS Function. A packaged app that holds `DATABASE_URL` gives every install full database access. Until it reports back:

- No DDL and no migrations against Neon.
- No edits to `src/main/*`, `src/shared/*` or `src/preload/*`.
- `src/renderer/src/test-utils.ts` is shared. Re-read it right before editing, and only append to it.

**Decision (2026-12-18, the user through the Neon session).**
- The desktop app never holds `DATABASE_URL`.
- It reaches Neon only through a Neon Function (`apps/api`, slug `api`), using Neon Auth (Managed Better Auth) JWTs. The session token is kept in safeStorage in main.
- Part B's schema and queries become Function routes keyed by the JWT `sub`. Migrations run as code over `DATABASE_URL_UNPOOLED`, never from the desktop app.
- This session owns the Atelier account sign-in/sign-up UI, as Part C, once the `window.atelier.account` IPC types are final.

## Part A: Projects landing and New project dialog

### Files

Builder A owns:
- `src/renderer/src/screens/ProjectPicker.tsx` (rewrite)
- new `src/renderer/src/components/NewProjectDialog.tsx`
- new `src/renderer/src/components/LandingHeader.tsx`
- new `src/renderer/src/components/EmptyBoardsArt.tsx`
- `src/renderer/src/components/ui.ts` (additions only)
- `src/renderer/src/styles.css` (token additions only)
- `src/renderer/src/test-setup.ts`
- the picker, new-project and focus sections of `src/renderer/src/app/App.test.tsx`
- `src/renderer/src/no-mock-data.test.ts`

Do not touch:
- `ProjectHome.tsx`, `AppShell.tsx` and `Rail.tsx`. Home keeps its rail and header in this plan.
- `SignIn.tsx`, `reducer.ts` and `App.tsx`, apart from the props passed to ProjectPicker if needed.
- Anything outside `src/renderer`.

### Tokens

Add `--color-line-control: #8a8478;` to `@theme`. It is the border colour for inputs and secondary buttons inside the dialog (3.71:1 on white).

The existing `input` and `btnSecondary` keep `border-line` for other screens. Add dialog variants, or a size option, that use `border-line-control` and a 44px height.

### Landing layout (artboard 17)

**Whole screen**
- No rail.
- Full-height `bg-ground`, minimum width 960px.

**Header**
- 64px tall, `px-8`, no bottom border, on the ground colour.
- Left: `<Logo decorative />` at 28px plus the wordmark "Atelier" (16px, semibold, tracking -0.01em).
- Right: the account pill.

**Account pill.** It is not interactive, because no menu exists yet. Do not render a chevron or a button.
- `role="group"` and `aria-label="Account: <email>"`, or "Account" when there is no email.
- 44px tall, rounded-full, white background, `border-line`.
- A 32px ink circle holding the first letter of the email, uppercased. With no email, show a person icon. Either is `aria-hidden`.
- The plan chip, shown only when `formatPlan(plan)` is non-null:
  - neutral styling: `bg-ground`, `border-line`, `text-ink-muted`, 12px semibold, 22px tall
  - not the green `ok` chip
- Also put the email as visible truncated text (13px muted) between the circle and the chip, so sighted users see who is signed in. It is capped at about 220px with `truncate`.

**Main area.** Centred column with bottom padding of 56px.
- **No recent projects** (`recent.length === 0`). This is artboard 17 exactly:
  - The line-art SVG, copied from the artboard into `EmptyBoardsArt.tsx` as `aria-hidden`, 240×150. The one accent node is `#B84A22`.
  - h1 via `FocusHeading`: "No projects yet", 28/36 semibold, 28px top margin.
  - Paragraph, 14/22 muted, max-w 420px: "Choose **New project** to start designing. Each project keeps its boards, brain and chats together."
  - Text button "Open an existing project": 44px tall, underlined with a 4px underline offset, underline colour line-strong, hover ink.
- **Loading** (`recent === null`). The centred h1 is "Projects", with "Loading…" muted under it. Do not flash the empty state.
- **Recent projects exist.** This state is not designed; keep it plain and on-token.
  - Centred column max-w 640px, top-aligned, with 64px top padding.
  - h1 "Projects".
  - A `card` list of recent items. Keep the existing row: name, then path and opened date. The buttons stay at least 56px tall.
  - The "Open an existing project" text button under the list.
- **Errors.** Errors from `listRecent` and from Open go in the existing `role="alert"` warn box above the content.

**FAB "New project"**
- A `<button type="button" aria-haspopup="dialog">`.
- Position: fixed, `right-8 bottom-8`.
- 52px tall, rounded-full, `bg-accent`, white 14px semibold text. Padding: 18px left, 24px right.
- A plus icon (18px, `aria-hidden`) with an 8px gap.
- Shadow `0 2px 8px rgba(29,28,25,.14)`.
- Shown in every picker state.
- Disabled while an open/pick is busy.

### New project dialog (artboard 18)

**Element and opening**
- Native `<dialog>` opened with `showModal()`.
- `aria-labelledby` points at its h2, "New project" (20/28 semibold).
- 520px wide, `p-7` (28px), white, `border-line`, 12px radius.
- Shadow `0 24px 64px rgba(29,28,25,.20)`.
- Backdrop: `::backdrop` at `rgba(29,28,25,.4)`. Use the Tailwind `backdrop:` variant.
- Spacing: 24px between sections and 20px between fields.

**Header**
- The h2.
- A 44×44 `<button aria-label="Close">` with an × icon. It has a ground-colour hover and a -10px right margin.

**Project name field**
- Label "Project name".
- `<input id="project-name">`: 44px tall, `border-line-control`, `maxLength=80`, `autoComplete="off"`, placeholder "e.g. Checkout redesign".
- It gets initial focus on open. Focus it explicitly after `showModal()`; don't rely on `autoFocus`.

**Location field**
- Label "Location".
- A read-only input: 44px tall, `bg-ground`, muted text, empty placeholder "No folder chosen".
- `aria-describedby="location-help"`.
- A "Choose folder" secondary button.
- Help text, 13/20 muted: "Atelier creates a folder named after your project, with an atelier.json file inside."

**Footer** (right-aligned, 8px gap)
- "Cancel": secondary button, 44px tall, `px-5`.
- "Create project": primary button, 44px tall, `px-5`.

**Create button**
- Disabled until the trimmed name is non-empty and a folder is set.
- While it is disabled, show the existing hint "Add a name and choose a folder to continue", linked with `aria-describedby`.
- While creating, show "Creating project…" in its place.
- Enter in the name field submits, unless `isComposing`.

**Errors.** Show them inside the dialog in a `role="alert"` warn box above the footer. The page behind is inert, so errors must not go there. Use the same `userMessage()` mapping. The network-folder check (`isNetworkPath`) applies to Choose folder.

**Closing**
- Close, Cancel and Escape all close the dialog.
- Handle the `cancel` event. While create is in flight, `preventDefault()` it and keep Close and Cancel disabled.
- A backdrop click never closes the dialog. That keeps a typed name safe.
- On close, return focus to the FAB.
- Reset the name, folder and error each time the dialog opens.

**On success.** Close the dialog, then call `onOpened(project)` (lands on home).

**Re-entrancy.** Keep plan 001's re-entrancy guard: a `busyRef` blocks double submit and double pick.

### jsdom

jsdom 31's `HTMLDialogElement` has no `showModal` or `close` (its impl class is empty). In `test-setup.ts`, polyfill both only when they are missing:
- `showModal` sets the `open` attribute.
- `close` removes `open` and dispatches a `close` event.

Tests that need Escape dispatch a `cancel` event on the dialog. Mirror the browser: if the event isn't prevented, call `close()`.

### Tests

These go in `App.test.tsx`. Rewrite the "new project form", "picker details" and focus cases; don't drop coverage.

**Empty state**
- With no recent projects you get the "No projects yet" h1, the copy, the Open text button and the FAB.
- There is no rail.

**Loading**
- While `listRecent` is pending you get "Projects" and "Loading…", never "No projects yet".

**Recent list**
- When recent projects exist, the list renders and the FAB is still present.
- Opening a recent project lands on home. Keep the existing tests.

**Opening and closing the dialog**
- The FAB has `aria-haspopup="dialog"`.
- Clicking it opens a dialog named "New project", and focus is on Project name.
- Close, Cancel and the `cancel` event each close the dialog, and focus returns to the FAB.
- While create is pending, a `cancel` event does not close the dialog.

**Fields and validation**
- The name is limited to 80 characters, and both inputs are labelled.
- Create is disabled until there is a name and a folder; whitespace does not count.
- Cancelling the folder dialog changes nothing.

**Create**
- Creates with the trimmed name and lands on home.
- A UserFacingError message, the generic message and the network-folder message all show inside the dialog as an alert.
- No double submit.
- IME Enter is ignored.
- Reopening the dialog resets its fields.

**Account pill**
- Shows the initial and the email.
- With no email it shows the icon and the label "Account".
- The plan chip is neutral and absent when the plan is null.
- No element inside it is a button.

**Focus**
- The picker focuses its h1.
- Home → picker focuses the picker h1. Use the current h1 text ("No projects yet" or "Projects").

**No mock data.** Add patterns to `no-mock-data.test.ts`:
- `/\[Y\]/`
- `/\[Plan\]/`
- `/Studio site redesign/`
- `/C:\\\\Users\\\\you/i`

### Acceptance for Part A

- `pnpm typecheck` is clean, `pnpm test` is green 3 times in a row, and `pnpm build` is clean.
- The lead takes a CDP screenshot of the built app on the empty picker and with the dialog open, at a 1280×720 viewport. The user's laptop has a 1280×672 work area at 150%, so the dialog must fit at 720 tall.

## Part B: Neon projects and artifacts

Status: active. The Neon session has ended. It left the following, and this session now owns all files:

- **Neon Auth**, enabled on `production`.
- **The `api` Function**, live at `https://br-odd-rain-bdu17fk6-api.compute.c-8.us-east-2.aws.neon.tech`, with source under `apps/api/src`:
  - `app.ts`: pure route table
  - `auth.ts`: EdDSA JWT verify; `Caller.userId` is the JWT `sub`
  - `index.ts`: pg Pool
- **Main-process code:**
  - `account.ts`: Neon Auth over REST, session cookie in safeStorage
  - `api-client.ts`: Bearer JWT, retries once on 401
  - `public-config.ts`: build-time public URLs only
- **IPC:** `account.*` and `api.health`.

### Facts

- `claude mcp list` shows no artifacts server for the CLI, so the app has no way to list or read a user's Claude artifacts by itself.
- So v0 "artifact details" are the pasted link `https://claude.ai/artifact/<id>` plus an optional title the user types.
- Automatic details (title, type, version) need an API that doesn't exist here. This is a follow-up. Never invent metadata.

### B1: API, migrations, routes (Builder B; files under `apps/api` only)

**Migration** `apps/api/migrations/0001_projects_artifacts.sql`:

```sql
create table projects (
  owner_id    text not null check (char_length(owner_id) between 1 and 128), -- JWT sub
  id          uuid not null,                                 -- Project.id from atelier.json
  name        text not null check (char_length(name) between 1 and 80),
  created_at  timestamptz not null,
  updated_at  timestamptz not null default now(),
  primary key (owner_id, id)
);
create table artifacts (
  id          uuid primary key default gen_random_uuid(),
  owner_id    text not null,
  project_id  uuid not null,
  claude_id   text not null check (claude_id ~ '^[A-Za-z0-9-]{8,64}$'),
  url         text not null,
  title       text check (title is null or char_length(title) between 1 and 200),
  added_at    timestamptz not null default now(),
  foreign key (owner_id, project_id) references projects (owner_id, id) on delete cascade,
  unique (owner_id, project_id, claude_id)
);
create index artifacts_owner_project_added on artifacts (owner_id, project_id, added_at desc);
```

**Runner** `apps/api/scripts/migrate.ts`, run with `pnpm --filter @atelier/api migrate`:
- Uses `DATABASE_URL_UNPOOLED` only, and refuses a `-pooler` host.
- In dev, loads the root `.env.local` with `process.loadEnvFile` if the variable is unset. It never prints the URL.
- Creates `schema_migrations(name text primary key, applied_at timestamptz default now())`.
- Applies each unapplied file in name order, inside its own transaction, under `pg_advisory_xact_lock`.
- Nothing runs DDL at Function startup.

**`apps/api/src/store.ts`:**
- Pure functions taking a `Queryable` (`{ query(text, values) }`).
- Parameterised SQL with named columns. Every statement has `owner_id = $1`.

**Routes** in `app.ts`:
- Every route authenticates first and returns 401 before any DB work.
- UUID path params are validated (bad ones return 404).
- JSON bodies only. The body is capped at 4 KB (413), and JSON that doesn't parse returns 400.

| Route | Body | Result |
|---|---|---|
| `PUT /projects/:id` | `{name, createdAt}` | 200 `{id, name}`. Upsert: updates `name` and `updated_at`, never `created_at`. |
| `GET /projects/:id/artifacts` | | 200 `{items:[{id, claudeId, url, title, addedAt}]}`, newest first, `limit 100`. Returns `[]` when the project isn't mirrored. |
| `POST /projects/:id/artifacts` | `{projectName, projectCreatedAt, url, title?}` | 201 item. Upserts the project and inserts the artifact in one transaction. 409 `{error:"already linked"}` on a unique violation (23505). 400 `{error:"invalid link"}` otherwise. |
| `DELETE /projects/:id/artifacts/:artifactId` | | 204, or 404 when no row matched for this owner. |

**Link rule** (a shared `parseClaudeArtifactUrl`, exported and unit tested):
- The literal prefix `https://`, host exactly `claude.ai`, no credentials, no port.
- The path is `/artifact/<id>`, with `<id>` matching `^[A-Za-z0-9-]{8,64}$`. Query and hash are ignored.
- The stored url is rebuilt as `https://claude.ai/artifact/<id>`.
- A title, when given, is trimmed to 1–200 characters. An empty title becomes null.

**Errors**
- Database errors return 503 `{error:"database unavailable"}`.
- Log the SQLSTATE code only, never values.

**Tests**
- `app.test.ts`: route tests with fake store deps. Cover 401 first, owner scoping (the store is called with `caller.userId`), validation, 409, 404, 413, and the shape of each response.
- `store.test.ts`: checks each statement includes the owner filter and parameter order.

**Lead's checks, not the builder's:** apply the migration on a temporary Neon branch, run a real round trip, then apply to production and run `neon deploy`.

### B2: Desktop main and IPC (Builder C)

Files:
- `apps/desktop/src/shared/{ipc.ts,channels.ts,ipc.test.ts}`
- `src/preload/index.ts`
- `src/main/{api-client.ts,api-client.test.ts,ipc-handlers.ts,ipc-handlers.test.ts,index.ts}`
- `src/renderer/src/test-utils.ts` (append the fakes only)

Contract:

```ts
export type LinkedArtifact = { id: string; claudeId: string; url: string; title: string | null; addedAt: string };
export type ArtifactsList =
  | { state: "ok"; items: LinkedArtifact[] }
  | { state: "not-configured" } | { state: "signed-out" } | { state: "error"; message: string };
artifacts: {
  list(projectPath: string): Promise<ArtifactsList>;
  add(input: { projectPath: string; url: string; title?: string }): Promise<LinkedArtifact>; // rejects UserFacingError
  remove(input: { projectPath: string; artifactId: string }): Promise<void>;                 // rejects UserFacingError
};
```

**Project identity**
- The renderer passes the project *folder path*, never an id or name.
- Main re-reads `atelier.json` through the existing `openProject` validation, without touching the recent list. Add a read-only `readProject(path)` export in `projects.ts` if needed.
- Main takes `id`, `name` and `createdAt` from that file, so the renderer can't spoof another project's id.
- `projectPath` uses the existing absolute-path schema.

**Input rules**
- `url` is a string of at most 2048 characters. It is checked by the same claude.ai rule, duplicated in `shared/ipc.ts` as a Zod refine.
- `title` is optional and trimmed, at most 200 characters.
- `artifactId` is a UUID.

**Error mapping** (`UserFacingError` messages):

| Condition | Message |
|---|---|
| Invalid link | "Paste a claude.ai artifact link, like https://claude.ai/artifact/…" |
| 409 | "That artifact is already linked to this project" |
| Signed out | "Sign in to your Atelier account to link artifacts" |
| Not configured | "Atelier accounts aren't set up in this build" |
| Network or 5xx | "Couldn't reach Atelier's server" |
| 404 on remove | "That artifact was already removed" |

**Mirroring.** After a successful `projects:create` or `projects:open`, main calls `PUT /projects/:id` as a fire-and-forget best effort, but only when signed in:
- Swallow every error.
- Never delay the IPC result.
- Never log values.

**api-client**
- Add generic `send(method, path, body?)` with the same 401-refresh-once logic, the timeout and `redirect: "error"`.
- Validate every response with Zod.

**Tests**
- Every new handler checks the sender and validates input. Bad input rejects before any fetch.
- The api-client maps each status to the right result or message.
- Mirroring never throws and is skipped when signed out.

### C: Renderer, account and artifacts (Builder D; after B2 lands)

Files:
- `ProjectHome.tsx`
- new `components/ArtifactsCard.tsx`
- new `components/AccountDialog.tsx`
- `App.test.tsx` (new sections)
- `lib/userMessage.ts` if needed

**Artifacts card on Project home**
- Uses the existing card styling and sits with the other home cards.
- Loads `artifacts.list(path)` on mount.
- `not-configured`: muted "Atelier accounts aren't set up in this build".
- `signed-out`: "Sign in to your Atelier account to link Claude artifacts to this project." with a "Sign in" button that opens AccountDialog.
- `ok`, empty: "No artifacts linked yet".
- `ok`, with items: rows showing the title, or else "Claude artifact <claudeId>", with the added date. Each row has an "Open" button (`openExternal(url)`, labelled with the title) and a "Remove" button (`aria-label` "Remove <title>").
- `error`: a `role="alert"` message with "Try again".
- An "Add link" form inside the card:
  - a URL input labelled "Claude artifact link", placeholder "https://claude.ai/artifact/…"
  - an optional "Title" input
  - an "Add" button, disabled when the URL is blank
- Errors inline as `role="alert"`, using `userMessage`.
- A `busyRef` guard on add and remove. Refresh the list after each.

**AccountDialog**
- Native `<dialog>` built like NewProjectDialog: focus on the first field, Escape blocked while busy, focus returns to the opener.
- Two modes, "Sign in" and "Create account", switched by a text button.
- Fields: Name (Create account only), Email, Password (`type=password`, `autoComplete` `current-password` or `new-password`).
- The 8–128 password rule shows as helper text in Create account mode.
- Submit calls `account.signIn` or `account.signUp`. On `signed-in`, close and refresh the card. Errors go inside the dialog.
- The password is never kept after the dialog closes (state reset).
- Home header: when signed in to the account, the card shows "Signed in as <email>" with a "Sign out" text button.

**Mock data:** no fake artifacts or emails in the source.

### Acceptance for B and C

- **Checks:** typecheck, tests 3× green, and build.
- **API on a temp branch:**
  - the migration applies, and applying it again does nothing
  - a fake JWT gets 401
- **Live** (after `neon deploy`, with the lead's own test account):
  - sign up or in
  - link `https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C` (the Atelier concept design) to a test project
  - list it, then remove it
  - confirm in SQL that the rows carry the right `owner_id`

## Risks

- **Shared credentials: resolved.** The desktop bundle contains no `DATABASE_URL`. It holds only the public Auth and API URLs; the Function holds the credentials.
- **Production auth origin.** Neon Auth trusts `http://localhost` as the origin. A packaged release needs an https origin registered with `neon neon-auth domain add`, set as `ATELIER_AUTH_ORIGIN`.
- **Email not verified.** Email verification is off at sign-up (the branch default).
- **No artifact API.** There's no artifact API for the desktop app, so the artifact details the user wants can't come from Claude automatically yet.
- **Dialog stubs.** The native `<dialog>` behaviour in tests is a stub; the real behaviour is checked in the CDP run.

## Review protocol

Same as plan 001:
- The builder reports its files changed and its test output.
- The reviewer (Opus) reads the diff against this plan. It grills the builder on Escape-while-busy, focus return, inert background errors, no fake affordances, placeholder leakage, and loss of test coverage.
- The lead re-runs typecheck, tests and build, then does the live check.

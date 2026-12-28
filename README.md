# Atelier

AI design studio where the project, not a single chat, is the unit of work. Designs export as verified real code.

Design doc and brief live in Notion ("Atelier — Design Doc", "Atelier — Project Brief").

## Stack (decided 2026-12-17)

Electron with a TypeScript main process. React + Vite + Tailwind v4 renderer, Claude Agent SDK in the main process, Playwright for the verify loop. See the Notion design doc, section 10. The canvas uses `@xyflow/react` (React Flow) for panning and zooming, with Atelier's own renderer inside it (plan 003, decision D1).

## What works today

- **Projects.** Sign in, create a project or open an existing folder that holds an `atelier.json`, edit the project brain, link Claude artifacts.
- **Canvas.** Open a board from the project home. Pan and zoom its screens, click a part to inspect it, and switch the design between light and dark. It is read-only, and it follows `atelier.json` as soon as the file changes.
- **Board tools.** A local MCP server lets your own Claude Code list, read, create and change boards in one project. The open canvas follows along. See [docs/connect-claude-code.md](docs/connect-claude-code.md).

Not built yet: the in-app agent chat, editing on the canvas, undo and code export.

## Try it

From the repo root:

```powershell
pnpm install
pnpm dev
```

To see a canvas with something on it, copy `fixtures/canvas-sample` first and open the copy. [fixtures/README.md](fixtures/README.md) has the steps. To let Claude Code work on a project, follow [docs/connect-claude-code.md](docs/connect-claude-code.md).

`pnpm typecheck`, `pnpm test` and `pnpm build` run in every package that has them. `pnpm build` also builds the MCP server.

## Layout

- `apps/desktop/` Electron app (main, preload, renderer)
- `packages/schema/` Zod schemas for Project, Board, Node, Tokens, plus tree helpers, the style allow-list and the board operations
- `packages/project-store/` reads, validates and saves `atelier.json`, with a lock so two programs never write at once
- `packages/mcp-server/` the stdio MCP server for Claude Code, built into one file (`dist/atelier-mcp.mjs`)
- `apps/api/` Atelier's Neon Function (`api`): the only code that holds `DATABASE_URL`
- `fixtures/` sample project data for development only. Nothing ships it
- `docs/` notes that belong with the code: plans, research and the Claude Code connect guide

## Backend (Neon)

`neon.ts` declares Postgres, Neon Auth and the `api` Function on project `little-fog-40118307` (aws-us-east-2). `neon deploy` applies it and writes `.env.local` (gitignored).

- The desktop app holds **no database credentials**. Its main process signs the person in to an Atelier account (Neon Auth), keeps the session cookie encrypted with Electron `safeStorage`, and calls the Function with a 15 minute JWT. The renderer never sees cookies or tokens.
- The Function verifies the JWT (EdDSA, issuer and audience = the Auth origin) and returns 401 before any database work. Scope every query to the JWT `sub`.
- `electron.vite.config.ts` bakes in only the public Auth URL and Function URL. Override with `ATELIER_AUTH_URL`, `ATELIER_API_URL` and `ATELIER_AUTH_ORIGIN` at build time.
- Before shipping: custom SMTP for Neon Auth emails, and an https `ATELIER_AUTH_ORIGIN` registered with `neon neon-auth domain add` (the default `http://localhost` relies on Neon's pre-approved localhost).

## Next

The in-app agent is not built yet. The planned first step is a spike: the Electron main process starts an Agent SDK session with one in-process tool, `measure_dom`, backed by Playwright.

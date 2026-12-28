# Atelier

AI design studio where the project, not a single chat, is the unit of work. Designs export as verified real code.

Design doc and brief live in Notion ("Atelier — Design Doc", "Atelier — Project Brief").

## Stack (decided 2026-12-17)

Electron with a TypeScript main process. React + Vite + Tailwind v4 renderer, Claude Agent SDK in the main process, Playwright for the verify loop. See the Notion design doc, section 10.

## Layout

- `apps/desktop/` Electron app (main, preload, renderer)
- `packages/schema/` Zod schemas for Project, Board, Node, Tokens
- `spikes/` throwaway experiments; first one is `measure_dom` via the Agent SDK
- `apps/api/` Atelier's Neon Function (`api`): the only code that holds `DATABASE_URL`
- `docs/` notes that belong with the code

## Backend (Neon)

`neon.ts` declares Postgres, Neon Auth and the `api` Function on project `little-fog-40118307` (aws-us-east-2). `neon deploy` applies it and writes `.env.local` (gitignored).

- The desktop app holds **no database credentials**. Its main process signs the person in to an Atelier account (Neon Auth), keeps the session cookie encrypted with Electron `safeStorage`, and calls the Function with a 15 minute JWT. The renderer never sees cookies or tokens.
- The Function verifies the JWT (EdDSA, issuer and audience = the Auth origin) and returns 401 before any database work. Scope every query to the JWT `sub`.
- `electron.vite.config.ts` bakes in only the public Auth URL and Function URL. Override with `ATELIER_AUTH_URL`, `ATELIER_API_URL` and `ATELIER_AUTH_ORIGIN` at build time.
- Before shipping: custom SMTP for Neon Auth emails, and an https `ATELIER_AUTH_ORIGIN` registered with `neon neon-auth domain add` (the default `http://localhost` relies on Neon's pre-approved localhost).


## First step

Spike: Electron main process starts an Agent SDK session with one in-process tool, `measure_dom`, backed by Playwright.

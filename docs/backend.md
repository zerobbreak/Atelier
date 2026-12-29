# Backend (Neon)

`neon.ts` declares Postgres, Neon Auth and the `api` Function on project `little-fog-40118307` (aws-us-east-2). `neon deploy` applies it and writes `.env.local` (gitignored).

- The desktop app holds **no database credentials**. Its main process signs the person in to an Atelier account (Neon Auth), keeps the session cookie encrypted with Electron `safeStorage`, and calls the Function with a 15 minute JWT. The renderer never sees cookies or tokens.
- The Function (`apps/api`) is the only code that holds `DATABASE_URL`. It verifies the JWT (EdDSA, issuer and audience = the Auth origin) and returns 401 before any database work. Scope every query to the JWT `sub`.
- `apps/desktop/electron.vite.config.ts` bakes in only the public Auth URL and Function URL. Override with `ATELIER_AUTH_URL`, `ATELIER_API_URL` and `ATELIER_AUTH_ORIGIN` at build time.
- Before shipping: custom SMTP for Neon Auth emails, and an https `ATELIER_AUTH_ORIGIN` registered with `neon neon-auth domain add` (the default `http://localhost` relies on Neon's pre-approved localhost).

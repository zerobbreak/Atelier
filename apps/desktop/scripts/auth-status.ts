// Manual smoke test: prints the mapped AuthStatus (never the raw CLI JSON), email masked.
// Run: pnpm --filter desktop exec tsx scripts/auth-status.ts
import { getAuthStatus } from "../src/main/auth.ts";

function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

getAuthStatus()
  .then((status) => {
    const safe = status.state === "signed-in" ? { ...status, email: maskEmail(status.email) } : status;
    console.log(JSON.stringify(safe, null, 2));
  })
  .catch(() => {
    console.log(JSON.stringify({ state: "error", message: "smoke script failed" }));
    process.exitCode = 1;
  });

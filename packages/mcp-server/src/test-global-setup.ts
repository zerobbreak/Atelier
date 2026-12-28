import { execFileSync } from "node:child_process";
import { join } from "node:path";

/** Always rebuilds: a stale bundle would let the process tests pass against old code. Fails the whole run if the build fails. */
export default function setup(): void {
  const script = join(import.meta.dirname, "..", "build.mjs");
  try {
    execFileSync(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
  } catch {
    throw new Error("Building dist/atelier-mcp.mjs failed, so the tests that use the built file can't run. Run `pnpm --filter @atelier/mcp-server build` to see why.");
  }
}

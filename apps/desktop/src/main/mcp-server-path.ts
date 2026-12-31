import { statSync } from "node:fs";
import { join, resolve } from "node:path";

// Where the built MCP helper is, so Atelier can hand it to the Claude Code it runs. The helper is a single file that
// `pnpm --filter @atelier/mcp-server build` makes; git ignores it. There is no packaged app yet, so the one place it
// lives is in this repo, next to the desktop app.

export const MCP_SERVER_FILE = "atelier-mcp.mjs";

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * @param appPath the desktop app's folder (apps/desktop), what Electron calls the app path
 * @param envPath ATELIER_MCP_PATH, for someone who keeps the helper somewhere else
 */
export function locateMcpServer(input: { appPath: string; envPath?: string | undefined; exists?: (path: string) => boolean }): string | null {
  const exists = input.exists ?? isFile;
  const candidates = [
    ...(input.envPath !== undefined && input.envPath !== "" ? [input.envPath] : []),
    join(input.appPath, "..", "..", "packages", "mcp-server", "dist", MCP_SERVER_FILE),
  ];
  for (const candidate of candidates) {
    const full = resolve(candidate);
    // A forward-slash, absolute path with no `..` left: it goes into a config file that another program reads.
    if (exists(full)) return full.replaceAll("\\", "/");
  }
  return null;
}

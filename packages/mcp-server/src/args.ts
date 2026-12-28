import { promises as fs } from "node:fs";
import { join } from "node:path";
import { PROJECT_FILE, UserFacingError, assertSafeAbsolutePath } from "@atelier/project-store";

const USAGE = "node atelier-mcp.mjs --project <full path to the project folder>";

export type StartResult = { ok: true; folder: string } | { ok: false; message: string };

const refuse = (message: string): StartResult => ({ ok: false, message });

/** Exactly one `--project <folder>` (or `--project=<folder>`), and nothing else. Never echoes what was typed. */
export function parseArgs(argv: string[]): { ok: true; folder: string } | { ok: false; message: string } {
  let folder: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    let value: string | undefined;
    if (arg === "--project") {
      value = argv[++i];
      if (value === undefined || value === "") return refuse("--project needs the full path to the project folder.");
    } else if (arg.startsWith("--project=")) {
      value = arg.slice("--project=".length);
      if (value === "") return refuse("--project needs the full path to the project folder.");
    } else {
      return refuse(`Unknown argument. Start it with: ${USAGE}.`);
    }
    if (folder !== undefined) return refuse("Give --project once: this server works on exactly one project.");
    folder = value;
  }
  if (folder === undefined) return refuse(`Missing --project. Start it with: ${USAGE}.`);
  return { ok: true, folder };
}

/**
 * Checks the arguments and that the folder holds an atelier.json. It does not read the file: one that is
 * only invalid right now still starts, and the tools report the problem.
 */
export async function resolveStart(argv: string[]): Promise<StartResult> {
  const parsed = parseArgs(argv);
  if (!parsed.ok) return parsed;

  let folder: string;
  try {
    folder = assertSafeAbsolutePath(parsed.folder, "The project folder");
  } catch (e) {
    if (e instanceof UserFacingError) return refuse(`${e.message}.`);
    throw e;
  }

  try {
    if (!(await fs.stat(folder)).isDirectory()) return refuse("The project folder isn't a folder.");
  } catch {
    return refuse("The project folder doesn't exist.");
  }
  try {
    if (!(await fs.stat(join(folder, PROJECT_FILE))).isFile()) return refuse(`${PROJECT_FILE} isn't a regular file.`);
  } catch {
    return refuse(`That folder isn't an Atelier project: it has no ${PROJECT_FILE}.`);
  }
  return { ok: true, folder };
}

// Run by multi-process.test.ts as a separate Node process: `node test-worker.ts <folder> <label> <count>`.
// Prints "ready", waits for a line on stdin so every worker starts together, then appends <count> skills
// named "<label>-<i>" to the project, one update each.
import { updateProjectFile } from "./index.ts";

const [folder, label, countArg] = process.argv.slice(2);
if (!folder || !label || !countArg) throw new Error("usage: test-worker <folder> <label> <count>");

process.stdout.write("ready\n");
await new Promise<void>((go) => process.stdin.once("data", () => go()));

for (let i = 0; i < Number(countArg); i++) {
  await updateProjectFile(
    folder,
    (project) => ({ ...project, skills: [...project.skills, { name: `${label}-${i}`, agents: [] }] }),
    { lockTimeoutMs: 120_000 }, // this computer is slow: waiting is fine, losing an update is not
  );
}
process.exit(0);

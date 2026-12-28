// Run by agent-store.test.ts as a separate Node process: `node agent-test-worker.ts <folder> <label> <count>`.
// Prints "ready", waits for a line on stdin so every worker starts together, then adds <count> requests
// with ids "<label>-<i>" to the agent file, one update each.
import { updateAgentFile } from "./index.ts";

const [folder, label, countArg] = process.argv.slice(2);
if (!folder || !label || !countArg) throw new Error("usage: agent-test-worker <folder> <label> <count>");

process.stdout.write("ready\n");
await new Promise<void>((go) => process.stdin.once("data", () => go()));

for (let i = 0; i < Number(countArg); i++) {
  await updateAgentFile(
    folder,
    (data) => ({
      ...data,
      requests: [
        ...data.requests,
        {
          id: `${label}-${i}`,
          createdAt: "2026-12-01T10:00:00.000Z",
          updatedAt: "2026-12-01T10:00:00.000Z",
          boardId: "b",
          selection: null,
          text: "hello",
          status: "done",
        },
      ],
    }),
    { lockTimeoutMs: 120_000 }, // this computer is slow: waiting is fine, losing an update is not
  );
}
process.exit(0);

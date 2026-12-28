import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { resolveStart } from "./args.ts";
import { describeFault, log } from "./results.ts";
import { createAtelierServer } from "./server.ts";

// stdout carries the protocol and nothing else; everything we say goes to stderr.

async function main(): Promise<void> {
  const start = await resolveStart(process.argv.slice(2));
  if (!start.ok) {
    // exitCode, not process.exit(): piped stderr can be lost if the process ends before it is flushed.
    process.stderr.write(`${start.message}\n`);
    process.exitCode = 1;
    return;
  }

  const handle = serveStdio(() => createAtelierServer(start.folder), {
    onerror: (e) => log(`protocol problem: ${describeFault(e)}`),
  });

  // When stdin closes the SDK closes the connection and, with nothing else pending, the process ends by
  // itself. We never call process.exit(): a save that is under way finishes first, so no lock or temp file is left.
  const stop = () => void handle.close();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  // The client may be gone when we answer; that is not worth a crash.
  process.stdout.on("error", () => undefined);

  const crash = (e: unknown) => {
    log(`stopping after an unexpected error: ${describeFault(e)}`);
    process.exitCode = 1;
    stop();
  };
  process.once("uncaughtException", crash);
  process.once("unhandledRejection", crash);

  log("serving one project on stdio");
}

main().catch((e: unknown) => {
  process.stderr.write("The Atelier MCP server couldn't start.\n");
  log(describeFault(e));
  process.exitCode = 1;
});

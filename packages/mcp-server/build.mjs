// Bundles the server and everything it imports into one file that plain Node runs from any folder.
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const outfile = join(root, "dist", "atelier-mcp.mjs");
mkdirSync(dirname(outfile), { recursive: true });

await build({
  entryPoints: [join(root, "src", "main.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  legalComments: "none",
  logLevel: "warning",
  // Some bundled CommonJS code calls require(); an ES module has none, so give it one.
  banner: { js: 'import { createRequire as __atelierCreateRequire } from "node:module"; const require = __atelierCreateRequire(import.meta.url);' },
});
console.log(`built ${outfile}`);

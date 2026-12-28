import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Builds dist/atelier-mcp.mjs before any test runs, so `pnpm test` works on a fresh checkout.
    globalSetup: ["./src/test-global-setup.ts"],
    // The default 5 s fails healthy tests on a slow or busy machine (these start real processes).
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "main",
          testTimeout: 30_000, // the default 5 s fails healthy tests on a slow or busy machine
          environment: "node",
          include: ["src/main/**/*.test.ts", "src/shared/**/*.test.ts"],
        },
      },
      {
        plugins: [react()],
        test: {
          name: "renderer",
          testTimeout: 30_000, // the default 5 s fails healthy tests on a slow or busy machine
          environment: "jsdom",
          include: ["src/renderer/**/*.test.{ts,tsx}"],
          setupFiles: ["./src/renderer/src/test-setup.ts"],
        },
      },
    ],
  },
});

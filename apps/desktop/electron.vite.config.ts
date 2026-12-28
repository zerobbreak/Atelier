import { resolve } from "node:path";
import { defineConfig, loadEnv } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Public endpoints for the main process, from the env file `neon deploy` writes at the repo root.
 * Only these values are read. DATABASE_URL and every other variable stay out of the bundle: the
 * desktop app talks to Neon only through the `api` Function, authenticated with a Neon Auth JWT.
 */
function publicConfig(mode: string) {
  const env = { ...loadEnv(mode, resolve(__dirname, "../.."), ""), ...process.env };
  const https = (v: string | undefined): string | null => (v && /^https:\/\/[^\s/]+/.test(v) ? v : null);
  const branchId = env["NEON_BRANCH_ID"];
  const hostSuffix = env["NEON_FUNCTION_HOST_SUFFIX"];
  const apiFromBranch = branchId && hostSuffix ? `https://${branchId}-api${hostSuffix}` : undefined;
  return {
    authBaseUrl: https(env["ATELIER_AUTH_URL"] ?? env["NEON_AUTH_BASE_URL"]),
    apiBaseUrl: https(env["ATELIER_API_URL"] ?? apiFromBranch),
    // Neon Auth needs a trusted Origin on sign-in/up/out. Localhost is pre-approved; production should
    // set ATELIER_AUTH_ORIGIN to an https origin registered with `neon neon-auth domain add`.
    authOrigin: env["ATELIER_AUTH_ORIGIN"] ?? "http://localhost",
  };
}

export default defineConfig(({ mode }) => ({
  main: {
    // The @atelier packages ship TypeScript source, so they must be bundled, not externalized.
    build: { externalizeDeps: { exclude: ["@atelier/schema", "@atelier/project-store"] } },
    define: { __ATELIER_PUBLIC_CONFIG__: JSON.stringify(publicConfig(mode)) },
  },
  preload: {
    // A sandboxed preload can only require("electron"); bundle everything else.
    build: { externalizeDeps: false },
  },
  renderer: {
    plugins: [react(), tailwindcss()],
  },
}));

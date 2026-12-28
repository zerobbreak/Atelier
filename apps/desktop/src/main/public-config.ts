/**
 * Public, non-secret endpoints baked in at build time by electron.vite.config.ts (an explicit allowlist:
 * nothing else from the env file can reach the bundle). A packaged app needs these to work at all.
 */
declare const __ATELIER_PUBLIC_CONFIG__: { authBaseUrl: string | null; apiBaseUrl: string | null; authOrigin: string };

export const publicConfig: { authBaseUrl: string | null; apiBaseUrl: string | null; authOrigin: string } =
  typeof __ATELIER_PUBLIC_CONFIG__ === "undefined"
    ? { authBaseUrl: null, apiBaseUrl: null, authOrigin: "http://localhost" }
    : __ATELIER_PUBLIC_CONFIG__;

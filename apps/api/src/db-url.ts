/**
 * Neon's URLs carry sslmode=require, which pg 8 already treats as verify-full but warns will weaken
 * to libpq semantics in pg 9. Pin verify-full so certificate checking stays on after an upgrade.
 */
export function withVerifiedTls(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    const mode = url.searchParams.get("sslmode");
    if (mode === "require" || mode === "prefer" || mode === "verify-ca") url.searchParams.set("sslmode", "verify-full");
    return url.toString();
  } catch {
    return connectionString;
  }
}

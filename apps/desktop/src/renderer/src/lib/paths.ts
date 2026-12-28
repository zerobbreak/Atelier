export const NETWORK_FOLDER_MESSAGE =
  "Network folders aren't supported yet. Choose a folder on this computer.";

/** UNC (\\host\share) and //host paths. Main refuses them too; this gives a clear message first. */
export function isNetworkPath(path: string): boolean {
  return path.startsWith("\\\\") || path.startsWith("//");
}

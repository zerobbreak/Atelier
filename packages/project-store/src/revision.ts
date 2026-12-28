import { createHash } from "node:crypto";

/** The first 16 hex characters of SHA-256 over a file's exact bytes (BOM and all). */
export const revisionOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

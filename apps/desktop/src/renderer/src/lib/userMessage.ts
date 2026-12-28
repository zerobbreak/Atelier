const GENERIC = "Something went wrong. Try again.";

// Electron wraps a rejected handler as:
//   Error invoking remote method '<channel>': UserFacingError: <msg>
const USER_FACING = /^Error invoking remote method '[^']*': UserFacingError: ([\s\S]+)$/;

/** Text that is safe to show. Only messages main marked as UserFacingError pass through. */
export function userMessage(err: unknown): string {
  if (err instanceof Error) {
    const match = USER_FACING.exec(err.message);
    const text = match?.[1]?.trim();
    if (text) return text;
  }
  return GENERIC;
}

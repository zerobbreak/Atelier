/**
 * An error whose message is safe and meant to be shown to the person as-is.
 * Because `name` is set, Electron's ipcMain.handle rejection reaches the renderer as
 *   Error invoking remote method '<channel>': UserFacingError: <message>
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

/** The file changed after the caller read it. `currentRevision` is what is on disk now. */
export class StaleRevisionError extends UserFacingError {
  // Declared and assigned by hand: Node runs this source directly and can't strip parameter properties.
  readonly currentRevision: string;

  constructor(currentRevision: string) {
    super("The project changed since you read it. Read it again, then retry.");
    this.currentRevision = currentRevision;
  }
}

/**
 * The order in which main learns about the state of a project, so the renderer can drop an older report that
 * arrives after a newer one. One counter for the whole app (no Electron imports).
 *
 * The rule that makes a higher number mean "not older":
 *  - a READ takes its number with `next()` BEFORE it starts reading the file;
 *  - a WRITE takes its number with `write()` right AFTER the save has finished.
 * A read numbered below a write may have seen the file from before it, so the renderer ignores it. A read numbered
 * above a write began after the save was done, so it saw that save or something later. (A few milliseconds pass
 * between the save finishing and `write()` being called; an outside change would have to land and be read inside that
 * gap to be misordered, and the next read still brings the file back to what is on disk.)
 */
export interface ChangeSequence {
  next(): number;
  /** Numbers a finished save. */
  write(): number;
  /** The number the latest save was given (0 before any). */
  lastWrite(): number;
}

export function createChangeSequence(): ChangeSequence {
  let counter = 0;
  let lastWrite = 0;
  return {
    next: () => ++counter,
    write: () => {
      lastWrite = ++counter;
      return lastWrite;
    },
    lastWrite: () => lastWrite,
  };
}

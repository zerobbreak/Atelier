/**
 * The ordering rule for what main reports about an open project. Main numbers everything it tells the window
 * (watcher events, the first read, every edit, undo and redo result) with `seq`. Anything numbered lower than
 * what was already applied is older and must not put an old project back on screen. A report with no `seq` is
 * always applied. The gate is per project folder and starts again when another project is opened.
 */
export class SeqGate {
  private path: string | null = null;
  private last = Number.NEGATIVE_INFINITY;

  /** Start over for this project (or for none). */
  reset(path: string | null): void {
    this.path = path;
    this.last = Number.NEGATIVE_INFINITY;
  }

  /** True when a report for `path` numbered `seq` may be applied; it is then remembered as the newest. */
  accept(path: string, seq: number | undefined): boolean {
    if (this.path === null || path !== this.path) return false;
    if (seq === undefined) return true;
    if (!Number.isFinite(seq)) return false;
    if (seq < this.last) return false;
    this.last = seq;
    return true;
  }
}

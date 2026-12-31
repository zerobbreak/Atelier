import { useEffect, useMemo, useRef, useState } from "react";
import { buildComponentIndex } from "@atelier/schema";
import type { Node, Project, Tokens } from "@atelier/schema";
import type { HandoffDrawJob } from "../../../shared/handoff-ipc.ts";
import { renderArtboard } from "../canvas/render/index.ts";
import type { RenderContext } from "../canvas/render/index.ts";

// The page of the hidden window that draws a picture of one artboard (the app's own page with #draw). It shows nothing else:
// the artboard at its own size in the light theme, drawn by the same renderer as the canvas, with live component instances.
// It asks main for the artboard (once), draws it, waits for the fonts, measures it and tells main how big it is. Main then
// captures the page. The page itself never captures or saves anything.

/** The longest the page waits for fonts. They come from the network, and the person may be offline. */
export const FONT_WAIT_MS = 3000;

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Resolves when the page's fonts are ready or `ms` has passed, whichever is first. */
export async function fontsReady(ms: number = FONT_WAIT_MS, fonts: { ready?: Promise<unknown> } | undefined = typeof document === "undefined" ? undefined : document.fonts): Promise<void> {
  if (fonts?.ready === undefined) return;
  await Promise.race([fonts.ready.then(() => undefined, () => undefined), sleep(ms)]);
}

export function DrawView() {
  const [job, setJob] = useState<HandoffDrawJob | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    const draw = window.atelierDraw;
    if (draw === undefined) return;
    document.documentElement.style.overflow = "hidden";
    document.body.style.margin = "0";
    void draw.job().then(setJob, () => void draw.done({ failed: true }).catch(() => undefined));
  }, []);

  const ctx = useMemo<RenderContext | null>(() => {
    if (job === null) return null;
    const boards = Array.isArray(job.componentBoards) ? job.componentBoards : [];
    return { tokens: job.tokens as Tokens, theme: "light", components: buildComponentIndex({ boards } as unknown as Project) };
  }, [job]);
  const element = useMemo(() => (job === null || ctx === null ? null : renderArtboard(job.artboard as Node, ctx)), [job, ctx]);

  useEffect(() => {
    if (element === null) return;
    const draw = window.atelierDraw;
    let gone = false;
    void (async () => {
      try {
        const el = box.current;
        if (el === null) throw new Error("not drawn");
        el.getBoundingClientRect(); // layout now, so the fonts the text needs start loading
        await sleep(0);
        await fontsReady();
        await sleep(30); // let the text settle once the fonts are in
        const rect = el.getBoundingClientRect();
        const width = Math.max(el.scrollWidth, rect.width);
        const height = Math.max(el.scrollHeight, rect.height);
        if (!gone) await draw?.done(width >= 1 && height >= 1 ? { width, height } : { failed: true });
      } catch {
        if (!gone) await draw?.done({ failed: true }).catch(() => undefined);
      }
    })();
    return () => {
      gone = true;
    };
  }, [element]);

  // Fit-content, top left corner at 0,0, so the page and the artboard have the same corner.
  return (
    <div ref={box} data-testid="draw-box" style={{ display: "inline-block", verticalAlign: "top", margin: 0 }}>
      {element}
    </div>
  );
}

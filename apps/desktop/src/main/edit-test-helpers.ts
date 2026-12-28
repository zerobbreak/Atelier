import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEmptyProject, type Node, type Project } from "@atelier/schema";

// Shared by the edit tests. Never imported by app code. Everything here is made up for the tests.

const frame = (id: string, name: string, children: Node[] = [], w: number | "fill" = 390): Node => ({
  id,
  type: "frame",
  name,
  size: { w, h: "hug" },
  style: {},
  children,
});
const text = (id: string, name: string, value: string): Node => ({
  id,
  type: "text",
  name,
  text: value,
  size: { w: "hug", h: "hug" },
  style: {},
  children: [],
});
const root = (children: Node[]): Node => ({ id: "root", type: "frame", name: "Root", size: { w: 1280, h: 800 }, style: {}, children });

/**
 * A project with a screens board (two artboards), a flow board (one flow with two steps) and a research board.
 * Ids contain no spaces here; the schema's own tests cover odd ids.
 */
export function seedProject(): Project {
  const base = createEmptyProject({ id: "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b", name: "Edit Test", now: "2026-12-01T10:00:00.000Z" });
  return {
    ...base,
    boards: [
      {
        id: "screens",
        kind: "screens",
        name: "Screens",
        chatIds: [],
        root: root([
          frame("home", "Home", [text("title", "Title", "Hello"), text("sub", "Subtitle", "World")]),
          frame("detail", "Detail", [text("price", "Price", "10")]),
        ]),
      },
      {
        id: "flows",
        kind: "flow",
        name: "Flows",
        chatIds: [],
        root: root([frame("main", "Main flow", [frame("s1", "Start"), frame("s2", "Middle"), frame("s3", "End")], 900)]),
      },
      { id: "notes", kind: "research", name: "Notes", chatIds: [], root: root([frame("page", "Page")]) },
    ],
  };
}

/** A real temp folder holding `project` as atelier.json. */
export async function makeFolder(project: Project = seedProject()): Promise<{ root: string; folder: string; file: string }> {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "atelier-edit-")));
  const folder = join(dir, "project");
  await fs.mkdir(folder);
  const file = join(folder, "atelier.json");
  await fs.writeFile(file, JSON.stringify(project, null, 2) + "\n");
  return { root: dir, folder, file };
}

/** Same project, ignoring the save time (every save moves it). */
export const withoutTime = (project: Project): Project => ({ ...project, updatedAt: "" });

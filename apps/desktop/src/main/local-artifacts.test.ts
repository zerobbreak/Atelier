import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseProjectJson } from "@atelier/schema";
import { createLocalArtifacts, LOCAL_ARTIFACT_MESSAGES } from "./local-artifacts.ts";
import { createProject, readProject, saveBrain, updateProject, UserFacingError } from "./projects.ts";

let root: string;
let folder: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "atelier-local-")));
  folder = (await createProject({ name: "Harbor", parentDir: root }, join(root, "user-data"))).path;
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const onDisk = async () => {
  const r = parseProjectJson(await fs.readFile(join(folder, "atelier.json"), "utf8"));
  if (!r.ok) throw new Error(r.error);
  return r.project;
};

let n = 0;
const ids = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

function store(clock = { t: Date.parse("2026-12-18T10:00:00.000Z") }) {
  return createLocalArtifacts({
    readProject,
    updateProject,
    newId: ids,
    now: () => new Date((clock.t += 1000)),
  });
}

describe("local artifacts", () => {
  it("a new project lists no artifacts", async () => {
    await expect(store().list(folder)).resolves.toEqual({ state: "ok", items: [] });
  });

  it("add writes the canonical link and title into atelier.json, newest first in the list", async () => {
    const s = store();
    const a = await s.add(folder, { url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C", title: " Concept " });
    const b = await s.add(folder, { url: "https://claude.ai/artifact/Zz9Yy8Xx7Ww6?x=1" });
    expect(a).toMatchObject({ claudeId: "BxcXRdgsPuZtBD1L5L9Q5C", title: "Concept" });
    expect(b).toMatchObject({ url: "https://claude.ai/artifact/Zz9Yy8Xx7Ww6", title: null });

    const project = await onDisk();
    expect(project.artifacts).toEqual([a, b]);
    expect(Date.parse(project.updatedAt)).toBeGreaterThanOrEqual(Date.parse(project.createdAt));
    await expect(s.list(folder)).resolves.toEqual({ state: "ok", items: [b, a] });
  });

  it("refuses a duplicate and an invalid link without changing the file", async () => {
    const s = store();
    await s.add(folder, { url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C" });
    const before = await fs.readFile(join(folder, "atelier.json"), "utf8");
    await expect(s.add(folder, { url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C#again" })).rejects.toThrow(
      LOCAL_ARTIFACT_MESSAGES.alreadyLinked,
    );
    await expect(s.add(folder, { url: "https://evil.example/artifact/BxcXRdgsPuZtBD1L5L9Q5C" })).rejects.toThrow(
      LOCAL_ARTIFACT_MESSAGES.invalidLink,
    );
    expect(await fs.readFile(join(folder, "atelier.json"), "utf8")).toBe(before);
  });

  it("remove deletes by id; removing again says it was already removed", async () => {
    const s = store();
    const a = await s.add(folder, { url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C" });
    await s.remove(folder, a.id);
    expect((await onDisk()).artifacts).toEqual([]);
    await expect(s.remove(folder, a.id)).rejects.toThrow(LOCAL_ARTIFACT_MESSAGES.alreadyRemoved);
  });

  it("parallel adds to one project all land (saves are queued per folder)", async () => {
    const s = store();
    const links = ["Aaaaaaaa1", "Bbbbbbbb2", "Cccccccc3", "Dddddddd4", "Eeeeeeee5"];
    await Promise.all(links.map((id) => s.add(folder, { url: `https://claude.ai/artifact/${id}` })));
    expect((await onDisk()).artifacts?.map((a) => a.claudeId).sort()).toEqual(links);
  });

  it("list reports a missing project as a readable error", async () => {
    await expect(store().list(join(root, "nope"))).resolves.toEqual({
      state: "error",
      message: "That folder doesn't exist",
    });
  });
});

describe("saveBrain", () => {
  const brain = {
    brand: "Calm and clear",
    audience: "Freelance designers",
    rules: ["No emoji"],
    tokens: {
      color: { ink: { light: "#1d1c19", dark: "#ffffff" } },
      space: { "4": 16 },
      radius: { md: 8 },
      type: { body: { family: "Inter", size: 14, weight: 400, lineHeight: 20 } },
    },
  };

  it("writes the brain, keeps the component map and other fields, and returns the saved project", async () => {
    await updateProject(folder, (p) => ({
      ...p,
      brain: {
        ...p.brain,
        componentMap: [{ designComponent: "Button", codePath: "src/Button.tsx", exportName: "Button", propMap: {} }],
      },
    }));
    const saved = await saveBrain(folder, brain);
    const project = await onDisk();
    expect(saved).toEqual(project);
    expect(project.brain).toEqual({ ...brain, componentMap: [expect.objectContaining({ designComponent: "Button" })] });
    expect(project.name).toBe("Harbor");
  });

  it("refuses an invalid result without touching the file", async () => {
    const before = await fs.readFile(join(folder, "atelier.json"), "utf8");
    const err = await saveBrain(folder, { ...brain, rules: [5 as unknown as string] }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    expect(await fs.readFile(join(folder, "atelier.json"), "utf8")).toBe(before);
  });

  it("updateProject never changes the project id", async () => {
    const { id } = await onDisk();
    await updateProject(folder, (p) => ({ ...p, id: "11111111-1111-4111-8111-111111111111" }));
    expect((await onDisk()).id).toBe(id);
  });
});

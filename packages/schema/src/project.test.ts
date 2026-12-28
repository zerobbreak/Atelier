import { describe, expect, it } from "vitest";
import {
  BoardPosition,
  Project,
  TokenRef,
  createEmptyProject,
  parseProjectJson,
  projectFolderName,
  slugifyProjectName,
  type Node,
} from "./index.ts";

const ID = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const NOW = "2026-12-18T10:00:00.000Z";

function fullProject(): Project {
  const leaf: Node = {
    id: "n3",
    type: "text",
    name: "Title",
    size: { w: "hug", h: 24 },
    style: { color: "color.ink", fontSize: 16 },
    text: "Hello",
    a11y: { role: "heading", label: "Title" },
    children: [],
  };
  const button: Node = {
    id: "n2",
    type: "component",
    name: "Button",
    size: { w: "fill", h: "hug" },
    style: { background: "color.accent", radius: "radius.md" },
    component: { ref: "Button", variant: "primary", props: { label: "Go", n: 1 } },
    states: { hover: { name: "Button hover", style: { background: "color.accentHover" } } },
    responsive: { sm: { size: { w: "fill", h: 44 } } },
    children: [],
  };
  const p = createEmptyProject({ id: ID, name: "Northwind", now: NOW });
  p.brain.rules = ["No emoji"];
  p.brain.tokens.color["ink"] = { light: "#1D1C19", dark: "#FFFFFF" };
  p.brain.tokens.type["body"] = { family: "Inter", size: 14, weight: 400, lineHeight: 20 };
  p.brain.componentMap = [
    { designComponent: "Button", codePath: "src/Button.tsx", exportName: "Button", propMap: { label: "children" } },
  ];
  p.boards = [
    {
      id: "b1",
      kind: "screens",
      name: "Checkout",
      chatIds: ["c1"],
      root: {
        id: "n1",
        type: "frame",
        name: "Root",
        layout: { mode: "column", gap: "space.4", padding: "space.6", align: "start", wrap: false },
        size: { w: "fill", h: "fill" },
        style: {},
        children: [leaf, button],
      },
    },
  ];
  p.links = [{ from: "b1", to: "b2", kind: "uses", targetNode: "n2" }];
  p.skills = [{ name: "a11y", agents: ["accessibility"] }];
  p.repo = { url: "https://example.com/r.git", branch: "main" };
  return p;
}

describe("Project schema", () => {
  it("round-trips a full project with a nested node tree", () => {
    const p = fullProject();
    const parsed = Project.parse(JSON.parse(JSON.stringify(p)));
    expect(parsed).toEqual(p);
    expect(parsed.boards[0]?.root.children[1]?.states?.hover?.name).toBe("Button hover");
  });

  it("accepts createEmptyProject output", () => {
    const p = createEmptyProject({ id: ID, name: "  Spaced  ", now: NOW });
    expect(Project.parse(p)).toEqual(p);
    expect(p.name).toBe("Spaced");
    expect(p.boards).toEqual([]);
  });

  it("rejects empty and whitespace names", () => {
    expect(Project.safeParse({ ...fullProject(), name: "" }).success).toBe(false);
    expect(Project.safeParse({ ...fullProject(), name: "   " }).success).toBe(false);
  });

  it("enforces the 80 char name limit", () => {
    expect(Project.safeParse({ ...fullProject(), name: "a".repeat(80) }).success).toBe(true);
    expect(Project.safeParse({ ...fullProject(), name: "a".repeat(81) }).success).toBe(false);
  });

  it("rejects schemaVersion 2", () => {
    expect(Project.safeParse({ ...fullProject(), schemaVersion: 2 }).success).toBe(false);
  });

  it("rejects a bad uuid", () => {
    expect(Project.safeParse({ ...fullProject(), id: "not-a-uuid" }).success).toBe(false);
  });

  it("rejects unknown keys at the top level and in nested nodes", () => {
    expect(Project.safeParse({ ...fullProject(), extra: 1 }).success).toBe(false);
    const p = fullProject();
    (p.boards[0]!.root.children[0] as Record<string, unknown>)["bogus"] = true;
    expect(Project.safeParse(p).success).toBe(false);
  });

  it("rejects malformed token refs", () => {
    expect(TokenRef.safeParse("space.4").success).toBe(true);
    expect(TokenRef.safeParse("color.ink-muted").success).toBe(true);
    expect(TokenRef.safeParse("space").success).toBe(false);
    expect(TokenRef.safeParse("Space.4").success).toBe(false);
    const p = fullProject();
    p.boards[0]!.root.layout!.gap = "nope";
    expect(Project.safeParse(p).success).toBe(false);
  });
});

describe("slugifyProjectName", () => {
  it("slugifies a typical name", () => {
    expect(slugifyProjectName("  Northwind Checkout!! ")).toBe("northwind-checkout");
  });
  it("returns empty when nothing is left", () => {
    expect(slugifyProjectName("***")).toBe("");
    expect(slugifyProjectName("")).toBe("");
  });
  it("strips accents and drops non-latin letters", () => {
    expect(slugifyProjectName("Café Münster Ñandú")).toBe("cafe-munster-nandu");
    expect(slugifyProjectName("日本語")).toBe("");
  });
  it("caps length at 64 without a trailing dash", () => {
    const s = slugifyProjectName("a".repeat(200));
    expect(s).toHaveLength(64);
    const t = slugifyProjectName("a".repeat(63) + " b");
    expect(t).toBe("a".repeat(63));
  });
});

describe("createEmptyProject validation", () => {
  it("throws on a blank name, bad id or bad timestamp", () => {
    expect(() => createEmptyProject({ id: ID, name: "   ", now: NOW })).toThrow();
    expect(() => createEmptyProject({ id: "x", name: "A", now: NOW })).toThrow();
    expect(() => createEmptyProject({ id: ID, name: "A", now: "yesterday" })).toThrow();
  });
  it("is pure: same input, same output", () => {
    const a = createEmptyProject({ id: ID, name: "A", now: NOW });
    expect(createEmptyProject({ id: ID, name: "A", now: NOW })).toEqual(a);
  });
  it("accepts the nil uuid", () => {
    const nil = "00000000-0000-0000-0000-000000000000";
    expect(createEmptyProject({ id: nil, name: "A", now: NOW }).id).toBe(nil);
  });
});

describe("parseProjectJson", () => {
  it("parses a valid project", () => {
    const r = parseProjectJson(JSON.stringify(fullProject()));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.project.name).toBe("Northwind");
  });
  it("reports malformed JSON", () => {
    const r = parseProjectJson("{ nope");
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toMatch(/not valid JSON/);
  });
  it("rejects a 2000-deep tree without throwing", () => {
    const p = fullProject();
    let node: Record<string, unknown> = { id: "leaf", type: "frame", name: "x", size: { w: 1, h: 1 }, style: {}, children: [] };
    for (let i = 0; i < 2000; i++) {
      node = { id: `n${i}`, type: "frame", name: "x", size: { w: 1, h: 1 }, style: {}, children: [node] };
    }
    const text = JSON.stringify({ ...p, boards: [{ ...p.boards[0], root: node }] }).replace(/^/, "");
    // JSON.stringify itself is recursive; 2000 levels is within its limits.
    const r = parseProjectJson(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/too deeply nested/);
  });
  it("accepts depth exactly 64 and rejects 65", () => {
    const build = (depth: number) => {
      let node: Record<string, unknown> = { id: "l", type: "frame", name: "x", size: { w: 1, h: 1 }, style: {}, children: [] };
      for (let i = 1; i < depth; i++) {
        node = { id: `n${i}`, type: "frame", name: "x", size: { w: 1, h: 1 }, style: {}, children: [node] };
      }
      const p = fullProject();
      return JSON.stringify({ ...p, boards: [{ ...p.boards[0], root: node }] });
    };
    expect(parseProjectJson(build(64)).ok).toBe(true);
    expect(parseProjectJson(build(65)).ok).toBe(false);
  });
  it("summarises schema issues as path: message, max 5", () => {
    const bad = { ...fullProject(), name: "", id: "zzz", schemaVersion: 2, createdAt: "x", updatedAt: "y", extra: 1 };
    const r = parseProjectJson(JSON.stringify(bad));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const lines = r.error.split("\n").slice(1);
      expect(lines.length).toBeLessThanOrEqual(6);
      expect(lines[0]).toMatch(/^[\w(). ]+: /);
      expect(r.error).toMatch(/more/);
    }
  });
});

describe("projectFolderName", () => {
  const id = "ABCDEF12-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
  it("uses the slug when present", () => {
    expect(projectFolderName("Northwind Checkout", id)).toBe("northwind-checkout");
  });
  it("falls back to the id prefix for Japanese and emoji-only names", () => {
    expect(projectFolderName("デザイン", id)).toBe("project-abcdef12");
    expect(projectFolderName("🎨🚀", id)).toBe("project-abcdef12");
  });
  it("avoids Windows device names", () => {
    expect(projectFolderName("con", id)).toBe("con-project");
    expect(projectFolderName("Nul", id)).toBe("nul-project");
    expect(projectFolderName("com1", id)).toBe("com1-project");
    expect(projectFolderName("lpt9", id)).toBe("lpt9-project");
    expect(projectFolderName("com0", id)).toBe("com0");
  });
});

describe("project artifacts", () => {
  const art = {
    id: "11111111-1111-4111-8111-111111111111",
    claudeId: "BxcXRdgsPuZtBD1L5L9Q5C",
    url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C",
    title: "Concept board",
    addedAt: NOW,
  };

  it("a project without an artifacts key still parses (files written before local storage)", () => {
    const p = createEmptyProject({ id: ID, name: "Harbor", now: NOW });
    expect("artifacts" in p).toBe(false);
    expect(Project.safeParse(p).success).toBe(true);
  });

  it("accepts linked artifacts, with or without a title", () => {
    const p = { ...fullProject(), artifacts: [art, { ...art, id: "22222222-2222-4222-8222-222222222222", title: null }] };
    expect(Project.safeParse(p).success).toBe(true);
  });

  it("rejects a url that doesn't match the claude id, a bad id, a blank title and extra keys", () => {
    const base = fullProject();
    for (const bad of [
      { ...art, url: "https://evil.example/artifact/BxcXRdgsPuZtBD1L5L9Q5C" },
      { ...art, claudeId: "../x", url: "https://claude.ai/artifact/../x" },
      { ...art, title: "   " },
      { ...art, title: "bad\u202etitle" },
      { ...art, extra: 1 },
    ]) {
      expect(Project.safeParse({ ...base, artifacts: [bad] }).success).toBe(false);
    }
  });
});

describe("board layout (artboard positions)", () => {
  const withLayout = (layout: unknown) => {
    const p = fullProject();
    return { ...p, boards: [{ ...p.boards[0]!, layout }] };
  };

  it("a project without layout parses to exactly the same object as before", () => {
    const p = fullProject();
    expect("layout" in p.boards[0]!).toBe(false);
    const parsed = Project.parse(JSON.parse(JSON.stringify(p)));
    expect(parsed).toEqual(p);
    expect("layout" in parsed.boards[0]!).toBe(false);
    expect(parsed.schemaVersion).toBe(1);
  });

  it("accepts positions, including negatives and the limits", () => {
    const r = Project.safeParse(withLayout({ n2: { x: -1_000_000, y: 1_000_000 }, n3: { x: 12.5, y: -0.25 } }));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.boards[0]!.layout).toEqual({ n2: { x: -1_000_000, y: 1_000_000 }, n3: { x: 12.5, y: -0.25 } });
  });

  it("accepts ids that match no node, and an empty layout", () => {
    expect(Project.safeParse(withLayout({ nope: { x: 0, y: 0 } })).success).toBe(true);
    expect(Project.safeParse(withLayout({})).success).toBe(true);
  });

  it("round-trips through parseProjectJson", () => {
    const r = parseProjectJson(JSON.stringify(withLayout({ n2: { x: 1, y: 2 } })));
    expect(r.ok).toBe(true);
  });

  it("rejects non-finite, out-of-range, missing and non-number coordinates", () => {
    for (const bad of [
      { x: Number.POSITIVE_INFINITY, y: 0 },
      { x: 0, y: Number.NEGATIVE_INFINITY },
      { x: Number.NaN, y: 0 },
      { x: 1_000_001, y: 0 },
      { x: 0, y: -1_000_001 },
      { x: 1 },
      { y: 1 },
      { x: "1", y: 2 },
      { x: null, y: 2 },
    ]) {
      expect(Project.safeParse(withLayout({ n2: bad })).success).toBe(false);
    }
  });

  it("rejects extra keys on a position and a non-object layout", () => {
    expect(Project.safeParse(withLayout({ n2: { x: 0, y: 0, z: 1 } })).success).toBe(false);
    expect(Project.safeParse(withLayout([{ x: 0, y: 0 }])).success).toBe(false);
    expect(Project.safeParse(withLayout("nope")).success).toBe(false);
    expect(Project.safeParse(withLayout({ n2: [0, 0] })).success).toBe(false);
  });

  it("exports BoardPosition", () => {
    expect(BoardPosition.safeParse({ x: 1, y: 2 }).success).toBe(true);
    expect(BoardPosition.safeParse({ x: 1, y: 2, w: 3 }).success).toBe(false);
  });
});

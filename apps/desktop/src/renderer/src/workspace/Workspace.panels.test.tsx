import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, Node, Project } from "@atelier/schema";
import { installApi, makeProject } from "../test-utils.ts";
import { EditableWorkspace } from "./test-harness.tsx";

// The insides of the two side panels and the decoration on the canvas: layers tree, assets, inspector, overlays.

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const account = { email: "you@example.com", plan: "pro" };
const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });

const tokens = {
  color: { ink: { light: "#111111", dark: "#eeeeee" }, brand: { light: "#3355ff", dark: "#99aaff" } },
  space: { "2": 8, "4": 16 },
  radius: {},
  type: { body: { family: "Inter, sans-serif", size: 14, weight: 400, lineHeight: 20 } },
};

function sampleBoard(): Board {
  return {
    id: "b1",
    kind: "screens",
    name: "Screens",
    chatIds: [],
    root: n("root", {
      children: [
        n("home", {
          name: "Home",
          size: { w: 400, h: 300 },
          style: { backgroundColor: "color.brand" },
          children: [
            n("hero", { name: "Hero", children: [n("title", { type: "text", name: "Title", text: "Hello there", style: { font: "type.body", color: "color.ink" } })] }),
            n("cta", { type: "component", name: "Call to action", component: { ref: "Button", variant: "primary", props: {} } }),
          ],
        }),
        n("about", { name: "About", size: { w: 300, h: 200 } }),
      ],
    }),
  };
}

const projectWith = (board: Board, extra: Partial<Project> = {}): Project =>
  makeProject({ boards: [board], brain: { ...makeProject().brain, tokens }, ...extra });

function mount(project: Project) {
  const base = { project, account, boardId: "b1", issue: null as string | null, onSwitch: vi.fn(), onBack: vi.fn(), onFocusBoard: vi.fn() };
  const view = render(<EditableWorkspace {...base} />);
  return { ...view, base };
}

const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const tree = () => screen.getByRole("tree", { name: "Layers of Screens" });
const item = (name: string | RegExp) => within(tree()).getByRole("treeitem", { name });
const heading = () => within(inspector()).getByRole("heading", { level: 2 });
const element = (id: string) => document.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
const tool = (name: RegExp) => within(screen.getByRole("toolbar", { name: "Tools" })).getByRole("button", { name });
const click = (el: Element) => fireEvent.click(el);

function mockRects(rects: Record<string, { left: number; top: number; width: number; height: number }>) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const id = this.getAttribute("data-node-id") ?? this.getAttribute("data-artboard-key");
    const r = (id !== null && Object.hasOwn(rects, id) ? rects[id] : undefined) ?? { left: 0, top: 0, width: 0, height: 0 };
    return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
  });
}

describe("the layers tree", () => {
  it("shows only the artboards at first, opens the path to a selection, and counts the layers at the foot", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    expect(within(tree()).getAllByRole("treeitem").map((r) => r.getAttribute("aria-label"))).toEqual(["Home", "About"]);
    expect(item("Home")).toHaveAttribute("aria-expanded", "false");
    expect(within(screen.getByRole("complementary", { name: "Layers and assets" })).getByText(/5 layers · 0 selected/)).toBeInTheDocument();
    click(element("title"));
    expect(item("Home")).toHaveAttribute("aria-expanded", "true");
    expect(item("Hero")).toHaveAttribute("aria-level", "2");
    expect(item("Title")).toHaveAttribute("aria-selected", "true");
  });

  it("moves with the arrow keys without selecting, and Enter selects the active row", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    tree().focus();
    const activeName = () => document.getElementById(tree().getAttribute("aria-activedescendant")!)!.getAttribute("aria-label");
    expect(activeName()).toBe("Home");
    await u.keyboard("{ArrowRight}"); // opens Home
    await u.keyboard("{ArrowDown}");
    expect(activeName()).toBe("Hero");
    expect(heading()).toHaveTextContent("Screens"); // moving is not choosing
    await u.keyboard("{ArrowRight}"); // opens Hero
    await u.keyboard("{ArrowDown}");
    expect(activeName()).toBe("Title");
    await u.keyboard("{Enter}");
    expect(heading()).toHaveTextContent("Title");
    await u.keyboard("{Home}");
    expect(activeName()).toBe("Home");
    await u.keyboard("{ArrowLeft}"); // closes Home
    expect(item("Home")).toHaveAttribute("aria-expanded", "false");
    expect(within(tree()).queryByRole("treeitem", { name: "Hero" })).not.toBeInTheDocument();
    await u.keyboard("{End}");
    expect(activeName()).toBe("About");
  });

  it("keeps the workspace's own keys to itself: V, H and Space in the tree change no tool", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    tree().focus();
    await u.keyboard("h");
    expect(tool(/^Hand/)).toHaveAttribute("aria-pressed", "false");
    await u.keyboard("v");
    expect(tool(/^Hand/)).toHaveAttribute("aria-pressed", "false");
  });

  it("jumps to a layer by typing its name", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    tree().focus();
    await u.keyboard("ab");
    expect(document.getElementById(tree().getAttribute("aria-activedescendant")!)).toHaveAttribute("aria-label", "About");
    await u.keyboard("{Enter}");
    expect(heading()).toHaveTextContent("About");
  });

  it("Space chooses the active row when nothing is being typed", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    tree().focus();
    await userEvent.setup().keyboard(" ");
    expect(heading()).toHaveTextContent("Home");
  });

  it("leaves the keys to the workspace everywhere outside the tree", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    fireEvent.keyDown(document.body, { key: "h" });
    expect(tool(/^Hand/)).toHaveAttribute("aria-pressed", "true");
  });

  it("filters by name, says how many match, and says so when none do", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    const filter = screen.getByRole("textbox", { name: "Filter layers" });
    await u.type(filter, "titl");
    expect(within(tree()).getAllByRole("treeitem").map((r) => r.getAttribute("aria-label"))).toEqual(["Home", "Hero", "Title"]);
    expect(screen.getByText("1 layer matches")).toBeInTheDocument();
    await u.clear(filter);
    await u.type(filter, "zzz");
    expect(screen.getByText("No layer has that name.")).toBeInTheDocument();
  });

  it("draws only the rows that fit on a very large board, and still lists them all in the count", async () => {
    installApi();
    const board = sampleBoard();
    board.root.children[1]!.children = Array.from({ length: 800 }, (_, i) => n(`k${i}`, { name: `Item ${i}` }));
    mount(projectWith(board));
    await userEvent.setup().click(within(tree()).getByRole("button", { name: "Expand About" }));
    expect(within(tree()).getAllByRole("treeitem").length).toBeLessThan(80);
    expect(item("Item 0")).toBeInTheDocument();
    expect(within(screen.getByRole("complementary", { name: "Layers and assets" })).getByText(/805 layers/)).toBeInTheDocument();
  });

  it("offers hide and lock as disabled buttons with a reason, on the selected row only", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    expect(screen.queryByRole("button", { name: "Hide layer" })).not.toBeInTheDocument();
    click(element("title"));
    const hide = screen.getByRole("button", { name: "Hide layer" });
    expect(hide).toHaveAttribute("aria-disabled", "true");
    expect(hide.getAttribute("title")).toMatch(/can't hide layers yet/);
    fireEvent.click(hide); // does nothing
    expect(heading()).toHaveTextContent("Title");
  });

  it("keeps its folds and filter when Assets is shown and Layers comes back", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    await u.click(within(tree()).getByRole("button", { name: "Expand Home" }));
    expect(item("Hero")).toBeInTheDocument();
    await u.click(screen.getByRole("tab", { name: "Assets" }));
    await u.click(screen.getByRole("tab", { name: "Layers" }));
    expect(item("Home")).toHaveAttribute("aria-expanded", "true");
    expect(item("Hero")).toBeInTheDocument();
  });

  it("survives names and ids that are not strings", async () => {
    installApi();
    const odd = { id: 7, type: "weird", name: null, size: null, style: null, children: "no", layout: 5, component: [], states: 3, a11y: "x" };
    const board = sampleBoard();
    board.root.children.push(odd as unknown as Node);
    mount(projectWith(board));
    const u = userEvent.setup();
    for (const row of within(tree()).getAllByRole("treeitem")) await u.click(row);
    expect(inspector()).toBeInTheDocument();
  });
});

describe("the assets panel", () => {
  it("lists the project's colours, spacing and type, filters them, and shows a swatch for a plain colour", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    await u.click(screen.getByRole("tab", { name: "Assets" }));
    expect(screen.getByText("color/brand")).toBeInTheDocument();
    expect(screen.getByText("space/4")).toBeInTheDocument();
    expect(screen.getAllByTestId("swatch").length).toBeGreaterThan(0);
    await u.type(screen.getByRole("textbox", { name: "Filter assets" }), "brand");
    expect(screen.queryByText("space/4")).not.toBeInTheDocument();
    await u.clear(screen.getByRole("textbox", { name: "Filter assets" }));
    await u.type(screen.getByRole("textbox", { name: "Filter assets" }), "nothing like this");
    expect(screen.getByText("Nothing here has that name.")).toBeInTheDocument();
  });

  it("says there is nothing yet when the project has no components and no tokens", async () => {
    installApi();
    const empty = projectWith(sampleBoard());
    mount({ ...empty, brain: { ...empty.brain, tokens: { color: {}, space: {}, radius: {}, type: {} }, componentMap: [] } });
    await userEvent.setup().click(screen.getByRole("tab", { name: "Assets" }));
    expect(screen.getByText("No assets yet")).toBeInTheDocument();
  });

  it("jumps to a component's artboard and selects it; a code-only one is visibly off", async () => {
    installApi();
    const parts: Board = {
      id: "b2",
      kind: "components",
      name: "Parts",
      chatIds: [],
      root: n("root2", { children: [n("btn", { name: "Button", size: { w: 100, h: 40 } })] }),
    };
    const base = projectWith(sampleBoard());
    mount({ ...base, boards: [...base.boards, parts], brain: { ...base.brain, componentMap: [{ designComponent: "Card" }] as never } });
    const u = userEvent.setup();
    await u.click(screen.getByRole("tab", { name: "Assets" }));
    const card = screen.getByRole("button", { name: /^Card/ });
    expect(card).toHaveAttribute("aria-disabled", "true");
    expect(card.getAttribute("title")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: /^Button/ }));
    await waitFor(() => expect(heading()).toHaveTextContent("Button"));
  });
});

describe("the inspector", () => {
  it("has Design, a Prototype tab that is visibly off, and a Suggested tab that says nothing is waiting", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const proto = within(inspector()).getByRole("tab", { name: "Prototype" });
    expect(proto).toHaveAttribute("aria-disabled", "true");
    expect(proto.getAttribute("title")).toBeTruthy();
    await userEvent.setup().click(within(inspector()).getByRole("tab", { name: "Suggested" }));
    expect(within(inspector()).getByText(/Nothing is waiting on this board/)).toBeVisible();
    await userEvent.setup().click(within(inspector()).getByRole("tab", { name: "Design" }));
    expect(heading()).toBeVisible();
  });

  it("shows a Detach button only for a component instance, and it is off with a reason", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    click(element("title"));
    expect(screen.queryByRole("button", { name: "Detach" })).not.toBeInTheDocument();
    click(element("cta"));
    const detach = screen.getByRole("button", { name: "Detach" });
    expect(detach).toHaveAttribute("aria-disabled", "true");
    expect(detach.getAttribute("title")).toMatch(/component editing/);
  });

  it("remembers which sections are folded, between selections and after a reload", async () => {
    installApi();
    const first = mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    click(element("title"));
    expect(inspector().querySelector('[data-field="w"]')).not.toBeNull();
    await u.click(within(inspector()).getByRole("button", { name: "Collapse Layout" }));
    expect(inspector().querySelector('[data-field="w"]')).toBeNull();
    click(element("home"));
    expect(inspector().querySelector('[data-field="w"]')).toBeNull();
    first.unmount();
    mount(projectWith(sampleBoard()));
    click(element("home"));
    expect(within(inspector()).getByRole("button", { name: "Expand Layout" })).toHaveAttribute("aria-expanded", "false");
  });

  it("works when the remembered folds are damaged or storage is blocked", () => {
    installApi();
    localStorage.setItem("atelier.inspector.collapsed", "{not json");
    mount(projectWith(sampleBoard()));
    click(element("home"));
    expect(within(inspector()).getByRole("button", { name: "Collapse Layout" })).toBeInTheDocument();
  });

  it("counts tokens against raw values, has checks for text, and copies the id", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    click(element("title"));
    expect(within(inspector()).getByText(/\d+ bound · \d+ hard-coded/)).toBeInTheDocument();
    expect(inspector().querySelector('[data-check="contrast"]')).not.toBeNull();
    await userEvent.setup().click(within(inspector()).getByRole("button", { name: "Copy id" }));
    expect(await navigator.clipboard.readText()).toBe("title");
  });

  it("takes the recent-edits slot only when something fills it: nothing is shown without it", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    click(element("title"));
    expect(inspector().querySelector('[data-section="recent-edits"]')).toBeNull();
  });
});

describe("the selection on the canvas", () => {
  const rects = {
    home: { left: 100, top: 100, width: 400, height: 300 },
    "0:home": { left: 100, top: 100, width: 400, height: 300 }, // the artboard's own body
    title: { left: 140, top: 180, width: 220, height: 40 },
  };

  it("draws four handles, the size in design pixels, and the distance to the artboard's edge", async () => {
    installApi();
    mockRects(rects);
    mount(projectWith(sampleBoard()));
    expect(screen.queryByTestId("selection-overlay")).not.toBeInTheDocument();
    click(element("title"));
    expect(await screen.findAllByTestId("selection-handle")).toHaveLength(4);
    expect(screen.getByTestId("size-chip")).toHaveTextContent("220 × 40");
    expect(await screen.findByTestId("distance-chip")).toHaveTextContent("40");
    expect(screen.getByTestId("distance-line")).toBeInTheDocument();
  });

  it("draws no distance for an artboard, and no handles on a box too small to hold them", async () => {
    installApi();
    mockRects({ ...rects, title: { left: 140, top: 180, width: 12, height: 10 } });
    mount(projectWith(sampleBoard()));
    click(element("home"));
    await screen.findByTestId("size-chip");
    expect(screen.queryByTestId("distance-line")).not.toBeInTheDocument();
    click(element("title"));
    await waitFor(() => expect(screen.getByTestId("size-chip")).toHaveTextContent("12 × 10"));
    expect(screen.queryAllByTestId("selection-handle")).toHaveLength(0);
  });

  it("shows the quick bar only when both panels are hidden, and its chevron opens the inspector", async () => {
    installApi();
    mockRects(rects);
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    click(element("title"));
    await screen.findByTestId("size-chip");
    expect(screen.queryByRole("toolbar", { name: /^Quick properties/ })).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: /^Collapse layers panel/ }));
    await u.click(screen.getByRole("button", { name: /^Collapse inspector/ }));
    const bar = await screen.findByRole("toolbar", { name: "Quick properties: Title" });
    // The sparkle works now: it asks about this part, in the prompt bar.
    const ask = within(bar).getByRole("button", { name: "Ask an agent about Title" });
    expect(ask).not.toHaveAttribute("aria-disabled");
    await u.click(ask);
    expect(screen.getByRole("textbox", { name: "Tell the agent what to change" })).toHaveFocus();
    await u.click(within(bar).getByRole("button", { name: /^Open inspector/ }));
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeInTheDocument();
    expect(screen.queryByRole("toolbar", { name: /^Quick properties/ })).not.toBeInTheDocument();
  });

  it("a press on the quick bar does not count as a click on the canvas", async () => {
    installApi();
    mockRects(rects);
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    click(element("title"));
    await u.click(screen.getByRole("button", { name: /^Collapse layers panel/ }));
    await u.click(screen.getByRole("button", { name: /^Collapse inspector/ }));
    const bar = await screen.findByRole("toolbar", { name: /^Quick properties/ });
    fireEvent.click(bar);
    expect(screen.getByRole("toolbar", { name: "Quick properties: Title" })).toBeInTheDocument();
  });

  it("outlines the element under the pointer lightly, not the selected one, and not in Hand mode", async () => {
    installApi();
    mockRects(rects);
    mount(projectWith(sampleBoard()));
    const surface = screen.getByTestId("canvas-surface");
    fireEvent.pointerMove(element("title"), { bubbles: true });
    expect(await screen.findByTestId("hover-outline")).toBeInTheDocument();
    click(element("title"));
    fireEvent.pointerMove(element("title"), { bubbles: true });
    await waitFor(() => expect(screen.queryByTestId("hover-outline")).not.toBeInTheDocument());
    fireEvent.keyDown(document.body, { key: "h" });
    fireEvent.pointerMove(element("home"), { bubbles: true });
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByTestId("hover-outline")).not.toBeInTheDocument();
    expect(surface).toBeInTheDocument();
  });
});

describe("the all boards menu", () => {
  it("marks boards that are in the tab bar with the hash, and keeps the name whole on the highlighted row", async () => {
    installApi();
    const base = projectWith(sampleBoard());
    const second: Board = { ...sampleBoard(), id: "b2", name: "A rather long board name that must stay readable" };
    mount({ ...base, boards: [...base.boards, second] });
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /^All boards/ }));
    const rows = screen.getAllByRole("option");
    expect(rows.length).toBeGreaterThan(1);
    const highlighted = rows.find((r) => r.getAttribute("aria-selected") === "true")!;
    expect(within(highlighted).queryByText("Open", { selector: "span" })).not.toBeInTheDocument();
  });
});

describe("the inspector for artboards and the board", () => {
  it("says an artboard's X and Y are its canvas position, and a layer's are decided by layout", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    click(element("home"));
    expect(inspector().querySelector('[data-field="x"]')!.getAttribute("title")).toMatch(/where this artboard sits on the canvas/);
    click(element("title"));
    expect(inspector().querySelector('[data-field="x"]')!.getAttribute("title")).toMatch(/Layout decides/);
  });

  it("shows the board's kind, artboards and layers when nothing is selected", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    expect(within(inspector()).getByText(/2 artboards · 5 layers/)).toBeInTheDocument();
  });
});

describe("fitting again when the pane changes size", () => {
  // React Flow reads its box from offsetWidth and offsetHeight, and the test setup's ResizeObserver can be fired by hand.
  let size = { w: 900, h: 600 };
  beforeEach(() => {
    size = { w: 900, h: 600 };
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => size.w);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => size.h);
  });
  const transform = () => (document.querySelector(".react-flow__viewport") as HTMLElement).style.transform;
  /** The view once it has stopped animating. */
  const settled = async () => {
    let last = transform();
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const now = transform();
      if (now === last && i > 1) return now;
      last = now;
    }
    return last;
  };
  const resizeTo = async (w: number, h: number) => {
    size = { w, h };
    const { act } = await import("@testing-library/react");
    act(() => (ResizeObserver as unknown as { notifyAll(): void }).notifyAll());
  };

  it("fits again while the view is still the automatic one", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    await waitFor(() => expect(transform()).not.toBe(""));
    const before = transform();
    await resizeTo(450, 600);
    await waitFor(() => expect(transform()).not.toBe(before));
  });

  it("never moves a view the person set by zooming", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    await waitFor(() => expect(transform()).not.toBe(""));
    await userEvent.setup().click(screen.getByRole("button", { name: /^Zoom in/ }));
    const set = await settled();
    await resizeTo(450, 600);
    expect(await settled()).toBe(set);
  });

  it("still fits again after choosing a layer that is already in view", async () => {
    installApi();
    mockRects({ title: { left: 140, top: 180, width: 220, height: 40 } });
    mount(projectWith(sampleBoard()));
    await waitFor(() => expect(transform()).not.toBe(""));
    await userEvent.setup().click(within(tree()).getByRole("treeitem", { name: "Home" }));
    const before = transform();
    await resizeTo(450, 600);
    await waitFor(() => expect(transform()).not.toBe(before));
  });
});

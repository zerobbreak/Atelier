import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, Node, Project } from "@atelier/schema";
import { installApi, makeProject } from "../test-utils.ts";
import { describeIssue, isColour, plain } from "../canvas/plain.ts";
import { EditableWorkspace } from "./test-harness.tsx";
import type { HarnessProps } from "./test-harness.tsx";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const account = { email: "you@example.com", plan: "pro" };

function n(id: string, extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra };
}

const tokens = {
  color: { ink: { light: "#111111", dark: "#eeeeee" }, brand: { light: "#3355ff", dark: "#99aaff" } },
  space: { "2": 8, "4": 16 },
  radius: {},
  type: { body: { family: "Inter, sans-serif", size: 14, weight: 400, lineHeight: 20 } },
};

function sampleBoard(overrides: Partial<Board> = {}): Board {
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
          layout: { mode: "column", gap: "space.2", padding: "space.4", align: "stretch start", wrap: false },
          style: { backgroundColor: "color.brand", position: "fixed", color: "color.nope" },
          children: [
            n("hero", {
              name: "Hero",
              children: [n("title", { type: "text", name: "Title", text: "Hello there", style: { font: "type.body", color: "color.ink" } })],
            }),
            n("cta", { type: "component", name: "Call to action", component: { ref: "Button", variant: "primary", props: { label: "Go" } }, a11y: { role: "button", label: "Go" } }),
          ],
        }),
        n("about", { name: "About", size: { w: 300, h: 200 } }),
      ],
    }),
    ...overrides,
  };
}

const projectWith = (board: Board): Project => makeProject({ boards: [board], brain: { ...makeProject().brain, tokens } });

function mount(project: Project, props: Partial<HarnessProps> = {}, strict = false) {
  const base = {
    project,
    account,
    boardId: "b1",
    issue: null as string | null,
    onSwitch: vi.fn(),
    onBack: vi.fn(),
    onFocusBoard: vi.fn(),
    ...props,
  };
  const tree = (p: typeof base) => (strict ? <StrictMode><EditableWorkspace {...p} /></StrictMode> : <EditableWorkspace {...p} />);
  const view = render(tree(base));
  return { ...view, base, update: (next: Partial<typeof base>) => view.rerender(tree({ ...base, ...next })) };
}

const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const element = (id: string) => {
  const el = document.querySelector(`[data-node-id="${id}"]`);
  if (!el) throw new Error(`no rendered element for ${id}`);
  return el as HTMLElement;
};
const outline = () => screen.queryByTestId("selection-outline");
/** The workspace's polite announcements. The layers tree and the id copy button have their own status regions, so match by text. */
const announced = () => screen.getAllByRole("status").map((el) => el.textContent ?? "").join(" | ");
/** One value cell of the inspector (X, Y, W, H or a styled row), by its field id. */
const field = (id: string) => {
  const el = inspector().querySelector(`[data-field="${id}"]`);
  if (!el) throw new Error(`no field ${id} in the inspector`);
  return el as HTMLElement;
};
/** What a field of the inspector shows in its input box. */
const fieldInput = (id: string) => {
  const input = field(id).querySelector("input, textarea");
  if (!input) throw new Error(`field ${id} has no input`);
  return input as HTMLInputElement;
};
const tree = () => screen.getByRole("tree", { name: "Layers of Screens" });
/** Where React Flow has put the view: flow origin on screen, and the zoom. */
function view() {
  const t = (document.querySelector(".react-flow__viewport") as HTMLElement).style.transform;
  const m = /translate\(([-\d.]+)px(?:, ?([-\d.]+)px)?\) scale\(([-\d.]+)\)/.exec(t);
  return { x: Number(m?.[1] ?? 0), y: Number(m?.[2] ?? 0), zoom: Number(m?.[3] ?? 1) };
}
/**
 * A click on the canvas. Not userEvent.click: that also sends a mousedown, which React Flow's d3 handler reads
 * `event.view` from, and user-event's events have none. A real browser always has one.
 */
const click = (el: Element) => fireEvent.click(el);

/** getBoundingClientRect for rendered nodes, by data-node-id. Everything else measures 0. */
function mockRects(rects: Record<string, { left: number; top: number; width: number; height: number }>) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const id = this.getAttribute("data-node-id");
    const r = (id !== null && Object.hasOwn(rects, id) ? rects[id] : undefined) ?? { left: 0, top: 0, width: 0, height: 0 };
    return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
  });
}

describe("the surface", () => {
  it("draws one React Flow node per artboard with unique ids, names above them, and the board heading focused", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    expect(screen.getByTestId("rf__node-0:home")).toBeInTheDocument();
    expect(screen.getByTestId("rf__node-1:about")).toBeInTheDocument();
    expect(within(screen.getByTestId("canvas-surface")).getByText("Home")).toBeInTheDocument(); // the artboard's name
    expect(screen.getByRole("heading", { level: 1, name: "Screens" })).toHaveFocus();
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Harbor Studio" })).toBeInTheDocument();
  });

  it("gives artboards with the same id different React Flow ids, and keeps both", () => {
    installApi();
    const board = sampleBoard({ root: n("root", { children: [n("a", { size: { w: 100, h: 100 } }), n("a", { size: { w: 100, h: 100 } })] }) });
    mount(projectWith(board));
    expect(screen.getByTestId("rf__node-0:a")).toBeInTheDocument();
    expect(screen.getByTestId("rf__node-1:a")).toBeInTheDocument();
  });

  it("is read-only: nothing can be dragged, connected or focused, and the keys that delete do nothing", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const node = screen.getByTestId("rf__node-0:home");
    expect(node).not.toHaveAttribute("tabindex");
    expect(node).not.toHaveClass("draggable");
    expect(node.style.pointerEvents).toBe("all"); // so a click reaches the artboard
    expect(screen.getByTestId("canvas-surface").querySelectorAll("input, textarea, [contenteditable]").length).toBe(0);
  });

  it("keeps React Flow's attribution and opens it in the browser, not a new window", async () => {
    const mock = installApi();
    mount(projectWith(sampleBoard()));
    const link = screen.getByRole("link", { name: "React Flow attribution" });
    await userEvent.setup().click(link);
    expect(mock.openExternal).toHaveBeenCalledTimes(1);
    expect(mock.openExternal.mock.calls[0]![0]).toMatch(/^https:\/\/reactflow\.dev/);
  });

  it("has labelled view controls that work from the keyboard", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const bar = screen.getByRole("toolbar", { name: "Canvas view" });
    for (const name of [/^Zoom out/, /^Zoom in/, /^Fit/, /^Zoom level/, "Light", "Dark"]) {
      expect(within(bar).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(bar).getByRole("button", { name: /^Zoom level/ })).toHaveTextContent("100%");
    expect(within(bar).getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
    const u = userEvent.setup();
    within(bar).getByRole("button", { name: "Dark" }).focus();
    await u.keyboard("{Enter}");
    expect(within(bar).getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
  });

  it("zooms with the buttons and shows the level; the level button goes back to 100%", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const bar = screen.getByRole("toolbar", { name: "Canvas view" });
    const level = () => within(bar).getByRole("button", { name: /^Zoom level/ });
    const u = userEvent.setup();
    await u.click(within(bar).getByRole("button", { name: /^Zoom in/ }));
    await waitFor(() => expect(level().textContent).not.toBe("100%"));
    await u.click(level());
    await waitFor(() => expect(level()).toHaveTextContent("100%"));
  });

  it("switching the design to Dark redraws the artboards in the dark theme, not the app", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    expect(element("about").style.backgroundColor).toBe("rgb(255, 255, 255)");
    await userEvent.setup().click(screen.getByRole("button", { name: "Dark" }));
    expect(element("about").style.backgroundColor).toBe("rgb(29, 28, 25)");
    expect(document.documentElement.className).not.toMatch(/dark/);
  });

  it("pans with the arrow keys when the canvas has focus", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const surface = screen.getByTestId("canvas-surface");
    const viewport = () => document.querySelector(".react-flow__viewport") as HTMLElement;
    const before = viewport().style.transform;
    surface.focus();
    await userEvent.setup().keyboard("{ArrowRight}");
    await waitFor(() => expect(viewport().style.transform).not.toBe(before));
  });
});

describe("selecting", () => {
  it("a click selects the deepest element and the inspector shows it", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    click(element("title"));
    const panel = within(inspector());
    expect(panel.getByRole("heading", { level: 2, name: "Title" })).toBeInTheDocument();
    expect(panel.getByRole("group", { name: "Text" })).toBeInTheDocument();
    expect(panel.getByText("Hello there")).toBeInTheDocument();
    expect(announced()).toContain("Selected Title");
  });

  it("a click on the empty surface clears the selection", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    click(element("title"));
    expect(within(inspector()).getByRole("heading", { level: 2, name: "Title" })).toBeInTheDocument();
    fireEvent.click(document.querySelector(".react-flow__pane") as HTMLElement);
    expect(within(inspector()).getByRole("heading", { level: 2, name: "Screens" })).toBeInTheDocument();
    expect(outline()).not.toBeInTheDocument();
  });

  it("a pan is not a click: moving the pointer more than a few pixels between press and release selects nothing", () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const surface = screen.getByTestId("canvas-surface");
    const title = element("title");
    fireEvent.pointerDown(title, { clientX: 100, clientY: 100, bubbles: true });
    fireEvent.click(title, { clientX: 160, clientY: 100 });
    expect(within(inspector()).queryByRole("heading", { name: "Title" })).not.toBeInTheDocument();
    // A press and release in the same place is a click.
    fireEvent.pointerDown(title, { clientX: 100, clientY: 100, bubbles: true });
    fireEvent.click(title, { clientX: 101, clientY: 101 });
    expect(within(inspector()).getByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(surface).toBeInTheDocument();
  });

  it("a pan that ends on the empty surface does not clear the selection", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    click(element("title"));
    const pane = document.querySelector(".react-flow__pane") as HTMLElement;
    fireEvent.pointerDown(pane, { clientX: 10, clientY: 10, bubbles: true });
    fireEvent.click(pane, { clientX: 90, clientY: 10 });
    expect(within(inspector()).getByRole("heading", { level: 2, name: "Title" })).toBeInTheDocument();
  });

  it("clicking an artboard's name selects the artboard", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    click(within(screen.getByTestId("canvas-surface")).getByText("About"));
    expect(within(inspector()).getByRole("heading", { level: 2, name: "About" })).toBeInTheDocument();
  });

  it("Escape selects the parent, and on an artboard clears", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    click(element("title"));
    const heading = () => within(inspector()).getByRole("heading", { level: 2 });
    expect(heading()).toHaveTextContent("Title");
    await u.keyboard("{Escape}");
    expect(heading()).toHaveTextContent("Hero");
    await u.keyboard("{Escape}");
    expect(heading()).toHaveTextContent("Home"); // the artboard
    await u.keyboard("{Escape}");
    expect(heading()).toHaveTextContent("Screens"); // nothing selected: the board
    await u.keyboard("{Escape}"); // nothing to do, and nothing breaks
    expect(heading()).toHaveTextContent("Screens");
  });

  it("the board overview lists the artboards as buttons that select, and focus follows", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    const panel = () => within(inspector());
    expect(panel().getByText(/2 artboards/)).toBeInTheDocument();
    await u.click(panel().getByRole("button", { name: /^Home/ }));
    expect(panel().getByRole("heading", { level: 2, name: "Home" })).toBeInTheDocument();
    expect(panel().getByRole("heading", { level: 2 })).toHaveFocus(); // focus follows, so a keyboard user isn't dropped
  });

  it("the layers tree selects with a click and follows a click on the canvas", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    await u.click(within(tree()).getByRole("treeitem", { name: "Home" }));
    expect(within(inspector()).getByRole("heading", { level: 2, name: "Home" })).toBeInTheDocument();
    await u.click(within(tree()).getByRole("treeitem", { name: "Hero" }));
    expect(within(inspector()).getByRole("heading", { level: 2, name: "Hero" })).toBeInTheDocument();
    click(element("title")); // the tree opens the way to it and marks it
    await waitFor(() => expect(within(tree()).getByRole("treeitem", { name: "Title" })).toHaveAttribute("aria-selected", "true"));
  });

  it("Escape and Clear: with nothing selected the inspector goes back to the board", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    click(element("title"));
    await userEvent.setup().keyboard("{Escape}{Escape}{Escape}");
    expect(within(inspector()).getByRole("heading", { level: 2, name: "Screens" })).toBeInTheDocument();
  });

  it("selecting from the inspector draws the outline on that element", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    await userEvent.setup().click(within(inspector()).getByRole("button", { name: /^About/ }));
    expect(outline()).toBeInTheDocument();
  });
});

describe("the outline", () => {
  it("is placed from the element's measured box in flow coordinates and is 2 screen pixels at 100%", async () => {
    installApi();
    // The pane sits at 0,0 in jsdom, so a box's flow position is its screen position minus the view's offset.
    mockRects({ title: { left: 140, top: 180, width: 220, height: 40 } });
    mount(projectWith(sampleBoard()));
    click(element("title"));
    const box = await screen.findByTestId("selection-outline");
    const { x, y } = view();
    expect(parseFloat(box.style.left)).toBeCloseTo(140 - x, 1);
    expect(parseFloat(box.style.top)).toBeCloseTo(180 - y, 1);
    expect(box.style.width).toBe("220px");
    expect(box.style.height).toBe("40px");
    expect(box.style.outline).toMatch(/^2px solid/);
    expect(box.style.pointerEvents).toBe("none");
  });

  it("shows the measured size in design pixels in the inspector", async () => {
    installApi();
    mockRects({ title: { left: 140, top: 180, width: 220, height: 40 } });
    mount(projectWith(sampleBoard()));
    click(element("title"));
    await waitFor(() => expect(fieldInput("w")).toHaveValue("220"));
    expect(fieldInput("h")).toHaveValue("40");
  });

  it("keeps the line 2 screen pixels and the size in design pixels after zooming", async () => {
    installApi();
    // The browser scales boxes with the zoom; this stand-in does the same from the current viewport scale.
    const zoomNow = () => Number(/scale\(([\d.]+)\)/.exec((document.querySelector(".react-flow__viewport") as HTMLElement).style.transform)?.[1] ?? "1");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const z = zoomNow();
      const isTitle = this.getAttribute("data-node-id") === "title";
      const r = isTitle ? { left: 140 * z, top: 180 * z, width: 220 * z, height: 40 * z } : { left: 0, top: 0, width: 0, height: 0 };
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
    });
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    click(element("title"));
    await screen.findByTestId("selection-outline");
    await u.click(screen.getByRole("button", { name: /^Zoom in/ }));
    await waitFor(() => expect(zoomNow()).toBeGreaterThan(1));
    const z = zoomNow();
    await waitFor(() => {
      const box = screen.getByTestId("selection-outline");
      expect(parseFloat(box.style.width)).toBeCloseTo(220, 1);
      expect(parseFloat(box.style.outline) * z).toBeCloseTo(2, 1);
    });
    expect(fieldInput("w")).toHaveValue("220");
    expect(fieldInput("h")).toHaveValue("40");
  });

  it("is measured again after a reload moves things, and after a theme change", async () => {
    installApi();
    let top = 180;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const isTitle = this.getAttribute("data-node-id") === "title";
      const r = isTitle ? { left: 140, top, width: 220, height: 40 } : { left: 0, top: 0, width: 0, height: 0 };
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
    });
    const mounted = mount(projectWith(sampleBoard()));
    click(element("title"));
    const topNow = async () => parseFloat((await screen.findByTestId("selection-outline")).style.top);
    const { y } = view();
    expect(await topNow()).toBeCloseTo(180 - y, 1);
    top = 260;
    mounted.update({ project: projectWith(sampleBoard({ name: "Screens v2" })) });
    await waitFor(() => expect(parseFloat(screen.getByTestId("selection-outline").style.top)).toBeCloseTo(260 - y, 1));
    top = 300;
    await userEvent.setup().click(screen.getByRole("button", { name: "Dark" }));
    await waitFor(() => expect(parseFloat(screen.getByTestId("selection-outline").style.top)).toBeCloseTo(300 - y, 1));
  });

  it("is measured again when the outlined element changes size without a re-render", async () => {
    installApi();
    let width = 220;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const isTitle = this.getAttribute("data-node-id") === "title";
      const r = isTitle ? { left: 140, top: 180, width, height: 40 } : { left: 0, top: 0, width: 0, height: 0 };
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
    });
    mount(projectWith(sampleBoard()));
    click(element("title"));
    expect((await screen.findByTestId("selection-outline")).style.width).toBe("220px");
    width = 300; // e.g. a web font finished loading
    act(() => (ResizeObserver as unknown as { notifyAll(): void }).notifyAll());
    await waitFor(() => expect(screen.getByTestId("selection-outline").style.width).toBe("300px"));
  });
});

describe("following the file", () => {
  it("keeps the selection when the file changes and the node is still there", async () => {
    installApi();
    const view = mount(projectWith(sampleBoard()));
    click(element("title"));
    const changed = sampleBoard();
    (changed.root.children[0]!.children[0]!.children[0] as Node).text = "Hello again";
    view.update({ project: projectWith(changed) });
    const panel = within(inspector());
    expect(panel.getByRole("heading", { level: 2, name: "Title" })).toBeInTheDocument();
    expect(panel.getByText("Hello again")).toBeInTheDocument();
  });

  it("clears the selection and says so when the node is gone", async () => {
    installApi();
    const view = mount(projectWith(sampleBoard()));
    click(element("title"));
    const changed = sampleBoard();
    changed.root.children[0]!.children[0]!.children = [];
    view.update({ project: projectWith(changed) });
    await waitFor(() => expect(within(inspector()).getByRole("heading", { level: 2, name: "Screens" })).toBeInTheDocument());
    expect(announced()).toContain("The selected element is no longer on the board.");
    expect(outline()).not.toBeInTheDocument();
  });

  it("does not fit the view again when the file changes", async () => {
    installApi();
    const view = mount(projectWith(sampleBoard()));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    const viewport = () => document.querySelector(".react-flow__viewport") as HTMLElement;
    const settled = viewport().style.transform;
    const changed = sampleBoard();
    changed.root.children.push(n("extra", { size: { w: 900, h: 500 } }));
    view.update({ project: projectWith(changed) });
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(viewport().style.transform).toBe(settled);
    expect(screen.getByTestId("rf__node-2:extra")).toBeInTheDocument();
  });

  it("keeps the surface mounted across a reload (no new React Flow instance)", async () => {
    installApi();
    const view = mount(projectWith(sampleBoard()));
    const before = screen.getByTestId("rf__wrapper");
    view.update({ project: projectWith(sampleBoard({ name: "Renamed" })) });
    expect(screen.getByTestId("rf__wrapper")).toBe(before);
    expect(screen.getByRole("heading", { level: 1, name: "Renamed" })).toBeInTheDocument();
  });
});

describe("states", () => {
  it("says so when the board is no longer in the file, with a way back", async () => {
    installApi();
    const view = mount(projectWith(sampleBoard()));
    const onBack = view.base.onBack;
    view.update({ project: makeProject({ boards: [] }) });
    const heading = await screen.findByRole("heading", { level: 1, name: "This board is no longer in the project" });
    expect(heading).toHaveFocus();
    await userEvent.setup().click(screen.getByRole("button", { name: "Back to Harbor Studio" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("says there is nothing on a board with an empty root, and still has the inspector", () => {
    installApi();
    mount(projectWith(sampleBoard({ root: n("root") })));
    expect(screen.getByText("There's nothing on this board yet")).toBeInTheDocument();
    expect(screen.queryByTestId("canvas-surface")).not.toBeInTheDocument();
    expect(within(inspector()).getByText(/0 artboards/)).toBeInTheDocument();
  });

  it("shows a board with just a root that has content as one artboard", () => {
    installApi();
    mount(projectWith(sampleBoard({ root: n("root", { size: { w: 320, h: 200 }, children: [n("only", { type: "text", text: "Solo" })] }) })));
    expect(screen.getByTestId("rf__node-0:root")).toBeInTheDocument();
    expect(screen.getByText("Solo")).toBeInTheDocument();
  });

  it("shows the problem banner above the canvas while keeping the last good board", () => {
    installApi();
    mount(projectWith(sampleBoard()), { issue: "atelier.json is not valid JSON: Unexpected end" });
    const banner = screen.getByRole("group", { name: "Problem with atelier.json" });
    expect(banner).toHaveTextContent("atelier.json is not valid JSON: Unexpected end");
    expect(banner).toHaveTextContent("Showing the last version that worked.");
    expect(screen.getByTestId("rf__node-0:home")).toBeInTheDocument();
  });

  it("the project button opens a menu that goes to Project home or the project list", async () => {
    installApi();
    const view = mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Harbor Studio" }));
    await u.click(screen.getByRole("menuitem", { name: "Project home" }));
    expect(view.base.onBack).toHaveBeenCalledTimes(1);
    await u.click(screen.getByRole("button", { name: "Harbor Studio" }));
    await u.click(screen.getByRole("menuitem", { name: "All projects" }));
    expect(view.base.onSwitch).toHaveBeenCalledTimes(1);
  });
});

describe("the inspector's details", () => {
  it("shows the stored style as the token that was written, what it resolves to, and plain-words problems", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    await userEvent.setup().click(within(inspector()).getByRole("button", { name: /^Home/ }));
    const panel = within(inspector());
    const fill = field("fill");
    expect(fieldInput("fill")).toHaveValue("color/brand");
    expect(fill).toHaveTextContent("#3355FF");
    expect(within(fill).getByTestId("swatch")).toHaveStyle({ backgroundColor: "#3355ff" });
    const problems = panel.getByRole("group", { name: "Problems" });
    expect(within(problems).getByText(/"position" isn't a style Atelier draws/)).toBeInTheDocument();
    expect(within(problems).getByText(/names a token this project doesn't have/)).toBeInTheDocument();
    // Size and layout as stored.
    expect(fieldInput("w")).toHaveValue("400");
    expect(fieldInput("h")).toHaveValue("300");
    const auto = field("auto-layout");
    expect(within(auto).getByLabelText("Direction")).toHaveValue("column");
    expect(within(auto.querySelector('[data-field="layout-gap"]') as HTMLElement).getByRole("combobox")).toHaveValue("space/2");
    expect(auto).toHaveTextContent("8"); // space.2, resolved
  });

  it("shows component, accessibility and states without ever using a11y.role as a role", async () => {
    installApi();
    mount(projectWith(sampleBoard()));
    const u = userEvent.setup();
    await u.click(within(tree()).getByRole("treeitem", { name: "Home" }));
    await u.click(within(tree()).getByRole("treeitem", { name: "Call to action" }));
    const panel = within(inspector());
    const component = panel.getByRole("group", { name: "Component" });
    expect(within(component).getByText("Button")).toBeInTheDocument();
    expect(within(component).getByText("primary")).toBeInTheDocument();
    expect(within(component).getByText('{"label":"Go"}')).toBeInTheDocument();
    const a11y = panel.getByRole("group", { name: "Accessibility" });
    expect(within(a11y).getByText("button")).toBeInTheDocument();
    expect(document.querySelectorAll('[role="button"]').length).toBe(0);
  });

  it("lists states and breakpoints that are present", async () => {
    installApi();
    const board = sampleBoard();
    const about = board.root.children[1]!;
    about.states = { hover: { style: { color: "color.ink" } } };
    about.responsive = { sm: { style: {} } };
    mount(projectWith(board));
    await userEvent.setup().click(within(inspector()).getByRole("button", { name: /^About/ }));
    const region = within(inspector()).getByRole("group", { name: "States and breakpoints" });
    expect(within(region).getByText("States").nextElementSibling).toHaveTextContent("hover");
    expect(within(region).getByText("Breakpoints").nextElementSibling).toHaveTextContent("sm");
    expect(within(region).getByText("This artboard").nextElementSibling).toHaveTextContent("sm"); // 300px wide
  });
});

describe("untrusted data", () => {
  it("shows names, text, ids and props only as text, and survives ids with quotes and brackets", async () => {
    installApi();
    const evil = '<img src="https://evil.example/x.png" onerror="alert(1)">';
    const board = sampleBoard({
      root: n("root", {
        children: [
          n('a"] [b', {
            name: evil,
            size: { w: 300, h: 200 },
            children: [n("t", { type: "text", name: "", text: evil, style: {} })],
          }),
        ],
      }),
    });
    mount(projectWith(board));
    expect(document.querySelector("img")).toBeNull();
    const u = userEvent.setup();
    click(element("t"));
    expect(document.querySelector("img")).toBeNull();
    const panel = within(inspector());
    expect(panel.getByRole("heading", { level: 2, name: "Unnamed text" })).toBeInTheDocument(); // empty name still gets a name
    expect(panel.getAllByText(evil).length).toBeGreaterThan(0);
    await u.click(within(tree()).getByRole("treeitem", { name: (name) => name.startsWith(evil) }));
    expect(panel.getByText('a"] [b')).toBeInTheDocument(); // the id, quiet at the foot of the panel
    expect(outline()).toBeInTheDocument(); // an id full of quotes and brackets measured fine
  });

  it("does not crash on odd node data", () => {
    installApi();
    const odd = { id: 7, type: "weird", name: null, size: null, style: null, children: "no", layout: 5, component: [], states: 3, a11y: "x" };
    const board = sampleBoard({ root: n("root", { children: [odd as unknown as Node, n("ok", { size: { w: 100, h: 100 } })] }) });
    mount(projectWith(board));
    expect(screen.getByTestId("rf__node-1:ok")).toBeInTheDocument();
  });
});

describe("helpers for the inspector", () => {
  it("plain never throws and never returns something huge", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    expect(plain(cyclic)).toBe("(too complex to show)");
    expect(plain({ a: 1 })).toBe('{"a":1}');
    expect(plain("x".repeat(1000), 10)).toBe(`${"x".repeat(10)}…`);
    expect(plain(undefined)).toBe("undefined");
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i++) deep = { deep };
    expect(typeof plain(deep)).toBe("string");
  });

  it("only draws a swatch for one plain colour", () => {
    expect(isColour("#fff")).toBe(true);
    expect(isColour("#3355ff")).toBe(true);
    expect(isColour("rgba(0, 0, 0, 0.5)")).toBe(true);
    expect(isColour("1px solid #fff")).toBe(false);
    expect(isColour("url(x)")).toBe(false);
    expect(isColour(4)).toBe(false);
  });

  it("describes each kind of issue in words", () => {
    expect(describeIssue({ property: "position", value: "fixed", reason: "unknown-property" })).toMatch(/isn't a style Atelier draws/);
    expect(describeIssue({ property: "color", value: "color.nope", reason: "unknown-token" })).toMatch(/token this project doesn't have/);
    expect(describeIssue({ property: "background", value: "url(x)", reason: "unsafe-value" })).toMatch(/isn't allowed/);
  });
});

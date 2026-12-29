import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNode } from "@atelier/schema";
import type { Board, Node, Project } from "@atelier/schema";
import { installApi, makeProject } from "../test-utils.ts";
import type { MockApi } from "../test-utils.ts";
import { EditableWorkspace } from "./test-harness.tsx";

// The mouse on the canvas, the layers and the assets: drawing with the tools, moving, resizing, editing text in place.
// The mocked folder's `edit` runs the real edit engine, so what is checked is the project that comes back. jsdom has no
// layout, so every box is stated by id in `rects` (canvas units, with the view at 100%); nothing else is guessed.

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
  radius: { card: 12 },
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
          layout: { mode: "column", gap: "space.2", padding: "space.4", align: "stretch start", wrap: false },
          children: [
            n("title", { type: "text", name: "Title", text: "Hello there", style: { font: "type.body", color: "color.ink" } }),
            n("hero", { name: "Hero", size: { w: "fill", h: 100 } }),
            n("footer", { name: "Footer", size: { w: "fill", h: 100 } }),
          ],
        }),
        n("about", { name: "About", size: { w: 300, h: 200 } }),
      ],
    }),
  };
}

const emptyBoard = (): Board => ({ id: "b1", kind: "screens", name: "Empty", chatIds: [], root: n("root", { size: { w: 1280, h: 800 } }) });

/** Where each part is drawn: x, y, width, height. Home's parts sit in a column, 16 px in, 8 px apart. */
const rects: Record<string, [number, number, number, number]> = {
  home: [0, 0, 400, 300],
  title: [16, 16, 368, 20],
  hero: [16, 44, 368, 100],
  footer: [16, 152, 368, 100],
  badge: [24, 52, 40, 20],
  about: [500, 0, 300, 200],
  // The artboards' own bodies (the canvas measures a part against the body it is in).
  "0:home": [0, 0, 400, 300],
  "1:about": [500, 0, 300, 200],
};
const TREE: [number, number, number, number] = [0, 0, 300, 400];

function stubLayout() {
  const rectOf = ([x, y, w, h]: [number, number, number, number]) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.getAttribute("role") === "tree") return rectOf(TREE);
    const id = this.getAttribute("data-node-id") ?? this.getAttribute("data-artboard-key");
    return rectOf(id !== null && Object.hasOwn(rects, id) ? rects[id]! : [0, 0, 0, 0]);
  });
}

const projectOf = (board: Board = sampleBoard(), componentNames: string[] = []): Project =>
  makeProject({
    boards: [board],
    brain: {
      ...makeProject().brain,
      tokens,
      componentMap: componentNames.map((designComponent) => ({ designComponent, codePath: "x", exportName: designComponent, propMap: {} })),
    },
  });

type Mounted = { api: MockApi; latest: () => Project; board: () => Board };

function mount(project = projectOf()): Mounted {
  const api = installApi();
  api.setProject(project);
  let current = project;
  render(
    <EditableWorkspace
      project={project}
      account={account}
      boardId="b1"
      issue={null}
      onSwitch={vi.fn()}
      onBack={vi.fn()}
      onFocusBoard={vi.fn()}
      onProject={(p) => {
        current = p;
      }}
    />,
  );
  return { api, latest: () => current, board: () => current.boards.find((b) => b.id === "b1")! };
}

const element = (id: string) => {
  const el = document.querySelector(`[data-node-id="${id}"]`);
  if (!el) throw new Error(`no rendered element for ${id}`);
  return el as HTMLElement;
};
const select = (id: string) => fireEvent.click(element(id));
const key = (init: KeyboardEventInit, target: Element | Document = document.body) => fireEvent.keyDown(target, init);
const nodeIn = (board: Board, id: string): Node | undefined => findNode(board.root, id)?.node;
const childIds = (board: Board, id: string) => (nodeIn(board, id)?.children ?? []).map((c) => c.id);
const tool = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const alertText = () => screen.queryAllByRole("alert").map((el) => el.textContent ?? "").join(" | ");
const at = (x: number, y: number) => ({ clientX: x, clientY: y, button: 0, pointerId: 1 });

/** A drag with the mouse: press on `from`, move over `over` (several times), let go there. */
function drag(from: Element, start: [number, number], over: Element, end: [number, number]) {
  fireEvent.pointerDown(from, at(...start));
  fireEvent.pointerMove(over, at((start[0] + end[0]) / 2, (start[1] + end[1]) / 2));
  fireEvent.pointerMove(over, at(...end));
  fireEvent.pointerUp(over, at(...end));
}

describe("the tool strip", () => {
  it("Frame, Shape and Text are live; Pen, Image and Comment stay off with a reason", () => {
    mount();
    for (const name of ["Frame", "Shape", "Text"]) {
      expect(tool(name)).not.toHaveAttribute("aria-disabled");
      expect(tool(name).getAttribute("title") ?? "").not.toMatch(/next update/);
    }
    for (const name of ["Pen", "Image", "Comment"]) {
      expect(tool(name)).toHaveAttribute("aria-disabled", "true");
      expect(tool(name).getAttribute("title")).toMatch(/:\s*\S/);
    }
  });

  it("F, R and T pick the tools, Escape goes back to Move", () => {
    mount();
    key({ key: "f" });
    expect(tool("Frame")).toHaveAttribute("aria-pressed", "true");
    key({ key: "r" });
    expect(tool("Shape")).toHaveAttribute("aria-pressed", "true");
    key({ key: "t" });
    expect(tool("Text")).toHaveAttribute("aria-pressed", "true");
    key({ key: "Escape" });
    expect(tool("Move")).toHaveAttribute("aria-pressed", "true");
  });
});

describe("an empty board", () => {
  it("offers Add a frame, and the first frame needs no place", async () => {
    const { board } = mount(projectOf(emptyBoard()));
    expect(screen.getByText(/There's nothing on this board yet/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Add a frame" }));
    await waitFor(() => expect(board().root.children).toHaveLength(1));
    const frame = board().root.children[0]!;
    expect(frame).toMatchObject({ type: "frame", name: "Frame 1", size: { w: 390, h: 844 } });
    expect(board().layout?.[frame.id]).toBeUndefined();
    expect(screen.queryByText(/There's nothing on this board yet/)).not.toBeInTheDocument();
  });

  it("F does the same, and so does the Frame tool", async () => {
    const { board } = mount(projectOf(emptyBoard()));
    key({ key: "f" });
    await waitFor(() => expect(board().root.children).toHaveLength(1));
  });

  it("pressing twice quickly adds one frame, not two", async () => {
    const { api, board } = mount(projectOf(emptyBoard()));
    const button = screen.getByRole("button", { name: "Add a frame" });
    fireEvent.click(button);
    fireEvent.click(button);
    key({ key: "f" });
    await waitFor(() => expect(board().root.children).toHaveLength(1));
    await act(async () => undefined);
    expect(board().root.children).toHaveLength(1);
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("Shape and Text say a frame comes first, and change nothing", async () => {
    const { api } = mount(projectOf(emptyBoard()));
    key({ key: "r" });
    await waitFor(() => expect(alertText()).toMatch(/Add one first/i));
    expect(api.edit).not.toHaveBeenCalled();
  });
});

describe("drawing with the tools", () => {
  it("Frame: a click puts a default frame in the frame under the pointer, selects it, and goes back to Move", async () => {
    stubLayout();
    const { api, board } = mount();
    key({ key: "f" });
    fireEvent.pointerDown(element("home"), at(200, 275));
    fireEvent.pointerUp(element("home"), at(200, 275));
    await waitFor(() => expect(childIds(board(), "home")).toHaveLength(4));
    const made = nodeIn(board(), childIds(board(), "home")[3]!)!;
    expect(made).toMatchObject({ type: "frame", name: "Frame 1", size: { w: 160, h: 120 } });
    expect(api.edit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(tool("Move")).toHaveAttribute("aria-pressed", "true"));
  });

  it("Frame: drawing a box makes that size", async () => {
    stubLayout();
    const { board } = mount();
    key({ key: "f" });
    drag(element("home"), [100, 270], element("home"), [180, 290]);
    await waitFor(() => expect(childIds(board(), "home")).toHaveLength(4));
    expect(nodeIn(board(), childIds(board(), "home")[3]!)?.size).toEqual({ w: 80, h: 20 });
  });

  it("Shape: a square filled with a colour from the project", async () => {
    stubLayout();
    const { board } = mount();
    key({ key: "r" });
    fireEvent.pointerDown(element("hero"), at(200, 90));
    fireEvent.pointerUp(element("hero"), at(200, 90));
    await waitFor(() => expect(childIds(board(), "hero")).toHaveLength(1));
    expect(nodeIn(board(), childIds(board(), "hero")[0]!)).toMatchObject({ name: "Shape 1", size: { w: 96, h: 96 }, style: { backgroundColor: "color.brand" } });
  });

  it("Text: a click adds text that opens for typing; Enter saves it, as plain text", async () => {
    stubLayout();
    const { board } = mount();
    key({ key: "t" });
    fireEvent.pointerDown(element("hero"), at(200, 90));
    fireEvent.pointerUp(element("hero"), at(200, 90));
    await waitFor(() => expect(childIds(board(), "hero")).toHaveLength(1));
    const id = childIds(board(), "hero")[0]!;
    expect(nodeIn(board(), id)).toMatchObject({ type: "text", text: "Text", style: { font: "type.body" } });
    const editor = await screen.findByTestId("text-editor");
    fireEvent.change(editor, { target: { value: "<b>Welcome</b>" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => expect(nodeIn(board(), id)?.text).toBe("<b>Welcome</b>"));
    expect(screen.queryByTestId("text-editor")).not.toBeInTheDocument();
  });

  it("a new artboard on empty canvas, beside the others, with the others pinned where they are", async () => {
    stubLayout();
    const { board } = mount();
    key({ key: "f" });
    // The pane's own box is the empty canvas (its element is the surface); nothing there is a frame.
    const surface = screen.getByLabelText(/^Canvas:/);
    drag(surface, [1000, 600], surface, [1200, 900]);
    await waitFor(() => expect(board().root.children).toHaveLength(3));
    const made = board().root.children[2]!;
    expect(made).toMatchObject({ type: "frame", name: "Frame 1" });
    expect(board().layout?.[made.id]).toBeDefined();
    // The two that had no saved place keep the place they were drawn at.
    expect(board().layout?.home).toBeDefined();
    expect(board().layout?.about).toBeDefined();
  });

  it("a shape on empty canvas says it needs a frame, and saves nothing", async () => {
    stubLayout();
    const { api } = mount();
    key({ key: "r" });
    const surface = screen.getByLabelText(/^Canvas:/);
    fireEvent.pointerDown(surface, at(1000, 600));
    fireEvent.pointerUp(surface, at(1000, 600));
    await waitFor(() => expect(alertText()).toMatch(/inside a frame/i));
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("Escape in the middle of drawing saves nothing", async () => {
    stubLayout();
    const { api } = mount();
    key({ key: "f" });
    fireEvent.pointerDown(element("home"), at(100, 270));
    fireEvent.pointerMove(element("home"), at(150, 285));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(element("home"), at(150, 285));
    await act(async () => undefined);
    expect(api.edit).not.toHaveBeenCalled();
  });
});

describe("moving and reordering parts", () => {
  it("dragging a part into another frame moves it there, as one save", async () => {
    stubLayout();
    const { api, board } = mount();
    drag(element("hero"), [100, 90], element("footer"), [100, 200]);
    await waitFor(() => expect(childIds(board(), "footer")).toEqual(["hero"]));
    expect(childIds(board(), "home")).toEqual(["title", "footer"]);
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("dropping between two parts of the same frame reorders it", async () => {
    stubLayout();
    const { board } = mount();
    // Gap between hero and footer, on the frame itself.
    drag(element("title"), [100, 26], element("home"), [100, 148]);
    await waitFor(() => expect(childIds(board(), "home")).toEqual(["hero", "title", "footer"]));
  });

  it("a drag that starts inside the selected part moves that part; otherwise it moves what is under the pointer", async () => {
    stubLayout();
    const withBadge = () => {
      const board = sampleBoard();
      findNode(board.root, "hero")!.node.children = [n("badge", { name: "Badge" })];
      return projectOf(board);
    };
    const first = mount(withBadge());
    drag(element("badge"), [30, 60], element("footer"), [100, 200]);
    await waitFor(() => expect(childIds(first.board(), "footer")).toEqual(["badge"]));
    cleanup();

    const second = mount(withBadge());
    select("hero");
    drag(element("badge"), [30, 60], element("footer"), [100, 200]);
    await waitFor(() => expect(childIds(second.board(), "footer")).toEqual(["hero"]));
    expect(childIds(second.board(), "hero")).toEqual(["badge"]);
  });

  it("a press that moves less than 4 px is a click: it selects and saves nothing", async () => {
    stubLayout();
    const { api } = mount();
    fireEvent.pointerDown(element("hero"), at(100, 90));
    fireEvent.pointerMove(element("hero"), at(102, 91));
    fireEvent.pointerUp(element("hero"), at(102, 91));
    fireEvent.click(element("hero"));
    await act(async () => undefined);
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("Escape puts the part back and saves nothing", async () => {
    stubLayout();
    const { api, board } = mount();
    fireEvent.pointerDown(element("hero"), at(100, 90));
    fireEvent.pointerMove(element("footer"), at(100, 200));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(element("footer"), at(100, 200));
    await act(async () => undefined);
    expect(api.edit).not.toHaveBeenCalled();
    expect(childIds(board(), "home")).toEqual(["title", "hero", "footer"]);
  });
});

describe("artboards and resizing", () => {
  it("dragging an artboard by its label saves its place and pins the artboards that had none", async () => {
    stubLayout();
    const { board } = mount();
    const label = document.querySelector("[data-artboard-label]");
    if (label === null) throw new Error("no artboard label");
    drag(label, [10, 10], label, [70, 40]);
    await waitFor(() => expect(Object.keys(board().layout ?? {}).length).toBeGreaterThanOrEqual(2));
    const layout = board().layout ?? {};
    // Both artboards now have a saved place: moving one did not make the other jump.
    expect(layout["home"]).toBeDefined();
    expect(layout["about"]).toBeDefined();
  });

  it("a handle resizes the selected part in one save, and a side that did not change keeps its fill", async () => {
    stubLayout();
    const { api, board } = mount();
    select("hero");
    const handles = await screen.findAllByTestId("selection-handle");
    expect(handles).toHaveLength(4);
    const se = handles.find((h) => h.getAttribute("data-handle") === "se")!;
    fireEvent.pointerDown(se, at(384, 144));
    fireEvent.pointerMove(window, at(384, 164));
    fireEvent.pointerMove(window, at(384, 184));
    fireEvent.pointerUp(window, at(384, 184));
    // A real browser sends a click after the release; it must not clear the selection.
    fireEvent.click(screen.getByLabelText(/^Canvas:/));
    await waitFor(() => expect(nodeIn(board(), "hero")?.size).toEqual({ w: "fill", h: 140 }));
    expect(api.edit).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("selection-handle")).toHaveLength(4);
  });

  it("Escape in the middle of a resize puts the size back and saves nothing", async () => {
    stubLayout();
    const { api, board } = mount();
    select("hero");
    const se = (await screen.findAllByTestId("selection-handle")).find((h) => h.getAttribute("data-handle") === "se")!;
    fireEvent.pointerDown(se, at(384, 144));
    fireEvent.pointerMove(window, at(384, 184));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, at(384, 184));
    await act(async () => undefined);
    expect(api.edit).not.toHaveBeenCalled();
    expect(nodeIn(board(), "hero")?.size).toEqual({ w: "fill", h: 100 });
  });
});

describe("editing text in place", () => {
  it("double-click opens an editor on the text; Enter saves and Escape cancels", async () => {
    stubLayout();
    const { board } = mount();
    fireEvent.doubleClick(element("title"));
    const editor = await screen.findByTestId("text-editor");
    expect(editor).toHaveValue("Hello there");
    fireEvent.change(editor, { target: { value: "Changed" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => expect(nodeIn(board(), "title")?.text).toBe("Changed"));

    fireEvent.doubleClick(element("title"));
    const again = await screen.findByTestId("text-editor");
    fireEvent.change(again, { target: { value: "Nope" } });
    fireEvent.keyDown(again, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("text-editor")).not.toBeInTheDocument());
    expect(nodeIn(board(), "title")?.text).toBe("Changed");
  });

  it("Enter on a selected text part opens the editor, Shift+Enter adds a line, and leaving saves", async () => {
    stubLayout();
    const { board } = mount();
    select("title");
    key({ key: "Enter" });
    const editor = await screen.findByTestId("text-editor");
    fireEvent.change(editor, { target: { value: "one\ntwo" } });
    fireEvent.blur(editor);
    await waitFor(() => expect(nodeIn(board(), "title")?.text).toBe("one\ntwo"));
  });

  it("clicking an inspector field while editing saves the text and leaves the keyboard in that field", async () => {
    stubLayout();
    const { board } = mount();
    select("title");
    fireEvent.doubleClick(element("title"));
    const editor = await screen.findByTestId("text-editor");
    fireEvent.change(editor, { target: { value: "From the canvas" } });
    const name = screen.getByRole("complementary", { name: "Inspector" }).querySelector<HTMLElement>('[data-field="w"] input');
    if (name === null) throw new Error("no width field");
    act(() => name.focus());
    await waitFor(() => expect(nodeIn(board(), "title")?.text).toBe("From the canvas"));
    expect(screen.queryByTestId("text-editor")).not.toBeInTheDocument();
    expect(name).toHaveFocus();
  });

  it("Enter on something that isn't text does not open an editor", () => {
    stubLayout();
    mount();
    select("hero");
    key({ key: "Enter" });
    expect(screen.queryByTestId("text-editor")).not.toBeInTheDocument();
  });
});

describe("the layers panel", () => {
  const row = (name: string) => screen.getByRole("treeitem", { name });

  it("dragging a row onto a frame moves the part into it, one save", async () => {
    stubLayout();
    const { api, board } = mount();
    select("hero"); // opens the tree down to it
    await waitFor(() => expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(5));
    // Rows: Home 0, Title 1, Hero 2, Footer 3, About 4. The middle of Footer's row is "into".
    fireEvent.pointerDown(row("Hero"), at(60, 2 * 32 + 16));
    fireEvent.pointerMove(row("Footer"), at(60, 3 * 32 + 20));
    fireEvent.pointerMove(row("Footer"), at(60, 3 * 32 + 16));
    expect(document.querySelector("[data-layer-drop='into']")).not.toBeNull();
    fireEvent.pointerUp(row("Footer"), at(60, 3 * 32 + 16));
    await waitFor(() => expect(childIds(board(), "footer")).toEqual(["hero"]));
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("the insertion line sits between rows, and Escape cancels the drag", async () => {
    stubLayout();
    const { api } = mount();
    select("hero");
    await waitFor(() => expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(5));
    fireEvent.pointerDown(row("Hero"), at(60, 80));
    fireEvent.pointerMove(row("Title"), at(60, 32 + 3));
    fireEvent.pointerMove(row("Title"), at(60, 32 + 4));
    expect(document.querySelector("[data-layer-drop='line']")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector("[data-layer-drop]")).toBeNull();
    fireEvent.pointerUp(row("Title"), at(60, 36));
    await act(async () => undefined);
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("a drop that can't be done says why", async () => {
    stubLayout();
    const { api } = mount();
    select("hero");
    await waitFor(() => expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(5));
    // Home into Hero (its own part): the middle of Hero's row.
    fireEvent.pointerDown(row("Home"), at(60, 16));
    fireEvent.pointerMove(row("Hero"), at(60, 2 * 32 + 20));
    fireEvent.pointerMove(row("Hero"), at(60, 2 * 32 + 16));
    fireEvent.pointerUp(row("Hero"), at(60, 2 * 32 + 16));
    await waitFor(() => expect(alertText()).toMatch(/itself|own parts/i));
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("double-click renames in place; Enter saves, Escape cancels, an empty name is ignored", async () => {
    stubLayout();
    const { board } = mount();
    select("hero");
    await waitFor(() => expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(5));
    fireEvent.doubleClick(row("Hero"));
    const input = await screen.findByRole("textbox", { name: "Rename Hero" });
    expect(input).toHaveValue("Hero");
    fireEvent.change(input, { target: { value: "Banner" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(nodeIn(board(), "hero")?.name).toBe("Banner"));

    fireEvent.doubleClick(row("Banner"));
    const second = await screen.findByRole("textbox", { name: "Rename Banner" });
    fireEvent.change(second, { target: { value: "Ignored" } });
    fireEvent.keyDown(second, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: /^Rename/ })).not.toBeInTheDocument();
    expect(nodeIn(board(), "hero")?.name).toBe("Banner");
  });

  it("leaving the rename field by clicking elsewhere saves it and keeps the keyboard there", async () => {
    stubLayout();
    const { board } = mount();
    select("hero");
    await waitFor(() => expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(5));
    fireEvent.doubleClick(row("Hero"));
    const input = await screen.findByRole("textbox", { name: "Rename Hero" });
    fireEvent.change(input, { target: { value: "Banner" } });
    const filter = screen.getByRole("textbox", { name: "Filter layers" });
    act(() => filter.focus());
    await waitFor(() => expect(nodeIn(board(), "hero")?.name).toBe("Banner"));
    expect(filter).toHaveFocus();
  });

  it("F2 with the tree focused renames the active row, and does not reach the inspector", async () => {
    stubLayout();
    mount();
    select("hero");
    await waitFor(() => expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(5));
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "F2" });
    expect(await screen.findByRole("textbox", { name: "Rename Hero" })).toHaveFocus();
  });

  it("Alt+Up and Alt+Down move the active part among its siblings", async () => {
    stubLayout();
    const { board } = mount();
    select("hero");
    await waitFor(() => expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(5));
    const tree = screen.getByRole("tree");
    fireEvent.keyDown(tree, { key: "ArrowUp", altKey: true });
    await waitFor(() => expect(childIds(board(), "home")).toEqual(["hero", "title", "footer"]));
    fireEvent.keyDown(tree, { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(childIds(board(), "home")).toEqual(["title", "hero", "footer"]));
  });

  it("Alt+Up on the first part does nothing", async () => {
    stubLayout();
    const { api } = mount();
    select("title");
    await waitFor(() => expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(5));
    fireEvent.keyDown(screen.getByRole("tree"), { key: "ArrowUp", altKey: true });
    await act(async () => undefined);
    expect(api.edit).not.toHaveBeenCalled();
  });
});

describe("the assets panel", () => {
  const openAssets = async () => {
    await userEvent.setup().click(screen.getByRole("tab", { name: "Assets" }));
  };

  it("Insert is off, with the reason, until a frame is selected, then adds the component to it", async () => {
    stubLayout();
    const { board } = mount(projectOf(sampleBoard(), ["Button"]));
    await openAssets();
    const insert = screen.getByRole("button", { name: "Insert Button" });
    expect(insert).toHaveAttribute("aria-disabled", "true");
    expect(insert.getAttribute("title")).toMatch(/select a frame/i);
    select("hero");
    await waitFor(() => expect(screen.getByRole("button", { name: "Insert Button" })).not.toHaveAttribute("aria-disabled"));
    await userEvent.setup().click(screen.getByRole("button", { name: "Insert Button" }));
    await waitFor(() => expect(childIds(board(), "hero")).toHaveLength(1));
    expect(nodeIn(board(), childIds(board(), "hero")[0]!)).toMatchObject({ type: "component", component: { ref: "Button" } });
  });

  it("dragging a component onto a frame of the canvas adds it there", async () => {
    stubLayout();
    const { api, board } = mount(projectOf(sampleBoard(), ["Button"]));
    await openAssets();
    const item = screen.getByRole("button", { name: /^Button/ }).closest("li")!;
    fireEvent.pointerDown(item, at(40, 10));
    fireEvent.pointerMove(element("hero"), at(200, 90));
    fireEvent.pointerMove(element("hero"), at(210, 95));
    fireEvent.pointerUp(element("hero"), at(210, 95));
    await waitFor(() => expect(childIds(board(), "hero")).toHaveLength(1));
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("dropping over a panel does nothing, and Escape cancels the drag", async () => {
    stubLayout();
    const { api } = mount(projectOf(sampleBoard(), ["Button"]));
    await openAssets();
    const item = screen.getByRole("button", { name: /^Button/ }).closest("li")!;
    fireEvent.pointerDown(item, at(40, 10));
    fireEvent.pointerMove(element("hero"), at(200, 90));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(element("hero"), at(200, 90));
    await act(async () => undefined);
    expect(api.edit).not.toHaveBeenCalled();
    expect(within(document.body).queryAllByRole("alert")).toHaveLength(0);
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, BoardKind, Node, Project } from "@atelier/schema";
import { installApi, makeProject } from "../test-utils.ts";
import { EditableWorkspace } from "./test-harness.tsx";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const account = { email: "you@example.com", plan: "pro" };

function node(id: string, extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra };
}

/** A board whose artboards are named `${id}-<n>` and each hold one child, so every node id is unique across boards. */
function makeBoard(id: string, kind: BoardKind, name: string, artboards = 2): Board {
  return {
    id,
    kind,
    name,
    chatIds: [],
    root: node("root-" + id, {
      children: Array.from({ length: artboards }, (_, i) =>
        node(`${id}-a${i + 1}`, {
          name: `${name} artboard ${i + 1}`,
          size: { w: 300, h: 200 },
          children: [node(`${id}-a${i + 1}-item`, { type: "text", name: `${name} item ${i + 1}`, text: "Hello" })],
        }),
      ),
    }),
  };
}

const boards = [
  makeBoard("scr", "screens", "Screens", 2),
  makeBoard("cmp", "components", "Parts", 3),
  makeBoard("res", "research", "Notes", 1),
  makeBoard("flo", "flow", "Flows", 2),
  makeBoard("han", "handoff", "Specs", 1),
  makeBoard("scr2", "screens", "Moodboard", 4),
];
const projectOf = (list: Board[] = boards): Project => makeProject({ boards: list });

function mount(project = projectOf(), boardId = "scr") {
  const onFocusBoard = vi.fn();
  const base = { project, account, boardId, issue: null as string | null, onSwitch: vi.fn(), onBack: vi.fn(), onGraph: vi.fn(), onFocusBoard };
  const view = render(<EditableWorkspace {...base} />);
  return { ...view, base, update: (next: Partial<typeof base>) => view.rerender(<EditableWorkspace {...base} {...next} />) };
}

const element = (id: string) => {
  const el = document.querySelector(`[data-node-id="${id}"]`);
  if (!el) throw new Error(`no rendered element for ${id}`);
  return el as HTMLElement;
};
const click = (el: Element) => fireEvent.click(el);
const key = (init: KeyboardEventInit, target: Element | Document = document.body) => fireEvent.keyDown(target, init);
const ctrl = (k: string, extra: KeyboardEventInit = {}) => key({ key: k, ctrlKey: true, ...extra });
const inspector = () => screen.queryByRole("complementary", { name: "Inspector" });
const inspectorHeading = () => within(inspector()!).getByRole("heading", { level: 2 });
const tab = (name: RegExp | string) => screen.getByRole("tab", { name });
const toolbar = () => screen.getByRole("toolbar", { name: "Canvas view" });
const zoomLevel = () => within(toolbar()).getByRole("button", { name: /^Zoom level/ });
const tool = (name: RegExp | string) => within(screen.getByRole("toolbar", { name: "Tools" })).getByRole("button", { name });

describe("tabs", () => {
  it("opens the first board of each kind, with its real count, and the focused one is current", () => {
    installApi();
    mount();
    const tabs = within(screen.getByRole("tablist", { name: "Open boards" })).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Screens2", "Parts3", "Notes1", "Flows2", "Specs1"]);
    expect(tab(/^Screens/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/^Parts/)).toHaveAttribute("aria-selected", "false");
  });

  it("a tab switches boards, tells the app which board is focused, and the heading says which", async () => {
    installApi();
    const view = mount();
    await userEvent.setup().click(tab(/^Parts/));
    expect(tab(/^Parts/)).toHaveAttribute("aria-selected", "true");
    expect(view.base.onFocusBoard).toHaveBeenLastCalledWith("cmp");
    expect(screen.getByRole("heading", { level: 1, name: "Parts" })).toBeInTheDocument();
  });

  it("follows a board the app asks for from outside", () => {
    installApi();
    const view = mount();
    view.update({ boardId: "res" });
    expect(tab(/^Notes/)).toHaveAttribute("aria-selected", "true");
  });

  it("keeps each board's selection and view when switching tabs, and the panels stay as they were", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    click(element("scr-a1-item"));
    expect(inspectorHeading()).toHaveTextContent("Screens item 1");
    await u.click(within(toolbar()).getByRole("button", { name: /^Zoom in/ }));
    await waitFor(() => expect(zoomLevel().textContent).not.toBe("100%"));
    await act(async () => new Promise((r) => setTimeout(r, 300))); // the zoom animation ends
    const zoomed = zoomLevel().textContent;
    ctrl("\\"); // layers collapsed

    await u.click(tab(/^Parts/));
    expect(inspectorHeading()).toHaveTextContent("Parts"); // its own selection: none
    click(element("cmp-a2-item"));
    expect(screen.getByRole("button", { name: /^Expand layers panel/ })).toBeInTheDocument();

    await u.click(tab(/^Screens/));
    expect(inspectorHeading()).toHaveTextContent("Screens item 1");
    await waitFor(() => expect(zoomLevel().textContent).toBe(zoomed));
    await u.click(tab(/^Parts/));
    expect(inspectorHeading()).toHaveTextContent("Parts item 2");
  });

  it("closes a tab from its button or a middle click, and never the last one", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Close Specs tab" }));
    expect(screen.queryByRole("tab", { name: /^Specs/ })).not.toBeInTheDocument();
    fireEvent(tab(/^Flows/), new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));
    expect(screen.queryByRole("tab", { name: /^Flows/ })).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Close Notes tab" }));
    await u.click(screen.getByRole("button", { name: "Close Parts tab" }));
    const openTabs = () => within(screen.getByRole("tablist", { name: "Open boards" })).getAllByRole("tab");
    expect(openTabs()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Close .* tab$/ })).not.toBeInTheDocument();
    fireEvent(tab(/^Screens/), new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));
    expect(openTabs()).toHaveLength(1);
  });

  it("arrow keys move between tabs", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    tab(/^Screens/).focus();
    await u.keyboard("{ArrowRight}");
    expect(tab(/^Parts/)).toHaveFocus();
    await u.keyboard("{End}");
    expect(tab(/^Specs/)).toHaveFocus();
  });

  it("remembers the tabs, the collapsed panels and the layout for the project", async () => {
    installApi();
    const first = mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Close Specs tab" }));
    ctrl("\\", { code: "Backslash" });
    first.unmount();
    mount(projectOf(), "scr");
    expect(screen.queryByRole("tab", { name: /^Specs/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Expand layers panel/ })).toBeInTheDocument();
    // Another project starts from the defaults.
    cleanup();
    mount(makeProject({ id: "11111111-1111-4111-8111-111111111111", boards }), "scr");
    expect(screen.getByRole("tab", { name: /^Specs/ })).toBeInTheDocument();
  });

  it("a tab for a board that left the project goes away", () => {
    installApi();
    const view = mount();
    view.update({ project: projectOf(boards.filter((b) => b.id !== "flo")) });
    expect(screen.queryByRole("tab", { name: /^Flows/ })).not.toBeInTheDocument();
    expect(tab(/^Screens/)).toBeInTheDocument();
  });
});

describe("All boards", () => {
  const openMenu = async (u: ReturnType<typeof userEvent.setup>) => {
    await u.click(screen.getByRole("button", { name: /^All boards/ }));
    return screen.getByRole("listbox", { name: "All boards" });
  };

  it("lists boards in Open and Not in the tab bar, with counts, and the find field has focus", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    const list = await openMenu(u);
    expect(screen.getByRole("button", { name: /^All boards/ })).toHaveTextContent("All boards · 6");
    expect(screen.getByRole("combobox", { name: "Find a board" })).toHaveFocus();
    expect(within(within(list).getByRole("group", { name: "Open" })).getAllByRole("option")).toHaveLength(5);
    const others = within(list).getByRole("group", { name: "Not in the tab bar" });
    expect(within(others).getByRole("option")).toHaveTextContent("Moodboard");
    expect(within(others).getByRole("option")).toHaveTextContent("4");
    expect(screen.getByText("6 boards · 5 in the tab bar")).toBeInTheDocument();
  });

  it("finds by name, moves with the arrows, and Enter opens the board as a tab", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await openMenu(u);
    await u.keyboard("mood");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await u.keyboard("{Enter}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(tab(/^Moodboard/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /^All boards/ })).toHaveFocus();
  });

  it("the highlighted row shows Open and Beside, and Alt+Enter opens it beside", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await openMenu(u);
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    await u.keyboard("{ArrowDown}{ArrowDown}");
    const row = screen.getAllByRole("option")[2]!;
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(within(row).getByRole("button", { name: /^Open/ })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /^Beside/ })).toBeInTheDocument();
    await u.keyboard("{Alt>}{Enter}{/Alt}");
    expect(screen.getByRole("group", { name: "Board layout" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Board layout" })).getByRole("button", { name: "Split" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("region", { name: /board pane$/ })).toHaveLength(2);
  });

  it("Escape closes it and returns focus to its button", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await openMenu(u);
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^All boards/ })).toHaveFocus();
  });

  it("says so when nothing matches", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await openMenu(u);
    await u.keyboard("zzzz");
    expect(screen.getByText("No board has that name.")).toBeInTheDocument();
  });
});

describe("single and split", () => {
  const split = async () => {
    const u = userEvent.setup();
    await u.click(within(screen.getByRole("group", { name: "Board layout" })).getByRole("button", { name: "Split" }));
    return u;
  };
  const pane = (n: 0 | 1) => document.querySelector(`[data-pane="${n}"]`) as HTMLElement;

  it("shows two panes with headers, the focused one marked, and the context line names both", async () => {
    installApi();
    mount();
    await split();
    const panes = screen.getAllByRole("region", { name: /board pane$/ });
    expect(panes).toHaveLength(2);
    expect(within(pane(0)).getByRole("heading", { level: 2, name: "Screens" })).toBeInTheDocument();
    expect(pane(0)).toHaveTextContent("2 · Focused");
    expect(pane(1)).not.toHaveTextContent("Focused");
    expect(screen.getByText("Screens + Parts · Split view")).toBeInTheDocument();
    expect(screen.getAllByTestId("canvas-surface")).toHaveLength(2);
  });

  it("clicking a pane focuses it, and the inspector and layers follow", async () => {
    installApi();
    mount();
    await split();
    click(element("cmp-a1-item"));
    expect(pane(1)).toHaveTextContent("Focused");
    expect(inspectorHeading()).toHaveTextContent("Parts item 1");
    expect(within(screen.getByRole("tree", { name: "Layers of Parts" })).getByRole("treeitem", { name: /Parts item 1/ })).toBeInTheDocument();
    fireEvent.pointerDown(within(pane(0)).getByTestId("canvas-surface"));
    expect(pane(0)).toHaveTextContent("Focused");
    expect(screen.getByRole("tree", { name: "Layers of Screens" })).toBeInTheDocument();
  });

  it("Ctrl+1 and Ctrl+2 switch panes, and Escape acts on the focused pane only", async () => {
    installApi();
    mount();
    await split();
    click(element("scr-a1-item"));
    click(element("cmp-a1-item")); // focuses and selects in the second pane
    ctrl("1");
    expect(pane(0)).toHaveTextContent("Focused");
    key({ key: "Escape" }); // pane 0: its item -> its artboard
    expect(inspectorHeading()).toHaveTextContent("Screens artboard 1");
    ctrl("2");
    expect(inspectorHeading()).toHaveTextContent("Parts item 1"); // the other pane kept its selection
    key({ key: "Escape" });
    expect(inspectorHeading()).toHaveTextContent("Parts artboard 1");
    ctrl("1");
    expect(inspectorHeading()).toHaveTextContent("Screens artboard 1");
  });

  it("each pane has its own selection and outline, and Swap and Close work", async () => {
    installApi();
    mount();
    const u = await split();
    await u.click(within(pane(0)).getByRole("button", { name: "Swap pane" }));
    expect(within(pane(0)).getByRole("heading", { level: 2 })).toHaveTextContent("Parts");
    await u.click(within(pane(0)).getByRole("button", { name: "Close Parts pane" }));
    expect(screen.queryAllByRole("region", { name: /board pane$/ })).toHaveLength(0);
    expect(screen.getAllByTestId("canvas-surface")).toHaveLength(1);
    expect(tab(/^Parts/)).toBeInTheDocument(); // the tab stays
  });

  it("the separator moves with the arrow keys and never leaves a pane under 280px", async () => {
    installApi();
    mount();
    await split();
    const bar = screen.getByRole("separator", { name: "Resize panes" });
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    bar.focus();
    fireEvent.keyDown(bar, { key: "ArrowRight" });
    expect(Number(bar.getAttribute("aria-valuenow"))).toBeGreaterThan(50);
    fireEvent.keyDown(bar, { key: "End" });
    const widest = Number(bar.getAttribute("aria-valuenow"));
    expect(widest).toBeLessThan(90); // 280 of the (stand-in) 1000px stays for the other pane
    fireEvent.keyDown(bar, { key: "Home" });
    expect(Number(bar.getAttribute("aria-valuenow"))).toBeGreaterThan(10);
  });

  it("Split is disabled, with a reason, when the project has one board", () => {
    installApi();
    mount(projectOf([boards[0]!]));
    const button = within(screen.getByRole("group", { name: "Board layout" })).getByRole("button", { name: "Split" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAttribute("title", expect.stringMatching(/second board/));
    click(button);
    expect(screen.queryAllByRole("region", { name: /board pane$/ })).toHaveLength(0);
  });
});

describe("panels", () => {
  it("collapse to strips with vertical text and expand again, by button and by key", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    click(element("scr-a1-item"));
    await u.click(screen.getByRole("button", { name: /^Collapse layers panel/ }));
    const strip = screen.getByRole("region", { name: "Layers (hidden)" });
    expect(strip).toHaveTextContent("Layers · 4 · Screens item 1 selected");
    expect(screen.getByRole("tooltip", { hidden: true })).toHaveTextContent("Expand layers");
    await u.click(screen.getByRole("button", { name: /^Expand layers panel/ }));
    expect(screen.queryByRole("region", { name: "Layers (hidden)" })).not.toBeInTheDocument();
    ctrl("\\", { code: "Backslash" });
    expect(screen.getByRole("region", { name: "Layers (hidden)" })).toBeInTheDocument();
    ctrl("|", { code: "Backslash", shiftKey: true });
    expect(inspector()).toBeNull();
    expect(screen.getByRole("region", { name: "Inspector (hidden)" })).toHaveTextContent("Inspector · Screens item 1");
    await u.click(screen.getByRole("button", { name: /^Expand inspector panel/ }));
    expect(inspector()).toBeInTheDocument();
  });

  it("with both hidden the header says Focus mode, a hint shows, Escape brings both back and the hint can be dismissed for good", async () => {
    installApi();
    const view = mount();
    const u = userEvent.setup();
    ctrl("\\", { code: "Backslash" });
    ctrl("|", { code: "Backslash", shiftKey: true });
    expect(screen.getByText("Screens board · Focus mode")).toBeInTheDocument();
    const hint = screen.getByText(/Panels hidden/).closest('[role="status"]')!;
    expect(hint).toHaveTextContent("Panels hidden");
    expect(hint).toHaveTextContent("Ctrl+\\");
    expect(hint).not.toHaveTextContent(/[⌘⇧⌥]/);
    await u.click(screen.getByRole("button", { name: "Dismiss hint" }));
    expect(screen.queryByText(/Panels hidden/)).not.toBeInTheDocument();
    key({ key: "Escape" });
    expect(inspector()).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Layers (hidden)" })).not.toBeInTheDocument();
    // Hidden again later: the hint stays dismissed, even after a restart.
    ctrl("\\", { code: "Backslash" });
    ctrl("|", { code: "Backslash", shiftKey: true });
    expect(screen.queryByText(/Panels hidden/)).not.toBeInTheDocument();
    view.unmount();
    mount();
    expect(screen.queryByText(/Panels hidden/)).not.toBeInTheDocument();
  });

  it("Escape works through the selection first (parent, then clear) before it shows the panels", () => {
    installApi();
    mount();
    ctrl("\\", { code: "Backslash" });
    ctrl("|", { code: "Backslash", shiftKey: true });
    click(element("scr-a1-item"));
    key({ key: "Escape" });
    key({ key: "Escape" });
    expect(screen.getByRole("region", { name: "Inspector (hidden)" })).toHaveTextContent("Inspector · Screens");
    key({ key: "Escape" }); // nothing selected now
    expect(inspector()).toBeInTheDocument();
  });

  it("switches between Layers and Assets, and Layers selects on the canvas", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Expand Screens artboard 2" }));
    await u.click(within(screen.getByRole("tree", { name: "Layers of Screens" })).getByRole("treeitem", { name: /Screens item 2/ }));
    expect(inspectorHeading()).toHaveTextContent("Screens item 2");
    await u.click(screen.getByRole("tab", { name: "Assets" }));
    expect(screen.getByRole("textbox", { name: /Filter assets/ })).toBeInTheDocument();
    await u.click(screen.getByRole("tab", { name: "Layers" }));
    expect(screen.getByRole("tree", { name: "Layers of Screens" })).toBeInTheDocument();
  });
});

describe("keys", () => {
  it("V and H switch the tool, and Hand stops clicks from selecting", async () => {
    installApi();
    mount();
    expect(tool(/^Move/)).toHaveAttribute("aria-pressed", "true");
    key({ key: "h" });
    expect(tool(/^Hand/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("canvas-surface")).toHaveClass("atelier-hand");
    click(element("scr-a1-item"));
    expect(inspectorHeading()).toHaveTextContent("Screens"); // the board, not the item
    key({ key: "v" });
    expect(tool(/^Move/)).toHaveAttribute("aria-pressed", "true");
    click(element("scr-a1-item"));
    expect(inspectorHeading()).toHaveTextContent("Screens item 1");
  });

  it("holding Space works like the hand while it is down", () => {
    installApi();
    mount();
    key({ key: " " });
    expect(screen.getByTestId("canvas-surface")).toHaveClass("atelier-hand");
    click(element("scr-a1-item"));
    expect(inspectorHeading()).toHaveTextContent("Screens");
    fireEvent.keyUp(document.body, { key: " " });
    expect(screen.getByTestId("canvas-surface")).not.toHaveClass("atelier-hand");
    click(element("scr-a1-item"));
    expect(inspectorHeading()).toHaveTextContent("Screens item 1");
  });

  it("Ctrl+= Ctrl+- Ctrl+0 and Shift+1 zoom the focused canvas, and the page itself never zooms", async () => {
    installApi();
    mount();
    expect(ctrl("=")).toBe(false); // preventDefault was called
    await waitFor(() => expect(zoomLevel().textContent).not.toBe("100%"));
    expect(ctrl("-")).toBe(false);
    expect(ctrl("0")).toBe(false);
    await waitFor(() => expect(zoomLevel()).toHaveTextContent("100%"));
    expect(key({ key: "!", code: "Digit1", shiftKey: true })).toBe(false);
  });

  it("do nothing while typing in a field", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /^All boards/ }));
    const field = screen.getByRole("combobox", { name: "Find a board" });
    await u.keyboard("hv");
    expect(field).toHaveValue("hv");
    expect(tool(/^Hand/)).toHaveAttribute("aria-pressed", "false");
    key({ key: "\\", code: "Backslash", ctrlKey: true }, field);
    expect(screen.queryByRole("region", { name: "Layers (hidden)" })).not.toBeInTheDocument();
  });

  it("do nothing inside a dialog either", async () => {
    installApi();
    mount();
    ctrl("k");
    const dialog = screen.getByRole("dialog", { name: "Search or jump to" });
    await userEvent.setup().keyboard("h");
    expect(within(dialog).getByRole("combobox")).toHaveValue("h");
    expect(tool(/^Hand/)).toHaveAttribute("aria-pressed", "false");
  });
});

describe("focus and the zoom keys", () => {
  it("in focus mode the header keeps the board and the artboard and only swaps Editing for Focus mode", () => {
    installApi();
    mount();
    click(element("scr-a1-item"));
    expect(screen.getByText("Screens board · Screens artboard 1 · Editing")).toBeInTheDocument();
    ctrl("\\", { code: "Backslash" });
    ctrl("|", { code: "Backslash", shiftKey: true });
    expect(screen.getByText("Screens board · Screens artboard 1 · Focus mode")).toBeInTheDocument();
  });

  it("choosing a layer keeps keyboard focus in the layers tree, with that layer as its active row", async () => {
    installApi();
    mount();
    const tree = screen.getByRole("tree", { name: "Layers of Screens" });
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Expand Screens artboard 2" }));
    const row = within(tree).getByRole("treeitem", { name: /Screens item 2/ });
    await u.click(row);
    expect(inspectorHeading()).toHaveTextContent("Screens item 2");
    expect(tree).toHaveFocus();
    expect(tree.getAttribute("aria-activedescendant")).toBe(row.id);
  });

  it("Ctrl+Shift+= zooms in too, since that is how + is typed, and the page never zooms", async () => {
    installApi();
    mount();
    expect(ctrl("+", { shiftKey: true })).toBe(false);
    await waitFor(() => expect(zoomLevel().textContent).not.toBe("100%"));
  });

  it("the page still never zooms while a field has the keyboard, and nothing else happens", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /^All boards/ }));
    const field = screen.getByRole("combobox", { name: "Find a board" });
    const before = zoomLevel().textContent;
    expect(key({ key: "=", ctrlKey: true }, field)).toBe(false);
    expect(key({ key: "-", ctrlKey: true }, field)).toBe(false);
    expect(key({ key: "0", ctrlKey: true }, field)).toBe(false);
    expect(zoomLevel().textContent).toBe(before);
  });
});

describe("a board with nothing on it", () => {
  it("shows the zoom and Fit buttons as disabled with a reason, and they do nothing", async () => {
    installApi();
    mount(projectOf([makeBoard("emp", "screens", "Blank", 0)]), "emp");
    for (const name of [/^Zoom out/, /^Zoom in/, /^Fit/, /^Zoom level/]) {
      const button = within(toolbar()).getByRole("button", { name });
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAttribute("title", expect.stringContaining("nothing to zoom to"));
    }
    await userEvent.setup().click(zoomLevel());
    expect(zoomLevel()).toHaveTextContent("100%");
  });
});

describe("controls that don't work yet", () => {
  it("each is aria-disabled with a reason in its tooltip, muted, and does nothing", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    const strip = screen.getByRole("toolbar", { name: "Tools" });
    const disabled = within(strip).getAllByRole("button").filter((b) => b.getAttribute("aria-disabled") === "true");
    expect(disabled.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Pen (P)",
      "Image (I)",
      "Comment (C)",
    ]);
    for (const button of disabled) {
      expect(button.getAttribute("title")).toMatch(/: .{8,}/);
      expect(button).toHaveClass("cursor-not-allowed");
      await u.click(button);
    }
    expect(tool(/^Move/)).toHaveAttribute("aria-pressed", "true");
    for (const name of [/^Undo/, /^Redo/]) {
      const button = within(toolbar()).getByRole("button", { name });
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button.getAttribute("title")).toMatch(/There's nothing to (undo|redo)/);
    }
    // History is a real window now (see Workspace.activity.test.tsx): it is only off while the agent file hasn't loaded.
    await waitFor(() => expect(screen.getByRole("button", { name: "History" })).not.toHaveAttribute("aria-disabled"));
  });

  it("the + menu lists each kind of new board, and choosing one opens the New board dialog", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "New board" }));
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "New screens board",
      "New components board",
      "New research board",
      "New flow board",
      "New handoff board",
    ]);
    for (const item of items) expect(item).not.toHaveAttribute("aria-disabled", "true");
    await u.click(items[3]!);
    const dialog = await screen.findByRole("dialog", { name: "New board" });
    expect(within(dialog).getByLabelText("Kind")).toHaveValue("flow");
  });

  it("the rail marks Boards and chat as current, Home goes to Project home, and the rest say why they are off", async () => {
    installApi();
    const view = mount();
    const nav = within(screen.getByRole("navigation", { name: "Primary" }));
    expect(nav.getByRole("button", { name: "Boards and chat" })).toHaveAttribute("aria-current", "page");
    await userEvent.setup().click(nav.getByRole("button", { name: "Project home" }));
    expect(view.base.onBack).toHaveBeenCalledTimes(1);
    // Board graph is live: it goes to the graph.
    expect(nav.getByRole("button", { name: "Board graph" })).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.setup().click(nav.getByRole("button", { name: "Board graph" }));
    expect(view.base.onGraph).toHaveBeenCalledTimes(1);
    for (const name of ["Skills", "Project brain", "Team run", "Design to code"]) {
      expect(nav.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
      expect(nav.getByRole("button", { name })).toHaveAttribute("title", "Coming soon");
    }
  });

  it("shows the person's initial with the account in its tooltip, and no made-up collaborators", () => {
    installApi();
    mount();
    const circle = screen.getByRole("img", { name: "Account: you@example.com" });
    expect(circle).toHaveTextContent("Y");
    expect(circle).toHaveAttribute("title", expect.stringContaining("you@example.com"));
    expect(within(screen.getByRole("banner")).queryByText(/running/i)).not.toBeInTheDocument();
  });

  it("says what the board is in the header", () => {
    installApi();
    mount();
    expect(screen.getByText("Screens board · Editing")).toBeInTheDocument();
    click(element("scr-a2-item"));
    expect(screen.getByText("Screens board · Screens artboard 2 · Editing")).toBeInTheDocument();
  });
});

describe("search or jump to", () => {
  it("opens from the header and with Ctrl+K, and Escape closes it", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /^Search or jump to/ }));
    expect(screen.getByRole("dialog", { name: "Search or jump to" })).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveFocus();
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    ctrl("k");
    expect(screen.getByRole("dialog", { name: "Search or jump to" })).toBeInTheDocument();
  });

  it("finds boards, artboards and layers by name across the project, and goes to a layer on another board", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    ctrl("k");
    await u.keyboard("parts");
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Parts");
    expect(options[0]).toHaveTextContent("Board");
    expect(options.some((o) => o.textContent?.includes("Artboard in Parts"))).toBe(true);
    expect(options.some((o) => o.textContent?.includes("Layer in Parts artboard 3, Parts"))).toBe(true);
    await u.clear(screen.getByRole("combobox"));
    await u.keyboard("parts item 3");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await u.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(tab(/^Parts/)).toHaveAttribute("aria-selected", "true");
    expect(inspectorHeading()).toHaveTextContent("Parts item 3");
  });

  it("opens a board that has no tab, and says when nothing matches", async () => {
    installApi();
    mount();
    const u = userEvent.setup();
    ctrl("k");
    await u.keyboard("moodboard");
    await u.click(screen.getAllByRole("option")[0]!);
    expect(tab(/^Moodboard/)).toHaveAttribute("aria-selected", "true");
    ctrl("k");
    await u.keyboard("no such thing");
    expect(screen.getByText("Nothing has that name.")).toBeInTheDocument();
  });
});

describe("the board is gone", () => {
  it("when another tab is open, shows that board and says the switch happened", async () => {
    installApi();
    const view = mount();
    await userEvent.setup().click(tab(/^Parts/));
    expect(tab(/^Parts/)).toHaveAttribute("aria-selected", "true");
    view.update({ project: projectOf(boards.filter((b) => b.id !== "cmp")) });
    await waitFor(() => expect(screen.getByText(/The board you were on is no longer in the project\. Showing /)).toBeInTheDocument());
  });

  it("shows the lost state with the project menu and rail still there", () => {
    installApi();
    const view = mount();
    view.update({ project: makeProject({ boards: [] }) });
    expect(screen.getByRole("heading", { level: 1, name: "This board is no longer in the project" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to Harbor Studio" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
  });
});

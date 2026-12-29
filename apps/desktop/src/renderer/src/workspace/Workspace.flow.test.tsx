import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyBoardEdit, findNode, flowsOf } from "@atelier/schema";
import type { BoardOperation } from "@atelier/schema";
import type { Board, FlowEdge, Node, Project } from "@atelier/schema";
import { installApi, makeFlowProject, makeProject } from "../test-utils.ts";
import type { MockApi } from "../test-utils.ts";
import { EditableWorkspace } from "./test-harness.tsx";

// The Flows board as steps and arrows: what is drawn, the inspector, the arrows (by drag, by the picker, by keys), the
// step's screen, undo, and odd files. The mocked folder runs the real edit engine, so what is checked is the project
// that comes back and what was sent.

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const account = { email: "you@example.com", plan: "pro" };
const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });

type Mounted = { api: MockApi; latest: () => Project; board: () => Board; onFocusBoard: ReturnType<typeof vi.fn> };
function mount(project: Project = makeFlowProject(), boardId = "flows"): Mounted {
  const api = installApi();
  api.setProject(project);
  api.seedAgent({});
  let current = project;
  const onFocusBoard = vi.fn();
  render(<EditableWorkspace project={project} account={account} boardId={boardId} issue={null} onSwitch={vi.fn()} onBack={vi.fn()} onFocusBoard={onFocusBoard} onProject={(p) => (current = p)} />);
  return { api, latest: () => current, board: () => current.boards.find((b) => b.id === boardId)!, onFocusBoard };
}

const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const layers = () => screen.getByRole("complementary", { name: "Layers and assets" });
const toolbar = () => screen.getByRole("toolbar", { name: "Canvas view" });
const surface = () => screen.getByTestId("canvas-surface");
const card = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name},`) });
// Arrows on the canvas (the inspector lists the same arrows with the same names).
const arrow = (name: string | RegExp) => within(screen.getByTestId("canvas-surface")).getByRole("button", { name });
const edges = (board: Board): FlowEdge[] => board.flow?.edges ?? [];
const tab = (name: RegExp) => within(inspector()).getByRole("tab", { name });
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const nodeIn = (board: Board, id: string): Node | undefined => findNode(board.root, id)?.node;
const sentOps = (api: MockApi) => api.edit.mock.calls.map(([request]) => request);

describe("what the flow view draws", () => {
  it("draws the board as steps and arrows, with the real names and statuses", () => {
    mount();
    expect(surface()).toHaveAttribute("data-flow-view", "true");
    // Ten steps: eight in Buying and two in Account.
    expect(document.querySelectorAll("[data-flow-step]").length).toBe(10);
    expect(card("Pay")).toHaveAccessibleName("Pay, Designed");
    expect(card("Ask for help")).toHaveAccessibleName("Ask for help, Missing, Screen missing");
    expect(card("Empty basket")).toHaveAccessibleName("Empty basket, Designed, Dead end · no way on");
    expect(screen.queryByText(/In progress/)).not.toBeInTheDocument();
    // The legend is the key to the three kinds of line.
    const legend = screen.getByRole("group", { name: "Legend" });
    expect(legend).toHaveTextContent("Next step");
    expect(legend).toHaveTextContent("Returns");
    expect(legend).toHaveTextContent("To a missing screen");
  });

  it("names every arrow for a screen reader, with its label and kind", () => {
    mount();
    expect(arrow("Arrow from Pay to Card refused, labelled Refused")).toBeInTheDocument();
    expect(arrow("Return arrow from Card refused to Pay, labelled Other card")).toBeInTheDocument();
    expect(arrow("Arrow from Sign in to Basket")).toBeInTheDocument();
  });

  it("shows one warning pill for each warning, and the same number on the Checks tab and in the footer", async () => {
    mount();
    const pills = document.querySelectorAll("[data-flow-warning]");
    expect(pills.length).toBe(2);
    expect([...pills].map((p) => p.getAttribute("data-flow-warning")).sort()).toEqual(["Dead end · no way on", "Screen missing"]);
    expect(tab(/^Checks/)).toHaveTextContent("Checks2");
    await userEvent.setup().click(tab(/^Checks/));
    expect(within(inspector()).getByTestId("flow-footer")).toHaveTextContent("10 steps · 2 warnings");
    // Each flow says what it found, with names.
    expect(inspector()).toHaveTextContent("1 dead end: Empty basket");
    expect(inspector()).toHaveTextContent("Ask for help");
    expect(inspector()).toHaveTextContent("Every step can be reached");
  });

  it("names the layers tab Flows, filters steps, and counts steps and flows", () => {
    mount();
    expect(within(layers()).getByRole("tab", { name: "Flows" })).toBeInTheDocument();
    expect(within(layers()).queryByRole("tab", { name: "Layers" })).not.toBeInTheDocument();
    expect(within(layers()).getByRole("textbox", { name: "Filter steps" })).toBeInTheDocument();
    expect(within(layers()).getByTestId("flow-counts")).toHaveTextContent("10 steps · 2 flows");
    // A step is one row with nothing under it.
    expect(within(layers()).queryByRole("treeitem", { name: /Sign in label/ })).not.toBeInTheDocument();
  });

  it("shows the board's flows in the inspector when nothing is selected", () => {
    mount();
    expect(tab(/^Step$/)).toHaveAttribute("aria-selected", "true");
    expect(inspector()).toHaveTextContent("10 steps · 2 flows");
    expect(within(inspector()).getByRole("button", { name: /^Buying/ })).toHaveTextContent("8 steps · 2 warnings");
    expect(within(inspector()).getByRole("button", { name: /^Account/ })).toHaveTextContent("2 steps");
  });

  it("handles odd files: steps under the root, unknown arrow ends, repeated ids and a loop", () => {
    const board: Board = {
      id: "odd",
      kind: "flow",
      name: "Odd",
      chatIds: [],
      // No frame under the root, so the root is the one flow and these are its steps.
      root: n("oroot", { children: [n("a", { type: "text", name: "A" }), n("b", { type: "text", name: "B" }), n("b", { type: "text", name: "B again" }), n("__proto__", { type: "text", name: "Proto" })] }),
      flow: {
        edges: [
          { id: "e1", from: "a", to: "b" },
          { id: "e2", from: "b", to: "a", kind: "return" },
          { id: "e3", from: "a", to: "nowhere" },
          { id: "e1", from: "b", to: "__proto__" },
        ],
      },
    };
    mount(makeProject({ boards: [board] }), "odd");
    expect(surface()).toHaveAttribute("data-flow-view", "true");
    expect(screen.getByRole("button", { name: /^A,/ })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^B(,| again,)/ }).length).toBe(2);
    expect(screen.getByRole("button", { name: /^Proto,/ })).toBeInTheDocument();
    // The arrow to a step that is not there is not drawn; the others are.
    expect(screen.getByRole("button", { name: "Arrow from A to B" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /nowhere/ })).not.toBeInTheDocument();
  });
});

describe("a step", () => {
  it("shows its place in the flow, its screen, what leads in and out, and its checks", async () => {
    mount();
    fireEvent.click(card("Pay"));
    expect(tab(/^Step$/)).toHaveAttribute("aria-selected", "true");
    const i = within(inspector());
    expect(i.getByRole("heading", { level: 2 })).toHaveTextContent("Pay");
    expect(inspector()).toHaveTextContent("Step 4 of 8 · Buying");
    expect(i.getByRole("combobox", { name: "Screen" })).toHaveDisplayValue("pay · Screens");
    expect(i.getByRole("button", { name: "Open frame" })).not.toHaveAttribute("aria-disabled");
    const from = i.getByRole("group", { name: "Comes from" });
    expect(from).toHaveTextContent("Address");
    expect(from).toHaveTextContent("Other card");
    const to = i.getByRole("group", { name: "Goes to" });
    expect(to).toHaveTextContent("Thank you");
    expect(to).toHaveTextContent("Card refused");
    expect(i.getByRole("group", { name: "Flow checks" })).toHaveTextContent("Every step can be reached");
  });

  it("says Missing and why when no screen is linked, and Open frame says why it is off", () => {
    mount();
    fireEvent.click(card("Ask for help"));
    expect(within(inspector()).getByTestId("step-status")).toHaveTextContent("Missing: no screen is linked yet.");
    const open = within(inspector()).getByRole("button", { name: "Open frame" });
    expect(open).toHaveAttribute("aria-disabled", "true");
    expect(open).toHaveAttribute("title", "This step has no screen yet");
  });

  it("lists every screen of the screens boards and No screen yet, and links the one that is chosen", async () => {
    const { board } = mount();
    fireEvent.click(card("Ask for help"));
    const select = within(inspector()).getByRole("combobox", { name: "Screen" });
    const options = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(options[0]).toBe("No screen yet");
    expect(options.length).toBe(9);
    expect(options).toContain("pay refused · Screens");
    await userEvent.setup().selectOptions(select, "pay refused · Screens");
    await waitFor(() => expect(board().flow?.screens?.["st-help"]).toEqual({ boardId: "screens", nodeId: "pay-refused" }));
    // It now has a screen with content, so it is Designed: "Screen missing" goes. It leads nowhere, so it is a dead end now.
    await waitFor(() => expect(card("Ask for help")).toHaveAccessibleName("Ask for help, Designed, Dead end · no way on"));
    expect([...document.querySelectorAll("[data-flow-warning]")].map((p) => p.getAttribute("data-flow-warning"))).toEqual(["Dead end · no way on", "Dead end · no way on"]);
    expect(tab(/^Checks/)).toHaveTextContent("Checks2");
  });

  it("opens the screen it shows on its own board", async () => {
    const { onFocusBoard } = mount();
    fireEvent.click(card("Pay"));
    await userEvent.setup().click(within(inspector()).getByRole("button", { name: "Open frame" }));
    await waitFor(() => expect(onFocusBoard).toHaveBeenCalledWith("screens"));
  });

  it("goes to a neighbouring step when it is clicked in Comes from and Goes to", async () => {
    mount();
    fireEvent.click(card("Pay"));
    await userEvent.setup().click(within(within(inspector()).getByRole("group", { name: "Goes to" })).getByRole("button", { name: /^Thank you/ }));
    expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Thank you");
  });

  it("can be selected with the keyboard", async () => {
    mount();
    card("Basket").focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Basket");
  });

  it("is renamed in the inspector", async () => {
    const { board } = mount();
    fireEvent.click(card("Basket"));
    const u = userEvent.setup();
    await u.dblClick(within(inspector()).getByRole("heading", { level: 2 }));
    const input = within(inspector()).getByRole("textbox", { name: "Name" });
    await u.clear(input);
    await u.type(input, "Your basket{Enter}");
    await waitFor(() => expect(nodeIn(board(), "st-basket")?.name).toBe("Your basket"));
    await waitFor(() => expect(card("Your basket")).toBeInTheDocument());
  });
});

describe("arrows", () => {
  it("select with a click: the first tab is Arrow, with its label, kind and ends", async () => {
    mount();
    fireEvent.click(arrow("Arrow from Pay to Card refused, labelled Refused"));
    expect(tab(/^Arrow$/)).toHaveAttribute("aria-selected", "true");
    const i = within(inspector());
    expect(i.getByRole("textbox", { name: "Label" })).toHaveValue("Refused");
    expect(i.getByRole("combobox", { name: "Kind" })).toHaveDisplayValue("Next step");
    expect(i.getByRole("button", { name: /^From\s*Pay/ })).toBeInTheDocument();
    expect(i.getByRole("button", { name: /^To\s*Card refused/ })).toBeInTheDocument();
    expect(arrow("Arrow from Pay to Card refused, labelled Refused")).toHaveAttribute("aria-pressed", "true");
  });

  it("select with the keyboard, and Escape clears the selection", async () => {
    mount();
    const a = arrow("Arrow from Pay to Card refused, labelled Refused");
    a.focus();
    const u = userEvent.setup();
    await u.keyboard("{Enter}");
    expect(tab(/^Arrow$/)).toBeInTheDocument();
    await u.keyboard("{Escape}");
    await waitFor(() => expect(tab(/^Step$/)).toBeInTheDocument());
    expect(a).toHaveAttribute("aria-pressed", "false");
  });

  it("Delete removes the selected arrow, and one undo brings it back", async () => {
    const { board } = mount();
    const a = arrow("Arrow from Pay to Card refused, labelled Refused");
    fireEvent.click(a);
    a.focus();
    fireEvent.keyDown(a, { key: "Delete" });
    await waitFor(() => expect(edges(board()).some((e) => e.id === "edge-6")).toBe(false));
    expect(edges(board()).length).toBe(9);
    expect(screen.queryByRole("button", { name: "Arrow from Pay to Card refused, labelled Refused" })).not.toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(within(toolbar()).getByRole("button", { name: /^Undo/ }));
    await waitFor(() => expect(edges(board()).length).toBe(10));
    expect(edges(board()).find((e) => e.id === "edge-6")).toMatchObject({ from: "st-pay", to: "st-refused", label: "Refused" });
  });

  it("changes a label in one edit, and one undo puts the old words back", async () => {
    const { board, api } = mount();
    fireEvent.click(arrow("Arrow from Pay to Card refused, labelled Refused"));
    const u = userEvent.setup();
    const label = within(inspector()).getByRole("textbox", { name: "Label" });
    await u.clear(label);
    await u.type(label, "Card said no{Enter}");
    await waitFor(() => expect(edges(board()).find((e) => e.id === "edge-6")?.label).toBe("Card said no"));
    // Typing is not saving: one edit was sent for the whole label.
    expect(sentOps(api).length).toBe(1);
    expect(arrow("Arrow from Pay to Card refused, labelled Card said no")).toBeInTheDocument();
    await u.click(within(toolbar()).getByRole("button", { name: /^Undo/ }));
    await waitFor(() => expect(edges(board()).find((e) => e.id === "edge-6")?.label).toBe("Refused"));
  });

  it("an emptied label removes the words", async () => {
    const { board } = mount();
    fireEvent.click(arrow("Arrow from Pay to Card refused, labelled Refused"));
    const u = userEvent.setup();
    await u.clear(within(inspector()).getByRole("textbox", { name: "Label" }));
    await u.keyboard("{Enter}");
    await waitFor(() => expect(edges(board()).find((e) => e.id === "edge-6")).not.toHaveProperty("label"));
  });

  it("are added from the Goes to picker, which lists the flow's other steps without those already joined", async () => {
    const { board } = mount();
    fireEvent.click(card("Sign in"));
    const u = userEvent.setup();
    const picker = within(inspector()).getByRole("combobox", { name: "Add arrow to" });
    const names = within(picker).getAllByRole("option").map((o) => o.textContent);
    expect(names).not.toContain("Sign in");
    expect(names).not.toContain("Basket"); // already joined
    expect(names).not.toContain("Welcome back"); // another flow
    expect(names).toContain("Pay");
    await u.selectOptions(picker, "Pay");
    await u.click(within(inspector()).getByRole("button", { name: "Add arrow" }));
    await waitFor(() => expect(edges(board()).some((e) => e.from === "st-sign-in" && e.to === "st-pay")).toBe(true));
    // The new arrow is selected, so its label can be typed at once.
    await waitFor(() => expect(tab(/^Arrow$/)).toBeInTheDocument());
  });

  it("are added by dragging from a step's edge onto another step", async () => {
    const { board } = mount();
    const target = card("Pay");
    const original = document.elementFromPoint;
    document.elementFromPoint = () => target;
    try {
      fireEvent.click(card("Sign in"));
      const handle = screen.getByRole("button", { name: "Draw an arrow from Sign in" });
      fireEvent.pointerDown(handle, { button: 0, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(window, { clientX: 60, clientY: 40 });
      expect(screen.getByTestId("flow-rubber")).toBeInTheDocument();
      fireEvent.pointerUp(window, { clientX: 60, clientY: 40 });
      await waitFor(() => expect(edges(board()).some((e) => e.from === "st-sign-in" && e.to === "st-pay")).toBe(true));
      expect(screen.queryByTestId("flow-rubber")).not.toBeInTheDocument();
    } finally {
      document.elementFromPoint = original;
    }
  });

  it("a drag that ends on nothing, or on the same step, adds nothing", async () => {
    const { board, api } = mount();
    const original = document.elementFromPoint;
    document.elementFromPoint = () => document.body;
    try {
      const handle = screen.getByRole("button", { name: "Draw an arrow from Sign in" });
      fireEvent.pointerDown(handle, { button: 0 });
      fireEvent.pointerUp(window);
      document.elementFromPoint = () => card("Sign in");
      fireEvent.pointerDown(handle, { button: 0 });
      fireEvent.pointerUp(window);
      await flush();
      expect(edges(board()).length).toBe(10);
      expect(sentOps(api).length).toBe(0);
    } finally {
      document.elementFromPoint = original;
    }
  });

  it("will not draw a second arrow between the same two steps", async () => {
    const { api } = mount();
    const original = document.elementFromPoint;
    document.elementFromPoint = () => card("Basket");
    try {
      const handle = screen.getByRole("button", { name: "Draw an arrow from Sign in" });
      fireEvent.pointerDown(handle, { button: 0 });
      fireEvent.pointerUp(window);
      await screen.findByText(/already an arrow between those two steps/);
      expect(sentOps(api).length).toBe(0);
    } finally {
      document.elementFromPoint = original;
    }
  });
});

describe("deleting a step", () => {
  it("removes the arrows that touch it in the same save, and one undo brings them all back", async () => {
    const { board, api } = mount();
    fireEvent.click(card("Pay"));
    card("Pay").focus();
    fireEvent.keyDown(card("Pay"), { key: "Delete" });
    await waitFor(() => expect(nodeIn(board(), "st-pay")).toBeUndefined());
    // Pay had four arrows: from Address, to Thank you, to Card refused, and the return from Card refused.
    expect(edges(board()).map((e) => e.id).sort()).toEqual(["edge-1", "edge-10", "edge-2", "edge-5", "edge-8", "edge-9"]);
    expect(board().flow?.screens?.["st-pay"]).toBeUndefined();
    expect(sentOps(api).length).toBe(1);
    await userEvent.setup().click(within(toolbar()).getByRole("button", { name: /^Undo/ }));
    await waitFor(() => expect(nodeIn(board(), "st-pay")).toBeDefined());
    expect(edges(board()).length).toBe(10);
    expect(board().flow?.screens?.["st-pay"]).toEqual({ boardId: "screens", nodeId: "pay" });
  });
});

describe("adding a step", () => {
  it("the Add step button adds a step named Step N to the flow, in the shape of the others, and selects it", async () => {
    const { board } = mount();
    fireEvent.click(card("Sign in"));
    await userEvent.setup().click(screen.getByTestId("add-step"));
    await waitFor(() => expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Step 1"));
    const buying = nodeIn(board(), "buying")!;
    expect(buying.children.length).toBe(9);
    const added = buying.children[8]!;
    expect(added.name).toBe("Step 1");
    expect(added.size).toEqual({ w: 112, h: 76 });
    // It has no screen, so it is Missing; the other steps did not move.
    expect(card("Step 1")).toHaveAccessibleName(/^Step 1, Missing/);
    expect(buying.children.slice(0, 8).map((c) => c.id)).toEqual(["st-sign-in", "st-basket", "st-address", "st-pay", "st-done", "st-empty", "st-refused", "st-help"]);
  });

  it("a click with the Frame tool adds a step too, and the tool goes back to Move", async () => {
    const { board } = mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /^Frame/ }));
    fireEvent.click(card("Pay"));
    await waitFor(() => expect(nodeIn(board(), "buying")!.children.length).toBe(9));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Move/ })).toHaveAttribute("aria-pressed", "true"));
  });

  it("a board with nothing on it starts with a flow and a first step", async () => {
    const empty: Board = { id: "e", kind: "flow", name: "Empty flows", chatIds: [], root: n("eroot") };
    const { board } = mount(makeProject({ boards: [empty] }), "e");
    await userEvent.setup().click(screen.getByRole("button", { name: "Add a flow" }));
    await waitFor(() => expect(nodeIn(board(), "eroot")!.children.length).toBe(1));
    const flow = nodeIn(board(), "eroot")!.children[0]!;
    expect(flow.children.length).toBe(1);
    expect(flow.children[0]!.name).toBe("Step 1");
    await waitFor(() => expect(card("Step 1")).toBeInTheDocument());
  });
});

describe("tools", () => {
  it("Rectangle and Text are off on the flow view, with a reason", () => {
    mount();
    const rectangle = screen.getByRole("button", { name: /^Shape/ });
    const text = screen.getByRole("button", { name: /^Text/ });
    for (const b of [rectangle, text]) {
      expect(b).toHaveAttribute("aria-disabled", "true");
      expect(b.getAttribute("title")).toMatch(/flow view only has steps and arrows/i);
    }
    expect(screen.getByRole("button", { name: /^Frame/ })).not.toHaveAttribute("aria-disabled");
  });

  it("pressing a key for a tool that is off says why and leaves the tool alone", async () => {
    mount();
    fireEvent.keyDown(document.body, { key: "t" });
    await screen.findByText(/flow view only has steps and arrows/i);
    expect(screen.getByRole("button", { name: /^Move/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("the Assets panel's Insert is off with a flow reason", async () => {
    mount();
    await userEvent.setup().click(within(layers()).getByRole("tab", { name: "Assets" }));
    const insert = within(layers()).queryAllByRole("button", { name: /^Insert/ });
    for (const b of insert) expect(b).toHaveAttribute("aria-disabled", "true");
  });
});

const chipTexts = () => screen.getAllByTitle("Fill in the text. It is not sent until you press Send.").map((c) => c.textContent);

describe("the prompt bar", () => {
  it("is about the selected step, with starters in the flow's own words", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(700);
    mount();
    fireEvent.click(card("Pay"));
    const bar = screen.getByRole("group", { name: "Ask an agent to edit" });
    expect(bar).toHaveTextContent("Step: Pay");
    expect(chipTexts()).toEqual(["Suggest what comes next", "Check this step's screen", "Suggest a clearer name"]);
  });

  it("is about the board when nothing is selected", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(700);
    mount();
    expect(screen.getByRole("group", { name: "Ask an agent to edit" })).toHaveTextContent("Board: Flows");
    expect(chipTexts()).toEqual(["Look over the flows", "Find steps with no way on", "Suggest a missing step"]);
  });
});

describe("a Flows board with no arrows saved", () => {
  const plain = (): Project =>
    makeProject({ boards: [{ id: "f", kind: "flow", name: "Flow", chatIds: [], root: n("froot", { children: [n("start", { name: "Start", size: { w: 100, h: 100 } })] }) }] });

  it("stays the ordinary canvas, with a quiet line that turns the flow view on", async () => {
    mount(plain(), "f");
    expect(surface()).not.toHaveAttribute("data-flow-view");
    expect(within(layers()).getByRole("tab", { name: "Layers" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Draw arrows between steps" }));
    await waitFor(() => expect(surface()).toHaveAttribute("data-flow-view", "true"));
    expect(screen.queryByRole("button", { name: "Draw arrows between steps" })).not.toBeInTheDocument();
  });
});

describe("the engine's rule is the view's rule", () => {
  it("the steps and flows on screen are the engine's own", () => {
    const project = makeFlowProject();
    mount(project);
    const engine = flowsOf(project.boards.find((b) => b.id === "flows")!);
    const steps = engine.reduce((total, f) => total + f.steps.length, 0);
    expect(document.querySelectorAll("[data-flow-step]").length).toBe(steps);
    expect(within(layers()).getByTestId("flow-counts")).toHaveTextContent(`${steps} steps · ${engine.length} flows`);
  });
});

describe("the canvas contracts", () => {
  it("zooms from the toolbar and shows the percentage", async () => {
    mount();
    const level = () => within(toolbar()).getByRole("button", { name: /^Zoom level/ });
    await userEvent.setup().click(within(toolbar()).getByRole("button", { name: /^Zoom in/ }));
    await waitFor(() => expect(level().textContent).not.toBe("100%"));
  });

  it("the hand tool turns a drag into a pan, on the flow view too", () => {
    mount();
    expect(surface().className).not.toContain("atelier-hand");
    fireEvent.keyDown(document.body, { key: "h" });
    expect(surface().className).toContain("atelier-hand");
  });

  it("works in split view beside a board of screens", async () => {
    mount();
    await userEvent.setup().click(within(screen.getByRole("group", { name: "Board layout" })).getByRole("button", { name: "Split" }));
    const panes = await screen.findAllByTestId("canvas-surface");
    expect(panes.length).toBe(2);
    expect(panes.filter((p) => p.getAttribute("data-flow-view") === "true").length).toBe(1);
  });

  it("selects a step from the layers panel, and the same step is selected on the canvas and in the inspector", async () => {
    mount();
    await userEvent.setup().click(within(layers()).getByRole("treeitem", { name: /^Basket/ }));
    expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Basket");
    expect(within(inspector()).getByRole("combobox", { name: "Screen" })).toHaveDisplayValue("basket · Screens");
  });
});

describe("a suggestion on a step", () => {
  async function comparing() {
    const project = makeFlowProject();
    const ops: BoardOperation[] = [
      { op: "update_edge", id: "edge-6", label: "Declined" },
      { op: "add_edge", from: "st-address", to: "st-done", label: "Express" },
    ];
    const steps = applyBoardEdit(project, "flows", ops).steps;
    const api = installApi();
    api.setProject(project);
    api.seedAgent({ suggestions: [{ id: "s1", boardId: "flows", nodeId: "st-pay", title: "Say declined", reason: "Clearer", steps }] });
    let current = project;
    render(<EditableWorkspace project={project} account={account} boardId="flows" issue={null} onSwitch={vi.fn()} onBack={vi.fn()} onFocusBoard={vi.fn()} onProject={(p) => (current = p)} />);
    await screen.findByTestId("suggestion-marker");
    fireEvent.click(card("Pay"));
    const group = await screen.findByRole("group", { name: "Agent suggestion" });
    return { group, latest: () => current };
  }

  it("shows a marker on a step, and a card for the selected step", async () => {
    const { group } = await comparing();
    expect(group).toHaveTextContent("Say declined");
  });

  it("Compare draws the board as it would be, with the arrows that change marked, and nothing is saved", async () => {
    const { group, latest } = await comparing();
    await userEvent.setup().click(within(group).getByRole("button", { name: "Compare" }));
    await screen.findByTestId("preview-label");
    expect(surface()).toHaveAttribute("data-flow-view", "true");
    expect(arrow("Arrow from Pay to Card refused, labelled Declined")).toBeInTheDocument();
    expect(arrow("Arrow from Address to Thank you, labelled Express")).toBeInTheDocument();
    const changed = [...document.querySelectorAll("[data-changed='true']")].map((e) => e.getAttribute("aria-label"));
    expect(changed.sort()).toEqual(["Arrow from Address to Thank you, labelled Express", "Arrow from Pay to Card refused, labelled Declined"]);
    expect(screen.queryByTestId("add-step")).not.toBeInTheDocument();
    expect(edges(latest().boards.find((b) => b.id === "flows")!).find((e) => e.id === "edge-6")?.label).toBe("Refused");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("preview-label")).not.toBeInTheDocument());
    expect(arrow("Arrow from Pay to Card refused, labelled Refused")).toBeInTheDocument();
  });
});

describe("the flow view stays put", () => {
  it("stays the flow view when the last arrow is deleted, and undo brings it back", async () => {
    const project = makeFlowProject();
    const flows = project.boards.find((b) => b.id === "flows")!;
    flows.flow = { edges: [{ id: "only", from: "st-sign-in", to: "st-basket" }] };
    const { board } = mount(project);
    const a = arrow("Arrow from Sign in to Basket");
    fireEvent.click(a);
    a.focus();
    fireEvent.keyDown(a, { key: "Delete" });
    await waitFor(() => expect(board().flow).toBeUndefined());
    expect(surface()).toHaveAttribute("data-flow-view", "true");
    expect(document.querySelectorAll("[data-flow-step]").length).toBe(10);
    await userEvent.setup().click(within(toolbar()).getByRole("button", { name: /^Undo/ }));
    await waitFor(() => expect(edges(board()).length).toBe(1));
    expect(surface()).toHaveAttribute("data-flow-view", "true");
  });

  it("offers no resize handles on a selected step", () => {
    mount();
    fireEvent.click(card("Pay"));
    for (const h of document.querySelectorAll("[data-testid='selection-handle']")) expect(h.className).not.toContain("pointer-events-auto");
  });

  it("the inspector's Delete arrow removes the selected arrow", async () => {
    const { board } = mount();
    fireEvent.click(arrow("Arrow from Sign in to Basket"));
    await userEvent.setup().click(within(inspector()).getByRole("button", { name: "Delete arrow" }));
    await waitFor(() => expect(edges(board()).some((e) => e.id === "edge-1")).toBe(false));
    expect(edges(board()).length).toBe(9);
  });

  it("a whole flow selected in the layers shows its steps and checks in the inspector", async () => {
    mount();
    await userEvent.setup().click(within(layers()).getByRole("treeitem", { name: /^Account/ }));
    const i = within(inspector());
    expect(i.getByRole("heading", { level: 2 })).toHaveTextContent("Account");
    expect(inspector()).toHaveTextContent("2 steps · 0 warnings");
    expect(i.getByRole("button", { name: /Welcome back/ })).toBeInTheDocument();
  });
});

describe("a suggestion about a part inside a step", () => {
  it("is shown on the step: one marker on its card, and the card when the step is selected", async () => {
    const project = makeFlowProject();
    const api = installApi();
    api.setProject(project);
    api.seedAgent({ suggestions: [{ id: "s2", boardId: "flows", nodeId: "st-pay-name", title: "Shorter name", reason: "Reads better", steps: [] }] });
    render(<EditableWorkspace project={project} account={account} boardId="flows" issue={null} onSwitch={vi.fn()} onBack={vi.fn()} onFocusBoard={vi.fn()} onProject={() => undefined} />);
    expect((await screen.findAllByTestId("suggestion-marker")).length).toBe(1);
    fireEvent.click(card("Pay"));
    expect(await screen.findByRole("group", { name: "Agent suggestion" })).toHaveTextContent("Shorter name");
  });
});

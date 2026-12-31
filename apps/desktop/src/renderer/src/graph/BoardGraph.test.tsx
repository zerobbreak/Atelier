import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, BoardKind, BoardLink, Node, Project } from "@atelier/schema";
import { installApi, makeProject } from "../test-utils.ts";
import type { MockApi } from "../test-utils.ts";
import { GraphHarness, GRAPH_PATH } from "./test-utils.tsx";
import type { GraphHarnessProps } from "./test-utils.tsx";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const node = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
function board(id: string, kind: BoardKind, name: string, artboards = 2): Board {
  return {
    id,
    kind,
    name,
    chatIds: [],
    root: node("root-" + id, {
      children: Array.from({ length: artboards }, (_, i) => node(`${id}-a${i + 1}`, { name: `${name} ${i + 1}`, size: { w: 300, h: 200 } })),
    }),
  };
}

const boards = [
  board("res", "research", "Notes", 1),
  board("flo", "flow", "Flows", 2),
  board("scr", "screens", "Screens", 4),
  board("cmp", "components", "Parts", 3),
  board("han", "handoff", "Specs", 2),
];
const links: BoardLink[] = [
  { from: "res", to: "scr", kind: "references" },
  { from: "flo", to: "scr", kind: "uses" },
  { from: "scr", to: "han", kind: "exports" },
];
const projectOf = (extra: Partial<Project> = {}): Project => makeProject({ boards, links, ...extra });

function mount(project: Project = projectOf(), props: Partial<GraphHarnessProps> = {}, seed: Parameters<MockApi["seedAgent"]>[0] = {}) {
  const mock: MockApi = installApi();
  mock.setProject(project);
  mock.seedAgent(seed);
  const held = { project };
  const base = { onHome: vi.fn(), onSwitch: vi.fn(), onOpenBoard: vi.fn() };
  const view = render(<GraphHarness project={project} {...base} onProject={(p) => (held.project = p)} {...props} />);
  return { mock, view, base, latest: () => held.project };
}

const cardButton = (title: string) => within(screen.getByTestId("graph-surface")).getByRole("button", { name: new RegExp(`^${title}, `) });
// d3-zoom reads `event.view`, which user-event leaves empty on a mouse press inside the picture; a plain click is enough here.
const pick = (title: string) => fireEvent.click(cardButton(title));
const panel = () => screen.getByRole("complementary", { name: "Board inspector" });
const pills = () => screen.queryAllByRole("button", { name: /^Link: / });
const key = (init: KeyboardEventInit, target: Element | Document = document.body) => fireEvent.keyDown(target, init);

describe("the picture", () => {
  it("shows a card for every board at the artboard's places, with the count its tab shows", () => {
    mount();
    for (const [title, line] of [
      ["Notes", "1 cluster"],
      ["Flows", "2 flows"],
      ["Screens", "4 screens"],
      ["Parts", "3 components"],
      ["Specs", "2 frames"],
    ] as const) {
      const card = cardButton(title);
      expect(card).toHaveAccessibleName(expect.stringContaining(line));
    }
    const at = (title: string) => cardButton(title).closest(".react-flow__node") as HTMLElement;
    expect(at("Notes").style.transform).toContain("translate(64px, 152px)");
    expect(at("Flows").style.transform).toContain("translate(384px, 152px)");
    expect(at("Screens").style.transform).toContain("translate(704px, 92px)");
    expect(at("Parts").style.transform).toContain("translate(704px, 332px)");
    expect(at("Specs").style.transform).toContain("translate(424px, 552px)");
  });

  it("selects a card with a click or focus, shows it in the panel, and opens it with Enter or Open board", async () => {
    const { base } = mount();
    const u = userEvent.setup();
    expect(within(panel()).getByRole("heading", { level: 2 })).toHaveTextContent("5 boards");
    pick("Screens");
    expect(cardButton("Screens")).toHaveAttribute("aria-pressed", "true");
    expect(within(panel()).getByRole("heading", { level: 2 })).toHaveTextContent("Screens");
    expect(within(panel()).getByRole("region", { name: "Linked boards" })).toBeInTheDocument();
    await u.click(within(panel()).getByRole("button", { name: "Open board" }));
    expect(base.onOpenBoard).toHaveBeenCalledWith("scr", undefined);
    base.onOpenBoard.mockClear();
    cardButton("Flows").focus();
    await u.keyboard("{Enter}");
    expect(base.onOpenBoard).toHaveBeenCalledWith("flo", undefined);
  });

  it("filters by link kind, and says why All agents and Stale only are off", async () => {
    mount();
    const u = userEvent.setup();
    const bar = screen.getByRole("toolbar", { name: "Graph filters" });
    expect(within(bar).getByRole("button", { name: "All agents" })).toHaveAttribute("aria-disabled", "true");
    expect(within(bar).getByRole("button", { name: "All agents" })).toHaveAttribute("title", expect.stringMatching(/^Not available/));
    expect(within(bar).getByRole("switch", { name: "Stale only" })).toHaveAttribute("aria-disabled", "true");
    expect(within(bar).getByRole("switch", { name: "Stale only" })).toHaveAttribute("title", expect.stringMatching(/^Not available/));
    expect(screen.queryByText(/out of date/i)).not.toBeInTheDocument();
    expect(pills().length).toBe(3);
    await u.click(within(bar).getByRole("button", { name: "Uses" }));
    expect(within(bar).getByRole("button", { name: "Uses" })).toHaveAttribute("aria-pressed", "true");
    expect(pills().length).toBe(1);
  });

  it("has the zoom group, the legend and the overview map, and no Mac key symbols", () => {
    mount();
    const zoom = screen.getByRole("group", { name: "Zoom" });
    for (const name of ["Zoom in", "Zoom out", "Fit all", "Reset to 100 percent"]) expect(within(zoom).getByRole("button", { name })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "What the lines mean" })).toHaveTextContent(/References.*Uses.*Exports/);
    expect(screen.getByRole("img", { name: /overview/i })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[⌘⌥⇧⌃]/);
  });
});

describe("linking", () => {
  it("L opens the picker for the selected board, and Add link saves the kind that was chosen", async () => {
    const { mock, latest } = mount();
    const u = userEvent.setup();
    pick("Parts");
    key({ key: "l" });
    const dialog = await screen.findByRole("dialog", { name: "Link to another board" });
    await u.selectOptions(within(dialog).getByLabelText("To"), "Screens (screens)");
    await u.click(within(dialog).getByRole("radio", { name: /Uses/ }));
    await u.click(within(dialog).getByRole("button", { name: "Add link" }));
    await waitFor(() => expect(mock.edit).toHaveBeenCalledTimes(1));
    expect(mock.edit.mock.calls[0]![0].edit).toEqual({ type: "add-link", link: { from: "cmp", to: "scr", kind: "uses" } });
    await waitFor(() => expect(latest().links).toHaveLength(4));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getAllByRole("status").some((el) => el.textContent === "Linked: Parts uses Screens")).toBe(true);
  });

  it("turns off a kind that is already there between the two boards, with the reason", async () => {
    mount();
    const u = userEvent.setup();
    pick("Flows");
    key({ key: "L" });
    const dialog = await screen.findByRole("dialog", { name: "Link to another board" });
    await u.selectOptions(within(dialog).getByLabelText("To"), "Screens (screens)");
    const uses = within(dialog).getByRole("radio", { name: /Uses/ });
    expect(uses).toBeDisabled();
    expect(uses.closest("label")).toHaveAttribute("title", expect.stringContaining("already linked"));
    expect(within(dialog).getByRole("radio", { name: /References/ })).toBeChecked();
  });

  it("says what to do when L is pressed with nothing selected, and keeps out of the way while typing or in a dialog", async () => {
    mount();
    const u = userEvent.setup();
    key({ key: "l" });
    expect(await screen.findByText(/Pick a board first/)).toBeInTheDocument();
    // It is a note about this screen, not a failed save.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    pick("Parts");
    await u.click(screen.getByRole("button", { name: /Search or jump to/ }));
    const search = await screen.findByRole("dialog");
    const field = within(search).getByRole("combobox");
    await u.type(field, "l");
    expect(screen.queryByRole("dialog", { name: "Link to another board" })).not.toBeInTheDocument();
    key({ key: "l" }, field);
    expect(screen.queryByRole("dialog", { name: "Link to another board" })).not.toBeInTheDocument();
  });
});

describe("the chosen link", () => {
  it("stays the same link when an earlier one is removed", async () => {
    const { latest } = mount();
    const u = userEvent.setup();
    // Choose the third link (Screens exports Specs) from the list, then remove the first one (Notes references Screens).
    key({ key: "L", ctrlKey: true, shiftKey: true });
    const table = await screen.findByRole("region", { name: "Links between boards" });
    await u.click(within(table).getByRole("button", { name: /^Screens exports Specs/ }));
    expect(within(panel()).getByRole("region", { name: "Selected link" })).toHaveTextContent("Screens exports Specs");
    await u.click(within(table).getByRole("button", { name: /^Remove link: Notes references Screens/ }));
    await waitFor(() => expect(latest().links).toHaveLength(2));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Links between boards" })).getByRole("button", { name: /^Screens exports Specs/ })).toHaveAttribute("aria-pressed", "true"));
    expect(within(panel()).getByRole("region", { name: "Selected link" })).toHaveTextContent("Screens exports Specs");
  });
});

describe("keys and focus", () => {
  it("L works from a focused card, and picking a board in the search selects that board, not the one that had focus", async () => {
    mount();
    const u = userEvent.setup();
    act(() => cardButton("Parts").focus());
    expect(cardButton("Parts")).toHaveAttribute("aria-pressed", "true");
    key({ key: "l" }, cardButton("Parts"));
    expect(await screen.findByRole("dialog", { name: "Link to another board" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    key({ key: "k", ctrlKey: true }, cardButton("Parts"));
    const search = await screen.findByRole("dialog", { name: "Search or jump to" });
    await u.type(within(search).getByRole("combobox"), "Flows");
    await u.keyboard("{Enter}");
    await waitFor(() => expect(cardButton("Flows")).toHaveAttribute("aria-pressed", "true"));
    await waitFor(() => expect(cardButton("Flows")).toHaveFocus());
    expect(cardButton("Parts")).toHaveAttribute("aria-pressed", "false");
  });
});

describe("removing links, undo and redo", () => {
  it("removes a link exactly as the file has it, including the target part, and undo brings it back", async () => {
    const withTarget: BoardLink = { from: "res", to: "scr", kind: "references", targetNode: "scr-a1" };
    const { mock, latest } = mount(projectOf({ links: [withTarget, links[1]!] }));
    const u = userEvent.setup();
    pick("Notes");
    await u.click(within(panel()).getByRole("button", { name: /^Remove link: Notes references Screens/ }));
    await waitFor(() => expect(mock.edit).toHaveBeenCalledTimes(1));
    expect(mock.edit.mock.calls[0]![0].edit).toEqual({ type: "remove-link", link: withTarget });
    await waitFor(() => expect(latest().links).toHaveLength(1));
    key({ key: "z", ctrlKey: true });
    await waitFor(() => expect(mock.undo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(latest().links).toHaveLength(2));
    key({ key: "Z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(mock.redo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(latest().links).toHaveLength(1));
  });

  it("lists a link to a board that isn't there, with a Remove button and a note that undo can't bring it back", async () => {
    const odd: BoardLink[] = [{ from: "scr", to: "gone", kind: "uses" }, { from: "scr", to: "scr", kind: "references" }];
    const { mock, latest } = mount(projectOf({ links: odd }));
    const u = userEvent.setup();
    const broken = within(panel()).getByRole("region", { name: "Broken links" });
    expect(within(broken).getAllByText(/Undo can't bring this link back/)).toHaveLength(2);
    expect(pills().length).toBe(0);
    await u.click(within(broken).getAllByRole("button", { name: /^Remove link/ })[0]!);
    await waitFor(() => expect(mock.edit).toHaveBeenCalledTimes(1));
    expect(mock.edit.mock.calls[0]![0].edit).toEqual({ type: "remove-link", link: odd[0] });
    await waitFor(() => expect(latest().links).toHaveLength(1));
  });

  it("does not ask main to undo when there is nothing to undo", () => {
    const { mock } = mount();
    key({ key: "z", ctrlKey: true });
    expect(mock.undo).not.toHaveBeenCalled();
    expect(within(screen.getByRole("toolbar", { name: "Graph filters" })).getByRole("button", { name: /^Undo/ })).toHaveAttribute("aria-disabled", "true");
  });
});

describe("list view", () => {
  it("does everything the picture does, from the keyboard", async () => {
    const { base, mock, latest } = mount();
    const u = userEvent.setup();
    key({ key: "L", ctrlKey: true, shiftKey: true });
    const boardsTable = await screen.findByRole("region", { name: "Boards in the project" });
    expect(screen.queryByRole("group", { name: "Zoom" })).not.toBeInTheDocument();
    await u.click(within(boardsTable).getByRole("button", { name: "Screens" }));
    expect(within(panel()).getByRole("heading", { level: 2 })).toHaveTextContent("Screens");
    await u.click(within(boardsTable).getByRole("button", { name: "Open Specs" }));
    expect(base.onOpenBoard).toHaveBeenCalledWith("han", undefined);
    await u.click(within(boardsTable).getByRole("button", { name: "Link Parts to another board" }));
    const dialog = await screen.findByRole("dialog", { name: "Link to another board" });
    await u.click(within(dialog).getByRole("button", { name: "Add link" }));
    await waitFor(() => expect(mock.edit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(latest().links).toHaveLength(4));
    const linksTable = screen.getByRole("region", { name: "Links between boards" });
    await u.click(within(linksTable).getByRole("button", { name: /^Remove link: Flows uses Screens/ }));
    await waitFor(() => expect(latest().links).toHaveLength(3));
    key({ key: "z", ctrlKey: true });
    await waitFor(() => expect(mock.undo).toHaveBeenCalled());
    key({ key: "L", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Boards in the project" })).not.toBeInTheDocument());
  });
});

describe("odd data", () => {
  it("draws what it can from duplicate ids, links to itself, copies and missing boards without failing", () => {
    const dup = [board("a", "screens", "One"), board("a", "screens", "Two"), board("b", "flow", "x".repeat(400))];
    const odd: BoardLink[] = [
      { from: "a", to: "b", kind: "uses" },
      { from: "a", to: "b", kind: "uses" },
      { from: "b", to: "b", kind: "exports" },
      { from: "b", to: "ghost", kind: "references" },
    ];
    mount(projectOf({ boards: dup, links: odd }));
    expect(screen.getAllByRole("button", { name: /^One|^Two/ })).toHaveLength(2);
    expect(within(panel()).getByRole("region", { name: "Broken links" })).toBeInTheDocument();
  });

  it("copes with a hundred boards and hundreds of links", () => {
    const many = Array.from({ length: 100 }, (_, i) => board(`b${i}`, (["screens", "flow", "research", "components", "handoff"] as const)[i % 5]!, `Board ${i}`, 1));
    const lots: BoardLink[] = Array.from({ length: 400 }, (_, i) => ({ from: `b${i % 100}`, to: `b${(i * 7 + 1) % 100}`, kind: (["references", "uses", "exports"] as const)[i % 3]! }));
    mount(projectOf({ boards: many, links: lots }));
    expect(screen.getAllByRole("button", { name: /^Board \d+/ }).length).toBe(100);
  });
});

describe("the header and the rail", () => {
  it("goes back to Project home, and Boards and chat opens the board the workspace had", async () => {
    const { base } = mount(projectOf(), { lastBoardId: "cmp" });
    const u = userEvent.setup();
    const rail = within(screen.getByRole("navigation", { name: "Primary" }));
    expect(rail.getByRole("button", { name: "Board graph" })).toHaveAttribute("aria-current", "page");
    await u.click(rail.getByRole("button", { name: "Boards and chat" }));
    expect(base.onOpenBoard).toHaveBeenCalledWith("cmp");
    await u.click(rail.getByRole("button", { name: "Project home" }));
    expect(base.onHome).toHaveBeenCalledTimes(1);
    for (const name of ["Skills", "Project brain", "Team run", "Design to code"]) expect(rail.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
  });

  it("shows Agents here only for a request that is being worked on", async () => {
    const at = { createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", boardId: "scr", selection: null };
    mount(projectOf(), {}, {
      requests: [
        { ...at, id: "r1", text: "Tidy the cart", status: "working", by: "Claude Code" },
        { ...at, id: "r2", text: "Waiting one", status: "queued" },
      ],
    });
    pick("Screens");
    await waitFor(() => expect(within(panel()).getByRole("region", { name: "Agents here" })).toHaveTextContent("Claude Code"));
    expect(within(panel()).getByRole("region", { name: "Agents here" })).not.toHaveTextContent("Waiting one");
    pick("Parts");
    expect(within(panel()).queryByRole("region", { name: "Agents here" })).not.toBeInTheDocument();
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyBoardEdit, findNode } from "@atelier/schema";
import type { Board, BoardOperation, Node, Project } from "@atelier/schema";
import { installApi, makeProject } from "../test-utils.ts";
import type { MockApi, SeedSuggestion } from "../test-utils.ts";
import { EditableWorkspace } from "./test-harness.tsx";

// The Research board in the workspace: clusters and their notes, the cluster block in the inspector, the Links tab,
// "Show quotes only", Add note and Add a cluster. The mocked folder runs the real edit engine, so what is checked is
// the project that comes back and what was sent.

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const account = { email: "you@example.com", plan: "pro" };
const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
const text = (id: string, words: string, name = "Text"): Node => n(id, { type: "text", name, text: words, style: { font: "type.body", color: "color.ink" } });

const tokens = {
  color: { ink: { light: "#111111", dark: "#eeeeee" }, surface: { light: "#ffffff", dark: "#000000" } },
  space: { "2": 8, "4": 16 },
  radius: { card: 12 },
  type: { body: { family: "Inter, sans-serif", size: 14, weight: 400, lineHeight: 20 } },
};

const note = (id: string, quote: string, source: string): Node =>
  n(id, {
    name: `Note ${id}`,
    size: { w: 148, h: 80 },
    layout: { mode: "column", gap: "space.2", padding: "space.2", align: "stretch start", wrap: false },
    children: [text(`${id}-q`, quote, quote), text(`${id}-s`, source, source)],
  });

function researchBoard(extra: Node[] = []): Board {
  return {
    id: "r1",
    kind: "research",
    name: "Research",
    chatIds: [],
    root: n("rroot", {
      children: [
        n("c1", {
          name: "Refused cards",
          size: { w: 500, h: 300 },
          children: [
            text("c1-title", "Refused cards", "Title"),
            n("c1-notes", {
              name: "Notes",
              children: [note("n1", "It said no twice", "Ana"), note("n2", "I gave up", "Ben"), note("n3", "No reason shown", "Ana")],
            }),
          ],
        }),
        n("ref", { name: "Reference", size: { w: 300, h: 200 }, children: [text("ref-t", "Not a cluster")] }),
        ...extra,
      ],
    }),
  };
}
const flowBoard = (): Board => ({ id: "f1", kind: "flow", name: "Checkout flow", chatIds: [], root: n("froot", { children: [n("start", { name: "Start", size: { w: 100, h: 100 } })] }) });
const screens = (): Board => ({ id: "s1", kind: "screens", name: "Screens", chatIds: [], root: n("sroot", { children: [n("home", { name: "Home", size: { w: 300, h: 200 }, children: [text("t", "Hi")] })] }) });

const projectOf = (boards: Board[] = [researchBoard(), flowBoard(), screens()], links: Project["links"] = []): Project =>
  makeProject({ boards, links, brain: { ...makeProject().brain, tokens } });

type Mounted = { api: MockApi; project: Project; latest: () => Project; board: (id: string) => Board; onFocusBoard: ReturnType<typeof vi.fn> };
function mount(project: Project = projectOf(), boardId = "r1", seed: Parameters<MockApi["seedAgent"]>[0] = {}): Mounted {
  const api = installApi();
  api.setProject(project);
  api.seedAgent(seed);
  let current = project;
  const onFocusBoard = vi.fn();
  render(<EditableWorkspace project={project} account={account} boardId={boardId} issue={null} onSwitch={vi.fn()} onBack={vi.fn()} onFocusBoard={onFocusBoard} onProject={(p) => (current = p)} />);
  return { api, project, latest: () => current, board: (id) => current.boards.find((b) => b.id === id)!, onFocusBoard };
}

const element = (id: string) => {
  const el = document.querySelector(`[data-node-id="${id}"]`);
  if (!el) throw new Error(`no rendered element for ${id}`);
  return el as HTMLElement;
};
const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const nodeIn = (board: Board, id: string): Node | undefined => findNode(board.root, id)?.node;
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const labelOf = (id: string) => (document.querySelector(`[data-artboard-label$=":${id}"]`)?.textContent ?? "").replace(/\s+/g, " ").trim();
const tab = (name: RegExp) => within(inspector()).getByRole("tab", { name });

describe("clusters on the canvas", () => {
  it("label a cluster with its note count, and leave an artboard that is not a cluster alone", () => {
    mount();
    expect(labelOf("c1")).toBe("Refused cards · 3");
    expect(labelOf("ref")).toBe("Reference · 300 × 200");
  });

  it("show the cluster block and the Cluster, Links and Suggested tabs when a cluster is selected", () => {
    mount();
    fireEvent.click(element("c1"));
    expect(tab(/^Cluster$/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/^Links/)).toBeInTheDocument();
    expect(tab(/^Suggested/)).toBeInTheDocument();
    expect(within(inspector()).getByTestId("research-block")).toBeInTheDocument();
    expect(inspector()).toHaveTextContent("Cluster · 3 notes · 2 sources");
  });

  it("keep the normal inspector for an artboard with no notes", () => {
    mount();
    fireEvent.click(element("ref"));
    expect(within(inspector()).queryByTestId("research-block")).toBeNull();
    expect(tab(/^Design$/)).toBeInTheDocument();
  });

  it("show the layers footer as sources and notes", () => {
    mount();
    expect(screen.getByTestId("layers-footer-note")).toHaveTextContent("2 sources · 3 notes");
  });

  it("name the cluster in the prompt bar and offer starters for it", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(760); // a tall pane: the starters show
    mount();
    fireEvent.click(element("c1"));
    expect(screen.getByTitle("Cluster: Refused cards")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Summarise this cluster" })).toBeInTheDocument();
  });
});

describe("notes by source", () => {
  it("select the next note from that source each time and keep focus on the chip", async () => {
    mount();
    fireEvent.click(element("c1"));
    const chip = within(inspector()).getByRole("button", { name: /^Ana, 2 notes/ });
    const u = userEvent.setup();
    await u.click(chip);
    await waitFor(() => expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Note n1"));
    await u.click(within(inspector()).getByRole("button", { name: /^Ana, 2 notes/ }));
    await waitFor(() => expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Note n3"));
    await u.click(within(inspector()).getByRole("button", { name: /^Ana, 2 notes/ }));
    await waitFor(() => expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Note n1"));
    expect(document.activeElement).toBe(within(inspector()).getByRole("button", { name: /^Ana, 2 notes/ }));
  });

  it("edit a note's quote and source in the inspector, one edit each", async () => {
    const { api, board } = mount();
    fireEvent.click(element("n2"));
    const u = userEvent.setup();
    const quote = within(inspector()).getByRole("textbox", { name: "Quote" });
    await u.clear(quote);
    await u.type(quote, "Gave up fast");
    await u.tab();
    await waitFor(() => expect(nodeIn(board("r1"), "n2-q")?.text).toBe("Gave up fast"));
    const source = within(inspector()).getByRole("textbox", { name: "Source" });
    await u.clear(source);
    await u.type(source, "Cleo");
    await u.tab();
    await waitFor(() => expect(nodeIn(board("r1"), "n2-s")?.text).toBe("Cleo"));
    expect(api.edit).toHaveBeenCalledTimes(2);
  });

  it("say so when a note has no source, and still count it", async () => {
    const empty = researchBoard();
    nodeIn(empty, "n2-s")!.text = "";
    mount(projectOf([empty, flowBoard(), screens()]));
    expect(labelOf("c1")).toBe("Refused cards · 3");
    fireEvent.click(element("n2"));
    expect(within(inspector()).getByTestId("empty-source")).toBeInTheDocument();
    expect(inspector()).toHaveTextContent("Note · no source");
  });
});

describe("Add note", () => {
  it("adds a copy of the last note's shape with nothing written, in one edit and one undo, and opens the quote for typing", async () => {
    const { api, board } = mount();
    fireEvent.click(element("c1"));
    const u = userEvent.setup();
    await u.click(within(inspector()).getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(api.edit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(nodeIn(board("r1"), "c1-notes")!.children).toHaveLength(4));
    const added = nodeIn(board("r1"), "c1-notes")!.children[3]!;
    expect(added.id).not.toBe("n3");
    expect(added.children.map((c) => c.text)).toEqual(["", ""]);
    expect(added.size).toEqual({ w: 148, h: 80 });
    expect(added.layout).toEqual(nodeIn(board("r1"), "n3")!.layout);
    expect(JSON.stringify(added)).not.toContain("No reason shown");
    expect(JSON.stringify(added)).not.toContain("Ana");
    expect(labelOf("c1")).toBe("Refused cards · 4"); // an empty note still counts
    const editor = await screen.findByTestId("text-editor");
    fireEvent.keyDown(editor, { key: "Escape" }); // cancelling typing leaves the empty note, which still counts
    await waitFor(() => expect(screen.queryByTestId("text-editor")).toBeNull());
    expect(nodeIn(board("r1"), "c1-notes")!.children).toHaveLength(4);
    expect(labelOf("c1")).toBe("Refused cards · 4");
    expect(api.edit).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(nodeIn(board("r1"), "c1-notes")!.children).toHaveLength(3));
    expect(api.undo).toHaveBeenCalledTimes(1);
  });

  it("is off, with the reason, while quotes only is on", async () => {
    const { api } = mount();
    fireEvent.click(element("c1"));
    const u = userEvent.setup();
    await u.click(within(inspector()).getByRole("switch", { name: "Show quotes only" }));
    const add = within(inspector()).getByRole("button", { name: "Add note" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    expect(add.getAttribute("title")).toMatch(/quotes only/i);
    await u.click(add);
    expect(api.edit).not.toHaveBeenCalled();
  });
});

describe("Show quotes only", () => {
  it("is a view only: saves nothing, marks the quotes, says it is on, and turns off from the board", async () => {
    const { api } = mount();
    fireEvent.click(element("c1"));
    const u = userEvent.setup();
    await u.click(within(inspector()).getByRole("switch", { name: "Show quotes only" }));
    expect(screen.getByTestId("quotes-only-label")).toHaveTextContent("Showing quotes only");
    expect(element("n1-q")).toHaveAttribute("data-quote", "true");
    expect(element("n1-s")).not.toHaveAttribute("data-quote");
    expect(document.querySelector("[data-quotes-only]")).not.toBeNull();
    // selection still works while the filter is on
    fireEvent.click(element("n2"));
    expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Note n2");
    await u.click(within(screen.getByTestId("quotes-only-label")).getByRole("button", { name: "Show everything" }));
    expect(screen.queryByTestId("quotes-only-label")).toBeNull();
    expect(document.querySelector("[data-quotes-only]")).toBeNull();
    expect(element("n1-q")).not.toHaveAttribute("data-quote");
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("is not written to local storage", async () => {
    mount();
    fireEvent.click(element("c1"));
    await userEvent.setup().click(within(inspector()).getByRole("switch", { name: "Show quotes only" }));
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/quotes/i);
  });
});

describe("the Links tab", () => {
  const links: Project["links"] = [
    { from: "r1", to: "f1", kind: "references" },
    { from: "s1", to: "r1", kind: "uses" },
    { from: "s1", to: "f1", kind: "exports" },
  ];

  it("lists only this board's links, counts them, and Open goes to the other board", async () => {
    const { onFocusBoard } = mount(projectOf(undefined, links));
    fireEvent.click(element("c1"));
    expect(tab(/^Links\s*2/)).toBeInTheDocument();
    await userEvent.setup().click(tab(/^Links/));
    const list = await within(inspector()).findByTestId("links-list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(list).toHaveTextContent("Checkout flow");
    expect(list).toHaveTextContent("Screens");
    await userEvent.setup().click(within(list).getByRole("button", { name: "Open Checkout flow" }));
    await waitFor(() => expect(onFocusBoard).toHaveBeenCalledWith("f1"));
  });

  it("says so when there are none, and a link to a missing board can't be opened", async () => {
    mount(projectOf(undefined, []));
    fireEvent.click(element("c1"));
    await userEvent.setup().click(tab(/^Links/));
    expect(inspector()).toHaveTextContent("This board has no links to other boards.");
    cleanup();
    mount(projectOf(undefined, [{ from: "r1", to: "gone", kind: "references" }]));
    fireEvent.click(element("c1"));
    await userEvent.setup().click(tab(/^Links/));
    expect(within(inspector()).getByRole("button", { name: "Open the linked board" })).toHaveAttribute("aria-disabled", "true");
  });

  it("goes back to the Design tab on a board that has no Links tab", async () => {
    mount(projectOf(undefined, links));
    fireEvent.click(element("c1"));
    await userEvent.setup().click(tab(/^Links/));
    cleanup();
    mount(projectOf(undefined, links), "s1");
    fireEvent.click(element("home"));
    expect(tab(/^Design$/)).toHaveAttribute("aria-selected", "true");
  });
});

describe("the Summary", () => {
  it("says a request can ask for one when nothing is pending, and invents nothing", () => {
    mount();
    fireEvent.click(element("c1"));
    expect(inspector()).toHaveTextContent("There is no summary yet. A request can ask for one");
    expect(screen.queryByTestId("summary-list")).toBeNull();
  });

  it("shows a pending suggestion for this cluster, and none for a part outside it", async () => {
    const project = projectOf();
    const steps = (nodeId: string, name: string) => applyBoardEdit(project, "r1", [{ op: "update", nodeId, set: { name } } as BoardOperation]).steps;
    const s = (id: string, nodeId: string, name: string): SeedSuggestion => ({ id, boardId: "r1", nodeId, title: `Rename to ${name}`, reason: "Clearer", steps: steps(nodeId, name) });
    mount(project, "r1", { suggestions: [s("s1", "c1", "Refusals"), s("s2", "ref", "Elsewhere")] });
    await flush();
    fireEvent.click(element("c1"));
    const list = await screen.findByTestId("summary-list");
    expect(list).toHaveTextContent("Rename to Refusals");
    expect(list).not.toHaveTextContent("Elsewhere");
  });
});

describe("an empty Research board", () => {
  const emptyProject = (): Project =>
    projectOf([{ id: "r1", kind: "research", name: "Research", chatIds: [], root: n("rroot", { children: [] }) }, flowBoard()]);

  it("says there is nothing yet and adds a cluster in one edit with the project's own tokens", async () => {
    const { api, board } = mount(emptyProject());
    expect(screen.getByText("There are no clusters on this board yet")).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Add a cluster" }));
    await waitFor(() => expect(api.edit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(board("r1").root.children).toHaveLength(1));
    const json = JSON.stringify(board("r1").root);
    expect(json).toMatch(/color\.ink|space\./);
    expect(json).not.toMatch(/#[0-9a-f]{3,6}/i);
    await waitFor(() => expect(labelOf(board("r1").root.children[0]!.id)).toMatch(/· 1$/));
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(board("r1").root.children).toHaveLength(0));
    expect(api.undo).toHaveBeenCalledTimes(1);
  });

  it("does not add two clusters on a double press", async () => {
    const { api } = mount(emptyProject());
    const button = screen.getByRole("button", { name: "Add a cluster" });
    fireEvent.click(button);
    fireEvent.click(button);
    await flush();
    expect(api.edit).toHaveBeenCalledTimes(1);
  });
});

describe("odd trees", () => {
  it("handles hostile ids and a very long quote without breaking", async () => {
    const odd = researchBoard([]);
    const holder = nodeIn(odd, "c1-notes")!;
    holder.children.push(note("__proto__", "x".repeat(5000), "constructor"));
    mount(projectOf([odd, flowBoard(), screens()]));
    expect(labelOf("c1")).toBe("Refused cards · 4");
    fireEvent.click(element("c1"));
    expect(within(inspector()).getByRole("button", { name: /^constructor, 1 note/ })).toBeInTheDocument();
  });

  it("copes with hundreds of notes", () => {
    const odd = researchBoard([]);
    const holder = nodeIn(odd, "c1-notes")!;
    for (let i = 0; i < 300; i++) holder.children.push(note(`m${i}`, `Quote ${i}`, `Person ${i % 7}`));
    mount(projectOf([odd, flowBoard(), screens()]));
    expect(labelOf("c1")).toBe("Refused cards · 303");
  });
});

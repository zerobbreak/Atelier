import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNode } from "@atelier/schema";
import type { Board, Node, Project } from "@atelier/schema";
import { installApi, makeProject } from "../test-utils.ts";
import type { MockApi } from "../test-utils.ts";
import { EditableWorkspace } from "./test-harness.tsx";

// Components on the canvas and in the workspace: instances draw the component, the inspector's instance section and
// Detach, the Components board's variant sheet, editing one state, Used by / Usage, and the Assets groups. The mocked
// folder runs the real edit engine, so what is checked is the project that comes back and what was sent.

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
  color: { ink: { light: "#111111", dark: "#eeeeee" }, brand: { light: "#3355ff", dark: "#99aaff" }, sand: { light: "#f5efe6", dark: "#222222" } },
  space: { "2": 8, "4": 16 },
  radius: { card: 12 },
  type: { body: { family: "Inter, sans-serif", size: 14, weight: 400, lineHeight: 20 } },
};

const label = (id: string, text: string) => n(id, { type: "text", name: "Label", text, style: { font: "type.body", color: "color.ink" } });

function componentsBoard(): Board {
  return {
    id: "c1",
    kind: "components",
    name: "Components",
    chatIds: [],
    root: n("croot", {
      children: [
        n("btn", {
          name: "Button / Primary",
          layout: { mode: "column", gap: "space.2", padding: "space.4", align: "stretch start", wrap: false },
          children: [
            n("btn-md", {
              name: "md",
              size: { w: 112, h: 44 },
              style: { backgroundColor: "color.brand" },
              states: { hover: { style: { backgroundColor: "color.ink" } }, disabled: { style: { opacity: 0.4 } } },
              children: [label("btn-md-label", "Label")],
            }),
            n("btn-lg", { name: "lg", size: { w: 140, h: 52 }, style: { backgroundColor: "color.brand" }, children: [label("btn-lg-label", "Label")] }),
          ],
        }),
        n("btn2", {
          name: "Button / Secondary",
          children: [n("btn2-md", { name: "md", size: { w: 112, h: 44 }, style: { backgroundColor: "color.sand" }, children: [label("btn2-md-label", "Label")] })],
        }),
        n("field", {
          name: "Input / Text",
          children: [n("field-md", { name: "md", size: { w: 196, h: 36 }, states: { focus: { style: { opacity: 0.9 } } }, children: [label("field-md-label", "Value")] })],
        }),
      ],
    }),
  };
}

function screensBoard(): Board {
  return {
    id: "b1",
    kind: "screens",
    name: "Screens",
    chatIds: [],
    root: n("sroot", {
      children: [
        n("home", {
          name: "Home",
          size: { w: 400, h: 300 },
          children: [
            n("cta1", { type: "component", name: "Buy", text: "Buy now", component: { ref: "Button / Primary", variant: "md", props: { tone: "x" } }, size: { w: "fill", h: 44 } }),
            n("cta2", { type: "component", name: "Wide", text: "Go", component: { ref: "Button / Primary", variant: "lg" }, size: { w: "fill", h: 52 } }),
            n("bad", { type: "component", name: "Lost", text: "Lost", component: { ref: "Nothing here", variant: "md" } }),
          ],
        }),
      ],
    }),
  };
}

function handoffBoard(): Board {
  return {
    id: "h1",
    kind: "handoff",
    name: "Handoff",
    chatIds: [],
    root: n("hroot", {
      children: [n("spec", { name: "Spec", size: { w: 300, h: 100 }, children: [n("cta3", { type: "component", name: "Again", text: "Again", component: { ref: "Button / Primary", variant: "md" } })] })],
    }),
  };
}

const projectOf = (): Project => makeProject({ boards: [screensBoard(), componentsBoard(), handoffBoard()], brain: { ...makeProject().brain, tokens } });

type Mounted = { api: MockApi; latest: () => Project; board: (id: string) => Board };

function mount(boardId: string, project = projectOf()): Mounted {
  const api = installApi();
  api.setProject(project);
  let current = project;
  render(
    <EditableWorkspace
      project={project}
      account={account}
      boardId={boardId}
      issue={null}
      onSwitch={vi.fn()}
      onBack={vi.fn()}
      onFocusBoard={vi.fn()}
      onProject={(p) => {
        current = p;
      }}
    />,
  );
  return { api, latest: () => current, board: (id) => current.boards.find((b) => b.id === id)! };
}

const element = (id: string) => {
  const el = document.querySelector(`[data-node-id="${id}"]`);
  if (!el) throw new Error(`no rendered element for ${id}`);
  return el as HTMLElement;
};
const cell = (variantId: string, state: string) => {
  const el = document.querySelector(`[data-sheet-cell="${variantId}"][data-sheet-state="${state}"]`);
  if (!el) throw new Error(`no cell ${variantId}/${state}`);
  return el as HTMLElement;
};
const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const field = (id: string) => {
  const el = inspector().querySelector(`[data-field="${id}"]`);
  if (!el) throw new Error(`no field ${id}`);
  return el as HTMLElement;
};
const nodeIn = (board: Board, id: string): Node | undefined => findNode(board.root, id)?.node;
const key = (init: KeyboardEventInit, target: Element | Document = document.body) => fireEvent.keyDown(target, init);

describe("instances", () => {
  it("draw the component they point at, with their own label, and keep a placeholder when nothing matches", () => {
    mount("b1");
    const cta = element("cta1");
    expect(cta).toHaveTextContent("Buy now");
    expect(cta).not.toHaveTextContent("Button / Primary");
    expect(cta.querySelector("[data-node-id]")).toBeNull(); // the parts inside are not selectable parts
    expect(element("bad")).toHaveTextContent("Nothing here");
  });

  it("show the component, variant and label in the inspector, and say why one can't be drawn under Problems", () => {
    mount("b1");
    fireEvent.click(element("cta1"));
    expect(field("component-name")).toHaveTextContent("Button / Primary");
    expect(within(field("component-variant")).getByRole("combobox")).toHaveValue("md");
    fireEvent.click(element("bad"));
    expect(inspector()).toHaveTextContent(/Nothing here/);
    expect(screen.getByTestId("instance-problem-item")).toBeInTheDocument();
  });

  it("change variant in one edit and keep their props", async () => {
    const { api, board } = mount("b1");
    fireEvent.click(element("cta1"));
    await userEvent.setup().selectOptions(within(field("component-variant")).getByRole("combobox"), "lg");
    await waitFor(() => expect(nodeIn(board("b1"), "cta1")?.component).toEqual({ ref: "Button / Primary", variant: "lg", props: { tone: "x" } }));
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("take a new label without touching the component", async () => {
    const { api, board } = mount("b1");
    fireEvent.click(element("cta1"));
    const box = within(field("content")).getByRole("textbox");
    const u = userEvent.setup();
    await u.clear(box);
    await u.type(box, "Pay now");
    await u.tab();
    await waitFor(() => expect(nodeIn(board("b1"), "cta1")?.text).toBe("Pay now"));
    expect(api.edit).toHaveBeenCalledTimes(1);
    expect(nodeIn(board("c1"), "btn-md-label")?.text).toBe("Label");
  });

  it("save a label that is still being typed to the instance it was typed for when another is picked", async () => {
    const { api, board } = mount("b1");
    fireEvent.click(element("cta1"));
    const u = userEvent.setup();
    const box = within(field("content")).getByRole("textbox");
    await u.clear(box);
    await u.type(box, "Pay");
    fireEvent.click(element("cta2"));
    await waitFor(() => expect(nodeIn(board("b1"), "cta1")?.text).toBe("Pay"));
    expect(nodeIn(board("b1"), "cta2")?.text).toBe("Go");
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("are not edited in place by a double-click", () => {
    mount("b1");
    fireEvent.click(element("cta1"));
    fireEvent.doubleClick(element("cta1"));
    expect(document.querySelector("[contenteditable]")).toBeNull();
    expect(document.querySelector("textarea[data-inplace]")).toBeNull();
  });

  it("have one field for their words, and say which looks are the component's", () => {
    mount("b1");
    fireEvent.click(element("cta1"));
    expect(within(inspector()).getAllByRole("textbox", { name: /^(Label|Text content)$/ })).toHaveLength(1);
    expect(within(field("fill")).getByRole("combobox")).toHaveAttribute("placeholder", "From component");
    expect(inspector()).not.toHaveTextContent(/Contrast/); // its colours aren't its own, so nothing is claimed
  });
});

describe("Detach", () => {
  it("replaces the instance by a plain copy in one edit, selects it, and one undo brings the instance back", async () => {
    const { api, board } = mount("b1");
    fireEvent.click(element("cta1"));
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Detach" }));
    await waitFor(() => expect(nodeIn(board("b1"), "cta1")).toBeUndefined());
    expect(api.edit).toHaveBeenCalledTimes(1);
    const home = nodeIn(board("b1"), "home")!;
    const copy = home.children.find((c) => c.name === "Buy")!;
    expect(copy.type).toBe("frame");
    expect(copy.component).toBeUndefined();
    expect(JSON.stringify(copy)).toContain("Buy now");
    expect(JSON.stringify(copy)).not.toContain("btn-md");
    expect(screen.getByRole("heading", { level: 2, name: "Buy" })).toBeInTheDocument(); // the copy is the selection
    expect(screen.queryByRole("button", { name: "Detach" })).toBeNull();
    key({ key: "z", ctrlKey: true });
    await waitFor(() => expect(nodeIn(board("b1"), "cta1")?.type).toBe("component"));
    expect(api.undo).toHaveBeenCalledTimes(1);
  });

  it("is off, with the reason, for an instance that can't be resolved", async () => {
    const { api } = mount("b1");
    fireEvent.click(element("bad"));
    const detach = screen.getByRole("button", { name: "Detach" });
    expect(detach).toHaveAttribute("aria-disabled", "true");
    expect(detach.getAttribute("title")).toMatch(/Nothing here|no component/i);
    await userEvent.setup().click(detach);
    expect(api.edit).not.toHaveBeenCalled();
  });
});

describe("the Components board", () => {
  it("draws a component whose variants have states as a sheet, and leaves the others alone", () => {
    mount("c1");
    const sheet = document.querySelector('[data-node-id="btn"][data-sheet="true"]');
    expect(sheet).not.toBeNull();
    expect(sheet).toHaveTextContent("Button / Primary");
    expect(sheet).toHaveTextContent("4 variants");
    expect(cell("btn-md", "hover")).toBeInTheDocument();
    expect(cell("btn-md", "disabled")).toBeInTheDocument();
    // Secondary has no states: it keeps its normal drawing
    expect(document.querySelector('[data-node-id="btn2"]')?.getAttribute("data-sheet")).toBeNull();
  });

  it("has Properties, Usage and Suggested tabs, with the Usage count equal to the list and to Used by", async () => {
    mount("c1");
    fireEvent.click(element("btn-md"));
    expect(within(inspector()).getByRole("tab", { name: "Properties" })).toBeInTheDocument();
    expect(within(inspector()).queryByRole("tab", { name: "Prototype" })).toBeNull();
    const usage = within(inspector()).getByRole("tab", { name: /^Usage/ });
    expect(usage).toHaveTextContent("3"); // cta1, cta2 and the handoff one
    expect(screen.getByTestId("used-by")).toHaveTextContent("2 instances on Screens · 1 on Handoff");
    await userEvent.setup().click(usage);
    expect(within(screen.getByTestId("usage-list")).getAllByRole("button")).toHaveLength(3);
  });

  it("goes to an instance from the Usage list, and from an instance back to its component", async () => {
    const { api } = mount("c1");
    const u = userEvent.setup();
    fireEvent.click(element("btn-md"));
    await u.click(within(inspector()).getByRole("tab", { name: /^Usage/ }));
    await u.click(within(screen.getByTestId("usage-list")).getByRole("button", { name: /Wide/ }));
    expect(api.edit).not.toHaveBeenCalled();
    await waitFor(() => expect(document.querySelector('[data-node-id="cta2"]')).not.toBeNull());
    // a Screens board has no Usage tab: the inspector is back on Design, not stuck on a tab that isn't there
    expect(within(inspector()).queryByRole("tab", { name: /^Usage/ })).toBeNull();
    expect(within(inspector()).getByRole("tab", { name: "Design", selected: true })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Wide" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Go to component" }));
    await waitFor(() => expect(document.querySelector('[data-node-id="btn"]')).not.toBeNull());
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("lists the components under their groups, and the foot says how many there are", async () => {
    mount("c1");
    await userEvent.setup().click(screen.getByRole("tab", { name: "Assets" }));
    expect(screen.getByRole("region", { name: "Button components" })).toHaveTextContent("Primary");
    expect(screen.getByRole("region", { name: "Input components" })).toBeInTheDocument();
    expect(screen.getByTestId("assets-count")).toHaveTextContent("3 components · 2 groups");
  });

  it("a click inside a Default cell picks the variant, whose heading says the component and the state", () => {
    mount("c1");
    fireEvent.click(element("btn-md-label"));
    expect(inspector()).toHaveTextContent("Button / Primary · Default");
    expect(inspector()).not.toHaveTextContent("btn-md-label");
    expect(screen.queryByTestId("distance-line")).toBeNull();
    // Not a sheet: the part under the pointer, as everywhere else.
    fireEvent.click(element("btn2-md-label"));
    expect(inspector()).toHaveTextContent("btn2-md-label");
  });

  it("selecting a state cell reads its state, and changing a size writes the whole states object once", async () => {
    const { api, board } = mount("c1");
    fireEvent.click(cell("btn-md", "hover"));
    expect(screen.getByTestId("state-note")).toHaveTextContent(/Hover/);
    const w = within(field("w")).getByRole("textbox");
    const u = userEvent.setup();
    await u.clear(w);
    await u.type(w, "130{Enter}");
    await waitFor(() => expect(nodeIn(board("c1"), "btn-md")?.states?.hover?.size).toEqual({ w: 130, h: 44 }));
    expect(api.edit).toHaveBeenCalledTimes(1);
    const node = nodeIn(board("c1"), "btn-md")!;
    expect(node.size).toEqual({ w: 112, h: 44 });
    expect(node.states?.disabled).toEqual({ style: { opacity: 0.4 } });
    expect(node.states?.hover?.style).toEqual({ backgroundColor: "color.ink" });
    key({ key: "z", ctrlKey: true });
    await waitFor(() => expect(nodeIn(board("c1"), "btn-md")?.states?.hover).toEqual({ style: { backgroundColor: "color.ink" } }));
  });

  it("saves a width that is still being typed to the state it was typed for when another is picked", async () => {
    const { api, board } = mount("c1");
    fireEvent.click(cell("btn-md", "hover"));
    const u = userEvent.setup();
    const w = within(field("w")).getByRole("textbox");
    await u.clear(w);
    await u.type(w, "150");
    fireEvent.click(cell("btn-md", "disabled"));
    await waitFor(() => expect(nodeIn(board("c1"), "btn-md")?.states?.hover?.size).toEqual({ w: 150, h: 44 }));
    expect(nodeIn(board("c1"), "btn-md")?.states?.disabled?.size).toBeUndefined();
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("refuses to rename a state, and Delete on a state cell does nothing but say why", async () => {
    const { api } = mount("c1");
    fireEvent.click(cell("btn-md", "hover"));
    key({ key: "F2" });
    const name = await screen.findByRole("textbox", { name: "Name" });
    const u = userEvent.setup();
    await u.clear(name);
    await u.type(name, "Other{Enter}");
    expect(await screen.findByText(/same in every state/)).toBeInTheDocument();
    key({ key: "Delete" });
    expect(api.edit).not.toHaveBeenCalled();
    expect(screen.queryAllByRole("alert").map((a) => a.textContent).join(" ")).toMatch(/one state of a variant/);
  });

  it("writes nothing when the person only looks: selecting cells and variants, switching tabs", async () => {
    const { api } = mount("c1");
    const u = userEvent.setup();
    fireEvent.click(cell("btn-md", "hover"));
    fireEvent.click(cell("btn-md", "disabled"));
    fireEvent.click(element("btn-lg"));
    await u.click(within(inspector()).getByRole("tab", { name: /^Usage/ }));
    await u.click(within(inspector()).getByRole("tab", { name: /^Suggested/ }));
    await u.click(within(inspector()).getByRole("tab", { name: "Properties" }));
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("offers the state and size pickers, which move the selection", async () => {
    const { api } = mount("c1");
    fireEvent.click(element("btn-md"));
    const u = userEvent.setup();
    await u.selectOptions(within(field("variant-state")).getByRole("combobox"), "hover");
    expect(screen.getByTestId("state-note")).toHaveTextContent(/Hover/);
    await u.selectOptions(within(field("variant-size")).getByRole("combobox"), "1");
    expect(screen.queryByTestId("state-note")).toBeNull(); // lg has no hover: back to Default
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("names the selection in the prompt bar as the component and variant, not the state, and a part inside for itself", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(760);
    mount("c1");
    fireEvent.click(element("btn-md"));
    expect(screen.getByText(/Selection: Primary, md/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review the states" })).toBeInTheDocument();
    fireEvent.click(cell("btn-md", "hover"));
    expect(screen.getByText(/Selection: Primary, md/)).toBeInTheDocument();
    // A part inside a cell is picked in the layers list: on the board a click picks the whole cell.
    const tree = within(screen.getByRole("tree"));
    fireEvent.keyDown(tree.getByRole("treeitem", { name: "md" }), { key: "ArrowRight" });
    fireEvent.click(tree.getByRole("treeitem", { name: "Label" }));
    expect(screen.queryByText(/Selection: Primary, md/)).toBeNull();
    expect(screen.getByText(/Selection: Label/)).toBeInTheDocument();
  });
});

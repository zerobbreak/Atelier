import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNode } from "@atelier/schema";
import type { Board, Node, Project } from "@atelier/schema";
import { installApi, makeProject } from "../test-utils.ts";
import type { MockApi } from "../test-utils.ts";
import { EditableWorkspace } from "./test-harness.tsx";

// Editing from the inspector, the keys and the toolbar. Every test mounts the workspace over the mocked folder, whose
// `edit` runs the real edit engine, so what is checked is the project that comes back and what was sent.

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
          style: { backgroundColor: "color.brand" },
          responsive: { sm: { style: { backgroundColor: "color.ink" } } },
          children: [
            n("title", { type: "text", name: "Title", text: "Hello there", style: { font: "type.body", color: "color.ink" } }),
            n("hero", { name: "Hero" }),
            n("footer", { name: "Footer" }),
          ],
        }),
        n("about", { name: "About", size: { w: 300, h: 200 } }),
      ],
    }),
  };
}

const projectOf = (board: Board = sampleBoard()): Project => makeProject({ boards: [board], brain: { ...makeProject().brain, tokens } });

/** main wraps what the person should read like this when a request fails. */
const refused = (message: string) => new Error(`Error invoking remote method 'projects:edit': UserFacingError: ${message}`);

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
const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const field = (id: string) => {
  const el = inspector().querySelector(`[data-field="${id}"]`);
  if (!el) throw new Error(`no field ${id}`);
  return el as HTMLElement;
};
const box = (id: string) => within(field(id)).getByRole(within(field(id)).queryByRole("combobox") ? "combobox" : "textbox") as HTMLInputElement;
const toolbar = () => screen.getByRole("toolbar", { name: "Canvas view" });
const key = (init: KeyboardEventInit, target: Element | Document = document.body) => fireEvent.keyDown(target, init);
const nodeIn = (board: Board, id: string): Node | undefined => findNode(board.root, id)?.node;
const sent = (api: MockApi) => api.edit.mock.calls.map(([request]) => request);
const alertText = () => screen.queryAllByRole("alert").map((el) => el.textContent ?? "").join(" | ");

describe("editing a field", () => {
  it("saves a size on Enter and shows what main reports", async () => {
    const { api, board } = mount();
    select("about");
    const w = box("w");
    await userEvent.setup().clear(w);
    await userEvent.setup().type(w, "320{Enter}");
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 320, h: 200 }));
    expect(api.edit).toHaveBeenCalledTimes(1);
    expect(box("w")).toHaveValue("320");
  });

  it("saves on leaving the field, and saves only once when Enter is followed by leaving", async () => {
    const { api, board } = mount();
    select("about");
    const u = userEvent.setup();
    const h = box("h");
    await u.clear(h);
    await u.type(h, "250{Enter}");
    await u.tab();
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 300, h: 250 }));
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("Escape puts the saved value back, and an unchanged value saves nothing", async () => {
    const { api } = mount();
    select("about");
    const u = userEvent.setup();
    const w = box("w");
    await u.clear(w);
    await u.type(w, "999{Escape}");
    expect(box("w")).toHaveValue("300");
    await u.click(box("w"));
    await u.tab();
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("Up and Down step a number by 1, and by 10 with Shift", async () => {
    const { api, board } = mount();
    select("about");
    const u = userEvent.setup();
    await u.click(box("w"));
    await u.keyboard("{ArrowUp}");
    expect(box("w")).toHaveValue("301");
    await u.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(box("w")).toHaveValue("311");
    await u.keyboard("{Enter}");
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 311, h: 200 }));
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("says why a value can't be used and sends nothing", async () => {
    const { api } = mount();
    select("about");
    const u = userEvent.setup();
    const w = box("w");
    await u.clear(w);
    await u.type(w, "wide{Enter}");
    expect(await within(field("w")).findByRole("alert")).toBeInTheDocument();
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("an edit that is still being typed is saved to the part it was typed for when another is picked", async () => {
    const { api, board } = mount();
    select("about");
    const u = userEvent.setup();
    const w = box("w");
    await u.clear(w);
    await u.type(w, "310");
    select("home");
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 310, h: 200 }));
    expect(nodeIn(board(), "home")?.size).toEqual({ w: 400, h: 300 });
    expect(api.edit).toHaveBeenCalledTimes(1);
  });

  it("X and Y move an artboard, and are only editable for artboards", async () => {
    const { board } = mount();
    select("about");
    const u = userEvent.setup();
    const x = box("x");
    await u.clear(x);
    await u.type(x, "40{Enter}");
    await waitFor(() => expect(board().layout?.about?.x).toBe(40));
    select("title");
    expect(box("x")).toHaveAttribute("readonly");
    expect(box("w")).not.toHaveAttribute("readonly");
  });

  it("renames from the heading with F2, on Enter", async () => {
    const { board } = mount();
    select("about");
    key({ key: "F2" });
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(name).toHaveFocus();
    const u = userEvent.setup();
    await u.clear(name);
    await u.type(name, "Contact{Enter}");
    await waitFor(() => expect(nodeIn(board(), "about")?.name).toBe("Contact"));
  });

  it("keeps long text exactly as typed", async () => {
    const { board } = mount();
    select("title");
    const area = within(inspector()).getByRole("textbox", { name: /content|text/i });
    const long = "word ".repeat(500).trimEnd();
    fireEvent.change(area, { target: { value: long } });
    fireEvent.keyDown(area, { key: "Enter" });
    await waitFor(() => expect(nodeIn(board(), "title")?.text).toBe(long));
  });
});

describe("the token picker", () => {
  it("lists the project's colors, filters as you type, and saves the one picked as a reference", async () => {
    const { board } = mount();
    select("about");
    const u = userEvent.setup();
    const fill = box("fill");
    await u.click(fill);
    const list = await screen.findByRole("listbox", { name: /tokens/i });
    expect(within(list).getAllByRole("option").length).toBeGreaterThan(1);
    await u.type(fill, "ink");
    const options = within(screen.getByRole("listbox", { name: /tokens/i })).getAllByRole("option");
    expect(options).toHaveLength(1);
    await u.click(options[0]!);
    await waitFor(() => expect(nodeIn(board(), "about")?.style?.backgroundColor).toBe("color.ink"));
  });

  it("takes a typed token in slash form, and refuses a token the project doesn't have", async () => {
    const { api, board } = mount();
    select("about");
    const u = userEvent.setup();
    await u.click(box("fill"));
    await u.keyboard("color/brand{Enter}");
    await waitFor(() => expect(nodeIn(board(), "about")?.style?.backgroundColor).toBe("color.brand"));
    api.edit.mockClear();
    await u.clear(box("fill"));
    await u.type(box("fill"), "color/nope{Enter}");
    expect(await within(field("fill")).findByRole("alert")).toBeInTheDocument();
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("None takes the fill off", async () => {
    const { board } = mount();
    select("home");
    const u = userEvent.setup();
    // The shown fill for a small artboard comes from its override, so clearing it falls back to the base.
    await u.click(box("fill"));
    await u.click(await screen.findByRole("option", { name: /none/i }));
    await waitFor(() => expect(nodeIn(board(), "home")?.responsive?.sm?.style?.backgroundColor).toBeUndefined());
  });
});

describe("responsive values", () => {
  it("changes the override when the shown value comes from one, and the base otherwise", async () => {
    const { api, board } = mount();
    select("home"); // 400 wide: a small screen, whose fill is overridden
    const u = userEvent.setup();
    await u.clear(box("fill"));
    await u.type(box("fill"), "color/sand{Enter}");
    await waitFor(() => expect(nodeIn(board(), "home")?.responsive?.sm?.style?.backgroundColor).toBe("color.sand"));
    expect(nodeIn(board(), "home")?.style?.backgroundColor).toBe("color.brand");
    expect(within(field("fill")).getByText(/from sm/i)).toBeInTheDocument();
    expect(api.edit).toHaveBeenCalledTimes(1);
  });
});

describe("a failed save", () => {
  it("shows a plain message that can be dismissed, and keeps the project as it was", async () => {
    const { api, board } = mount();
    api.edit.mockRejectedValueOnce(refused("The folder is read-only."));
    select("about");
    const u = userEvent.setup();
    const w = box("w");
    await u.clear(w);
    await u.type(w, "310{Enter}");
    const bar = await screen.findByText(/The folder is read-only\./);
    expect(bar.closest("[role='alert']")).not.toBeNull();
    expect(nodeIn(board(), "about")?.size).toEqual({ w: 300, h: 200 });
    await u.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/The folder is read-only\./)).not.toBeInTheDocument();
  });
});

describe("undo and redo", () => {
  it("are off, with a reason, until there is something to undo", async () => {
    mount();
    const undo = within(toolbar()).getByRole("button", { name: /^Undo/ });
    expect(undo).toHaveAttribute("aria-disabled", "true");
    expect(undo.getAttribute("title")).toMatch(/nothing to undo/i);
    expect(screen.getByTestId("history-text")).toHaveTextContent("No edits yet");
    expect(inspector()).not.toHaveTextContent("Ctrl+Z undoes the last edit");
  });

  it("go back and forward through the buttons and the keys, and say what they will do", async () => {
    const { api, board } = mount();
    select("about");
    const u = userEvent.setup();
    const w = box("w");
    await u.clear(w);
    await u.type(w, "310{Enter}");
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 310, h: 200 }));
    await waitFor(() => expect(within(toolbar()).getByRole("button", { name: /^Undo/ })).not.toHaveAttribute("aria-disabled", "true"));
    expect(within(toolbar()).getByRole("button", { name: /^Undo/ }).getAttribute("title")).toMatch(/Ctrl\+Z/);
    expect(screen.getByTestId("history-text").textContent).not.toBe("No edits yet");
    expect(inspector()).toHaveTextContent("Ctrl+Z undoes the last edit");

    await u.click(within(toolbar()).getByRole("button", { name: /^Undo/ }));
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 300, h: 200 }));
    expect(api.undo).toHaveBeenCalledTimes(1);

    key({ key: "y", ctrlKey: true });
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 310, h: 200 }));
    expect(api.redo).toHaveBeenCalledTimes(1);

    key({ key: "z", ctrlKey: true });
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 300, h: 200 }));
    key({ key: "Z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(nodeIn(board(), "about")?.size).toEqual({ w: 310, h: 200 }));
  });

  it("ask main for the history again when an undo is refused", async () => {
    const { api, board } = mount();
    select("about");
    const u = userEvent.setup();
    const w = box("w");
    await u.clear(w);
    await u.type(w, "310{Enter}");
    await waitFor(() => expect(nodeIn(board(), "about")?.size?.w).toBe(310));
    await waitFor(() => expect(within(toolbar()).getByRole("button", { name: /^Undo/ })).not.toHaveAttribute("aria-disabled", "true"));
    api.history.mockClear();
    api.undo.mockRejectedValueOnce(refused("That can't be undone: the board changed."));
    await u.click(within(toolbar()).getByRole("button", { name: /^Undo/ }));
    await waitFor(() => expect(api.history).toHaveBeenCalled());
    expect(await screen.findByText(/That can't be undone/)).toBeInTheDocument();
    expect(nodeIn(board(), "about")?.size?.w).toBe(310);
  });
});

describe("an old report", () => {
  it("is ignored when its number is lower than one already applied", async () => {
    const { api, board } = mount();
    select("about");
    const u = userEvent.setup();
    const w = box("w");
    await u.clear(w);
    await u.type(w, "310{Enter}");
    await waitFor(() => expect(nodeIn(board(), "about")?.size?.w).toBe(310));
    const first = await api.edit.mock.results[0]!.value;
    // Answer the next save with a report numbered before the one just applied, carrying the project as it was.
    api.edit.mockResolvedValueOnce({ ...first, project: projectOf(), seq: first.seq - 1 });
    await u.clear(box("h"));
    await u.type(box("h"), "260{Enter}");
    await waitFor(() => expect(api.edit).toHaveBeenCalledTimes(2));
    expect(nodeIn(board(), "about")?.size).toEqual({ w: 310, h: 200 });
  });
});

describe("keys", () => {
  it("Delete takes the selected part out and selects the one after it; Ctrl+D duplicates", async () => {
    const { board } = mount();
    select("hero");
    key({ key: "Delete" });
    await waitFor(() => expect(nodeIn(board(), "hero")).toBeUndefined());
    await waitFor(() => expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent("Footer"));

    key({ key: "d", ctrlKey: true });
    await waitFor(() => expect(nodeIn(board(), "footer-copy")).toBeDefined());
    await waitFor(() => expect(within(inspector()).getByRole("heading", { level: 2 })).toHaveTextContent(/Footer/));
  });

  it("are left alone while typing in a field, and Delete on a tab doesn't delete the part", () => {
    const { api, board } = mount();
    select("hero");
    key({ key: "Delete" }, box("w"));
    key({ key: "d", ctrlKey: true }, box("w"));
    key({ key: "Delete" }, screen.getAllByRole("tab")[0]!);
    expect(nodeIn(board(), "hero")).toBeDefined();
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("Enter edits the text of a selected text part in place, and F2 moves to the name", async () => {
    mount();
    select("title");
    key({ key: "Enter" });
    expect(await screen.findByTestId("text-editor")).toHaveFocus();
    key({ key: "Escape" }, screen.getByTestId("text-editor"));
    await waitFor(() => expect(screen.queryByTestId("text-editor")).not.toBeInTheDocument());
    (document.activeElement as HTMLElement).blur();
    key({ key: "F2" });
    await waitFor(() => expect(within(inspector()).getByRole("textbox", { name: "Name" })).toHaveFocus());
  });

  it("arrow keys move a selected artboard, and a run of presses is saved once", async () => {
    const { api, board } = mount();
    select("about");
    key({ key: "ArrowRight" });
    key({ key: "ArrowRight" });
    key({ key: "ArrowRight", shiftKey: true });
    expect(api.edit).not.toHaveBeenCalled();
    await waitFor(() => expect(api.edit).toHaveBeenCalledTimes(1), { timeout: 2000 });
    const place = board().layout?.about;
    expect(place?.x).toBeDefined();
    expect(sent(api)[0]!.edit.type).toBe("board");
    // The other artboard had no saved place either: saving one must not make it jump, so it is kept where it was drawn.
    expect(board().layout?.home).toBeDefined();
  });

  it("arrow keys on the model picker change the model and never move the selected artboard", async () => {
    localStorage.clear();
    const { api } = mount();
    select("about");
    const group = screen.getByRole("radiogroup", { name: "Model for this request" });
    const chosen = within(group).getByRole("radio", { checked: true });
    chosen.focus();
    key({ key: "ArrowRight" }, chosen);
    key({ key: "ArrowRight", shiftKey: true }, document.activeElement as Element);
    expect(within(group).getByRole("radio", { checked: true })).not.toBe(chosen);
    // A moved artboard is saved after a short pause: wait longer than that.
    await new Promise((done) => setTimeout(done, 1500));
    expect(api.edit).not.toHaveBeenCalled();
    localStorage.clear();
  });
});

describe("new boards", () => {
  it("the + menu makes a board of that kind with the name given, and opens it", async () => {
    const { api, latest } = mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "New board" }));
    await u.click(await screen.findByRole("menuitem", { name: "New flow board" }));
    const dialog = await screen.findByRole("dialog", { name: "New board" });
    await u.type(within(dialog).getByLabelText("Name"), "Checkout{Enter}");
    await waitFor(() => expect(latest().boards).toHaveLength(2));
    const made = latest().boards[1]!;
    expect(made).toMatchObject({ kind: "flow", name: "Checkout" });
    expect(api.edit).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("tab", { name: /^Checkout/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog", { name: "New board" })).not.toBeInTheDocument();
  });

  it("asks for a name first", async () => {
    const { api } = mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "New board" }));
    await u.click(await screen.findByRole("menuitem", { name: "New screens board" }));
    const dialog = await screen.findByRole("dialog", { name: "New board" });
    await u.click(within(dialog).getByRole("button", { name: "Create board" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/name/i);
    expect(api.edit).not.toHaveBeenCalled();
  });
});

describe("the tool strip", () => {
  it("has Frame, Shape and Text live, and Pen, Image and Comment off with a reason", () => {
    mount();
    const strip = screen.getByRole("toolbar", { name: "Tools" });
    for (const name of [/^Frame/, /^Shape/, /^Text/]) {
      expect(within(strip).getByRole("button", { name })).not.toHaveAttribute("aria-disabled");
    }
    for (const name of [/^Pen/, /^Image/, /^Comment/]) {
      const button = within(strip).getByRole("button", { name });
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button.getAttribute("title")).toMatch(/: .{8,}/);
    }
  });
});

describe("split view", () => {
  it("an edit goes to the board of the pane that has focus", async () => {
    const second: Board = {
      id: "b2",
      kind: "components",
      name: "Parts",
      chatIds: [],
      root: n("root2", { children: [n("other", { name: "Other", size: { w: 200, h: 100 } })] }),
    };
    const base = projectOf();
    const { api, latest } = mount({ ...base, boards: [...base.boards, second] });
    const u = userEvent.setup();
    await u.click(within(screen.getByRole("group", { name: "Board layout" })).getByRole("button", { name: "Split" }));
    select("other");
    const w = box("w");
    await u.clear(w);
    await u.type(w, "260{Enter}");
    await waitFor(() => expect(nodeIn(latest().boards[1]!, "other")?.size).toEqual({ w: 260, h: 100 }));
    expect(sent(api).map((request) => (request.edit.type === "board" ? request.edit.boardId : request.edit.type))).toEqual(["b2"]);
    expect(nodeIn(latest().boards[0]!, "about")?.size).toEqual({ w: 300, h: 200 });
  });
});

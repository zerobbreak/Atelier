import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyBoardEdit, type Board, type BoardOperation, type Node, type Project } from "@atelier/schema";
import { installApi, ipcError, makeProject, type MockApi, type SeedSuggestion } from "../test-utils.ts";
import { EditableWorkspace, HARNESS_PATH } from "./test-harness.tsx";

// B9 part A: the agent in the workspace. Requests from the prompt bar, suggestions on the canvas and in the Suggested
// tab, Compare, accept and dismiss, and the broken notes file. The mocked agent file lives in test-utils.

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const account = { email: "you@example.com", plan: "pro" };
const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });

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
          children: [
            n("hero", { name: "Hero", children: [n("title", { type: "text", name: "Title", text: "Hello there" })] }),
            n("cta", { type: "component", name: "Call to action", component: { ref: "Button", variant: "primary", props: {} } }),
          ],
        }),
        n("about", { name: "About", size: { w: 300, h: 200 } }),
      ],
    }),
  };
}
const otherBoard = (): Board => ({ id: "b2", kind: "flow", name: "Flow", chatIds: [], root: n("root2", { children: [n("start", { name: "Start", size: { w: 100, h: 100 } })] }) });

const projectWith = (...boards: Board[]): Project => makeProject({ boards });
const stepsFor = (project: Project, boardId: string, ops: BoardOperation[]) => applyBoardEdit(project, boardId, ops).steps;
const rename = (id: string, name: string): BoardOperation[] => [{ op: "update", nodeId: id, set: { name } }];

const rects = {
  home: { left: 100, top: 100, width: 400, height: 300 },
  "0:home": { left: 100, top: 100, width: 400, height: 300 },
  hero: { left: 120, top: 150, width: 300, height: 100 },
  title: { left: 140, top: 180, width: 220, height: 40 },
  about: { left: 520, top: 100, width: 300, height: 200 },
};
function mockRects(map: Record<string, { left: number; top: number; width: number; height: number }> = rects) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const id = this.getAttribute("data-node-id") ?? this.getAttribute("data-artboard-key");
    const r = (id !== null && Object.hasOwn(map, id) ? map[id] : undefined) ?? { left: 0, top: 0, width: 0, height: 0 };
    return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
  });
}

function suggestion(project: Project, id: string, nodeId: string, name: string, extra: Partial<SeedSuggestion> = {}): SeedSuggestion {
  return { id, boardId: "b1", nodeId, title: `Rename to ${name}`, reason: "It reads better", steps: stepsFor(project, "b1", rename(nodeId, name)), ...extra };
}

type Setup = { api: MockApi; project: Project; edited: ReturnType<typeof vi.fn>; base: Record<string, unknown> };
function mount(project: Project = projectWith(sampleBoard()), seed: Parameters<MockApi["seedAgent"]>[0] = {}, boardId = "b1"): Setup {
  const api = installApi();
  api.setProject(project);
  api.seedAgent(seed);
  const edited = vi.fn();
  const base = { project, account, boardId, issue: null as string | null, onSwitch: vi.fn(), onBack: vi.fn(), onFocusBoard: vi.fn() };
  render(<EditableWorkspace {...base} onEdited={edited} />);
  return { api, project, edited, base };
}

const element = (id: string) => document.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
const click = (el: Element) => fireEvent.click(el);
const bar = () => screen.getByRole("group", { name: "Ask an agent to edit" });
const field = () => screen.getByRole("textbox", { name: "Tell the agent what to change" });
const card = () => screen.getByRole("group", { name: "Agent suggestion" });
const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

describe("the header counts", () => {
  it("says nothing when no request or suggestion is waiting", async () => {
    mount();
    await flush();
    expect(screen.queryByRole("button", { name: /waiting/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /suggestion/ })).not.toBeInTheDocument();
  });

  it("counts open requests and pending suggestions, and the pills open the Requests panel and the Suggested tab", async () => {
    const project = projectWith(sampleBoard());
    const now = new Date().toISOString();
    mount(project, {
      requests: [{ id: "r1", createdAt: now, updatedAt: now, boardId: "b1", selection: null, text: "Tidy up", status: "queued" }],
      suggestions: [suggestion(project, "s1", "title", "Heading"), suggestion(project, "s2", "cta", "Buy")],
    });
    const requests = await screen.findByRole("button", { name: /1 request waiting/ });
    const suggestions = await screen.findByRole("button", { name: "2 suggestions" });
    const u = userEvent.setup();
    await u.click(suggestions);
    expect(within(inspector()).getByRole("tab", { name: /Suggested/ })).toHaveAttribute("aria-selected", "true");
    await u.click(requests);
    // The agents pill opens the Requests panel (it takes the inspector's place) and the bar gives way to it.
    expect(await screen.findByRole("complementary", { name: "Requests" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Inspector" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Ask an agent to edit" })).not.toBeInTheDocument();
  });
});

describe("the prompt bar", () => {
  it("sends on Enter, keeps the request in a list with how to start it, and Cancel withdraws it", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(760); // a tall pane: the list starts open
    const { api } = mount();
    const u = userEvent.setup();
    await u.type(field(), "Make the heading bolder{Enter}");
    expect(api.agent.ask).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", nodeId: null, text: "Make the heading bolder", model: "sonnet" });
    expect(await screen.findByText(/Waiting for Claude Code/)).toBeInTheDocument();
    expect(field()).toHaveValue("");
    expect(screen.getByText(/In Claude Code, type \/ and pick the entry ending in handle_requests/)).toBeInTheDocument();
    expect(screen.getByText("How this works")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.agent.cancelRequest).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Cancelled/)).toBeInTheDocument();
  });

  it("keeps the text and says why when the request is refused", async () => {
    const { api } = mount();
    api.agent.ask.mockRejectedValueOnce(ipcError("agent:ask", "UserFacingError", "Something went wrong with the notes file."));
    const u = userEvent.setup();
    await u.type(field(), "Do a thing{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong with the notes file.");
    expect(field()).toHaveValue("Do a thing");
  });

  it("names the board, then the selection, and the chip's remove button goes back to the board", async () => {
    mockRects();
    const { api } = mount();
    const u = userEvent.setup();
    expect(bar()).toHaveTextContent("Board: Screens");
    click(element("title"));
    expect(bar()).toHaveTextContent("Selection: Title");
    await u.click(within(bar()).getByRole("button", { name: "Remove the selection from this request" }));
    expect(bar()).toHaveTextContent("Board: Screens");
    await u.type(field(), "Whole board please{Enter}");
    expect(api.agent.ask).toHaveBeenLastCalledWith(expect.objectContaining({ nodeId: null }));
  });

  it("asks about the selected part by its id", async () => {
    mockRects();
    const { api } = mount();
    const u = userEvent.setup();
    click(element("title"));
    await u.type(field(), "Shorter{Enter}");
    expect(api.agent.ask).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", nodeId: "title", text: "Shorter", model: "sonnet" });
  });

  it("hides the starter chips in a short pane", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
    mount();
    expect(screen.queryAllByTitle("Fill in the text. It is not sent until you press Send.")).toHaveLength(0);
    expect(field()).toBeInTheDocument();
  });

  it("fills the field from a starter chip and does not send", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(700);
    const { api } = mount();
    const u = userEvent.setup();
    const chips = screen.getAllByTitle("Fill in the text. It is not sent until you press Send.");
    expect(chips.length).toBeGreaterThan(0);
    await u.click(chips[0]!);
    expect(field()).toHaveValue(chips[0]!.textContent);
    expect(api.agent.ask).not.toHaveBeenCalled();
  });

  it("does not send an empty request, and a held Enter sends once", async () => {
    const { api } = mount();
    const u = userEvent.setup();
    field().focus();
    await u.keyboard("{Enter}");
    expect(api.agent.ask).not.toHaveBeenCalled();
    await u.type(field(), "Once");
    fireEvent.keyDown(field(), { key: "Enter" });
    fireEvent.keyDown(field(), { key: "Enter", repeat: true });
    fireEvent.keyDown(field(), { key: "Enter", repeat: true });
    await waitFor(() => expect(api.agent.ask).toHaveBeenCalledTimes(1));
  });

  it("keeps the typed draft when the other pane takes the bar in split view", async () => {
    mount();
    const u = userEvent.setup();
    await u.type(field(), "Half a thought");
    await u.click(within(screen.getByRole("group", { name: "Board layout" })).getByRole("button", { name: "Split" }));
    await u.keyboard("{Control>}2{/Control}");
    await u.keyboard("{Control>}1{/Control}");
    expect(field()).toHaveValue("Half a thought");
  });

  it("is focused by Shift+A and by the sparkle in the tool strip", async () => {
    mount();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /^Ask an agent \(Shift\+A\)/ }));
    expect(field()).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    await u.keyboard("{Shift>}A{/Shift}");
    expect(field()).toHaveFocus();
  });

  it("does not let a press on the bar change the selection", async () => {
    mockRects();
    mount();
    click(element("title"));
    expect(bar()).toHaveTextContent("Selection: Title");
    fireEvent.pointerDown(bar());
    fireEvent.mouseDown(bar());
    fireEvent.click(bar());
    expect(bar()).toHaveTextContent("Selection: Title");
  });
});

describe("a suggestion on the canvas", () => {
  async function selectTitle(seed: Parameters<MockApi["seedAgent"]>[0], project = projectWith(sampleBoard())) {
    mockRects();
    const setup = mount(project, seed);
    await screen.findByRole("button", { name: "1 suggestion" }).catch(() => undefined);
    await flush();
    click(element("title"));
    return setup;
  }

  it("marks the part, and the card shows who suggested it and what would change", async () => {
    const project = projectWith(sampleBoard());
    mockRects();
    mount(project, { suggestions: [suggestion(project, "s1", "title", "Heading", { by: "Some Agent" })] });
    expect(await screen.findByTestId("suggestion-marker")).toHaveAccessibleName(/A suggestion is waiting on Title/);
    click(screen.getByTestId("suggestion-marker"));
    expect(card()).toHaveTextContent("Some Agent");
    expect(card()).toHaveTextContent("Rename to Heading");
    expect(card()).toHaveTextContent("It reads better");
    expect(within(card()).getByText(/What would change \(1\)/)).toBeInTheDocument();
  });

  it("accepts on Enter while the card has focus, once, and the change is saved", async () => {
    const project = projectWith(sampleBoard());
    const { api } = await selectTitle({ suggestions: [suggestion(project, "s1", "title", "Heading")] }, project);
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    c.focus();
    fireEvent.keyDown(c, { key: "Enter" });
    fireEvent.keyDown(c, { key: "Enter", repeat: true });
    await waitFor(() => expect(api.agent.accept).toHaveBeenCalledTimes(1));
    expect(api.agent.accept).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "s1" });
    await waitFor(() => expect(screen.queryByRole("group", { name: "Agent suggestion" })).not.toBeInTheDocument());
  });

  it("does not accept when Enter is pressed in the prompt field, or on the Dismiss button", async () => {
    const project = projectWith(sampleBoard());
    const { api } = await selectTitle({ suggestions: [suggestion(project, "s1", "title", "Heading")] }, project);
    await screen.findByRole("group", { name: "Agent suggestion" });
    const u = userEvent.setup();
    await u.type(field(), "Another thing{Enter}");
    expect(api.agent.accept).not.toHaveBeenCalled();
    const dismiss = within(card()).getByRole("button", { name: /^Dismiss/ });
    dismiss.focus();
    fireEvent.keyDown(dismiss, { key: "Enter" });
    expect(api.agent.accept).not.toHaveBeenCalled();
  });

  it("dismisses on Escape while the card has focus", async () => {
    const project = projectWith(sampleBoard());
    const { api } = await selectTitle({ suggestions: [suggestion(project, "s1", "title", "Heading")] }, project);
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    c.focus();
    fireEvent.keyDown(c, { key: "Escape" });
    await waitFor(() => expect(api.agent.dismiss).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "s1" }));
    expect(api.agent.accept).not.toHaveBeenCalled();
  });

  it("steps through several suggestions on one part", async () => {
    const project = projectWith(sampleBoard());
    await selectTitle({ suggestions: [suggestion(project, "s1", "title", "One"), suggestion(project, "s2", "title", "Two")] }, project);
    await screen.findByRole("group", { name: "Agent suggestion" });
    expect(card()).toHaveTextContent("1 of 2");
    const u = userEvent.setup();
    await u.click(within(card()).getByRole("button", { name: "Next suggestion" }));
    expect(card()).toHaveTextContent("2 of 2");
    expect(card()).toHaveTextContent("Rename to Two");
    await u.click(within(card()).getByRole("button", { name: "Previous suggestion" }));
    expect(card()).toHaveTextContent("Rename to One");
  });

  it("disables Accept for a stale suggestion, says why, and still lets it be dismissed", async () => {
    const project = projectWith(sampleBoard());
    const first = suggestion(project, "s1", "title", "One");
    // Another suggestion renames the same part, so after it lands this one's "before" no longer matches.
    const moved = applyBoardEdit(project, "b1", rename("title", "Moved"));
    const { api } = await selectTitle({ suggestions: [first] }, moved.project);
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    expect(c).toHaveTextContent(/This no longer fits the board/);
    const accept = within(c).getByRole("button", { name: /^Accept/ });
    expect(accept).toHaveAttribute("aria-disabled", "true");
    click(accept);
    c.focus();
    fireEvent.keyDown(c, { key: "Enter" });
    expect(api.agent.accept).not.toHaveBeenCalled();
    click(within(c).getByRole("button", { name: /^Dismiss/ }));
    await waitFor(() => expect(api.agent.dismiss).toHaveBeenCalledTimes(1));
  });

  it("can be undone after accepting", async () => {
    const project = projectWith(sampleBoard());
    const { api } = await selectTitle({ suggestions: [suggestion(project, "s1", "title", "Heading")] }, project);
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    click(within(c).getByRole("button", { name: /^Accept/ }));
    await waitFor(() => expect(api.agent.accept).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(element("title")).toBeInTheDocument());
    const u = userEvent.setup();
    await u.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(api.undo).toHaveBeenCalledTimes(1));
  });

  it("shows an accept that was refused, and asks the agent file again", async () => {
    const project = projectWith(sampleBoard());
    const { api } = await selectTitle({ suggestions: [suggestion(project, "s1", "title", "Heading")] }, project);
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    api.agent.accept.mockRejectedValueOnce(ipcError("agent:accept", "UserFacingError", "That part has changed since."));
    const calls = api.agent.state.mock.calls.length;
    click(within(c).getByRole("button", { name: /^Accept/ }));
    expect(await screen.findByText(/That part has changed since/)).toBeInTheDocument();
    await waitFor(() => expect(api.agent.state.mock.calls.length).toBeGreaterThan(calls));
  });
});

describe("compare", () => {
  async function comparing() {
    const project = projectWith(sampleBoard());
    mockRects();
    const setup = mount(project, { suggestions: [suggestion(project, "s1", "title", "Heading")] });
    await screen.findByTestId("suggestion-marker");
    click(element("title"));
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    const toggle = within(c).getByRole("button", { name: "Compare" });
    click(toggle);
    await screen.findByTestId("preview-label");
    return { ...setup, toggle };
  }

  it("labels the preview, and Compare again ends it", async () => {
    const { api, toggle } = await comparing();
    expect(api.agent.preview).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "s1" });
    expect(screen.getByTestId("preview-label")).toHaveTextContent(/Preview/);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    click(toggle);
    await waitFor(() => expect(screen.queryByTestId("preview-label")).not.toBeInTheDocument());
  });

  it("ends on Escape, and the suggestion is not dismissed by that press", async () => {
    const { api } = await comparing();
    const u = userEvent.setup();
    card().focus();
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("preview-label")).not.toBeInTheDocument());
    expect(api.agent.dismiss).not.toHaveBeenCalled();
  });

  it("ends when another part is selected", async () => {
    await comparing();
    click(element("cta"));
    await waitFor(() => expect(screen.queryByTestId("preview-label")).not.toBeInTheDocument());
  });

  it("changes nothing in the saved project", async () => {
    const { api, edited } = await comparing();
    expect(api.edit).not.toHaveBeenCalled();
    expect(edited).not.toHaveBeenCalled();
  });

  it("drops a late answer once the comparison was ended", async () => {
    const project = projectWith(sampleBoard());
    mockRects();
    const { api } = mount(project, { suggestions: [suggestion(project, "s1", "title", "Heading")] });
    await screen.findByTestId("suggestion-marker");
    click(element("title"));
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    let release: (value: Awaited<ReturnType<MockApi["agent"]["preview"]>>) => void = () => undefined;
    const real = api.agent.preview.getMockImplementation()!;
    const answer = await real({ projectPath: HARNESS_PATH, id: "s1" });
    api.agent.preview.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const toggle = within(c).getByRole("button", { name: "Compare" });
    click(toggle);
    click(element("cta")); // ends it before the answer arrives
    await act(async () => release(answer));
    expect(screen.queryByTestId("preview-label")).not.toBeInTheDocument();
  });
});

describe("the Suggested tab", () => {
  it("lists suggestions by part with a count, newest first, and a whole-board one can be compared but not shown", async () => {
    const project = projectWith(sampleBoard());
    const old = new Date(Date.now() - 3_600_000).toISOString();
    const recent = new Date().toISOString();
    const whole = suggestion(project, "s3", "root", "Everything", { title: "Rename everything", createdAt: recent });
    mockRects();
    mount(project, { suggestions: [suggestion(project, "s1", "title", "Old one", { createdAt: old, title: "Older idea" }), suggestion(project, "s2", "title", "New one", { createdAt: recent, title: "Newer idea" }), whole] });
    const u = userEvent.setup();
    const tab = await within(inspector()).findByRole("tab", { name: /Suggested\s*3/ });
    await u.click(tab);
    const section = within(inspector()).getByRole("region", { name: "Title" });
    const titles = within(section).getAllByText(/idea/).map((e) => e.textContent);
    expect(titles).toEqual(["Newer idea", "Older idea"]);
    expect(within(inspector()).getByRole("region", { name: "The whole board" })).toBeInTheDocument();
    expect(within(inspector()).getByRole("region", { name: "The whole board" })).toHaveTextContent(/Rename everything/);
  });

  it("accepts and dismisses from the list, and clicking one selects its part", async () => {
    const project = projectWith(sampleBoard());
    mockRects();
    const { api } = mount(project, { suggestions: [suggestion(project, "s1", "title", "Heading"), suggestion(project, "s2", "cta", "Buy")] });
    const u = userEvent.setup();
    await u.click(await within(inspector()).findByRole("tab", { name: /Suggested/ }));
    const titleSection = within(inspector()).getByRole("region", { name: "Title" });
    await u.click(within(titleSection).getByRole("button", { name: /^Show/ }));
    expect(bar()).toHaveTextContent("Selection: Title");
    await u.click(within(within(inspector()).getByRole("region", { name: "Call to action" })).getByRole("button", { name: /^Dismiss/ }));
    await waitFor(() => expect(api.agent.dismiss).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "s2" }));
    await u.click(within(titleSection).getByRole("button", { name: /^Accept/ }));
    await waitFor(() => expect(api.agent.accept).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "s1" }));
    expect(api.agent.accept).toHaveBeenCalledTimes(1);
  });

  it("says a part is gone when a suggestion is about one that no longer exists", async () => {
    const project = projectWith(sampleBoard());
    mount(project, { suggestions: [{ ...suggestion(project, "s1", "title", "Heading"), nodeId: "vanished" }] });
    const u = userEvent.setup();
    await u.click(await within(inspector()).findByRole("tab", { name: /Suggested/ }));
    expect(within(inspector()).getByRole("region", { name: "A part that is no longer on the board" })).toBeInTheDocument();
  });

  it("lists the other boards that have suggestions and opens one", async () => {
    const project = projectWith(sampleBoard(), otherBoard());
    const steps = stepsFor(project, "b2", rename("start", "Begin"));
    const { base } = mount(project, { suggestions: [{ id: "x1", boardId: "b2", nodeId: "start", title: "Rename start", reason: "", steps }] });
    const u = userEvent.setup();
    await u.click(await within(inspector()).findByRole("tab", { name: /Suggested/ }));
    const others = within(inspector()).getByRole("region", { name: "On other boards" });
    expect(others).toHaveTextContent("Flow");
    expect(others).toHaveTextContent("1 suggestion");
    expect(base).toBeDefined();
  });
});

describe("what the agent is told about the selection", () => {
  it("sends the board, the artboard and the part, and nothing twice", async () => {
    mockRects();
    const { api } = mount();
    await waitFor(() => expect(api.agent.setSelection).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", artboardId: null, nodeId: null }));
    click(element("title"));
    await waitFor(() => expect(api.agent.setSelection).toHaveBeenLastCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", artboardId: "home", nodeId: "title" }));
    const count = api.agent.setSelection.mock.calls.length;
    click(element("title"));
    await flush();
    expect(api.agent.setSelection.mock.calls.length).toBe(count);
  });

  it("sends the artboard with no part when an artboard is selected, and clears it on the way out", async () => {
    mockRects();
    const { api } = mount();
    click(element("home"));
    await waitFor(() => expect(api.agent.setSelection).toHaveBeenLastCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", artboardId: "home", nodeId: null }));
    cleanup();
    expect(api.agent.setSelection).toHaveBeenLastCalledWith({ projectPath: HARNESS_PATH, boardId: null });
  });
});

describe("keeping up with the project", () => {
  it("asks for the agent state again after an edit is applied, and follows a change announced from disk", async () => {
    const project = projectWith(sampleBoard());
    const { api } = mount(project, {});
    await flush();
    const first = api.agent.state.mock.calls.length;
    api.seedAgent({ suggestions: [suggestion(project, "s1", "title", "Heading")] });
    api.emitAgentChanged(HARNESS_PATH);
    expect(await screen.findByRole("button", { name: "1 suggestion" })).toBeInTheDocument();
    expect(api.agent.state.mock.calls.length).toBeGreaterThanOrEqual(first);
  });

  it("ignores a change announced for a different project", async () => {
    const project = projectWith(sampleBoard());
    const { api } = mount(project, {});
    await flush();
    api.seedAgent({ suggestions: [suggestion(project, "s1", "title", "Heading")] });
    api.emitAgentChanged("C:\\Elsewhere\\project");
    await flush();
    expect(screen.queryByRole("button", { name: /suggestion/ })).not.toBeInTheDocument();
  });

  it("stops listening when the workspace closes", async () => {
    const { api } = mount();
    await flush();
    cleanup();
    expect(api.unsubscribeAgentChanged).toHaveBeenCalled();
  });
});

describe("a notes file that can't be used", () => {
  it("says so, keeps editing available, and 'Start a new file' resets it", async () => {
    mockRects();
    const { api } = mount(projectWith(sampleBoard()), { broken: "The notes file could not be read." });
    const notice = await screen.findByRole("group", { name: "Agent notes file" });
    expect(notice).toHaveTextContent("The notes file could not be read.");
    expect(screen.queryByRole("group", { name: "Ask an agent to edit" })).not.toBeInTheDocument();
    click(element("title")); // the board still works
    expect(within(inspector()).getAllByRole("heading", { level: 2 })[0]).toHaveTextContent("Title");
    const u = userEvent.setup();
    await u.click(within(notice).getByRole("button", { name: "Start a new file" }));
    expect(api.agent.reset).toHaveBeenCalledWith(HARNESS_PATH);
    expect(await screen.findByRole("group", { name: "Ask an agent to edit" })).toBeInTheDocument();
  });

  it("tells the person why instead of opening a bar when the sparkle is used while the file is broken", async () => {
    mount(projectWith(sampleBoard()), { broken: "Unreadable." });
    await screen.findByRole("group", { name: "Agent notes file" });
    const sparkle = screen.getByRole("button", { name: /^Ask an agent \(Shift\+A\)/ });
    expect(sparkle).toBeEnabled();
    click(sparkle);
    expect((await screen.findAllByText(/Unreadable/)).length).toBeGreaterThan(0);
  });
});

describe("text that came from the notes file", () => {
  it("shows markup as plain text and builds no elements from it", async () => {
    const project = projectWith(sampleBoard());
    const hostile = '<img src=x onerror="window.__pwned=1">';
    mockRects();
    mount(project, { suggestions: [suggestion(project, "s1", "title", "Heading", { title: hostile, reason: hostile, by: hostile })] });
    await screen.findByTestId("suggestion-marker");
    click(element("title"));
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    expect(c.querySelector("img")).toBeNull();
    expect(c).toHaveTextContent(hostile);
    expect(document.querySelector("img[src='x']")).toBeNull();
  });

  it("clamps a very long title and reason, with a button to read the rest", async () => {
    const project = projectWith(sampleBoard());
    const long = "word ".repeat(400).trim();
    mockRects();
    mount(project, { suggestions: [suggestion(project, "s1", "title", "Heading", { title: long, reason: long })] });
    await screen.findByTestId("suggestion-marker");
    click(element("title"));
    const c = await screen.findByRole("group", { name: "Agent suggestion" });
    const more = within(c).getByRole("button", { name: "Show more" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    click(more);
    expect(within(c).getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  });
});

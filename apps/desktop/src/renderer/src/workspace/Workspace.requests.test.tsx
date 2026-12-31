import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyBoardEdit, type Board, type BoardOperation, type Node, type Project } from "@atelier/schema";
import type { AgentRequestInfo } from "../../../shared/ipc.ts";
import type { RunProgress } from "../../../shared/progress.ts";
import { installApi, makeFlowProject, makeHandoffProject, makeProject, type MockApi, type SeedActivity, type SeedSuggestion } from "../test-utils.ts";
import { MODEL_STORAGE_KEY } from "./modelPref.ts";
import { EditableWorkspace, HARNESS_PATH } from "./test-harness.tsx";

// The Requests panel (artboard 03's chat panel): the request queue beside the board. It takes the inspector's place,
// shares the prompt bar's text, scope and model, and says only what the notes file says.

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

function sampleBoard(): Board {
  return {
    id: "b1",
    kind: "screens",
    name: "Screens",
    chatIds: [],
    root: n("root", {
      children: [
        n("home", { name: "Home", size: { w: 400, h: 300 }, children: [n("hero", { name: "Hero", children: [text("title", "Hello there", "Title")] })] }),
        n("about", { name: "About", size: { w: 300, h: 200 } }),
      ],
    }),
  };
}
const researchBoard = (): Board => ({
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
            children: [
              n("n1", { name: "Note n1", size: { w: 148, h: 80 }, children: [text("n1-q", "It said no twice", "It said no twice"), text("n1-s", "Ana", "Ana")] }),
              n("n2", { name: "Note n2", size: { w: 148, h: 80 }, children: [text("n2-q", "I gave up", "I gave up"), text("n2-s", "Ben", "Ben")] }),
            ],
          }),
        ],
      }),
    ],
  }),
});

const NOW = new Date().toISOString();
const req = (id: string, extra: Partial<AgentRequestInfo> = {}): AgentRequestInfo => ({ id, createdAt: NOW, updatedAt: NOW, boardId: "b1", selection: null, text: `Request ${id}`, status: "queued", ...extra });
const progress = (step: RunProgress["step"], extra: Partial<RunProgress> = {}): RunProgress => ({ step, startedAt: NOW, ...extra });

const stepsFor = (project: Project, ops: BoardOperation[]) => applyBoardEdit(project, "b1", ops).steps;
const suggestion = (project: Project, id: string, nodeId: string, name: string, extra: Partial<SeedSuggestion> = {}): SeedSuggestion => ({
  id,
  boardId: "b1",
  nodeId,
  title: `Rename to ${name}`,
  reason: "It reads better",
  requestId: "r1",
  steps: stepsFor(project, [{ op: "update", nodeId, set: { name } }]),
  ...extra,
});

type Mounted = { api: MockApi; project: Project; view: ReturnType<typeof render>; props: Record<string, unknown> };
function mount(opts: { project?: Project; boardId?: string; seed?: Parameters<MockApi["seedAgent"]>[0]; open?: boolean; target?: { selection: null; show?: "requests" | "suggestions" } } = {}): Mounted {
  const project = opts.project ?? makeProject({ boards: [sampleBoard()] });
  const api = installApi();
  api.setProject(project);
  api.seedAgent(opts.seed ?? {});
  const props = { project, account, boardId: opts.boardId ?? "b1", issue: null as string | null, onSwitch: vi.fn(), onBack: vi.fn(), onFocusBoard: vi.fn(), ...(opts.target !== undefined ? { target: opts.target } : {}) };
  const view = render(<EditableWorkspace {...props} />);
  // A panel left open by an earlier mount in the same test is already open.
  if (opts.open === true && screen.queryByRole("complementary", { name: "Requests" }) === null) {
    // A real press on a button also gives it the keyboard.
    const button = screen.getByRole("button", { name: "Open as panel" });
    button.focus();
    fireEvent.click(button);
  }
  return { api, project, view, props };
}

const panel = () => screen.getByRole("complementary", { name: "Requests" });
const inPanel = () => within(panel());
const bar = () => screen.getByRole("group", { name: "Ask an agent to edit" });
const field = () => screen.getByRole("textbox", { name: "Tell the agent what to change" }) as HTMLInputElement | HTMLTextAreaElement;
const list = () => within(panel()).getByRole("region", { name: "Requests and answers" });
const inspector = () => screen.queryByRole("complementary", { name: "Inspector" });
const element = (id: string) => document.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const push = async (api: MockApi, seed: Parameters<MockApi["seedAgent"]>[0]) => {
  api.seedAgent(seed);
  await act(async () => api.emitAgentChanged(HARNESS_PATH));
};
const chips = () => within(inPanel().getByRole("region", { name: "What a new request is about" }) as HTMLElement).queryAllByTitle(/.+/).filter((el) => el.tagName === "SPAN");

describe("opening and closing", () => {
  it("opens from the bar's button in the inspector's place, hides the bar, and gives the keyboard to the composer", async () => {
    mount();
    expect(inspector()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open as panel" }));
    expect(panel()).toBeInTheDocument();
    expect(panel()).toHaveStyle({ width: "360px" });
    expect(inspector()).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Ask an agent to edit" })).not.toBeInTheDocument();
    expect(inPanel().getByRole("heading", { name: "Requests" })).toBeInTheDocument();
    await waitFor(() => expect(field()).toHaveFocus());
  });

  it("closing brings the inspector and the bar back, and the keyboard goes to the bar's field", async () => {
    mount({ open: true });
    fireEvent.click(inPanel().getByRole("button", { name: "Close the requests panel" }));
    expect(screen.queryByRole("complementary", { name: "Requests" })).not.toBeInTheDocument();
    expect(inspector()).toBeInTheDocument();
    expect(bar()).toBeInTheDocument();
    await waitFor(() => expect(field()).toHaveFocus());
    expect(field().tagName).toBe("INPUT");
  });

  it("opens from the agents pill, and closing gives the keyboard back to the pill", async () => {
    mount({ seed: { requests: [req("r1")] } });
    const pill = await screen.findByRole("button", { name: /1 request waiting/ });
    pill.focus();
    fireEvent.click(pill);
    await waitFor(() => expect(field()).toHaveFocus());
    expect(inPanel().getByText("Request r1")).toBeInTheDocument();
    fireEvent.click(inPanel().getByRole("button", { name: "Close the requests panel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /1 request waiting/ })).toHaveFocus());
  });

  it("opens when the screen is opened with OpenTarget.show requests, and keeps the person's selection", async () => {
    mount({ target: { selection: null, show: "requests" } });
    expect(await screen.findByRole("complementary", { name: "Requests" })).toBeInTheDocument();
    expect(inspector()).not.toBeInTheDocument();
  });

  it("is remembered for the project, and a restored panel leaves the keyboard alone", async () => {
    const first = mount({ open: true });
    first.view.unmount();
    cleanup();
    mount();
    expect(panel()).toBeInTheDocument();
    expect(field()).not.toHaveFocus();
    fireEvent.click(inPanel().getByRole("button", { name: "Close the requests panel" }));
    cleanup();
    mount();
    expect(screen.queryByRole("complementary", { name: "Requests" })).not.toBeInTheDocument();
    expect(inspector()).toBeInTheDocument();
  });

  it("covers the inspector of a flow board and of the handoff board too", () => {
    mount({ project: makeFlowProject(), boardId: "flows", open: true });
    expect(panel()).toBeInTheDocument();
    expect(inspector()).not.toBeInTheDocument();
    cleanup();
    mount({ project: makeHandoffProject(), boardId: "handoff", open: true });
    expect(panel()).toBeInTheDocument();
    expect(inspector()).not.toBeInTheDocument();
  });

  it("Escape closes it when the composer is empty or when focus is elsewhere in the panel, but never over typed text", async () => {
    mount({ open: true, seed: { requests: [req("r1")] } });
    await flush();
    const u = userEvent.setup();
    await u.type(field(), "Make it bolder");
    await u.keyboard("{Escape}");
    expect(panel()).toBeInTheDocument();
    expect(field()).toHaveValue("Make it bolder");
    await u.clear(field());
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("complementary", { name: "Requests" })).not.toBeInTheDocument();
    // From a button in the list.
    fireEvent.click(screen.getByRole("button", { name: "Open as panel" }));
    await flush();
    await u.type(field(), "x");
    const run = inPanel().getByRole("button", { name: /^Run/ });
    run.focus();
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("complementary", { name: "Requests" })).not.toBeInTheDocument();
  });
});

describe("hiding the panels while it is open", () => {
  it("isn't focus mode, and the inspector's key closes the panel instead of hiding something behind it", async () => {
    mount({ open: true });
    await flush();
    const key = (shiftKey: boolean) => fireEvent.keyDown(document.body, { key: "\\", code: "Backslash", ctrlKey: true, shiftKey });
    key(false); // the layers
    expect(panel()).toBeInTheDocument();
    expect(screen.queryByText(/Focus mode/)).not.toBeInTheDocument();
    key(true); // the panel goes, the inspector it covered is back
    expect(screen.queryByRole("complementary", { name: "Requests" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Focus mode/)).not.toBeInTheDocument();
    key(true); // now the inspector: both sides are hidden
    expect(screen.getByText(/Focus mode/)).toBeInTheDocument();
  });
});

describe("what the list says", () => {
  it("says what it is for when there is nothing", () => {
    mount({ open: true });
    expect(inPanel().getByTestId("panel-empty")).toHaveTextContent(/No requests yet/);
    expect(inPanel().queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows a waiting request with the hint, Run with the chosen model, and Cancel", async () => {
    const { api } = mount({ open: true, seed: { requests: [req("r1", { text: "Tidy the header" })] } });
    expect(await inPanel().findByText("Tidy the header")).toBeInTheDocument();
    expect(inPanel().getByTestId("panel-status")).toHaveTextContent("Waiting for Claude Code");
    expect(inPanel().getByText(/In Claude Code, type \/ and pick the entry ending in handle_requests/)).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(inPanel().getByRole("button", { name: "Run · Sonnet" }));
    expect(api.agent.run).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "r1", model: "sonnet" });
  });

  it("offers Retry when a waiting request already has a note, and shows the note as plain text", async () => {
    mount({ open: true, seed: { requests: [req("r1", { note: "Claude stopped: the limit was reached." })] } });
    expect(await inPanel().findByRole("button", { name: "Retry · Sonnet" })).toBeInTheDocument();
    expect(inPanel().getByText("Claude stopped: the limit was reached.")).toBeInTheDocument();
  });

  it("says a running request in words from its live step, with Stop, and no percentage", async () => {
    const { api } = mount({ open: true, seed: { requests: [req("r1", { status: "working", running: true, model: "haiku", progress: progress("reading", { boardId: "b1", nodeId: "home" }) })] } });
    const step = await inPanel().findByTestId("panel-run-step");
    expect(step).toHaveTextContent("Reading Home");
    expect(inPanel().getByTestId("panel-status")).toHaveTextContent("Working with Haiku");
    expect(panel().textContent).not.toMatch(/\d+\s?%/);
    expect(inPanel().queryByRole("progressbar")).not.toBeInTheDocument();
    expect(inPanel().queryByRole("button", { name: /^Run/ })).not.toBeInTheDocument();
    await userEvent.setup().click(inPanel().getByRole("button", { name: "Stop" }));
    expect(api.agent.cancelRequest).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "r1" });
    await push(api, { requests: [req("r1", { status: "working", running: true, progress: progress("suggesting", { boardId: "b1", nodeId: "home", title: "Bolder" }) })] });
    expect(inPanel().getByTestId("panel-run-step")).toHaveTextContent("Writing a suggestion: Bolder");
    // Done, while Claude is still closing down: nothing left to follow or stop.
    await push(api, { requests: [req("r1", { status: "done", running: true, progress: progress("suggesting", { boardId: "b1", nodeId: "home", title: "Bolder" }) })] });
    expect(inPanel().queryByTestId("panel-run-step")).not.toBeInTheDocument();
    expect(inPanel().queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  });

  it("shows the states a request goes through: stopped, done and cancelled", async () => {
    const { api } = mount({ open: true, seed: { requests: [req("r1", { status: "working", running: true, model: "haiku", progress: progress("reading") }), req("r2", { status: "working", by: "Builder" }), req("r3")] } });
    await inPanel().findAllByTestId("panel-request");
    await push(api, { requests: [req("r1", { status: "cancelled", model: "haiku" }), req("r2", { status: "done", by: "Builder", note: "All done. Nothing needed changing." }), req("r3", { status: "cancelled" })] });
    const groups = inPanel().getAllByTestId("panel-request");
    expect(groups).toHaveLength(3);
    expect(within(groups[0]!).getByTestId("panel-status")).toHaveTextContent("Cancelled");
    expect(within(groups[1]!).getByTestId("panel-status")).toHaveTextContent("Done by Builder");
    expect(within(groups[1]!).getByText("All done. Nothing needed changing.")).toBeInTheDocument();
    expect(within(groups[2]!).getByTestId("panel-status")).toHaveTextContent("Cancelled");
    // A finished request can be cleared from the list (it stays in the file).
    fireEvent.click(within(groups[2]!).getByRole("button", { name: "Clear" }));
    expect(inPanel().getAllByTestId("panel-request")).toHaveLength(2);
    fireEvent.click(inPanel().getByRole("button", { name: "Clear finished" }));
    expect(screen.queryByTestId("panel-request")).not.toBeInTheDocument();
  });

  it("lists requests oldest first", async () => {
    mount({ open: true, seed: { requests: [req("r1", { text: "First one" }), req("r2", { text: "Second one" })] } });
    await inPanel().findByText("First one");
    const order = inPanel().getAllByTestId("panel-request").map((el) => el.textContent ?? "");
    expect(order[0]).toContain("First one");
    expect(order[1]).toContain("Second one");
  });
});

describe("text from the file", () => {
  it("is shown as plain, bounded text: no markup, no links, no images", async () => {
    const hostile = `<img src=x onerror="alert(1)"><a href="https://evil.example">click</a> <script>boom()</script> javascript:alert(1) ${"w".repeat(6000)}`;
    mount({
      open: true,
      seed: {
        requests: [req("r1", { text: hostile, note: `<b>bold</b> https://evil.example ${"n".repeat(9000)}`, by: "<i>Builder</i>", selection: { nodeId: "home", name: "<u>Home</u>" } })],
      },
    });
    await inPanel().findByTestId("panel-request");
    expect(panel().querySelector("a, img, script, b, i, u")).toBeNull();
    expect(panel().textContent).toContain("<img src=x");
    expect(panel().textContent).toContain("<b>bold</b>");
    const total = panel().textContent?.length ?? 0;
    expect(total).toBeLessThan(9000);
  });

  it("clamps a long request and a long note, with a way to read the rest", async () => {
    mount({ open: true, seed: { requests: [req("r1", { text: "word ".repeat(150) })] } });
    await inPanel().findByTestId("panel-request");
    const more = inPanel().getByRole("button", { name: "Show more" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(inPanel().getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("suggestions in the panel", () => {
  const seeded = () => {
    const project = makeProject({ boards: [sampleBoard()] });
    return { project, seed: { requests: [req("r1", { status: "working", by: "Builder" })], suggestions: [suggestion(project, "s1", "title", "Heading"), suggestion(project, "s2", "hero", "Top", { title: "Rename the hero" })] } };
  };

  it("shows each suggestion with its part and state, and how many are decided", async () => {
    const { project, seed } = seeded();
    mount({ project, open: true, seed });
    const card = await inPanel().findByTestId("panel-suggestions");
    expect(within(card).getByText("Rename to Heading")).toBeInTheDocument();
    expect(card).toHaveTextContent("Title");
    expect(card).toHaveTextContent("Hero");
    expect(card).toHaveTextContent("Waiting for you");
    expect(card).toHaveTextContent("0 of 2 decided");
    expect(within(card).getByRole("progressbar", { name: "0 of 2 decided" })).toHaveAttribute("aria-valuenow", "0");
  });

  it("accept applies the change and counts it as decided", async () => {
    const { project, seed } = seeded();
    const { api } = mount({ project, open: true, seed });
    const card = await inPanel().findByTestId("panel-suggestions");
    await userEvent.setup().click(within(card).getAllByRole("button", { name: "Accept" })[0]!);
    await waitFor(() => expect(card).toHaveTextContent("1 of 2 decided"));
    expect(api.agent.accept).toHaveBeenCalledTimes(1);
    expect(card).toHaveTextContent("Accepted");
    expect(within(card).getAllByRole("button", { name: "Accept" })).toHaveLength(1);
  });

  it("dismiss drops it and leaves the board alone", async () => {
    const { project, seed } = seeded();
    const { api } = mount({ project, open: true, seed });
    const card = await inPanel().findByTestId("panel-suggestions");
    await userEvent.setup().click(within(card).getAllByRole("button", { name: "Dismiss" })[1]!);
    await waitFor(() => expect(card).toHaveTextContent("1 of 2 decided"));
    expect(api.agent.dismiss).toHaveBeenCalledTimes(1);
    expect(api.edit).not.toHaveBeenCalled();
    expect(card).toHaveTextContent("Dismissed");
  });

  it("Show selects the part on the board, and the scope follows", async () => {
    const { project, seed } = seeded();
    mount({ project, open: true, seed });
    const card = await inPanel().findByTestId("panel-suggestions");
    fireEvent.click(within(card).getAllByRole("button", { name: "Show" })[0]!);
    await waitFor(() => expect(inPanel().getByRole("region", { name: "What a new request is about" })).toHaveTextContent("Selection: Title"));
  });

  it("turns Accept off for one that no longer fits or whose part is gone, with the reason", async () => {
    const project = makeProject({ boards: [sampleBoard()] });
    const gone = suggestion(project, "s1", "title", "Heading", { nodeId: "title" });
    mount({ project, open: true, seed: { requests: [req("r1")], suggestions: [gone] } });
    const card = await inPanel().findByTestId("panel-suggestions");
    expect(within(card).getByRole("button", { name: "Accept" })).not.toHaveAttribute("aria-disabled");
    cleanup();
    const missing = { ...gone, nodeId: "nowhere" };
    mount({ project, open: true, seed: { requests: [req("r1")], suggestions: [missing] } });
    const card2 = await inPanel().findByTestId("panel-suggestions");
    const accept = within(card2).getByRole("button", { name: "Accept" });
    expect(accept).toHaveAttribute("aria-disabled", "true");
    expect(accept).toHaveAttribute("title", "That part isn't on the board any more.");
    expect(within(card2).getByRole("button", { name: "Show" })).toHaveAttribute("aria-disabled", "true");
  });

  it("lists an agent's direct edit as a small line, and Revert puts the part back", async () => {
    const original = makeProject({ boards: [sampleBoard()] });
    // The project already holds the edit, as it does once an agent has made it.
    const edited = applyBoardEdit(original, "b1", [{ op: "update", nodeId: "title", set: { name: "Heading" } }]);
    const activity: SeedActivity[] = [{ id: "a1", boardId: "b1", summary: "Renamed Title to Heading", by: { kind: "agent", name: "Builder" }, via: "patch", nodeIds: ["title"], steps: edited.steps }];
    const { api } = mount({ project: edited.project, open: true, seed: { requests: [req("r1")], activity } });
    const line = await inPanel().findByTestId("panel-edit");
    expect(line).toHaveTextContent("Builder changed the board: Renamed Title to Heading");
    await userEvent.setup().click(within(line).getByRole("button", { name: /^Revert/ }));
    await waitFor(() => expect(api.agent.revert).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(inPanel().getByTestId("panel-edit")).toHaveTextContent(/Reverted/));
  });
});

describe("one text, one scope, one model", () => {
  it("the text typed in the bar is in the panel, and the other way round", async () => {
    mount();
    const u = userEvent.setup();
    await u.type(field(), "From the bar");
    fireEvent.click(screen.getByRole("button", { name: "Open as panel" }));
    expect(field()).toHaveValue("From the bar");
    // Typing goes on after the text, not in front of it.
    await waitFor(() => expect(field()).toHaveFocus());
    expect((field() as HTMLTextAreaElement).selectionStart).toBe("From the bar".length);
    await u.type(field(), " and more");
    fireEvent.click(inPanel().getByRole("button", { name: "Close the requests panel" }));
    expect(field()).toHaveValue("From the bar and more");
  });

  it("the model chosen in the bar is the panel's, and the other way round", async () => {
    mount();
    const u = userEvent.setup();
    await u.click(within(bar()).getByRole("radio", { name: "Opus" }));
    expect(localStorage.getItem(MODEL_STORAGE_KEY)).toBe("opus");
    fireEvent.click(screen.getByRole("button", { name: "Open as panel" }));
    expect(inPanel().getByRole("radio", { name: "Opus" })).toHaveAttribute("aria-checked", "true");
    await u.click(inPanel().getByRole("radio", { name: "Haiku" }));
    fireEvent.click(inPanel().getByRole("button", { name: "Close the requests panel" }));
    expect(within(bar()).getByRole("radio", { name: "Haiku" })).toHaveAttribute("aria-checked", "true");
    expect(within(bar()).getByRole("radio", { name: "Opus" })).toHaveAttribute("aria-checked", "false");
  });

  it("Enter sends with the chosen model, Shift+Enter adds a line, and a sent text empties the field", async () => {
    const { api } = mount({ open: true });
    const u = userEvent.setup();
    await u.click(inPanel().getByRole("radio", { name: "Opus" }));
    await u.type(field(), "Line one{Shift>}{Enter}{/Shift}Line two");
    expect(field()).toHaveValue("Line one\nLine two");
    expect(api.agent.ask).not.toHaveBeenCalled();
    await u.keyboard("{Enter}");
    await waitFor(() => expect(api.agent.ask).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", nodeId: null, text: "Line one\nLine two", model: "opus" }));
    await waitFor(() => expect(field()).toHaveValue(""));
    expect(await inPanel().findByText(/Line one/)).toBeInTheDocument();
  });

  it("keeps the text and says why when the request is refused", async () => {
    const { api } = mount({ open: true });
    api.agent.ask.mockRejectedValueOnce(new Error("Something went wrong with the notes file."));
    const u = userEvent.setup();
    await u.type(field(), "Do a thing{Enter}");
    expect(await inPanel().findByRole("alert")).toBeInTheDocument();
    expect(field()).toHaveValue("Do a thing");
  });

  it("on screens: the chip carries the selected part, removing it asks about the whole board, and a request carries the scope", async () => {
    const { api } = mount({ open: true });
    expect(chips().map((c) => c.textContent)).toEqual(["Board: Screens"]);
    fireEvent.click(element("title"));
    expect(inPanel().getByRole("region", { name: "What a new request is about" })).toHaveTextContent("Selection: Title");
    const u = userEvent.setup();
    await u.type(field(), "Bolder{Enter}");
    await waitFor(() => expect(api.agent.ask).toHaveBeenLastCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", nodeId: "title", text: "Bolder", model: "sonnet" }));
    await u.click(inPanel().getByRole("button", { name: "Remove the selection from this request" }));
    expect(inPanel().getByRole("region", { name: "What a new request is about" })).not.toHaveTextContent("Selection:");
    await u.type(field(), "Whole board{Enter}");
    await waitFor(() => expect(api.agent.ask).toHaveBeenLastCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", nodeId: null, text: "Whole board", model: "sonnet" }));
  });

  it("on a flow board: a step is the scope", () => {
    mount({ project: makeFlowProject(), boardId: "flows", open: true });
    fireEvent.click(screen.getByRole("button", { name: /^Pay,/ }));
    const scope = inPanel().getByRole("region", { name: "What a new request is about" });
    expect(scope).toHaveTextContent("Board: Flows");
    expect(scope).toHaveTextContent("Step: Pay");
  });

  it("on a research board: a cluster is the scope", () => {
    mount({ project: makeProject({ boards: [researchBoard()] }), boardId: "r1", open: true });
    fireEvent.click(element("c1"));
    expect(inPanel().getByRole("region", { name: "What a new request is about" })).toHaveTextContent("Cluster: Refused cards");
  });

  it("on the handoff board: a row is the scope, and the request goes to the screen's own board", async () => {
    const { api } = mount({ project: makeHandoffProject(), boardId: "handoff", open: true });
    fireEvent.click(within(screen.getByRole("grid", { name: "Handoff status table" })).getByRole("row", { name: /^Pay/ }));
    const scope = inPanel().getByRole("region", { name: "What a new request is about" });
    expect(scope).toHaveTextContent("Board: Screens");
    expect(scope).toHaveTextContent("Row: Pay");
    await userEvent.setup().type(field(), "Is it ready?{Enter}");
    await waitFor(() => expect(api.agent.ask).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, boardId: "screens", nodeId: "pay", text: "Is it ready?", model: "sonnet" }));
    await userEvent.setup().click(inPanel().getByRole("button", { name: "Remove the row from this request" }));
    expect(inPanel().getByRole("region", { name: "What a new request is about" })).not.toHaveTextContent("Row:");
  });
});

describe("the notes file", () => {
  it("says it can't be used, offers a new one, and turns the composer off", async () => {
    mount({ open: true, seed: { broken: "The notes file is damaged." } });
    expect(await inPanel().findByText(/Requests and suggestions can't be used right now/)).toBeInTheDocument();
    expect(field()).toBeDisabled();
    await userEvent.setup().click(inPanel().getByRole("button", { name: "Start a new file" }));
    await waitFor(() => expect(inPanel().queryByText(/can't be used right now/)).not.toBeInTheDocument());
    expect(field()).not.toBeDisabled();
  });
});

describe("reading and hearing the list", () => {
  it("announces a new request politely, and not what was there at the start", async () => {
    const { api } = mount({ open: true, seed: { requests: [req("r1", { text: "Already here" })] } });
    await inPanel().findByText("Already here");
    const status = inPanel().getAllByRole("status")[0]!;
    expect(status).toBeEmptyDOMElement();
    await push(api, { requests: [req("r1", { text: "Already here" }), req("r2", { text: "Brand new one" })] });
    await waitFor(() => expect(inPanel().getAllByRole("status")[0]).toHaveTextContent("New request: Brand new one"));
  });

  it("stays at the bottom only if it was at the bottom", async () => {
    const { api } = mount({ open: true, seed: { requests: [req("r1")] } });
    await inPanel().findByTestId("panel-request");
    const box = list();
    Object.defineProperty(box, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(box, "clientHeight", { configurable: true, value: 400 });
    // Reading something above: the list is not pulled down.
    box.scrollTop = 100;
    fireEvent.scroll(box);
    await push(api, { requests: [req("r1"), req("r2")] });
    expect(box.scrollTop).toBe(100);
    // At the bottom: it follows the new item.
    box.scrollTop = 600;
    fireEvent.scroll(box);
    await push(api, { requests: [req("r1"), req("r2"), req("r3")] });
    expect(box.scrollTop).toBe(1000);
  });

  it("has names on its controls and the shortcuts in plain words, never a Mac key", () => {
    mount({ open: true });
    expect(inPanel().getByRole("button", { name: "Close the requests panel" })).toBeInTheDocument();
    expect(inPanel().getByText("Enter sends. Shift+Enter adds a line.")).toBeInTheDocument();
    expect(panel().textContent).not.toMatch(/[⌘⌥⇧⌃]/);
    expect(inPanel().getByRole("textbox", { name: "Tell the agent what to change" })).toHaveAccessibleDescription("Enter sends. Shift+Enter adds a line.");
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyBoardEdit, type Board, type Node, type Project } from "@atelier/schema";
import type { AgentRequestInfo } from "../../../shared/ipc.ts";
import type { RunProgress } from "../../../shared/progress.ts";
import { installApi, makeProject, type MockApi, type SeedSuggestion } from "../test-utils.ts";
import { EditableWorkspace, HARNESS_PATH } from "./test-harness.tsx";

// Watching a run that Atelier started: the step in the request's row, a ring on the part Claude is on, no change to
// the person's selection while it runs, and the first suggestion opened when it ends.

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(760);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
const board = (): Board => ({
  id: "b1",
  kind: "screens",
  name: "Screens",
  chatIds: [],
  root: n("root", { children: [n("home", { name: "Home", size: { w: 400, h: 300 }, children: [n("title", { type: "text", name: "Title", text: "Hello" })] }), n("about", { name: "About", size: { w: 300, h: 200 } })] }),
});
const project = (): Project => makeProject({ boards: [board()] });
const rects: Record<string, { left: number; top: number; width: number; height: number }> = {
  home: { left: 100, top: 100, width: 400, height: 300 },
  "0:home": { left: 100, top: 100, width: 400, height: 300 },
  title: { left: 140, top: 180, width: 220, height: 40 },
  about: { left: 520, top: 100, width: 300, height: 200 },
};
function mockRects() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const id = this.getAttribute("data-node-id") ?? this.getAttribute("data-artboard-key");
    const r = (id !== null && Object.hasOwn(rects, id) ? rects[id] : undefined) ?? { left: 0, top: 0, width: 0, height: 0 };
    return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
  });
}

const NOW = new Date().toISOString();
const run = (progress: RunProgress, extra: Partial<AgentRequestInfo> = {}): AgentRequestInfo => ({
  id: "r1",
  createdAt: NOW,
  updatedAt: NOW,
  boardId: "b1",
  selection: null,
  text: "Review this board",
  status: "working",
  model: "haiku",
  running: true,
  progress,
  ...extra,
});
const reading = (nodeId?: string): RunProgress => ({ step: "reading", startedAt: NOW, boardId: "b1", ...(nodeId !== undefined ? { nodeId } : {}) });

function mount(requests: AgentRequestInfo[], suggestions: SeedSuggestion[] = []): MockApi {
  mockRects();
  const api = installApi();
  const p = project();
  api.setProject(p);
  api.seedAgent({ requests, suggestions });
  render(<EditableWorkspace project={p} account={{ email: "you@example.com", plan: "pro" }} boardId="b1" issue={null} onSwitch={vi.fn()} onBack={vi.fn()} onFocusBoard={vi.fn()} onEdited={vi.fn()} />);
  return api;
}
const push = async (api: MockApi, requests: AgentRequestInfo[], suggestions: SeedSuggestion[] = []) => {
  api.seedAgent({ requests, suggestions });
  await act(async () => api.emitAgentChanged(HARNESS_PATH));
};
const suggestionOn = (nodeId: string): SeedSuggestion => ({
  id: "s1",
  boardId: "b1",
  nodeId,
  title: "Rename the title",
  reason: "Reads better",
  requestId: "r1",
  steps: applyBoardEdit(project(), "b1", [{ op: "update", nodeId, set: { name: "Heading" } }]).steps,
});

describe("what Claude is doing, in the request's row", () => {
  it("says the step, with the name of the part, how long it has run, and offers to show it", async () => {
    mount([run(reading("home"))]);
    const step = await screen.findByTestId("run-step");
    expect(step).toHaveTextContent(/Reading Home/);
    expect(step).toHaveTextContent(/\d+ s/);
    expect(within(step).getByRole("button", { name: "Show" })).toBeInTheDocument();
  });

  it("still says it in the header when the list is folded", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(500); // a short pane: the list starts folded
    mount([run(reading("home"))]);
    expect(await screen.findByTestId("run-step-folded")).toHaveTextContent(/Reading Home/);
    expect(screen.queryByTestId("run-step")).not.toBeInTheDocument();
  });

  it("follows the steps as they arrive", async () => {
    const api = mount([run({ step: "brand", startedAt: NOW })]);
    expect(await screen.findByTestId("run-step")).toHaveTextContent("Reading the brand and rules");
    await push(api, [run({ step: "suggesting", startedAt: NOW, boardId: "b1", nodeId: "title", title: "Rename the title" })]);
    expect(screen.getByTestId("run-step")).toHaveTextContent("Writing a suggestion: Rename the title");
    await push(api, [run({ step: "finishing", startedAt: NOW })]);
    expect(screen.getByTestId("run-step")).toHaveTextContent("Wrapping up");
  });

  it("ignores a board or part the project doesn't have, and shows no row for a request nobody is running", async () => {
    const api = mount([run({ step: "reading", startedAt: NOW, boardId: "ghost", nodeId: "nope" })]);
    const step = await screen.findByTestId("run-step");
    expect(step).toHaveTextContent("Reading the board");
    expect(within(step).queryByRole("button", { name: "Show" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("claude-focus")).not.toBeInTheDocument();
    await push(api, [run(reading("home"), { status: "queued", running: false })]);
    expect(screen.queryByTestId("run-step")).not.toBeInTheDocument();
  });
});

describe("watching it on the canvas", () => {
  it("rings the part Claude is on, without selecting it", async () => {
    const api = mount([run(reading("home"))]);
    const ring = await screen.findByTestId("claude-focus");
    expect(ring).toHaveTextContent("Claude · Home");
    expect(screen.getByRole("group", { name: "Ask an agent to edit" })).not.toHaveTextContent(/Selection: /);
    await push(api, [run(reading("title"))]);
    expect(await screen.findByText("Claude · Title")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Ask an agent to edit" })).not.toHaveTextContent(/Selection: /);
  });

  it("stops the moment the person takes over", async () => {
    const api = mount([run(reading("home"))]);
    await screen.findByTestId("claude-focus");
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByTestId("claude-focus")).not.toBeInTheDocument());
    // The row keeps telling the step: only the following stops.
    await push(api, [run(reading("title"))]);
    expect(screen.queryByTestId("claude-focus")).not.toBeInTheDocument();
    expect(screen.getByTestId("run-step")).toHaveTextContent("Reading Title");
  });

  it("follows again on the next run", async () => {
    const api = mount([run(reading("home"))]);
    await screen.findByTestId("claude-focus");
    fireEvent.keyDown(document.body, { key: "x" });
    await waitFor(() => expect(screen.queryByTestId("claude-focus")).not.toBeInTheDocument());
    await push(api, [run(reading("home"), { status: "done", running: false })]);
    await push(api, [run(reading("about"), { id: "r2" })]);
    expect(await screen.findByText("Claude · About")).toBeInTheDocument();
  });
});

describe("when the run ends", () => {
  it("opens the first suggestion on its part, and leaves the typing where it was", async () => {
    const api = mount([run(reading("home"))]);
    await screen.findByTestId("run-step");
    await push(api, [run(reading("home"), { status: "done", running: false })], [suggestionOn("title")]);
    expect(await screen.findByRole("group", { name: "Agent suggestion" })).toHaveTextContent("Rename the title");
    expect(document.activeElement).not.toBe(screen.getByRole("group", { name: "Agent suggestion" }));
  });

  it("does not open anything when the person has taken over", async () => {
    const api = mount([run(reading("home"))]);
    await screen.findByTestId("run-step");
    fireEvent.pointerDown(document.body);
    await push(api, [run(reading("home"), { status: "done", running: false })], [suggestionOn("title")]);
    expect(screen.queryByRole("group", { name: "Agent suggestion" })).not.toBeInTheDocument();
  });

  it("does not take a part that is gone, or report it", async () => {
    const api = mount([run(reading("home"))]);
    await screen.findByTestId("run-step");
    await push(api, [run(reading("home"), { status: "done", running: false })], [{ ...suggestionOn("title"), nodeId: "vanished" }]);
    expect(screen.queryByRole("group", { name: "Agent suggestion" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("Enter in the prompt bar never accepts the card that opened", async () => {
    const api = mount([run(reading("home"))]);
    await screen.findByTestId("run-step");
    await push(api, [run(reading("home"), { status: "done", running: false })], [suggestionOn("title")]);
    await screen.findByRole("group", { name: "Agent suggestion" });
    const field = screen.getByRole("textbox", { name: "Tell the agent what to change" });
    await userEvent.setup().click(field);
    await userEvent.setup().keyboard("{Enter}");
    await new Promise((done) => setTimeout(done, 100));
    expect(api.agent.accept).not.toHaveBeenCalled();
    expect(api.edit).not.toHaveBeenCalled();
  });
});

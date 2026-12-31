import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, Node } from "@atelier/schema";
import type { AgentRequestInfo } from "../../../shared/ipc.ts";
import { installApi, ipcError, makeProject } from "../test-utils.ts";
import { MODEL_STORAGE_KEY } from "./modelPref.ts";
import { EditableWorkspace, HARNESS_PATH } from "./test-harness.tsx";

// The model picker in the prompt bar, and what a request in the list says about the model it runs with.

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(760); // a tall pane: the request list starts open
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(window, "atelier");
});

const n = (id: string, extra: Partial<Node> = {}): Node => ({ id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra });
const board = (): Board => ({ id: "b1", kind: "screens", name: "Screens", chatIds: [], root: n("root", { children: [n("home", { name: "Home", size: { w: 400, h: 300 } })] }) });
const NOW = new Date().toISOString();
const req = (extra: Partial<AgentRequestInfo> = {}): AgentRequestInfo => ({ id: "r1", createdAt: NOW, updatedAt: NOW, boardId: "b1", selection: null, text: "Make it calmer", status: "queued", ...extra });

function mount(requests: AgentRequestInfo[] = []) {
  const api = installApi();
  const project = makeProject({ boards: [board()] });
  api.setProject(project);
  api.seedAgent({ requests });
  render(<EditableWorkspace project={project} account={{ email: "you@example.com", plan: "pro" }} boardId="b1" issue={null} onSwitch={vi.fn()} onBack={vi.fn()} onFocusBoard={vi.fn()} onEdited={vi.fn()} />);
  return api;
}
const picker = () => screen.getByRole("radiogroup", { name: "Model for this request" });
const pick = async (u: ReturnType<typeof userEvent.setup>, label: "Haiku" | "Sonnet" | "Opus") => u.click(within(await screen.findByRole("radiogroup", { name: "Model for this request" })).getByRole("radio", { name: label }));
const picked = async () => within(await screen.findByRole("radiogroup", { name: "Model for this request" })).getByRole("radio", { checked: true });
const field = () => screen.getByRole("textbox", { name: "Tell the agent what to change" });

describe("the model picker", () => {
  it("offers Haiku, Sonnet and Opus, and starts on Sonnet rather than the heaviest one", async () => {
    mount();
    const group = await screen.findByRole("radiogroup", { name: "Model for this request" });
    expect(within(group).getAllByRole("radio").map((o) => o.textContent)).toEqual(["Haiku", "Sonnet", "Opus"]);
    expect(await picked()).toHaveTextContent("Sonnet");
    expect(group).toHaveAttribute("title", expect.stringMatching(/Balanced/));
    // It adds no combobox or option, which other controls on the page look for.
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("sends the request with the model that is picked, and remembers the choice", async () => {
    const api = mount();
    const u = userEvent.setup();
    await pick(u, "Haiku");
    expect(picker()).toHaveAttribute("title", expect.stringMatching(/Fastest, lightest/));
    expect(localStorage.getItem(MODEL_STORAGE_KEY)).toBe("haiku");
    await u.type(field(), "Smaller title{Enter}");
    expect(api.agent.ask).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, boardId: "b1", nodeId: null, text: "Smaller title", model: "haiku" });
    await vi.waitFor(() => expect(screen.getAllByRole("status").some((el) => /with Haiku/.test(el.textContent ?? ""))).toBe(true));
  });

  it("starts on the model that was picked last time", async () => {
    localStorage.setItem(MODEL_STORAGE_KEY, "opus");
    mount();
    expect(await picked()).toHaveTextContent("Opus");
    expect(picker()).toHaveAttribute("title", expect.stringMatching(/uses your limit fastest/));
  });

  it.each(["gpt-5", "Opus", "opus --dangerously-skip-permissions", ""])("ignores a stored choice of %j and uses Sonnet", async (stored) => {
    localStorage.setItem(MODEL_STORAGE_KEY, stored);
    mount();
    expect(await picked()).toHaveTextContent("Sonnet");
  });
});

describe("a request in the list", () => {
  it("says it is starting while Atelier gets Claude going, and offers no Run", async () => {
    mount([req({ model: "haiku", running: true })]);
    expect(await screen.findByText(/Starting with Haiku…/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Run|Retry)/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("says which model is working on it, and leaves a request that is being worked on alone", async () => {
    mount([req({ status: "working", model: "opus", running: true })]);
    expect(await screen.findByText(/Working with Opus/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Run|Retry)/ })).not.toBeInTheDocument();
  });

  it("does not offer Run on a request somebody's own Claude Code is working on", async () => {
    mount([req({ status: "working", by: "Claude Code" })]);
    expect(await screen.findByText(/Being worked on by Claude Code/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Run|Retry)/ })).not.toBeInTheDocument();
  });

  it("shows why a run didn't finish, and Retry runs it again with the model that is picked now", async () => {
    const api = mount([req({ model: "opus", note: "You've reached your Claude usage limit for now. Wait for it to reset, or press Run with a lighter model." })]);
    const u = userEvent.setup();
    expect(await screen.findByText(/Not running\. Ready to run with Opus/)).toBeInTheDocument();
    expect(screen.getByText(/usage limit/)).toBeInTheDocument();
    await pick(u, "Haiku");
    await u.click(screen.getByRole("button", { name: /Retry · Haiku/ }));
    expect(api.agent.run).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "r1", model: "haiku" });
  });

  it("offers Run on a request that was never started, as the old ones are", async () => {
    const api = mount([req()]);
    const u = userEvent.setup();
    expect(await screen.findByText(/Waiting for Claude Code/)).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: /Run · Sonnet/ }));
    expect(api.agent.run).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "r1", model: "sonnet" });
  });

  it("says why when it can't start, and keeps the request", async () => {
    const api = mount([req()]);
    api.agent.run.mockRejectedValueOnce(ipcError("agent:run", "UserFacingError", "Claude Code isn't installed on this computer."));
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: /Run · Sonnet/ }));
    expect(await screen.findByText(/Claude Code isn't installed/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting for Claude Code/)).toBeInTheDocument();
  });

  it("explains that Atelier runs it, and how to use your own session instead", async () => {
    mount([req()]);
    expect(await screen.findByText(/Atelier runs a request in your Claude Code with the model you pick/)).toBeInTheDocument();
    expect(screen.getByText(/In Claude Code, type \/ and pick the entry ending in handle_requests/)).toBeInTheDocument();
  });

  it("drops the hint while a run is under way", async () => {
    mount([req({ model: "sonnet", running: true })]);
    await screen.findByText(/Starting with Sonnet…/);
    expect(screen.queryByText(/Atelier runs a request in your Claude Code/)).not.toBeInTheDocument();
  });
});

describe("the model picker from the keyboard", () => {
  it("is one tab stop, and the arrow keys move the choice and the focus", async () => {
    mount();
    const u = userEvent.setup();
    const sonnet = within(await screen.findByRole("radiogroup", { name: "Model for this request" })).getByRole("radio", { name: "Sonnet" });
    sonnet.focus();
    await u.keyboard("{ArrowRight}");
    expect(await picked()).toHaveTextContent("Opus");
    expect(await picked()).toHaveFocus();
    await u.keyboard("{ArrowRight}");
    expect(await picked()).toHaveTextContent("Haiku");
    await u.keyboard("{ArrowLeft}");
    expect(await picked()).toHaveTextContent("Opus");
    expect(localStorage.getItem(MODEL_STORAGE_KEY)).toBe("opus");
    expect(screen.getAllByRole("radio").filter((r) => r.getAttribute("tabindex") === "0")).toHaveLength(1);
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyBoardEdit, type Board, type BoardOperation, type Node, type Project } from "@atelier/schema";
import { installApi, ipcError, makeProject, type MockApi, type SeedActivity, type SeedSuggestion } from "../test-utils.ts";
import { EditableWorkspace, HARNESS_PATH } from "./test-harness.tsx";

// B9 part B: recent edits in the inspector, the blue dots, the "Applied by an agent" notice, the History window, and
// the small fixes to part A (a short pane folds the request list; the hint shows only while a request is waiting).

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
const rename = (id: string, name: string): BoardOperation[] => [{ op: "update", nodeId: id, set: { name } }];

const rects = {
  home: { left: 100, top: 100, width: 400, height: 300 },
  "0:home": { left: 100, top: 100, width: 400, height: 300 },
  hero: { left: 120, top: 150, width: 300, height: 100 },
  title: { left: 140, top: 180, width: 220, height: 40 },
  about: { left: 520, top: 100, width: 300, height: 200 },
};
function mockRects() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const id = this.getAttribute("data-node-id") ?? this.getAttribute("data-artboard-key");
    const r = (id !== null && Object.hasOwn(rects, id) ? rects[id as keyof typeof rects] : undefined) ?? { left: 0, top: 0, width: 0, height: 0 };
    return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
  });
}

// The project "on disk" after an agent renamed the title; the edit's steps go back to the original.
const original = projectWith(sampleBoard(), otherBoard());
const renamed = applyBoardEdit(original, "b1", rename("title", "Heading"));
const AGENT = { kind: "agent", name: "Some Agent" } as const;
const edit = (id: string, extra: Partial<SeedActivity> = {}): SeedActivity => ({
  id,
  boardId: "b1",
  summary: `Renamed Title to Heading (${id})`,
  by: AGENT,
  via: "patch",
  nodeIds: ["title"],
  steps: renamed.steps,
  ...extra,
});

function mount(seed: Parameters<MockApi["seedAgent"]>[0] = {}, project: Project = renamed.project) {
  const api = installApi();
  api.setProject(project);
  api.seedAgent(seed);
  const props = { account, boardId: "b1", issue: null as string | null, onSwitch: vi.fn(), onBack: vi.fn(), onFocusBoard: vi.fn(), onEdited: vi.fn() };
  const view = render(<EditableWorkspace project={project} {...props} />);
  const again = (next: Project) => view.rerender(<EditableWorkspace project={next} {...props} />);
  return { api, project, again };
}

const element = (id: string) => document.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
const click = (el: Element) => fireEvent.click(el);
const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const recent = () => screen.getByRole("group", { name: "Recent edits on this element" });
const notice = () => screen.getByTestId("applied-notice");
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const history = () => screen.getByRole("dialog", { name: "History" });
const announced = () => screen.getAllByRole("status").map((el) => el.textContent ?? "").join(" | ");

async function selectTitle() {
  mockRects();
  await flush();
  click(element("title"));
}

describe("recent edits on the selected part", () => {
  it("lists who, what and when, newest first, with Revert, and shows nothing for a part nobody touched", async () => {
    mount({ activity: [edit("a1", { by: { kind: "person" }, via: "edit", summary: "Made it bolder" }), edit("a2", { summary: "Shortened the text" })] });
    await selectTitle();
    const rows = within(recent()).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Some Agent");
    expect(rows[0]).toHaveTextContent("Shortened the text");
    expect(rows[0]).toHaveTextContent("just now");
    expect(rows[1]).toHaveTextContent("You");
    expect(within(rows[1]!).getByRole("button", { name: /^Revert/ })).toBeInTheDocument();
    click(element("about"));
    expect(screen.queryByRole("group", { name: "Recent edits on this element" })).not.toBeInTheDocument();
  });

  it("has no section at all when there is nothing to list", async () => {
    mount();
    await selectTitle();
    expect(screen.queryByRole("group", { name: "Recent edits on this element" })).not.toBeInTheDocument();
    expect(screen.queryByText("Recent edits on this element")).not.toBeInTheDocument();
  });

  it("shows a suggestion waiting for the part with a Pending chip and no Revert", async () => {
    const waiting: SeedSuggestion = { id: "s1", boardId: "b1", nodeId: "title", title: "Try a shorter title", reason: "", steps: applyBoardEdit(renamed.project, "b1", rename("title", "Short")).steps };
    mount({ suggestions: [waiting] });
    await selectTitle();
    const row = within(recent()).getByRole("listitem");
    expect(row).toHaveTextContent("Try a shorter title");
    expect(within(row).getByText("Pending")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Revert/ })).not.toBeInTheDocument();
  });

  it("lists the newest five and the rest on Show all", async () => {
    mount({ activity: Array.from({ length: 7 }, (_, i) => edit(`a${i}`, { summary: `Edit number ${i}` })) });
    await selectTitle();
    expect(within(recent()).getAllByRole("listitem")).toHaveLength(5);
    expect(within(recent()).getAllByRole("listitem")[0]).toHaveTextContent("Edit number 6");
    click(within(recent()).getByRole("button", { name: "Show all 7" }));
    expect(within(recent()).getAllByRole("listitem")).toHaveLength(7);
    click(within(recent()).getByRole("button", { name: "Show fewer" }));
    expect(within(recent()).getAllByRole("listitem")).toHaveLength(5);
  });

  it("reverts through the agent call, then says Reverted and keeps the keyboard on the line", async () => {
    const { api } = mount({ activity: [edit("a1")] });
    await selectTitle();
    const u = userEvent.setup();
    const button = within(recent()).getByRole("button", { name: /^Revert/ });
    await u.click(button);
    await waitFor(() => expect(api.agent.revert).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "a1" }));
    await waitFor(() => expect(within(recent()).getByText("Reverted")).toBeInTheDocument());
    expect(within(recent()).queryByRole("button", { name: /^Revert/ })).not.toBeInTheDocument();
    expect(within(recent()).getByText("Reverted")).toHaveFocus();
  });

  it("disables Revert with the reason when the edit was too large to keep, and does nothing on a click", async () => {
    const { api } = mount({ activity: [edit("a1", { steps: null })] });
    await selectTitle();
    const button = within(recent()).getByRole("button", { name: /^Revert/ });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button.getAttribute("title")).toMatch(/too large/);
    click(button);
    expect(api.agent.revert).not.toHaveBeenCalled();
  });

  it("shows a refused revert in plain words", async () => {
    const { api } = mount({ activity: [edit("a1")] });
    await selectTitle();
    api.agent.revert.mockRejectedValueOnce(ipcError("agent:revert", "UserFacingError", "That part has changed since, so it can't be put back."));
    click(within(recent()).getByRole("button", { name: /^Revert/ }));
    expect(await screen.findByText(/That part has changed since/)).toBeInTheDocument();
    expect(within(recent()).getByRole("button", { name: /^Revert/ })).toBeInTheDocument();
  });

  it("shows hostile and very long text as plain, clamped text with a way to read it", async () => {
    const hostile = '<img src=x onerror="alert(1)"> <script>boom()</script>';
    const long = `${"word ".repeat(80)}END`;
    mount({ activity: [edit("a1", { by: { kind: "agent", name: hostile }, summary: long })] });
    await selectTitle();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
    expect(recent()).toHaveTextContent(hostile);
    const more = within(recent()).getByRole("button", { name: "Show more" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    click(more);
    expect(within(recent()).getByRole("button", { name: "Show less" })).toBeInTheDocument();
  });
});

describe("the blue dots and their legend", () => {
  const dots = () => screen.queryAllByRole("img", { name: /^Edited by/ });
  const legend = () => screen.queryByText("Applied by an agent");

  it("marks a part an agent changed, naming the agent, with the legend line", async () => {
    mount({ activity: [edit("a1", { nodeIds: ["home"] })] });
    await flush();
    await waitFor(() => expect(dots()).toHaveLength(1));
    expect(dots()[0]).toHaveAccessibleName("Edited by Some Agent");
    expect(legend()).toBeInTheDocument();
  });

  it("does not mark the person's own edits, and shows no legend line", async () => {
    mount({ activity: [edit("a1", { nodeIds: ["home"], by: { kind: "person" }, via: "edit" })] });
    await flush();
    expect(dots()).toHaveLength(0);
    expect(legend()).not.toBeInTheDocument();
  });

  it("shows no legend line when the marked part is no longer on the board", async () => {
    mount({ activity: [edit("a1", { nodeIds: ["not-there"] })] });
    await flush();
    expect(dots()).toHaveLength(0);
    expect(legend()).not.toBeInTheDocument();
  });

  it("takes the dot off once the edit is reverted", async () => {
    mount({ activity: [edit("a1", { nodeIds: ["home"], revertedAt: new Date().toISOString() })] });
    await flush();
    expect(dots()).toHaveLength(0);
    expect(legend()).not.toBeInTheDocument();
  });

  it("takes an old edit's dot off once the part was looked at, and keeps it for a fresh one", async () => {
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    mount({ activity: [edit("a1", { nodeIds: ["home"], at: old })] });
    await flush();
    await waitFor(() => expect(dots()).toHaveLength(1));
    mockRects();
    click(element("home"));
    await waitFor(() => expect(dots()).toHaveLength(0));
    cleanup();
    Reflect.deleteProperty(window, "atelier");
    // Remembered across a restart, for this project.
    mount({ activity: [edit("a1", { nodeIds: ["home"], at: old })] });
    await flush();
    expect(dots()).toHaveLength(0);
  });
});

describe("the Applied by an agent notice", () => {
  const withEdits = (...entries: SeedActivity[]) => entries;

  it("says nothing about edits that were already in the file when the project opened", async () => {
    mount({ activity: withEdits(edit("old1"), edit("old2")) });
    await flush();
    expect(notice()).toBeEmptyDOMElement();
  });

  it("says who and what once for a new direct edit, and not again when the same state comes twice", async () => {
    const { api } = mount({ activity: withEdits(edit("old1")) });
    await flush();
    api.seedAgent({ activity: withEdits(edit("old1"), edit("new1", { summary: "Made the title shorter" })) });
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await waitFor(() => expect(notice()).toHaveTextContent("Made the title shorter"));
    expect(notice()).toHaveTextContent("Some Agent");
    expect(notice()).toHaveTextContent("Applied by an agent");
    expect(within(notice()).getAllByRole("button").map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["Dismiss this notice", "Show", "Revert"]);
    act(() => api.emitAgentChanged(HARNESS_PATH));
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await flush();
    expect(within(notice()).getAllByText(/Made the title shorter/)).toHaveLength(1);
  });

  it("is one notice whichever comes first, the changed project or the activity line", async () => {
    // Activity first, then the project.
    const first = mount({ activity: [] }, original);
    await flush();
    first.api.seedAgent({ activity: [edit("new1")] });
    act(() => first.api.emitAgentChanged(HARNESS_PATH));
    first.again(renamed.project);
    await waitFor(() => expect(notice()).toHaveTextContent("Some Agent"));
    await flush();
    expect(within(notice()).getAllByRole("button", { name: "Show" })).toHaveLength(1);
    cleanup();
    Reflect.deleteProperty(window, "atelier");
    // The project first, then the activity.
    const second = mount({ activity: [] }, original);
    await flush();
    second.again(renamed.project);
    await flush();
    expect(notice()).toBeEmptyDOMElement();
    second.api.seedAgent({ activity: [edit("new1")] });
    act(() => second.api.emitAgentChanged(HARNESS_PATH));
    await waitFor(() => expect(notice()).toHaveTextContent("Some Agent"));
    expect(within(notice()).getAllByRole("button", { name: "Show" })).toHaveLength(1);
  });

  it("does not announce the person's own edits or a suggestion they accepted", async () => {
    const project = projectWith(sampleBoard(), otherBoard());
    const suggestion: SeedSuggestion = { id: "s1", boardId: "b1", nodeId: "title", title: "Rename it", reason: "", steps: renamed.steps };
    const { api } = mount({ suggestions: [suggestion] }, project);
    await selectTitle();
    // The person's own edit.
    await act(async () => {
      await api.api.projects.edit({ projectPath: HARNESS_PATH, edit: { type: "board", boardId: "b1", operations: rename("hero", "Banner") } });
    });
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await flush();
    expect(notice()).toBeEmptyDOMElement();
    // A suggestion accepted from the card.
    const card = await screen.findByRole("group", { name: "Agent suggestion" });
    click(within(card).getByRole("button", { name: /^Accept/ }));
    await waitFor(() => expect(api.agent.accept).toHaveBeenCalledTimes(1));
    await flush();
    expect(notice()).toBeEmptyDOMElement();
  });

  it("goes away on Dismiss, and Show selects the part", async () => {
    const { api } = mount({ activity: [] });
    mockRects();
    await flush();
    api.seedAgent({ activity: [edit("new1")] });
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await waitFor(() => expect(notice()).toHaveTextContent("Some Agent"));
    click(within(notice()).getByRole("button", { name: "Show" }));
    await waitFor(() => expect(announced()).toMatch(/Selected (Title|Heading)/));
    click(within(notice()).getByRole("button", { name: "Dismiss this notice" }));
    expect(notice()).toBeEmptyDOMElement();
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await flush();
    expect(notice()).toBeEmptyDOMElement();
  });

  it("reverts from the notice and does not come back after Ctrl+Z", async () => {
    const { api } = mount({ activity: [] });
    await flush();
    api.seedAgent({ activity: [edit("new1")] });
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await waitFor(() => expect(notice()).toHaveTextContent("Some Agent"));
    click(within(notice()).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect(api.agent.revert).toHaveBeenCalledWith({ projectPath: HARNESS_PATH, id: "new1" }));
    await waitFor(() => expect(notice()).toBeEmptyDOMElement());
    const asked = api.agent.state.mock.calls.length;
    await userEvent.setup().keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(api.undo).toHaveBeenCalledTimes(1));
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await waitFor(() => expect(api.agent.state.mock.calls.length).toBeGreaterThanOrEqual(asked));
    await flush();
    expect(notice()).toBeEmptyDOMElement();
  });

  it("is one notice with a count when several edits arrive together, with plain-text names", async () => {
    const { api } = mount({ activity: [] });
    await flush();
    const hostile = { kind: "agent", name: "<img src=x onerror=alert(1)>" } as const;
    api.seedAgent({ activity: [edit("n1"), edit("n2", { by: hostile }), edit("n3")] });
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await waitFor(() => expect(notice()).toHaveTextContent("3 edits"));
    expect(notice()).toHaveTextContent("<img src=x onerror=alert(1)>");
    expect(document.querySelector("img")).toBeNull();
    expect(within(notice()).queryByRole("button", { name: "Revert" })).not.toBeInTheDocument();
    click(within(notice()).getByRole("button", { name: "Show in History" }));
    expect(history()).toBeInTheDocument();
  });

  it("turns Revert off, with the reason, for an edit on a board that is gone", async () => {
    const { api } = mount({ activity: [] });
    await flush();
    api.seedAgent({ activity: [edit("n1", { boardId: "ghost", nodeIds: ["x"] })] });
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await waitFor(() => expect(notice()).toHaveTextContent("Some Agent"));
    const revert = within(notice()).getByRole("button", { name: "Revert" });
    expect(revert).toHaveAttribute("aria-disabled", "true");
    expect(revert.getAttribute("title")).toMatch(/isn't in the project/);
    click(revert);
    expect(api.agent.revert).not.toHaveBeenCalled();
  });

  it("is a status region that does not take the keyboard", async () => {
    const { api } = mount({ activity: [] });
    await flush();
    expect(within(document.body).getAllByRole("status")).toContain(notice());
    const before = document.activeElement;
    api.seedAgent({ activity: [edit("n1")] });
    act(() => api.emitAgentChanged(HARNESS_PATH));
    await waitFor(() => expect(notice()).toHaveTextContent("Some Agent"));
    expect(document.activeElement).toBe(before);
  });
});

describe("History", () => {
  const open = async () => {
    const u = userEvent.setup();
    await waitFor(() => expect(screen.getByRole("button", { name: "History" })).not.toHaveAttribute("aria-disabled"));
    await u.click(screen.getByRole("button", { name: "History" }));
    return u;
  };

  it("lists every edit of the project by day with the board and part, newest first", async () => {
    // Yesterday at local noon: "26 hours ago" would be two days ago early in the morning.
    const noon = new Date();
    noon.setDate(noon.getDate() - 1);
    noon.setHours(12, 0, 0, 0);
    const yesterday = noon.toISOString();
    mount({
      activity: [
        edit("a1", { at: yesterday, summary: "Yesterday's change", boardId: "b2", nodeIds: ["start"] }),
        edit("a2", { by: { kind: "person" }, via: "edit", summary: "Mine today" }),
        edit("a3", { summary: "Newest one", nodeIds: ["title", "hero"] }),
      ],
    });
    await open();
    const sections = within(history()).getAllByRole("region");
    expect(sections.map((s) => s.getAttribute("aria-label"))).toEqual(["Today", "Yesterday"]);
    const today = within(sections[0]!).getAllByRole("listitem");
    expect(today[0]).toHaveTextContent("Newest one");
    expect(today[0]).toHaveTextContent("Screens · Heading, Hero");
    expect(today[1]).toHaveTextContent("You");
    expect(within(sections[1]!).getByRole("listitem")).toHaveTextContent("Flow · Start");
    expect(history()).not.toHaveTextContent(/v\d+/);
  });

  it("says when there is nothing yet, and is off with a reason when the file can't be used", async () => {
    mount();
    await open();
    expect(history()).toHaveTextContent("Nothing has been edited yet");
    cleanup();
    Reflect.deleteProperty(window, "atelier");
    mount({ broken: "The notes file is damaged." });
    await flush();
    const button = await screen.findByRole("button", { name: "History" });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "true"));
    expect(button.getAttribute("title")).toMatch(/can't be used/);
    click(button);
    expect(screen.queryByRole("dialog", { name: "History" })).not.toBeInTheDocument();
  });

  it("reverts a line and says Reverted, and a refusal is readable inside the window", async () => {
    const { api } = mount({ activity: [edit("a1", { summary: "First", nodeIds: ["title"] }), edit("a2", { summary: "Second", nodeIds: ["title"] })] });
    const u = await open();
    api.agent.revert.mockRejectedValueOnce(ipcError("agent:revert", "UserFacingError", "That part has changed since, so it can't be put back."));
    await u.click(within(history()).getByRole("button", { name: "Revert: Second" }));
    expect(await within(history()).findByRole("alert")).toHaveTextContent("That part has changed since");
    await u.click(within(history()).getByRole("button", { name: "Revert: First" }));
    await waitFor(() => expect(api.agent.revert).toHaveBeenLastCalledWith({ projectPath: HARNESS_PATH, id: "a1" }));
    await waitFor(() => expect(within(history()).getByText("Reverted")).toBeInTheDocument());
    // The older message was cleared before this revert, so it isn't passed off as its answer.
    expect(within(history()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("goes to a part on a board that is not open, and closes", async () => {
    mount({ activity: [edit("a1", { boardId: "b2", nodeIds: ["start"], summary: "Moved the start" })] });
    mockRects();
    const u = await open();
    await u.click(within(history()).getByRole("button", { name: "Go to part" }));
    expect(screen.queryByRole("dialog", { name: "History" })).not.toBeInTheDocument();
    await waitFor(() => expect(announced()).toMatch(/Selected Start/));
    expect(screen.getByRole("heading", { name: "Flow" })).toBeInTheDocument();
  });

  it("names parts and boards that are gone, and cannot go to a board that is gone", async () => {
    mount({
      activity: [edit("a1", { nodeIds: ["missing"], summary: "Part gone" }), edit("a2", { boardId: "ghost", nodeIds: ["x"], summary: "Board gone" })],
    });
    await open();
    const rows = within(history()).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("A board that is no longer in the project");
    const go = within(rows[0]!).getByRole("button", { name: "Go to board" });
    expect(go).toHaveAttribute("aria-disabled", "true");
    expect(go.getAttribute("title")).toMatch(/isn't in the project/);
    // Putting back an edit on a board that is gone can never work: off, with the reason. A part that is gone can still be put back.
    const gone = within(rows[0]!).getByRole("button", { name: "Revert: Board gone" });
    expect(gone).toHaveAttribute("aria-disabled", "true");
    expect(gone.getAttribute("title")).toMatch(/isn't in the project/);
    expect(within(rows[1]!).getByRole("button", { name: "Revert: Part gone" })).not.toHaveAttribute("aria-disabled");
    expect(rows[1]).toHaveTextContent("A part that is no longer on the board");
    expect(within(rows[1]!).getByRole("button", { name: "Go to board" })).not.toHaveAttribute("aria-disabled");
  });

  it("shows a bad time under 'Date unknown', hostile names and very long summaries as plain text, and closes on Escape", async () => {
    const long = `${"long ".repeat(80)}END`;
    mount({ activity: [edit("a1", { at: "garbage", summary: long, by: { kind: "agent", name: "<script>x</script>" } })] });
    await open();
    expect(within(history()).getByRole("region", { name: "Date unknown" })).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
    expect(history()).toHaveTextContent("<script>x</script>");
    expect(within(history()).getByRole("button", { name: "Show more" })).toBeInTheDocument();
    fireEvent(history(), new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "History" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "History" })).toHaveFocus();
  });
});

describe("the count in the canvas toolbar", () => {
  it("shows how many suggestions are waiting on the board and opens the Suggested tab", async () => {
    const waiting = (id: string): SeedSuggestion => ({ id, boardId: "b1", nodeId: "title", title: `Try ${id}`, reason: "", steps: applyBoardEdit(renamed.project, "b1", rename("title", id)).steps });
    mount({ suggestions: [waiting("one"), waiting("two")] });
    const count = await screen.findByTestId("pending-count");
    expect(count).toHaveTextContent("2 pending");
    click(count);
    expect(within(inspector()).getByRole("tab", { name: /Suggested/ })).toHaveAttribute("aria-selected", "true");
  });

  it("is not there when nothing is waiting", async () => {
    mount();
    await flush();
    expect(screen.queryByTestId("pending-count")).not.toBeInTheDocument();
  });
});

describe("request list in a short pane, and the hint", () => {
  const queued = (id: string) => ({ id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), boardId: "b1", selection: null, text: `Please ${id}`, status: "queued" as const });
  const heads = () => screen.getByRole("button", { name: /^Requests \(/ });

  it("starts folded to its header in a short pane, also when requests arrive later, and opens when asked", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(560);
    const { api } = mount();
    await flush();
    api.seedAgent({ requests: [queued("first")] });
    act(() => api.emitAgentChanged(HARNESS_PATH));
    expect(await screen.findByRole("button", { name: /^Requests \(1\)/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Please first")).not.toBeInTheDocument();
    click(heads());
    expect(heads()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Please first")).toBeInTheDocument();
  });

  it("is open in a tall pane", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(760);
    mount({ requests: [queued("first")] });
    expect(await screen.findByText("Please first")).toBeInTheDocument();
    expect(heads()).toHaveAttribute("aria-expanded", "true");
  });

  it("shows how to start only while a request is waiting, not when the only one was cancelled", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(760);
    const { api } = mount();
    const u = userEvent.setup();
    await u.type(screen.getByRole("textbox", { name: "Tell the agent what to change" }), "Something{Enter}");
    expect(await screen.findByText(/In Claude Code, type \/ and pick the entry ending in handle_requests/)).toBeInTheDocument();
    expect(screen.getByText("How this works")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/Cancelled/)).toBeInTheDocument();
    expect(screen.queryByText(/In Claude Code, type \//)).not.toBeInTheDocument();
    expect(screen.queryByText("How this works")).not.toBeInTheDocument();
    expect(api.agent.cancelRequest).toHaveBeenCalledTimes(1);
  });
});

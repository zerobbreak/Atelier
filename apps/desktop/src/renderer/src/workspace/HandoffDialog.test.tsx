import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildComponentIndex, handoffRows } from "@atelier/schema";
import type { HandoffMakeResult } from "../../../shared/handoff-ipc.ts";
import { installApi, makeHandoffProject } from "../test-utils.ts";
import type { MockApi } from "../test-utils.ts";
import { HandoffDialog } from "./HandoffDialog.tsx";

// The Hand off window: what it offers, what it refuses and says why, and the make-then-open flow with the fake api. Drawing and
// writing are main's; here only what the window asks for and shows is checked.

const project = makeHandoffProject();
const rows = handoffRows(project);
const index = buildComponentIndex(project);
const pay = rows.find((r) => r.name === "Pay")!;
const FOLDER_ID = "3f1c2b5e-0000-4000-8000-000000000001";

let api: MockApi;
const copy = vi.fn(async (_t: string) => true);
const onClose = vi.fn();

beforeEach(() => {
  api = installApi();
  copy.mockClear();
  onClose.mockClear();
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "atelier");
});

const open = async (initial = pay.key) => {
  render(<HandoffDialog project={project} projectPath={"C:\\p"} rows={rows} initialKey={initial} index={index} copy={copy} onClose={onClose} />);
  await waitFor(() => expect(api.handoff.agents).toHaveBeenCalled());
  await screen.findByRole("radio", { name: /Claude Code/ });
};
const dlg = () => screen.getByRole("dialog", { name: "Hand off to another agent" });
const task = () => within(dlg()).getByRole("textbox", { name: "What should the agent do?" }) as HTMLTextAreaElement;
const primary = () => within(dlg()).getByRole("button", { name: /^(Hand off|Make package|Working…)$/ });
const chooseFolder = async () => {
  await userEvent.click(within(dlg()).getByRole("button", { name: "Choose…" }));
  await within(dlg()).findByTitle("C:\\code");
};

describe("what it offers", () => {
  it("starts with a task that names the screen, with Claude Code picked and the real picture count", async () => {
    await open();
    expect(task().value).toContain(`"Pay"`);
    expect(within(dlg()).getByRole("radio", { name: /Claude Code/ })).toBeChecked();
    expect(within(dlg()).getByText("1 screen picture and 1 component picture, as PNG files")).toBeInTheDocument();
    expect(within(dlg()).getByRole("img", { name: "Picture of Pay" })).toBeInTheDocument();
  });

  it("disables an agent that isn't installed and shows why", async () => {
    await open();
    const codex = within(dlg()).getByRole("radio", { name: /Codex/ });
    expect(codex).toBeDisabled();
    expect(within(dlg()).getByText("Codex isn't installed, or isn't on your PATH.")).toBeInTheDocument();
  });

  it("picks only the package when no agent is installed", async () => {
    api.handoff.agents.mockResolvedValue([{ id: "claude", name: "Claude Code", available: false, why: "Claude Code isn't installed." }]);
    render(<HandoffDialog project={project} projectPath={"C:\\p"} rows={rows} initialKey={pay.key} index={index} copy={copy} onClose={onClose} />);
    await screen.findByText("Claude Code");
    expect(within(dlg()).getByRole("radio", { name: "Only make the package" })).toBeChecked();
    expect(primary()).toHaveTextContent("Make package");
    expect(primary()).not.toHaveAttribute("aria-disabled");
  });

  it("switches to all screens with content and rewrites the task", async () => {
    await open();
    await userEvent.click(within(dlg()).getByRole("radio", { name: /All screens that have content/ }));
    expect(task().value).toMatch(/^Build these \d+ screens/);
  });

  it("keeps the person's own words when they edit the task", async () => {
    await open();
    await userEvent.clear(task());
    await userEvent.type(task(), "Use the shared Button");
    expect(task().value).toBe("Use the shared Button");
  });
});

describe("what it refuses", () => {
  it("won't hand off to an agent before a code folder is chosen, and says so", async () => {
    await open();
    expect(primary()).toHaveAttribute("aria-disabled", "true");
    expect(primary()).toHaveAttribute("title", "Choose your code folder first.");
    expect(within(dlg()).getByText("Choose your code folder first.")).toBeInTheDocument();
    await userEvent.click(primary());
    expect(api.handoff.make).not.toHaveBeenCalled();
  });

  it("won't send an empty task", async () => {
    await open();
    await userEvent.clear(task());
    expect(primary()).toHaveAttribute("aria-disabled", "true");
    expect(within(dlg()).getByText("Write what the agent should do.")).toBeInTheDocument();
  });

  it("won't hand off a screen with nothing on it", async () => {
    const blank = rows.find((r) => !r.hasContent)!;
    await open(blank.key);
    expect(primary()).toHaveAttribute("aria-disabled", "true");
    expect(within(dlg()).getByText("None of the chosen screens has anything on it yet.")).toBeInTheDocument();
  });
});

describe("making and handing off", () => {
  it("makes the package, then opens the agent in the chosen folder", async () => {
    await open();
    await chooseFolder();
    expect(primary()).not.toHaveAttribute("aria-disabled");
    await userEvent.click(primary());
    await within(dlg()).findByText(/Opened in Claude Code/);
    expect(api.handoff.make).toHaveBeenCalledWith({ projectPath: "C:\\p", rowKeys: [pay.key], task: expect.stringContaining(`"Pay"`) });
    expect(api.handoff.launch).toHaveBeenCalledWith({ packageId: "3f1c2b5e-0000-4000-8000-000000000002", agent: "claude", folderId: FOLDER_ID });
    expect(within(dlg()).getByText("C:\\Atelier\\opened-project\\handoff\\screen")).toBeInTheDocument();
  });

  it("Ctrl+Enter hands off", async () => {
    await open();
    await chooseFolder();
    fireEvent.keyDown(task(), { key: "Enter", ctrlKey: true });
    await within(dlg()).findByText(/Opened in Claude Code/);
    expect(api.handoff.make).toHaveBeenCalledTimes(1);
  });

  it("only makes the package when that is chosen, and never launches", async () => {
    await open();
    await userEvent.click(within(dlg()).getByRole("radio", { name: "Only make the package" }));
    expect(within(dlg()).queryByRole("button", { name: "Choose…" })).toBeNull();
    await userEvent.click(primary());
    await within(dlg()).findByText(/Package ready/);
    expect(api.handoff.launch).not.toHaveBeenCalled();
  });

  it("keeps the form and says why when making fails", async () => {
    api.handoff.make.mockRejectedValueOnce(new Error("Error invoking remote method 'handoff:make': Error: None of the screens could be drawn. Nothing was written."));
    await open();
    await userEvent.click(within(dlg()).getByRole("radio", { name: "Only make the package" }));
    await userEvent.clear(task());
    await userEvent.type(task(), "keep me");
    await userEvent.click(primary());
    expect(await within(dlg()).findByRole("alert")).toHaveTextContent("None of the screens could be drawn. Nothing was written.");
    expect(task().value).toBe("keep me");
    expect(primary()).toHaveTextContent("Make package");
  });

  it("says the package is ready when opening the agent fails", async () => {
    api.handoff.launch.mockResolvedValueOnce({ state: "failed", message: "Claude Code didn't start." });
    await open();
    await chooseFolder();
    await userEvent.click(primary());
    expect(await within(dlg()).findByRole("alert")).toHaveTextContent("Claude Code didn't start. The package is ready; you can start Claude Code yourself from the folder above.");
  });

  it("shows a copyable command when nothing could be started", async () => {
    api.handoff.launch.mockResolvedValueOnce({ state: "copy", message: "Windows Terminal isn't installed. Run this yourself:", command: "claude 'Build it'" });
    await open();
    await chooseFolder();
    await userEvent.click(primary());
    const box = (await within(dlg()).findByRole("textbox", { name: "Command to run" })) as HTMLTextAreaElement;
    expect(box.value).toBe("claude 'Build it'");
    await userEvent.click(within(dlg()).getByRole("button", { name: "Copy command" }));
    expect(copy).toHaveBeenCalledWith("claude 'Build it'");
  });

  it("lists screens that couldn't be drawn, scaled ones and a cut prompt", async () => {
    const made: HandoffMakeResult = { packageId: "3f1c2b5e-0000-4000-8000-000000000002", folder: "C:\\f", screens: 1, components: 0, notDrawn: [{ name: "Wide", why: "Too big" }], scaled: ["Tall"], skipped: [], cut: true, promptText: "# P", promptCut: true };
    api.handoff.make.mockResolvedValueOnce(made);
    await open();
    await userEvent.click(within(dlg()).getByRole("radio", { name: "Only make the package" }));
    await userEvent.click(primary());
    await within(dlg()).findByText(/Left out, because they couldn't be drawn/);
    expect(within(dlg()).getByText("Wide: Too big")).toBeInTheDocument();
    expect(within(dlg()).getByText(/Scaled down to fit: Tall/)).toBeInTheDocument();
    expect(within(dlg()).getByText(/PROMPT.md was longer than its limit/)).toBeInTheDocument();
  });

  it("opens the folder and copies the prompt from the done view", async () => {
    await open();
    await userEvent.click(within(dlg()).getByRole("radio", { name: "Only make the package" }));
    await userEvent.click(primary());
    await userEvent.click(await within(dlg()).findByRole("button", { name: "Open folder" }));
    expect(api.handoff.openFolder).toHaveBeenCalledWith({ packageId: "3f1c2b5e-0000-4000-8000-000000000002" });
    await userEvent.click(within(dlg()).getByRole("button", { name: "Copy prompt" }));
    expect(copy).toHaveBeenCalledWith("# Handoff");
    expect(await within(dlg()).findByText("Copied")).toBeInTheDocument();
  });
});

describe("closing", () => {
  it("Escape and Cancel close it", async () => {
    await open();
    fireEvent(dlg(), new Event("cancel", { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(within(dlg()).getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("can't be closed while it is working", async () => {
    let finish: (r: HandoffMakeResult) => void = () => undefined;
    api.handoff.make.mockImplementationOnce(() => new Promise<HandoffMakeResult>((r) => (finish = r)));
    await open();
    await userEvent.click(within(dlg()).getByRole("radio", { name: "Only make the package" }));
    await userEvent.click(primary());
    await within(dlg()).findByText(/Drawing the screen/);
    expect(within(dlg()).getByRole("button", { name: "Close" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(dlg()).getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish({ packageId: "3f1c2b5e-0000-4000-8000-000000000002", folder: "C:\\f", screens: 1, components: 0, notDrawn: [], scaled: [], skipped: [], cut: false, promptText: "", promptCut: false }));
    await within(dlg()).findByText(/Package ready/);
  });
});

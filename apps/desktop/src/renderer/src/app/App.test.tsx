import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthStatus, LinkedArtifact } from "../../../shared/ipc.ts";
import { ipcError, installApi as installBaseApi, makeOpened, makeProject, signedIn } from "../test-utils.ts";
import { App } from "./App.tsx";

/**
 * The shared mock, except that `watch(path)` resolves with the project that `open` or `create` last returned for
 * that path (what main would read from the same file), not a blank project that would replace it.
 */
function installApi(overrides?: Parameters<typeof installBaseApi>[0]) {
  const mock = installBaseApi(overrides);
  mock.watch.mockImplementation(async (path) => {
    const calls = [
      ...mock.open.mock.results.map((r, i) => ({ order: mock.open.mock.invocationCallOrder[i] ?? 0, result: r })),
      ...mock.create.mock.results.map((r, i) => ({ order: mock.create.mock.invocationCallOrder[i] ?? 0, result: r })),
    ].sort((a, b) => b.order - a.order);
    for (const { result } of calls) {
      if (result.type !== "return") continue;
      const opened = await result.value;
      if (opened.path === path) return { path, state: "ok", project: opened.project };
    }
    return { path, state: "ok", project: makeProject() };
  });
  return mock;
}

afterEach(() => {
  // Unmount first: a late render must still find window.atelier. (The setup file's cleanup runs
  // after this hook, so it cannot be relied on to go first.)
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(window, "atelier");
});

const user = () => userEvent.setup();

describe("sign-in states", () => {
  it("shows a quiet checking state first", () => {
    const mock = installApi();
    mock.status.mockReturnValue(new Promise(() => undefined));
    render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking your Claude sign-in");
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("signed-out: heading, primary button >= 44px class, footnote", async () => {
    installApi({ status: { state: "signed-out" } });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Sign in with your Claude subscription" })).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Sign in with Claude" });
    expect(button.className).toMatch(/min-h-12/);
    expect(button.className).not.toMatch(/min-h-9/);
    expect(
      screen.getByText("Atelier never sees your password. Sign-in is handled by Claude Code."),
    ).toBeInTheDocument();
  });

  it("cli-missing: link to Claude Code opens externally, Check again re-checks", async () => {
    const mock = installApi({ status: { state: "cli-missing" } });
    render(<App />);
    const link = await screen.findByRole("link", { name: "Get Claude Code" });
    expect(link).toHaveAttribute("href", "https://claude.com/claude-code");
    await user().click(link);
    expect(mock.openExternal).toHaveBeenCalledWith("https://claude.com/claude-code");

    mock.status.mockResolvedValueOnce(signedIn);
    await user().click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    expect(mock.status).toHaveBeenCalledTimes(2);
  });

  it("wrong-method: explains and offers Sign in with Claude", async () => {
    const mock = installApi({ status: { state: "wrong-method", authMethod: "api_key" } });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Not a Claude subscription" })).toBeInTheDocument();
    expect(screen.getByText(/API key or Console/)).toBeInTheDocument();
    mock.login.mockReturnValue(new Promise(() => undefined));
    await user().click(screen.getByRole("button", { name: "Sign in with Claude" }));
    expect(mock.login).toHaveBeenCalledOnce();
  });

  it("error from the status check: message and Try again re-checks", async () => {
    const mock = installApi({ status: { state: "error", message: "Claude Code did not respond." } });
    render(<App />);
    expect(await screen.findByText("Claude Code did not respond.")).toBeInTheDocument();
    mock.status.mockResolvedValueOnce({ state: "signed-out" });
    await user().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Sign in with Claude" })).toBeInTheDocument();
    expect(mock.login).not.toHaveBeenCalled();
  });

  it("a rejected status call shows the generic message, never raw text", async () => {
    const mock = installApi();
    mock.status.mockRejectedValue(new Error("spawn C:\\Users\\me\\claude.exe ENOENT"));
    render(<App />);
    expect(await screen.findByText("Something went wrong. Try again.")).toBeInTheDocument();
    expect(screen.queryByText(/ENOENT/)).not.toBeInTheDocument();
  });

  it("error from a login: Try again signs in again", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    mock.login.mockResolvedValueOnce({ state: "error", message: "Sign-in timed out" });
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    expect(await screen.findByText("Sign-in timed out")).toBeInTheDocument();
    mock.login.mockReturnValue(new Promise(() => undefined));
    await user().click(screen.getByRole("button", { name: "Try again" }));
    expect(mock.login).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("heading", { name: "Finish signing in in your browser" })).toBeInTheDocument();
  });
});

describe("login flow", () => {
  function pendingLogin() {
    const mock = installApi({ status: { state: "signed-out" } });
    let resolve!: (s: AuthStatus) => void;
    mock.login.mockReturnValue(new Promise<AuthStatus>((r) => (resolve = r)));
    return { mock, resolve: (s: AuthStatus) => act(async () => resolve(s)) };
  }

  it("clicking Sign in shows waiting, then a signed-in result goes to the picker", async () => {
    const { resolve } = pendingLogin();
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    expect(screen.getByRole("heading", { name: "Finish signing in in your browser" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    await resolve(signedIn);
    expect(await screen.findByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    expect(screen.getByText("you@example.com")).toBeInTheDocument();
    expect(screen.getByText("Pro")).toBeInTheDocument();
  });

  it("shows the fallback link when a URL arrives and opens it externally", async () => {
    const { mock } = pendingLogin();
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    expect(screen.queryByRole("link", { name: "Open the sign-in page" })).not.toBeInTheDocument();
    act(() => mock.emitLoginUrl("https://claude.ai/login?code=abc"));
    const link = await screen.findByRole("link", { name: "Open the sign-in page" });
    await user().click(link);
    expect(mock.openExternal).toHaveBeenCalledWith("https://claude.ai/login?code=abc");
  });

  it("ignores a non-https URL", async () => {
    const { mock } = pendingLogin();
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    act(() => mock.emitLoginUrl("javascript:alert(1)"));
    expect(screen.queryByRole("link", { name: "Open the sign-in page" })).not.toBeInTheDocument();
  });

  it("Cancel calls cancelLogin, and the resolved status returns to signed-out", async () => {
    const { mock, resolve } = pendingLogin();
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    await user().click(screen.getByRole("button", { name: "Cancel" }));
    expect(mock.cancelLogin).toHaveBeenCalledOnce();
    await resolve({ state: "signed-out" });
    expect(await screen.findByRole("button", { name: "Sign in with Claude" })).toBeInTheDocument();
  });

  it("a login rejection shows the stripped UserFacingError", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    mock.login.mockRejectedValue(ipcError("auth:login", "UserFacingError", "Claude Code sign-in stopped (exit 1)"));
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    expect(await screen.findByText("Claude Code sign-in stopped (exit 1)")).toBeInTheDocument();
  });

  it("unsubscribes from onLoginUrl on unmount", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    const { unmount } = render(<App />);
    await screen.findByRole("button", { name: "Sign in with Claude" });
    await waitFor(() => expect(mock.onLoginUrl).toHaveBeenCalled());
    expect(mock.unsubscribe).not.toHaveBeenCalled();
    unmount();
    expect(mock.unsubscribe).toHaveBeenCalled();
  });

  it("unsubscribes when sign-in hands over to the picker", async () => {
    const { mock, resolve } = pendingLogin();
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    await resolve(signedIn);
    await screen.findByRole("heading", { name: "No projects yet" });
    expect(mock.unsubscribe).toHaveBeenCalled();
  });
});

describe("60 second hint", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));

  it("appears after 60 s with no URL, and Check again uses the same state handling", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    mock.login.mockReturnValue(new Promise(() => undefined));
    render(<App />);
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await u.click(await screen.findByRole("button", { name: "Sign in with Claude" }));

    act(() => vi.advanceTimersByTime(59_000));
    expect(screen.queryByText(/Still waiting\?/)).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1_500));
    expect(screen.getByText(/Still waiting\?/)).toHaveTextContent(
      "Still waiting? Use the terminal instead: run claude auth login, choose Claude subscription, then come back and click Check again.",
    );

    // Still signed out: stay waiting, tell the person.
    await u.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText("Not signed in yet.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Finish signing in in your browser" })).toBeInTheDocument();

    // Signed in from the terminal: move on and stop the browser login.
    mock.status.mockResolvedValueOnce(signedIn);
    await u.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    expect(mock.cancelLogin).toHaveBeenCalledOnce();
  });

  it("does not appear when a URL has arrived", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    mock.login.mockReturnValue(new Promise(() => undefined));
    render(<App />);
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await u.click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    act(() => mock.emitLoginUrl("https://claude.ai/login?code=abc"));
    act(() => vi.advanceTimersByTime(61_000));
    expect(screen.queryByText(/Still waiting\?/)).not.toBeInTheDocument();
  });
});

describe("picker to home", () => {
  it("opening a recent project shows its name in the header switcher and the h1, with empty states", async () => {
    const mock = installApi({
      recent: [{ name: "Harbor Studio", path: "C:\\Designs\\harbor-studio", openedAt: "2026-12-02T09:00:00.000Z" }],
    });
    mock.open.mockResolvedValue(makeOpened(makeProject({ name: "Harbor Studio" })));
    render(<App />);
    await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
    expect(mock.open).toHaveBeenCalledWith("C:\\Designs\\harbor-studio");

    expect(await screen.findByRole("heading", { level: 1, name: "Harbor Studio" })).toBeInTheDocument();
    const header = screen.getByRole("banner");
    const crumbs = within(header).getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("button", { name: "Projects" })).toBeInTheDocument();
    expect(within(crumbs).getByText("Harbor Studio")).toHaveAttribute("aria-current", "page");
    expect(within(header).getByText("Pro")).toBeInTheDocument();

    // Home content
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
    expect(screen.getByText(/^Created .*2026 · 0 boards$/)).toBeInTheDocument();
    expect(screen.getAllByText("Not set yet")).toHaveLength(2);
    expect(screen.getByText("No boards yet")).toBeInTheDocument();
    expect(screen.getByText("No chats yet")).toBeInTheDocument();
    expect(screen.getByText("No agent activity yet")).toBeInTheDocument();
    const tile = screen.getByRole("button", { name: /New board/ });
    expect(tile).toHaveAttribute("aria-disabled", "true");
    expect(tile).toHaveAccessibleDescription("Boards can't be created here yet");

    // Rail: only Home is current
    const rail = screen.getByRole("navigation", { name: "Primary" });
    expect(within(rail).getByRole("button", { name: "Project home" })).toHaveAttribute("aria-current", "page");
    // Board graph is live from Home; the others say they are coming.
    expect(within(rail).getByRole("button", { name: "Board graph" })).not.toHaveAttribute("aria-disabled", "true");
    for (const label of ["Boards and chat", "Skills", "Project brain", "Team run", "Design to code"]) {
      const item = within(rail).getByRole("button", { name: label });
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).toHaveAttribute("title", "Coming soon");
    }
  });

  it("shows real counts in the brain card", async () => {
    const mock = installApi({ recent: [{ name: "Harbor Studio", path: "C:\\p", openedAt: "2026-12-02T09:00:00.000Z" }] });
    mock.open.mockResolvedValue(
      makeOpened(makeProject({
        brain: {
          brand: "Calm and clear",
          audience: "",
          rules: [],
          tokens: {
            color: { ink: { light: "#000", dark: "#fff" } },
            space: { "1": 4, "2": 8 },
            radius: {},
            type: {},
          },
          componentMap: [{ designComponent: "Button", codePath: "a.tsx", exportName: "Button", propMap: {} }],
        },
      })),
    );
    render(<App />);
    await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByText("Calm and clear")).toBeInTheDocument();
    expect(screen.getAllByText("Not set yet")).toHaveLength(1);
    expect(screen.getByText("Design tokens").nextElementSibling).toHaveTextContent("3");
    expect(screen.getByText("Component map").nextElementSibling).toHaveTextContent("1");
  });

  it("the Projects breadcrumb returns to the picker", async () => {
    const mock = installApi();
    mock.pickFolder.mockResolvedValue("C:\\Designs\\existing");
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Open an existing project" }));
    await screen.findByRole("heading", { level: 1, name: "Harbor Studio" });
    await user().click(within(screen.getByRole("banner")).getByRole("button", { name: "Projects" }));
    expect(await screen.findByRole("heading", { level: 1, name: "No projects yet" })).toBeInTheDocument();
  });
});

/** What a browser does on Escape: fire a cancelable `cancel`, and close unless it was prevented. */
function pressEscape(dialog: HTMLElement) {
  const cancel = new Event("cancel", { cancelable: true });
  act(() => {
    dialog.dispatchEvent(cancel);
    if (!cancel.defaultPrevented) (dialog as HTMLDialogElement).close();
  });
  return cancel;
}

const fab = () => screen.getByRole("button", { name: "New project" });

describe("projects landing", () => {
  it("empty state: heading, copy, Open text button, FAB, and no rail", async () => {
    installApi();
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "No projects yet" })).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === "P" &&
          el.textContent === "Choose New project to start designing. Each project keeps its boards, brain and chats together.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open an existing project" })).toBeEnabled();
    expect(fab()).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.queryByRole("navigation", { name: "Primary" })).not.toBeInTheDocument();
    expect(screen.queryByText("Projects you create or open appear here.")).not.toBeInTheDocument();
  });

  it("loading: shows Projects and Loading…, never the empty state", async () => {
    const mock = installApi();
    let resolve!: (list: []) => void;
    mock.listRecent.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText("No projects yet")).not.toBeInTheDocument();
    await act(async () => resolve([]));
    expect(await screen.findByRole("heading", { level: 1, name: "No projects yet" })).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("recent projects: the list renders, the FAB stays, and the Open text button is below it", async () => {
    installApi({ recent: [{ name: "Harbor Studio", path: "C:\\Designs\\harbor", openedAt: "2026-12-02T09:00:00.000Z" }] });
    render(<App />);
    const row = await screen.findByRole("button", { name: /Harbor Studio/ });
    expect(row).toHaveTextContent("C:\\Designs\\harbor");
    expect(row.className).toMatch(/min-h-14/);
    expect(screen.getByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    expect(screen.queryByText("No projects yet")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open an existing project" })).toBeInTheDocument();
    expect(fab()).toBeInTheDocument();
  });

  it("a listRecent failure shows the mapped message and the empty state", async () => {
    const mock = installApi();
    mock.listRecent.mockRejectedValue(new Error("Error invoking remote method 'projects:listRecent': Error: EACCES C:\\x"));
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Something went wrong. Try again.");
    expect(alert).not.toHaveTextContent("EACCES");
    expect(screen.getByRole("heading", { level: 1, name: "No projects yet" })).toBeInTheDocument();
  });

  it("opens an existing project from the folder dialog, and shows its errors on the page", async () => {
    const mock = installApi();
    mock.pickFolder.mockResolvedValue("C:\\Designs");
    mock.open.mockRejectedValueOnce(ipcError("projects:open", "UserFacingError", "That folder has no atelier.json."));
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Open an existing project" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That folder has no atelier.json.");
    expect(mock.open).toHaveBeenCalledWith("C:\\Designs");
  });

  it("disables the FAB and the Open button while an open is in flight", async () => {
    const mock = installApi();
    mock.pickFolder.mockResolvedValue("C:\\Designs");
    mock.open.mockReturnValue(new Promise(() => undefined));
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Open an existing project" }));
    await waitFor(() => expect(fab()).toBeDisabled());
    expect(screen.getByRole("button", { name: "Open an existing project" })).toBeDisabled();
  });
});

describe("account pill", () => {
  it("shows the initial, the email and a neutral plan chip, and nothing inside is a button", async () => {
    installApi();
    render(<App />);
    await screen.findByText("No projects yet");
    const pill = screen.getByRole("group", { name: "Account: you@example.com" });
    expect(within(pill).getByText("Y")).toHaveAttribute("aria-hidden", "true");
    expect(within(pill).getByText("you@example.com")).toBeInTheDocument();
    const chip = within(pill).getByText("Pro");
    expect(chip.className).toMatch(/bg-ground/);
    expect(chip.className).not.toMatch(/bg-ok-bg/);
    expect(within(pill).queryByRole("button")).not.toBeInTheDocument();
    expect(pill.querySelector("button, [role='button'], [tabindex]")).toBeNull();
  });

  it("tolerates a missing email and plan: icon, the label Account, no chip", async () => {
    installApi({ status: { state: "signed-in", email: null, plan: null, expiresAt: null } });
    render(<App />);
    await screen.findByText("No projects yet");
    const pill = screen.getByRole("group", { name: "Account" });
    expect(pill.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(within(pill).queryByText(/^(Pro|Max)$/)).not.toBeInTheDocument();
    expect(pill).not.toHaveTextContent("Signed in with Claude");
    expect(within(pill).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("new project dialog", () => {
  const nameBox = () => screen.getByLabelText("Project name");
  const createBtn = () => screen.getByRole("button", { name: "Create project" });
  const dialog = () => screen.getByRole("dialog", { name: "New project" });

  async function ready() {
    const mock = installApi();
    mock.pickFolder.mockResolvedValue("C:\\Designs");
    render(<App />);
    await screen.findByText("No projects yet");
    await user().click(fab());
    return mock;
  }

  async function fillAndPick(name: string) {
    await user().type(nameBox(), name);
    await user().click(screen.getByRole("button", { name: "Choose folder" }));
    await screen.findByDisplayValue("C:\\Designs");
  }

  it("is closed until the FAB is clicked, then opens named New project with focus on Project name", async () => {
    installApi();
    render(<App />);
    await screen.findByText("No projects yet");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user().click(fab());
    expect(dialog()).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "New project" })).toBeInTheDocument();
    expect(nameBox()).toHaveFocus();
  });

  it("Close, Cancel and the cancel event each close it and return focus to the FAB", async () => {
    await ready();
    await user().click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fab()).toHaveFocus();

    await user().click(fab());
    await user().click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fab()).toHaveFocus();

    await user().click(fab());
    pressEscape(dialog());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fab()).toHaveFocus();
  });

  it("a click on the backdrop never closes it, and a typed name survives", async () => {
    await ready();
    await user().type(nameBox(), "Spring");
    await user().click(dialog());
    expect(dialog()).toBeInTheDocument();
    expect(nameBox()).toHaveValue("Spring");
  });

  it("resets the name, folder and error when it is reopened", async () => {
    const mock = await ready();
    mock.create.mockRejectedValue(ipcError("projects:create", "UserFacingError", "A folder named spring already exists there."));
    await fillAndPick("Spring");
    await user().click(createBtn());
    await screen.findByRole("alert");
    await user().click(screen.getByRole("button", { name: "Cancel" }));
    await user().click(fab());
    expect(nameBox()).toHaveValue("");
    expect(screen.getByLabelText("Location")).toHaveValue("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(nameBox()).toHaveFocus();
  });

  it("limits the name to 80 characters and labels both inputs", async () => {
    await ready();
    expect(nameBox()).toHaveAttribute("maxlength", "80");
    expect(nameBox()).toHaveAttribute("placeholder", "e.g. Checkout redesign");
    expect(screen.getByLabelText("Location")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Location")).toHaveAttribute("aria-describedby", "location-help");
    expect(document.getElementById("location-help")).toHaveTextContent(
      "Atelier creates a folder named after your project, with an atelier.json file inside.",
    );
  });

  it("keeps Create disabled until a name and a folder exist; whitespace does not count", async () => {
    await ready();
    expect(createBtn()).toBeDisabled();
    expect(screen.getByText("Add a name and choose a folder to continue")).toBeInTheDocument();
    expect(createBtn()).toHaveAccessibleDescription("Add a name and choose a folder to continue");

    await user().type(nameBox(), "   ");
    await user().click(screen.getByRole("button", { name: "Choose folder" }));
    expect(await screen.findByDisplayValue("C:\\Designs")).toBeInTheDocument();
    expect(createBtn()).toBeDisabled();

    await user().type(nameBox(), "Spring");
    expect(createBtn()).toBeEnabled();
  });

  it("creates with the trimmed name, closes the dialog and lands on home", async () => {
    const mock = await ready();
    await fillAndPick("  Spring campaign ");
    await user().click(createBtn());
    expect(mock.create).toHaveBeenCalledWith({ name: "Spring campaign", parentDir: "C:\\Designs" });
    expect(await screen.findByRole("heading", { level: 1, name: "Spring campaign" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cancelling the folder dialog changes nothing", async () => {
    const mock = await ready();
    mock.pickFolder.mockResolvedValue(null);
    await user().click(screen.getByRole("button", { name: "Choose folder" }));
    expect(screen.getByLabelText("Location")).toHaveValue("");
  });

  it("shows a UserFacingError message from a rejected create inside the dialog", async () => {
    const mock = await ready();
    mock.create.mockRejectedValue(ipcError("projects:create", "UserFacingError", "A folder named spring already exists there."));
    await fillAndPick("Spring");
    await user().click(createBtn());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("A folder named spring already exists there.");
    expect(dialog()).toContainElement(alert);
    expect(createBtn()).toBeEnabled();
  });

  it("shows the generic message for unknown errors, never the raw text", async () => {
    const mock = await ready();
    mock.create.mockRejectedValue(new Error("Error invoking remote method 'projects:create': Error: EPERM C:\\Windows"));
    await fillAndPick("Spring");
    await user().click(createBtn());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Something went wrong. Try again.");
    expect(alert).not.toHaveTextContent("EPERM");
    expect(dialog()).toContainElement(alert);
  });

  it("does not double submit", async () => {
    const mock = await ready();
    let finish!: () => void;
    mock.create.mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve(makeOpened(makeProject({ name: "Spring" }))))),
    );
    await fillAndPick("Spring");
    const u = user();
    await u.click(createBtn());
    await u.click(createBtn());
    await u.type(nameBox(), "{Enter}");
    expect(mock.create).toHaveBeenCalledTimes(1);
    expect(createBtn()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose folder" })).toBeDisabled();
    await act(async () => finish());
    await screen.findByRole("heading", { level: 1, name: "Spring" });
  });

  it("shows Creating project… instead of the hint while busy, and cancel does not close it", async () => {
    const mock = await ready();
    mock.create.mockReturnValue(new Promise(() => undefined));
    await fillAndPick("Spring");
    expect(screen.queryByText("Add a name and choose a folder to continue")).not.toBeInTheDocument();
    await user().click(createBtn());
    expect(screen.getByText("Creating project…")).toBeInTheDocument();
    expect(screen.queryByText("Add a name and choose a folder to continue")).not.toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    const cancel = pressEscape(dialog());
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog()).toBeInTheDocument();
  });

  it("a forced close mid-create (Chromium's repeated Escape) reopens the dialog and keeps the error", async () => {
    const mock = await ready();
    let fail!: () => void;
    mock.create.mockImplementation(
      () => new Promise((_resolve, reject) => (fail = () => reject(ipcError("projects:create", "UserFacingError", "That folder already exists")))),
    );
    await fillAndPick("Spring");
    await user().click(createBtn());
    const keydown = fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(keydown).toBe(false); // default prevented
    // Simulate the uncancelable close Chromium sends on the second Escape.
    act(() => (dialog() as HTMLDialogElement).close());
    expect(dialog()).toHaveAttribute("open");
    // Chromium drops focus to <body> when the focused button disables itself; jsdom doesn't.
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    await act(async () => fail());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("That folder already exists");
    expect(dialog()).toContainElement(alert);
    expect(nameBox()).toHaveFocus();
  });

  it("ignores Enter while an IME composition is active", async () => {
    const mock = await ready();
    await fillAndPick("Spring");
    fireEvent.keyDown(nameBox(), { key: "Enter", isComposing: true });
    expect(mock.create).not.toHaveBeenCalled();
    fireEvent.keyDown(nameBox(), { key: "Enter" });
    await waitFor(() => expect(mock.create).toHaveBeenCalledTimes(1));
  });

  it.each(["\\\\fileserver\\share\\designs", "//fileserver/share"])(
    "refuses the network folder %s inside the dialog without calling create or open",
    async (path) => {
      const mock = await ready();
      mock.pickFolder.mockResolvedValue(path);
      await user().click(screen.getByRole("button", { name: "Choose folder" }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Network folders aren't supported yet. Choose a folder on this computer.");
      expect(dialog()).toContainElement(alert);
      expect(screen.getByLabelText("Location")).toHaveValue("");
      expect(mock.open).not.toHaveBeenCalled();
      expect(mock.create).not.toHaveBeenCalled();
    },
  );

  it.each(["\\\\fileserver\\share\\designs", "//fileserver/share"])(
    "refuses the network folder %s from Open an existing project, on the page",
    async (path) => {
      const mock = installApi();
      mock.pickFolder.mockResolvedValue(path);
      render(<App />);
      await user().click(await screen.findByRole("button", { name: "Open an existing project" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Network folders aren't supported yet.");
      expect(mock.open).not.toHaveBeenCalled();
    },
  );
});

describe("stale results", () => {
  it("an old Check again result cannot move a signed-in person back to Sign in", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    let resolveLogin!: (s: AuthStatus) => void;
    mock.login.mockReturnValue(new Promise<AuthStatus>((r) => (resolveLogin = r)));
    let resolveCheck!: (s: AuthStatus) => void;
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));

    act(() => mock.emitLoginUrl("https://claude.ai/login?code=abc")); // makes Check again visible
    mock.status.mockReturnValue(new Promise<AuthStatus>((r) => (resolveCheck = r)));
    await user().click(screen.getByRole("button", { name: "Check again" }));

    await act(async () => resolveLogin(signedIn));
    expect(await screen.findByRole("heading", { name: "No projects yet" })).toBeInTheDocument();

    await act(async () => resolveCheck({ state: "signed-out" }));
    expect(screen.getByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in with Claude" })).not.toBeInTheDocument();
  });

  it("asks main for the status once at startup, even under StrictMode", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await screen.findByRole("button", { name: "Sign in with Claude" });
    expect(mock.status).toHaveBeenCalledTimes(1);
  });
});

describe("focus", () => {
  it("lands on the h1 of the first screen", async () => {
    installApi({ status: { state: "signed-out" } });
    render(<App />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(h1).toHaveFocus());
    expect(h1).toHaveAttribute("tabindex", "-1");
  });

  it("sign-in -> waiting focuses Cancel; waiting -> picker focuses the Projects h1", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    let resolve!: (s: AuthStatus) => void;
    mock.login.mockReturnValue(new Promise<AuthStatus>((r) => (resolve = r)));
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    await act(async () => resolve(signedIn));
    const projects = await screen.findByRole("heading", { level: 1, name: "No projects yet" });
    await waitFor(() => expect(projects).toHaveFocus());
  });

  it("picker -> home focuses the project h1, and home -> picker focuses Projects", async () => {
    const mock = installApi({ recent: [{ name: "Harbor Studio", path: "C:\\p", openedAt: "2026-12-02T09:00:00.000Z" }] });
    mock.open.mockResolvedValue(makeOpened());
    render(<App />);
    await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
    const home = await screen.findByRole("heading", { level: 1, name: "Harbor Studio" });
    await waitFor(() => expect(home).toHaveFocus());
    await user().click(within(screen.getByRole("banner")).getByRole("button", { name: "Projects" }));
    const projects = await screen.findByRole("heading", { level: 1, name: "Projects" });
    await waitFor(() => expect(projects).toHaveFocus());
  });
});

describe("announcements and notes", () => {
  it("announces only state changes in one hidden status line, errors as alerts", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    let resolve!: (s: AuthStatus) => void;
    mock.login.mockReturnValue(new Promise<AuthStatus>((r) => (resolve = r)));
    render(<App />);
    await screen.findByRole("button", { name: "Sign in with Claude" });
    expect(document.querySelector("[aria-live]")).toBeNull();
    await user().click(screen.getByRole("button", { name: "Sign in with Claude" }));
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for sign-in");
    await act(async () => resolve(signedIn));
    await screen.findByRole("heading", { name: "No projects yet" });
    expect(screen.getByRole("status")).toHaveTextContent("Signed in");
    expect(document.querySelector("[aria-live]")).toBeNull();
  });

  it("cli-missing: Check again with no change says so", async () => {
    installApi({ status: { state: "cli-missing" } });
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Check again" }));
    expect(await screen.findByText("Still not found.")).toBeInTheDocument();
    expect(screen.getAllByRole("status").some((el) => el.textContent === "Still not found.")).toBe(true);
  });

  it("error: Try again with no change says so", async () => {
    installApi({ status: { state: "error", message: "Claude Code did not respond." } });
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Still the same.")).toBeInTheDocument();
  });

  it("Check again stays visible after a URL arrives, and the 44px sizes hold", async () => {
    const mock = installApi({ status: { state: "signed-out" } });
    mock.login.mockReturnValue(new Promise(() => undefined));
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Sign in with Claude" }));
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
    act(() => mock.emitLoginUrl("https://claude.ai/login?code=abc"));
    expect(screen.getByRole("button", { name: "Check again" }).className).toMatch(/min-h-11/);
    expect(screen.getByRole("button", { name: "Cancel" }).className).toMatch(/min-h-11/);
    expect(screen.queryByText(/Still waiting\?/)).not.toBeInTheDocument();
  });
});

describe("picker details", () => {
  it("keeps the 960px minimum width on the landing and a wider main column on home", async () => {
    const mock = installApi({ recent: [{ name: "Harbor Studio", path: "C:\p", openedAt: "2026-12-02T09:00:00.000Z" }] });
    mock.open.mockResolvedValue(makeOpened());
    const { container } = render(<App />);
    await screen.findByText("Harbor Studio");
    expect(container.innerHTML).toContain("min-w-[960px]");
    await user().click(screen.getByRole("button", { name: /Harbor Studio/ }));
    await screen.findByRole("heading", { level: 1, name: "Harbor Studio" });
    expect(container.innerHTML).toContain("min-[960px]:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]");
  });
});

// ---- Plan 002 part C: artifacts card and account dialog on project home ----

const HOME_PATH = "C:\\Designs\\harbor-studio";
const ART_A = {
  id: "11111111-1111-4111-8111-111111111111",
  claudeId: "BxcXRdgsPuZtBD1L5L9Q5C",
  url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C",
  title: "Concept board",
  addedAt: "2026-12-05T10:00:00.000Z",
};
const ART_B = {
  id: "22222222-2222-4222-8222-222222222222",
  claudeId: "Zz9Yy8Xx7Ww6",
  url: "https://claude.ai/artifact/Zz9Yy8Xx7Ww6",
  title: null,
  addedAt: "2026-12-06T10:00:00.000Z",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function goHome(list: Parameters<ReturnType<typeof installApi>["artifactsList"]["mockResolvedValue"]>[0]) {
  const mock = installApi({
    recent: [{ name: "Harbor Studio", path: HOME_PATH, openedAt: "2026-12-02T09:00:00.000Z" }],
  });
  mock.artifactsList.mockResolvedValue(list);
  render(<App />);
  await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
  await screen.findByRole("heading", { level: 1, name: "Harbor Studio" });
  await waitFor(() => expect(mock.artifactsList).toHaveBeenCalled());
  return mock;
}

const card = () => screen.getByRole("region", { name: "Claude artifacts" });

describe("artifacts card states", () => {
  it("says links are saved in the project folder and never asks for an account", async () => {
    const mock = await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    expect(within(card()).getByText("Saved in this project's folder.")).toBeInTheDocument();
    expect(within(card()).queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
    expect(mock.accountStatus).not.toHaveBeenCalled();
  });

  it("asks for the list with the project folder path, not an id", async () => {
    const mock = await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    expect(mock.artifactsList).toHaveBeenCalledWith(HOME_PATH);
  });

  it("empty shows the note and the add form", async () => {
    await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    expect(within(card()).getByLabelText("Claude artifact link")).toHaveAttribute(
      "placeholder",
      "https://claude.ai/artifact/…",
    );
    expect(within(card()).getByLabelText("Title")).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "Add" })).toBeDisabled();
  });

  it("items show the title or the Claude id, the added date, and labelled Open and Remove", async () => {
    await goHome({ state: "ok", items: [ART_A, ART_B] });
    await within(card()).findByText("Concept board");
    expect(within(card()).getByText("Claude artifact Zz9Yy8Xx7Ww6")).toBeInTheDocument();
    expect(within(card()).getAllByText(/^Added .*2026$/)).toHaveLength(2);
    expect(within(card()).getByRole("button", { name: "Open Concept board" })).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "Remove Concept board" })).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "Open Claude artifact Zz9Yy8Xx7Ww6" })).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "Remove Claude artifact Zz9Yy8Xx7Ww6" })).toBeInTheDocument();
  });

  it("error shows an alert with Try again, which loads again", async () => {
    const mock = await goHome({ state: "error", message: "Couldn't reach Atelier's server" });
    expect(await within(card()).findByRole("alert")).toHaveTextContent("Couldn't reach Atelier's server");
    mock.artifactsList.mockResolvedValue({ state: "ok", items: [ART_A] });
    await user().click(within(card()).getByRole("button", { name: "Try again" }));
    expect(await within(card()).findByText("Concept board")).toBeInTheDocument();
    expect(mock.artifactsList).toHaveBeenCalledTimes(2);
    expect(within(card()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a rejected list shows a safe message", async () => {
    const mock = installApi({ recent: [{ name: "Harbor Studio", path: HOME_PATH, openedAt: "2026-12-02T09:00:00.000Z" }] });
    mock.artifactsList.mockRejectedValue(new Error("boom with internals"));
    render(<App />);
    await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
    await waitFor(() => expect(mock.artifactsList).toHaveBeenCalled());
    expect(await within(card()).findByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  });

});

describe("artifacts card actions", () => {
  const urlBox = () => within(card()).getByLabelText("Claude artifact link");
  const titleBox = () => within(card()).getByLabelText("Title");
  const addBtn = () => within(card()).getByRole("button", { name: "Add" });

  it("adds with the trimmed link and title, clears the inputs and refreshes the list", async () => {
    const mock = await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    mock.artifactsAdd.mockResolvedValue(ART_A);
    await user().type(urlBox(), "  https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C  ");
    await user().type(titleBox(), "  Concept board ");
    mock.artifactsList.mockResolvedValue({ state: "ok", items: [ART_A] });
    await user().click(addBtn());

    expect(mock.artifactsAdd).toHaveBeenCalledTimes(1);
    expect(mock.artifactsAdd).toHaveBeenCalledWith({
      projectPath: HOME_PATH,
      url: "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C",
      title: "Concept board",
    });
    expect(await within(card()).findByText("Concept board")).toBeInTheDocument();
    expect(urlBox()).toHaveValue("");
    expect(titleBox()).toHaveValue("");
    expect(mock.artifactsList).toHaveBeenCalledTimes(2);
  });

  it("leaves the title out when it is blank", async () => {
    const mock = await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    mock.artifactsAdd.mockResolvedValue(ART_B);
    await user().type(urlBox(), "https://claude.ai/artifact/Zz9Yy8Xx7Ww6");
    await user().type(titleBox(), "   ");
    await user().click(addBtn());
    expect(mock.artifactsAdd).toHaveBeenCalledWith({
      projectPath: HOME_PATH,
      url: "https://claude.ai/artifact/Zz9Yy8Xx7Ww6",
    });
  });

  it("keeps Add disabled while the link is blank or only spaces", async () => {
    await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    expect(addBtn()).toBeDisabled();
    await user().type(urlBox(), "   ");
    expect(addBtn()).toBeDisabled();
    await user().type(urlBox(), "x");
    expect(addBtn()).toBeEnabled();
  });

  it("shows a duplicate error inline and keeps the typed link", async () => {
    const mock = await goHome({ state: "ok", items: [ART_A] });
    await within(card()).findByText("Concept board");
    mock.artifactsAdd.mockRejectedValue(
      ipcError("artifacts:add", "UserFacingError", "That artifact is already linked to this project"),
    );
    await user().type(urlBox(), ART_A.url);
    await user().click(addBtn());
    expect(await within(card()).findByRole("alert")).toHaveTextContent(
      "That artifact is already linked to this project",
    );
    expect(urlBox()).toHaveValue(ART_A.url);
    expect(mock.artifactsList).toHaveBeenCalledTimes(1);
  });

  it("hides internals behind the generic message", async () => {
    const mock = await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    mock.artifactsAdd.mockRejectedValue(new Error("ECONNRESET at 10.0.0.1"));
    await user().type(urlBox(), "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C");
    await user().click(addBtn());
    expect(await within(card()).findByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  });

  it("a double submit adds once", async () => {
    const mock = await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    const pending = deferred<typeof ART_A>();
    mock.artifactsAdd.mockReturnValue(pending.promise);
    await user().type(urlBox(), "https://claude.ai/artifact/BxcXRdgsPuZtBD1L5L9Q5C");
    const form = urlBox().closest("form") as HTMLFormElement;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(mock.artifactsAdd).toHaveBeenCalledTimes(1);
    expect(addBtn()).toBeDisabled();
    await act(async () => {
      pending.resolve(ART_A);
    });
    await waitFor(() => expect(urlBox()).toHaveValue(""));
    await waitFor(() => expect(mock.artifactsList).toHaveBeenCalledTimes(2));
    expect(mock.artifactsAdd).toHaveBeenCalledTimes(1);
  });

  it("removes by artifact id and refreshes", async () => {
    const mock = await goHome({ state: "ok", items: [ART_A, ART_B] });
    await within(card()).findByText("Concept board");
    mock.artifactsList.mockResolvedValue({ state: "ok", items: [ART_B] });
    await user().click(within(card()).getByRole("button", { name: "Remove Concept board" }));
    expect(mock.artifactsRemove).toHaveBeenCalledWith({ projectPath: HOME_PATH, artifactId: ART_A.id });
    await waitFor(() => expect(within(card()).queryByText("Concept board")).not.toBeInTheDocument());
    expect(within(card()).getByText("Claude artifact Zz9Yy8Xx7Ww6")).toBeInTheDocument();
  });

  it("a failed remove shows the message and still refreshes", async () => {
    const mock = await goHome({ state: "ok", items: [ART_A] });
    await within(card()).findByText("Concept board");
    mock.artifactsRemove.mockRejectedValue(
      ipcError("artifacts:remove", "UserFacingError", "That artifact was already removed"),
    );
    mock.artifactsList.mockResolvedValue({ state: "ok", items: [] });
    await user().click(within(card()).getByRole("button", { name: "Remove Concept board" }));
    expect(await within(card()).findByRole("alert")).toHaveTextContent("That artifact was already removed");
    expect(await within(card()).findByText("No artifacts linked yet")).toBeInTheDocument();
  });

  it("two removes in the same tick call remove once", async () => {
    const mock = await goHome({ state: "ok", items: [ART_A, ART_B] });
    await within(card()).findByText("Concept board");
    const pending = deferred<void>();
    mock.artifactsRemove.mockReturnValue(pending.promise);
    const a = within(card()).getByRole("button", { name: "Remove Concept board" });
    const b = within(card()).getByRole("button", { name: "Remove Claude artifact Zz9Yy8Xx7Ww6" });
    act(() => {
      fireEvent.click(a);
      fireEvent.click(b);
    });
    expect(mock.artifactsRemove).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve();
    });
  });

  it("Open hands the stored link to openExternal", async () => {
    const mock = await goHome({ state: "ok", items: [ART_A] });
    await within(card()).findByText("Concept board");
    await user().click(within(card()).getByRole("button", { name: "Open Concept board" }));
    expect(mock.openExternal).toHaveBeenCalledWith(ART_A.url);
  });

  it("keeps the newest list when an older refresh on the same card resolves last", async () => {
    const mock = await goHome({ state: "ok", items: [ART_A, ART_B] });
    await within(card()).findByText("Concept board");
    const ART_C = {
      id: "33333333-3333-4333-8333-333333333333",
      claudeId: "Cc3Dd4Ee5Ff6",
      url: "https://claude.ai/artifact/Cc3Dd4Ee5Ff6",
      title: "Newest board",
      addedAt: "2026-12-07T10:00:00.000Z",
    };
    const older = deferred<{ state: "ok"; items: LinkedArtifact[] }>();
    const newer = deferred<{ state: "ok"; items: LinkedArtifact[] }>();

    mock.artifactsList.mockReturnValueOnce(older.promise);
    await user().click(within(card()).getByRole("button", { name: "Remove Concept board" }));
    await waitFor(() => expect(mock.artifactsList).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(card()).getByRole("button", { name: "Add" })).toBeDisabled());

    mock.artifactsAdd.mockResolvedValue(ART_C);
    mock.artifactsList.mockReturnValueOnce(newer.promise);
    await user().type(urlBox(), "https://claude.ai/artifact/Cc3Dd4Ee5Ff6");
    await user().click(addBtn());
    await waitFor(() => expect(mock.artifactsList).toHaveBeenCalledTimes(3));

    await act(async () => {
      newer.resolve({ state: "ok", items: [ART_B, ART_C] });
    });
    expect(await within(card()).findByText("Newest board")).toBeInTheDocument();
    await act(async () => {
      older.resolve({ state: "ok", items: [ART_A, ART_B] });
    });
    expect(within(card()).queryByText("Concept board")).not.toBeInTheDocument();
    expect(within(card()).getByText("Newest board")).toBeInTheDocument();
    expect(within(card()).getByText("Claude artifact Zz9Yy8Xx7Ww6")).toBeInTheDocument();
  });

  it("puts focus back on the link input when an add settles, and announces it", async () => {
    const mock = await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    const pending = deferred<typeof ART_A>();
    mock.artifactsAdd.mockReturnValue(pending.promise);
    await user().type(urlBox(), ART_A.url);
    await user().click(addBtn());
    expect(addBtn()).toBeDisabled();
    // jsdom does not blur a disabled element; Chromium does.
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(document.body).toHaveFocus();
    await act(async () => {
      pending.resolve(ART_A);
    });
    await waitFor(() => expect(urlBox()).toHaveFocus());
    expect(within(card()).getByRole("status")).toHaveTextContent("Linked Concept board");
  });

  it("puts focus back on the link input when an add fails", async () => {
    const mock = await goHome({ state: "ok", items: [] });
    await within(card()).findByText("No artifacts linked yet");
    let fail!: (reason: Error) => void;
    mock.artifactsAdd.mockReturnValue(
      new Promise<typeof ART_A>((_resolve, reject) => {
        fail = reject;
      }),
    );
    await user().type(urlBox(), "nope");
    await user().click(addBtn());
    expect(addBtn()).toBeDisabled();
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(document.body).toHaveFocus();
    await act(async () => {
      fail(new Error("x"));
    });
    expect(await within(card()).findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(urlBox()).toHaveFocus());
  });

  it("announces a removal with the artifact name", async () => {
    const mock = await goHome({ state: "ok", items: [ART_A, ART_B] });
    await within(card()).findByText("Concept board");
    mock.artifactsList.mockResolvedValue({ state: "ok", items: [ART_B] });
    await user().click(within(card()).getByRole("button", { name: "Remove Concept board" }));
    await waitFor(() => expect(within(card()).getByRole("status")).toHaveTextContent("Removed Concept board"));
  });

  it("ignores a list response that arrives after the project was switched", async () => {
    const slow = deferred<{ state: "ok"; items: (typeof ART_A)[] }>();
    const projectA = { name: "Harbor Studio", path: "C:\\Designs\\a", openedAt: "2026-12-02T09:00:00.000Z" };
    const projectB = { name: "Beacon Works", path: "C:\\Designs\\b", openedAt: "2026-12-03T09:00:00.000Z" };
    const mock = installApi({ recent: [projectA, projectB] });
    mock.open.mockImplementation(async (path) => {
      const chosen = path === projectA.path ? projectA : projectB;
      return makeOpened(makeProject({ name: chosen.name }), chosen.path);
    });
    mock.artifactsList.mockImplementation(async (path) =>
      path === projectA.path ? slow.promise : { state: "ok", items: [ART_B] },
    );
    render(<App />);
    await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
    await screen.findByRole("heading", { level: 1, name: "Harbor Studio" });
    await waitFor(() => expect(mock.artifactsList).toHaveBeenCalledWith(projectA.path));

    await user().click(within(screen.getByRole("banner")).getByRole("button", { name: "Projects" }));
    await user().click(await screen.findByRole("button", { name: /Beacon Works/ }));
    await screen.findByRole("heading", { level: 1, name: "Beacon Works" });
    expect(await within(card()).findByText("Claude artifact Zz9Yy8Xx7Ww6")).toBeInTheDocument();

    await act(async () => {
      slow.resolve({ state: "ok", items: [ART_A] });
    });
    expect(within(card()).queryByText("Concept board")).not.toBeInTheDocument();
    expect(within(card()).getByText("Claude artifact Zz9Yy8Xx7Ww6")).toBeInTheDocument();
  });
});

describe("the artifacts path comes from create and open, not a guess", () => {
  // None of these match anything in listRecent, so a guess from the recent list could not produce them.
  const RECENT = { name: "Harbor Studio", path: "C:\\Recent\\harbor", openedAt: "2026-12-02T09:00:00.000Z" };

  it("opening a recent row lists artifacts with the path open() returned", async () => {
    const mock = installApi({ recent: [RECENT] });
    mock.open.mockResolvedValue(makeOpened(makeProject({ name: "Harbor Studio" }), "D:\\Real\\harbor-real"));
    mock.artifactsList.mockResolvedValue({ state: "ok", items: [] });
    render(<App />);
    await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
    await within(card()).findByText("No artifacts linked yet");
    expect(mock.open).toHaveBeenCalledWith(RECENT.path);
    expect(mock.artifactsList).toHaveBeenCalledTimes(1);
    expect(mock.artifactsList).toHaveBeenCalledWith("D:\\Real\\harbor-real");
    expect(mock.listRecent).toHaveBeenCalledTimes(1); // only the picker's own load
  });

  it("Open existing lists artifacts with the path open() returned, not the folder that was picked", async () => {
    const mock = installApi();
    mock.pickFolder.mockResolvedValue("C:\\Picked\\harbor");
    mock.open.mockResolvedValue(makeOpened(makeProject({ name: "Harbor Studio" }), "C:\\Canonical\\Harbor"));
    mock.artifactsList.mockResolvedValue({ state: "ok", items: [] });
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "Open an existing project" }));
    await within(card()).findByText("No artifacts linked yet");
    expect(mock.open).toHaveBeenCalledWith("C:\\Picked\\harbor");
    expect(mock.artifactsList).toHaveBeenCalledTimes(1);
    expect(mock.artifactsList).toHaveBeenCalledWith("C:\\Canonical\\Harbor");
  });

  it("creating lists artifacts with the new folder create() returned, not the parent folder", async () => {
    const mock = installApi({ recent: [RECENT] });
    mock.pickFolder.mockResolvedValue("C:\\Designs");
    mock.create.mockResolvedValue(makeOpened(makeProject({ name: "Spring" }), "C:\\Designs\\spring-1234"));
    mock.artifactsList.mockResolvedValue({ state: "ok", items: [] });
    render(<App />);
    await user().click(await screen.findByRole("button", { name: "New project" }));
    await user().type(screen.getByLabelText("Project name"), "Spring");
    await user().click(screen.getByRole("button", { name: "Choose folder" }));
    await screen.findByDisplayValue("C:\\Designs");
    await user().click(screen.getByRole("button", { name: "Create project" }));
    await within(card()).findByText("No artifacts linked yet");
    expect(mock.create).toHaveBeenCalledWith({ name: "Spring", parentDir: "C:\\Designs" });
    expect(mock.artifactsList).toHaveBeenCalledTimes(1);
    expect(mock.artifactsList).toHaveBeenCalledWith("C:\\Designs\\spring-1234");
  });
});

describe("project brain editing", () => {
  const brainDialog = () => screen.getByRole("dialog", { name: "Edit project brain" });
  const inBrain = () => within(brainDialog());

  async function openBrain(project = makeProject({ name: "Harbor Studio" })) {
    const mock = installApi({ recent: [{ name: "Harbor Studio", path: HOME_PATH, openedAt: "2026-12-02T09:00:00.000Z" }] });
    mock.open.mockResolvedValue(makeOpened(project, HOME_PATH));
    render(<App />);
    await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
    await screen.findByRole("heading", { level: 1, name: "Harbor Studio" });
    await user().click(screen.getByRole("button", { name: "Edit project brain" }));
    return mock;
  }

  it("opens with the current brain, focus on Brand", async () => {
    await openBrain(
      makeProject({
        name: "Harbor Studio",
        brain: {
          brand: "Calm",
          audience: "Designers",
          rules: ["No emoji", "Sentence case"],
          tokens: { color: { ink: { light: "#111111", dark: "#eeeeee" } }, space: {}, radius: {}, type: {} },
          componentMap: [],
        },
      }),
    );
    expect(inBrain().getByLabelText("Brand")).toHaveValue("Calm");
    expect(inBrain().getByLabelText("Brand")).toHaveFocus();
    expect(inBrain().getByLabelText("Audience")).toHaveValue("Designers");
    expect(inBrain().getByLabelText("Rules")).toHaveValue("No emoji\nSentence case");
    expect(inBrain().getByLabelText("Colour 1 name")).toHaveValue("ink");
    expect(inBrain().getByLabelText("Colour 1 dark mode")).toHaveValue("#eeeeee");
  });

  it("saves the trimmed brain to the project folder, updates the page and announces it", async () => {
    const mock = await openBrain();
    await user().type(inBrain().getByLabelText("Brand"), "  Calm and clear  ");
    await user().type(inBrain().getByLabelText("Audience"), "Freelance designers");
    await user().type(inBrain().getByLabelText("Rules"), "No emoji{Enter}{Enter}  Sentence case  ");
    await user().click(inBrain().getByRole("button", { name: "Add colour" }));
    expect(inBrain().getByLabelText("Colour 1 name")).toHaveFocus();
    await user().type(inBrain().getByLabelText("Colour 1 name"), "ink");
    await user().type(inBrain().getByLabelText("Colour 1 light mode"), "#1d1c19");
    await user().type(inBrain().getByLabelText("Colour 1 dark mode"), "#f6f4ee");
    await user().click(inBrain().getByRole("button", { name: "Add spacing" }));
    await user().type(inBrain().getByLabelText("Spacing 1 name"), "4");
    await user().type(inBrain().getByLabelText("Spacing 1 size in pixels"), "16");
    // A row left blank is skipped.
    await user().click(inBrain().getByRole("button", { name: "Add radius" }));
    await user().click(inBrain().getByRole("button", { name: "Save" }));

    expect(mock.saveBrain).toHaveBeenCalledWith({
      projectPath: HOME_PATH,
      brain: {
        brand: "Calm and clear",
        audience: "Freelance designers",
        rules: ["No emoji", "Sentence case"],
        tokens: { color: { ink: { light: "#1d1c19", dark: "#f6f4ee" } }, space: { "4": 16 }, radius: {}, type: {} },
      },
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("Calm and clear")).toBeInTheDocument();
    expect(screen.getByText("Rules").nextElementSibling).toHaveTextContent("2");
    expect(screen.getByText("Design tokens").nextElementSibling).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: "Edit project brain" })).toHaveFocus();
    expect(screen.getByText("Project brain saved")).toBeInTheDocument();
  });

  it.each([
    ["a colour that isn't hex", async () => {
      await user().click(inBrain().getByRole("button", { name: "Add colour" }));
      await user().type(inBrain().getByLabelText("Colour 1 name"), "ink");
      await user().type(inBrain().getByLabelText("Colour 1 light mode"), "red");
    }, "Colour 1: use a hex value for light mode, like #1d1c19", "Colour 1 light mode"],
    ["a token name with a dot", async () => {
      await user().click(inBrain().getByRole("button", { name: "Add spacing" }));
      await user().type(inBrain().getByLabelText("Spacing 1 name"), "a.b");
      await user().type(inBrain().getByLabelText("Spacing 1 size in pixels"), "4");
    }, 'Spacing 1: use letters, numbers and hyphens in the name, like "ink" or "space-4"', "Spacing 1 name"],
    ["a duplicate name", async () => {
      for (const n of [1, 2]) {
        await user().click(inBrain().getByRole("button", { name: "Add radius" }));
        await user().type(inBrain().getByLabelText(`Radius ${n} name`), "md");
        await user().type(inBrain().getByLabelText(`Radius ${n} size in pixels`), "8");
      }
    }, 'Radius 2: "md" is already used in radii', "Radius 2 name"],
    ["a type style without a size", async () => {
      await user().click(inBrain().getByRole("button", { name: "Add type style" }));
      await user().type(inBrain().getByLabelText("Type style 1 name"), "body");
      await user().type(inBrain().getByLabelText("Type style 1 font family"), "Inter");
    }, "Type style 1: enter a size from 1 to 400 px", "Type style 1 size in pixels"],
  ])("explains %s, marks and focuses the field, and saves nothing", async (_label, fill, message, field) => {
    const mock = await openBrain();
    await fill();
    await user().click(inBrain().getByRole("button", { name: "Save" }));
    expect(inBrain().getByRole("alert")).toHaveTextContent(message);
    expect(inBrain().getByLabelText(field)).toHaveAttribute("aria-invalid", "true");
    expect(inBrain().getByLabelText(field)).toHaveFocus();
    expect(mock.saveBrain).not.toHaveBeenCalled();
    expect(brainDialog()).toBeInTheDocument();
  });

  it("a failed save shows the message and keeps the dialog and the draft", async () => {
    const mock = await openBrain();
    mock.saveBrain.mockRejectedValue(ipcError("projects:save-brain", "UserFacingError", "Couldn't save the project (the disk is full)"));
    await user().type(inBrain().getByLabelText("Brand"), "Calm");
    await user().click(inBrain().getByRole("button", { name: "Save" }));
    expect(await inBrain().findByRole("alert")).toHaveTextContent("Couldn't save the project (the disk is full)");
    expect(inBrain().getByLabelText("Brand")).toHaveValue("Calm");
  });

  it("Cancel discards the draft; reopening starts from the saved brain", async () => {
    const mock = await openBrain();
    await user().type(inBrain().getByLabelText("Brand"), "Draft only");
    await user().click(inBrain().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mock.saveBrain).not.toHaveBeenCalled();
    await user().click(screen.getByRole("button", { name: "Edit project brain" }));
    expect(inBrain().getByLabelText("Brand")).toHaveValue("");
  });
});

// ---- following atelier.json, and boards ----

const HARBOR = "C:\\Designs\\harbor";
const harborRecent = { name: "Harbor Studio", path: HARBOR, openedAt: "2026-12-02T09:00:00.000Z" };

const screenFrame = (id: string, name: string) => ({
  id,
  type: "frame" as const,
  name,
  size: { w: 320 as const, h: 200 as const },
  style: {},
  children: [],
});
const boardOf = (id: string, name: string) => ({
  id,
  kind: "screens" as const,
  name,
  chatIds: [],
  root: { ...screenFrame(`${id}-root`, "Root"), size: { w: "fill" as const, h: "hug" as const }, children: [screenFrame(`${id}-a`, "Welcome")] },
});

async function openHarbor(mock: ReturnType<typeof installApi>, project = makeProject({ name: "Harbor Studio", boards: [boardOf("b1", "Marketing site")] })) {
  mock.open.mockResolvedValue(makeOpened(project, HARBOR));
  await user().click(await screen.findByRole("button", { name: /Harbor Studio/ }));
  await screen.findByRole("heading", { level: 1, name: project.name });
  return project;
}

const changed = (project: ReturnType<typeof makeProject>, path = HARBOR) => ({ path, state: "ok" as const, project });

describe("following atelier.json", () => {
  it("watches the open project by its path, and stops when leaving it", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    expect(mock.watch).toHaveBeenCalledTimes(1);
    expect(mock.watch).toHaveBeenCalledWith(HARBOR);
    expect(mock.unwatch).not.toHaveBeenCalled();
    await user().click(within(screen.getByRole("banner")).getByRole("button", { name: "Projects" }));
    await screen.findByRole("heading", { level: 1, name: "Projects" });
    expect(mock.unwatch).toHaveBeenCalledTimes(1);
    expect(mock.unsubscribeChanged).toHaveBeenCalledTimes(1);
  });

  it("applies what is on disk now, and later changes for this project", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    act(() => mock.emitChanged(changed(makeProject({ name: "Harbor Studio", boards: [boardOf("b1", "Marketing site"), boardOf("b2", "Checkout")] }))));
    expect(screen.getByRole("button", { name: /Checkout/ })).toBeInTheDocument();
    expect(screen.getByText(/· 2 boards$/)).toBeInTheDocument();
  });

  it("ignores a change for another project", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    act(() => mock.emitChanged(changed(makeProject({ name: "Someone else's" }), "D:\\Other")));
    act(() => mock.emitChanged({ path: "D:\\Other", state: "error", message: "Not yours" }));
    expect(screen.getByRole("heading", { level: 1, name: "Harbor Studio" })).toBeInTheDocument();
    expect(screen.queryByText("Not yours")).not.toBeInTheDocument();
  });

  it("ignores a watch result for a project that is no longer open", async () => {
    const mock = installApi({
      recent: [
        { name: "Alpha", path: "C:\\Designs\\alpha", openedAt: "2026-12-02T09:00:00.000Z" },
        { name: "Beta", path: "C:\\Designs\\beta", openedAt: "2026-12-01T09:00:00.000Z" },
      ],
    });
    mock.open.mockImplementation(async (path) => makeOpened(makeProject({ name: path.endsWith("alpha") ? "Alpha" : "Beta" }), path));
    let finishAlpha: (change: Awaited<ReturnType<typeof mock.watch>>) => void = () => undefined;
    mock.watch.mockImplementation((path) =>
      path.endsWith("alpha")
        ? new Promise((resolve) => {
            finishAlpha = resolve;
          })
        : Promise.resolve(changed(makeProject({ name: "Beta" }), path)),
    );
    render(<App />);
    const u = user();
    await u.click(await screen.findByRole("button", { name: /Alpha/ }));
    await screen.findByRole("heading", { level: 1, name: "Alpha" });
    await u.click(within(screen.getByRole("banner")).getByRole("button", { name: "Projects" }));
    await u.click(await screen.findByRole("button", { name: /Beta/ }));
    await screen.findByRole("heading", { level: 1, name: "Beta" });
    await act(async () => finishAlpha({ path: "C:\\Designs\\alpha", state: "ok", project: makeProject({ name: "Alpha, late" }) }));
    expect(screen.getByRole("heading", { level: 1, name: "Beta" })).toBeInTheDocument();
    expect(screen.queryByText("Alpha, late")).not.toBeInTheDocument();
  });

  it("lets a change that arrives before watch() resolves win over what watch() read", async () => {
    const mock = installApi({ recent: [harborRecent] });
    let finish: (change: Awaited<ReturnType<typeof mock.watch>>) => void = () => undefined;
    mock.watch.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<App />);
    await openHarbor(mock);
    act(() => mock.emitChanged(changed(makeProject({ name: "Harbor Studio", boards: [boardOf("b9", "Newest")] }))));
    await act(async () => finish(changed(makeProject({ name: "Harbor Studio", boards: [boardOf("b0", "Older")] }))));
    expect(screen.getByRole("button", { name: /Newest/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Older/ })).not.toBeInTheDocument();
  });

  it("under StrictMode keeps exactly one live subscription, applies each change once, and releases everything", async () => {
    const mock = installApi({ recent: [harborRecent] });
    const { unmount } = render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await openHarbor(mock);
    const live = () => mock.onChanged.mock.calls.length - mock.unsubscribeChanged.mock.calls.length;
    expect(live()).toBe(1);
    expect(mock.watch.mock.calls.every(([path]) => path === HARBOR)).toBe(true);
    act(() => mock.emitChanged({ path: HARBOR, state: "error", message: "Broken" }));
    expect(screen.getAllByText("Broken")).toHaveLength(1);
    unmount();
    expect(live()).toBe(0);
    expect(mock.unwatch).toHaveBeenCalled();
  });

  it("keeps the same watch when a board is opened and closed", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    const u = user();
    await u.click(screen.getByRole("button", { name: /Marketing site/ }));
    await screen.findByRole("heading", { level: 1, name: "Marketing site" });
    await u.click(within(screen.getByRole("banner")).getByRole("button", { name: "Harbor Studio" }));
    await u.click(screen.getByRole("menuitem", { name: "Project home" }));
    await screen.findByRole("heading", { level: 1, name: "Harbor Studio" });
    expect(mock.watch).toHaveBeenCalledTimes(1);
    expect(mock.unwatch).not.toHaveBeenCalled();
    expect(mock.onChanged).toHaveBeenCalledTimes(1);
  });

  it("shows a safe message when watch() fails, and keeps the project", async () => {
    const mock = installApi({ recent: [harborRecent] });
    mock.watch.mockRejectedValue(ipcError("projects:watch", "UserFacingError", "Atelier can't watch that folder."));
    render(<App />);
    await openHarbor(mock);
    const banner = await screen.findByRole("group", { name: "Problem with atelier.json" });
    expect(banner).toHaveTextContent("Atelier can't watch that folder.");
    expect(banner).toHaveTextContent("Showing the last version that worked.");
    expect(screen.getByRole("heading", { level: 1, name: "Harbor Studio" })).toBeInTheDocument();
  });

  it("an unknown watch failure shows the generic message, never raw text", async () => {
    const mock = installApi({ recent: [harborRecent] });
    mock.watch.mockRejectedValue(new Error("EACCES C:\\secret\\path"));
    render(<App />);
    await openHarbor(mock);
    const banner = await screen.findByRole("group", { name: "Problem with atelier.json" });
    expect(banner).toHaveTextContent("Something went wrong. Try again.");
    expect(banner).not.toHaveTextContent("EACCES");
  });
});

describe("the problem banner", () => {
  it("shows on Project home with the message and the last good project, and goes away when the file is fine again", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    expect(screen.queryByRole("group", { name: "Problem with atelier.json" })).not.toBeInTheDocument();
    act(() => mock.emitChanged({ path: HARBOR, state: "error", message: "atelier.json is not valid JSON: Unexpected end" }));
    const banner = screen.getByRole("group", { name: "Problem with atelier.json" });
    expect(banner).toHaveTextContent("atelier.json is not valid JSON: Unexpected end");
    expect(banner).toHaveTextContent("Showing the last version that worked.");
    expect(screen.getByRole("button", { name: /Marketing site/ })).toBeInTheDocument(); // still the last good project
    act(() => mock.emitChanged(changed(makeProject({ name: "Harbor Studio", boards: [boardOf("b1", "Marketing site")] }))));
    expect(screen.queryByRole("group", { name: "Problem with atelier.json" })).not.toBeInTheDocument();
  });

  it("shows on the canvas too, and the board stays on screen", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    await user().click(screen.getByRole("button", { name: /Marketing site/ }));
    await screen.findByRole("heading", { level: 1, name: "Marketing site" });
    act(() => mock.emitChanged({ path: HARBOR, state: "error", message: "boards.0.root: Required" }));
    expect(screen.getByRole("group", { name: "Problem with atelier.json" })).toHaveTextContent("boards.0.root: Required");
    expect(screen.getByTestId("rf__node-0:b1-a")).toBeInTheDocument();
    act(() => mock.emitChanged(changed(makeProject({ name: "Harbor Studio", boards: [boardOf("b1", "Marketing site")] }))));
    expect(screen.queryByRole("group", { name: "Problem with atelier.json" })).not.toBeInTheDocument();
  });
});

describe("boards", () => {
  it("each board tile is a button named for the board, and the new-board note says it can't be done here", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    const tile = screen.getByRole("button", { name: /Marketing site/ });
    expect(tile).toHaveAccessibleName(expect.stringContaining("Marketing site"));
    expect(screen.getByRole("button", { name: /New board/ })).toHaveAccessibleDescription("Boards can't be created here yet");
  });

  it("opens a board from Project home, focuses its heading, and the project menu goes back", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    const u = user();
    await u.click(screen.getByRole("button", { name: /Marketing site/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Marketing site" })).toHaveFocus();
    expect(screen.getByTestId("rf__node-0:b1-a")).toBeInTheDocument();
    await u.click(within(screen.getByRole("banner")).getByRole("button", { name: "Harbor Studio" }));
    await u.click(screen.getByRole("menuitem", { name: "Project home" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Harbor Studio" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Marketing site/ })).toBeInTheDocument();
  });

  it("a board tile opens from the keyboard", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    screen.getByRole("button", { name: /Marketing site/ }).focus();
    await user().keyboard("{Enter}");
    expect(await screen.findByRole("heading", { level: 1, name: "Marketing site" })).toBeInTheDocument();
  });

  it("follows a change to the open board, and says so when the board was removed", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await openHarbor(mock);
    const u = user();
    await u.click(screen.getByRole("button", { name: /Marketing site/ }));
    await screen.findByRole("heading", { level: 1, name: "Marketing site" });
    act(() => mock.emitChanged(changed(makeProject({ name: "Harbor Studio", boards: [{ ...boardOf("b1", "Marketing site v2") }] }))));
    expect(await screen.findByRole("heading", { level: 1, name: "Marketing site v2" })).toBeInTheDocument();
    act(() => mock.emitChanged(changed(makeProject({ name: "Harbor Studio", boards: [] }))));
    expect(await screen.findByRole("heading", { level: 1, name: "This board is no longer in the project" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Back to Harbor Studio" }));
    expect(await screen.findByText("No boards yet")).toBeInTheDocument();
  });
});

describe("the board graph", () => {
  const twoBoards = () => makeProject({ name: "Harbor Studio", boards: [boardOf("b1", "Marketing site"), boardOf("b2", "Checkout")] });
  const goToGraph = async (mock: ReturnType<typeof installApi>, project = twoBoards()) => {
    mock.setProject(project);
    await openHarbor(mock, project);
    await user().click(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("button", { name: "Board graph" }));
    await screen.findByRole("complementary", { name: "Board inspector" });
  };
  const newBoard = async (name: string) => {
    const u = user();
    await u.click(screen.getByRole("button", { name: "New board" }));
    await u.click(screen.getByRole("menuitem", { name: "New screens board" }));
    const dialog = await screen.findByRole("dialog", { name: "New board" });
    await u.type(within(dialog).getByLabelText("Name"), name);
    await u.click(within(dialog).getByRole("button", { name: "Create board" }));
  };

  it("opens from Project home, keeps the one watch, and the rail goes back and forth", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await goToGraph(mock);
    expect(mock.watch).toHaveBeenCalledTimes(1);
    expect(mock.unwatch).not.toHaveBeenCalled();
    const u = user();
    const rail = () => within(screen.getByRole("navigation", { name: "Primary" }));
    expect(rail().getByRole("button", { name: "Board graph" })).toHaveAttribute("aria-current", "page");
    // "Boards and chat" opens the first board when none was open before.
    await u.click(rail().getByRole("button", { name: "Boards and chat" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Marketing site" })).toBeInTheDocument();
    await u.click(rail().getByRole("button", { name: "Board graph" }));
    await screen.findByRole("complementary", { name: "Board inspector" });
    await u.click(rail().getByRole("button", { name: "Project home" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Harbor Studio" })).toBeInTheDocument();
    expect(mock.watch).toHaveBeenCalledTimes(1);
    expect(mock.unwatch).not.toHaveBeenCalled();
  });

  it("opens a board from its card and comes back to the same open tabs", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    await goToGraph(mock);
    const u = user();
    const surface = within(screen.getByTestId("graph-surface"));
    fireEvent.click(surface.getByRole("button", { name: /^Checkout, / }));
    await u.click(within(screen.getByRole("complementary", { name: "Board inspector" })).getByRole("button", { name: "Open board" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Checkout" })).toBeInTheDocument();
    // A second tab, then the graph, then back by "Boards and chat": both tabs are still there.
    await u.click(screen.getByRole("button", { name: /All boards/ }));
    await u.click(await screen.findByRole("option", { name: /Marketing site/ }));
    const tabsOf = () => within(screen.getByRole("tablist", { name: "Open boards" })).getAllByRole("tab");
    await waitFor(() => expect(tabsOf()).toHaveLength(2));
    await u.click(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("button", { name: "Board graph" }));
    await screen.findByRole("complementary", { name: "Board inspector" });
    await u.click(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("button", { name: "Boards and chat" }));
    await screen.findByRole("tablist", { name: "Open boards" });
    expect(tabsOf()).toHaveLength(2);
    expect(tabsOf().find((t) => /Marketing site/.test(t.textContent ?? ""))).toHaveAttribute("aria-selected", "true");
  });

  it("a save that is still running when the workspace goes away is kept first in line: the undo waits, the result lands on the graph", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    mock.setProject(twoBoards());
    await openHarbor(mock, twoBoards());
    await user().click(screen.getByRole("button", { name: /Marketing site/ }));
    await screen.findByRole("heading", { level: 1, name: "Marketing site" });
    const real = mock.edit.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let saved = false;
    mock.edit.mockImplementationOnce(async (input) => {
      await held;
      const result = await real(input);
      saved = true;
      return result;
    });
    const undoSawSave: boolean[] = [];
    const realUndo = mock.undo.getMockImplementation()!;
    mock.undo.mockImplementation(async (...args) => {
      undoSawSave.push(saved);
      return realUndo(...args);
    });
    await newBoard("Brand new");
    expect(mock.edit).toHaveBeenCalledTimes(1);
    // Leave the workspace while the save is still running.
    await user().click(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("button", { name: "Board graph" }));
    await screen.findByRole("complementary", { name: "Board inspector" });
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await act(async () => undefined);
    expect(mock.undo).not.toHaveBeenCalled();
    await act(async () => release());
    await waitFor(() => expect(mock.undo).toHaveBeenCalledTimes(1));
    expect(undoSawSave).toEqual([true]);
    // The undone result is what is on screen: the new board is not there.
    await waitFor(() => expect(within(screen.getByTestId("graph-surface")).queryByRole("button", { name: /^Brand new, / })).not.toBeInTheDocument());
    expect(within(screen.getByTestId("graph-surface")).getByRole("button", { name: /^Checkout, / })).toBeInTheDocument();
  });

  it("saves a nudge that was still waiting when the person left for the graph", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    mock.setProject(twoBoards());
    await openHarbor(mock, twoBoards());
    await user().click(screen.getByRole("button", { name: /Marketing site/ }));
    await screen.findByRole("heading", { level: 1, name: "Marketing site" });
    const artboard = document.querySelector('[data-node-id="b1-a"]');
    expect(artboard).not.toBeNull();
    fireEvent.click(artboard!);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(mock.edit).not.toHaveBeenCalled();
    await user().click(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("button", { name: "Board graph" }));
    await screen.findByRole("complementary", { name: "Board inspector" });
    await waitFor(() => expect(mock.edit).toHaveBeenCalledTimes(1));
    expect(mock.edit.mock.calls[0]![0].edit.type).toBe("board");
  });

  it("says a failed save on the graph when the workspace that sent it is gone", async () => {
    const mock = installApi({ recent: [harborRecent] });
    render(<App />);
    mock.setProject(twoBoards());
    await openHarbor(mock, twoBoards());
    await user().click(screen.getByRole("button", { name: /Marketing site/ }));
    await screen.findByRole("heading", { level: 1, name: "Marketing site" });
    let fail!: () => void;
    const held = new Promise<void>((_, reject) => (fail = () => reject(ipcError("projects:edit", "UserFacingError", "That didn't save. Try again."))));
    mock.edit.mockImplementationOnce(() => held as never);
    await newBoard("Never saved");
    await user().click(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("button", { name: "Board graph" }));
    await screen.findByRole("complementary", { name: "Board inspector" });
    await act(async () => fail());
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn't save. Try again.");
    expect(within(screen.getByTestId("graph-surface")).queryByRole("button", { name: /^Never saved, / })).not.toBeInTheDocument();
  });
});

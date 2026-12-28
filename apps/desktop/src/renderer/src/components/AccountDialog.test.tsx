import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ipcError, installApi } from "../test-utils.ts";
import { AccountDialog } from "./AccountDialog.tsx";

// The Atelier account isn't used by any screen today (project data is stored in the project folder).
// The dialog is kept, tested on its own, for a later optional cloud sync.

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "atelier");
});

const user = () => userEvent.setup();
const opener = () => screen.getByRole("button", { name: "Open sign-in" });

function Harness({ onSignedIn }: { onSignedIn: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} type="button" onClick={() => setOpen(true)}>
        Open sign-in
      </button>
      <AccountDialog
        open={open}
        onClose={() => {
          setOpen(false);
          ref.current?.focus();
        }}
        onSignedIn={onSignedIn}
      />
    </>
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** What a browser does on Escape: fire a cancelable `cancel`, and close unless it was prevented. */
function pressEscape(dialog: HTMLElement) {
  const cancel = new Event("cancel", { cancelable: true });
  act(() => {
    dialog.dispatchEvent(cancel);
    if (!cancel.defaultPrevented) (dialog as HTMLDialogElement).close();
  });
  return cancel;
}

describe("account dialog", () => {
  const dialog = () => screen.getByRole("dialog", { name: /^(Sign in|Create account)$/ });
  const inDialog = () => within(dialog());

  async function ready() {
    const mock = installApi();
    const onSignedIn = vi.fn();
    render(<Harness onSignedIn={onSignedIn} />);
    await user().click(opener());
    return Object.assign(mock, { onSignedIn });
  }

  it("opens named Sign in with focus on Email, no Name field, and autocomplete hints", async () => {
    await ready();
    expect(screen.getByRole("heading", { level: 2, name: "Sign in" })).toBeInTheDocument();
    expect(inDialog().getByLabelText("Email")).toHaveFocus();
    expect(inDialog().getByLabelText("Email")).toHaveAttribute("autocomplete", "email");
    expect(inDialog().getByLabelText("Password")).toHaveAttribute("type", "password");
    expect(inDialog().getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    expect(inDialog().queryByLabelText("Name")).not.toBeInTheDocument();
    expect(inDialog().queryByText("Use 8 to 128 characters.")).not.toBeInTheDocument();
  });

  it("Create account shows Name, the helper text and new-password", async () => {
    await ready();
    await user().click(inDialog().getByRole("button", { name: "Create an account" }));
    expect(screen.getByRole("heading", { level: 2, name: "Create account" })).toBeInTheDocument();
    expect(inDialog().getByLabelText("Name")).toHaveAttribute("autocomplete", "name");
    expect(inDialog().getByText("Use 8 to 128 characters.")).toBeInTheDocument();
    const pw = inDialog().getByLabelText("Password");
    expect(pw).toHaveAttribute("autocomplete", "new-password");
    expect(pw).toHaveAccessibleDescription("Use 8 to 128 characters.");
    await user().click(inDialog().getByRole("button", { name: "I already have an account" }));
    expect(inDialog().queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("keeps submit disabled until every required field has a value", async () => {
    await ready();
    const submit = () => inDialog().getByRole("button", { name: "Sign in" });
    expect(submit()).toBeDisabled();
    await user().type(inDialog().getByLabelText("Email"), "ada@example.com");
    expect(submit()).toBeDisabled();
    await user().type(inDialog().getByLabelText("Password"), "correct horse");
    expect(submit()).toBeEnabled();

    await user().click(inDialog().getByRole("button", { name: "Create an account" }));
    // Switching modes clears the password.
    expect(inDialog().getByLabelText("Password")).toHaveValue("");
    expect(inDialog().getByRole("button", { name: "Create account" })).toBeDisabled();
    await user().type(inDialog().getByLabelText("Password"), "correct horse");
    await user().type(inDialog().getByLabelText("Name"), "   ");
    expect(inDialog().getByRole("button", { name: "Create account" })).toBeDisabled();
    await user().type(inDialog().getByLabelText("Name"), "Ada");
    expect(inDialog().getByRole("button", { name: "Create account" })).toBeEnabled();
  });

  it("sign-in success closes the dialog and reports it once", async () => {
    const mock = await ready();
    const account = { id: "u1", email: "ada@example.com", name: "Ada", emailVerified: true };
    mock.accountSignIn.mockResolvedValue({ state: "signed-in", user: account });

    await user().type(inDialog().getByLabelText("Email"), "ada@example.com");
    await user().type(inDialog().getByLabelText("Password"), "correct horse");
    await user().click(inDialog().getByRole("button", { name: "Sign in" }));

    expect(mock.accountSignIn).toHaveBeenCalledWith({ email: "ada@example.com", password: "correct horse" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mock.onSignedIn).toHaveBeenCalledTimes(1);
  });

  it("sign-up passes the trimmed name and email", async () => {
    const mock = await ready();
    const account = { id: "u1", email: "ada@example.com", name: "Ada", emailVerified: false };
    mock.accountSignUp.mockResolvedValue({ state: "signed-in", user: account });
    await user().click(inDialog().getByRole("button", { name: "Create an account" }));
    await user().type(inDialog().getByLabelText("Name"), " Ada ");
    await user().type(inDialog().getByLabelText("Email"), " ada@example.com ");
    await user().type(inDialog().getByLabelText("Password"), "correct horse");
    await user().click(inDialog().getByRole("button", { name: "Create account" }));
    expect(mock.accountSignUp).toHaveBeenCalledWith({
      name: "Ada",
      email: "ada@example.com",
      password: "correct horse",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows a rejected sign-in inside the dialog and keeps it open", async () => {
    const mock = await ready();
    mock.accountSignIn.mockRejectedValue(
      ipcError("account:sign-in", "UserFacingError", "Incorrect email or password"),
    );
    await user().type(inDialog().getByLabelText("Email"), "ada@example.com");
    await user().type(inDialog().getByLabelText("Password"), "wrong password");
    await user().click(inDialog().getByRole("button", { name: "Sign in" }));
    expect(await inDialog().findByRole("alert")).toHaveTextContent("Incorrect email or password");
    expect(dialog()).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("shows an error status inside the dialog", async () => {
    const mock = await ready();
    mock.accountSignIn.mockResolvedValue({ state: "error", message: "Couldn't reach Atelier's server" });
    await user().type(inDialog().getByLabelText("Email"), "ada@example.com");
    await user().type(inDialog().getByLabelText("Password"), "correct horse");
    await user().click(inDialog().getByRole("button", { name: "Sign in" }));
    expect(await inDialog().findByRole("alert")).toHaveTextContent("Couldn't reach Atelier's server");
    expect(dialog()).toBeInTheDocument();
  });

  it("Enter in a field submits once", async () => {
    const mock = await ready();
    const pending = deferred<{ state: "signed-out" }>();
    mock.accountSignIn.mockReturnValue(pending.promise);
    await user().type(inDialog().getByLabelText("Email"), "ada@example.com");
    await user().type(inDialog().getByLabelText("Password"), "correct horse{Enter}{Enter}");
    expect(mock.accountSignIn).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ state: "signed-out" });
    });
    expect(await inDialog().findByRole("alert")).toBeInTheDocument();
  });

  it("blocks Escape and the close buttons while submitting", async () => {
    const mock = await ready();
    const pending = deferred<{ state: "signed-out" }>();
    mock.accountSignIn.mockReturnValue(pending.promise);
    await user().type(inDialog().getByLabelText("Email"), "ada@example.com");
    await user().type(inDialog().getByLabelText("Password"), "correct horse");
    await user().click(inDialog().getByRole("button", { name: "Sign in" }));
    expect(inDialog().getByRole("button", { name: "Close" })).toBeDisabled();
    expect(inDialog().getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(inDialog().getByRole("button", { name: "Sign in" })).toBeDisabled();

    const cancel = pressEscape(dialog());
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog()).toBeInTheDocument();

    // A forced close (Chromium CloseWatcher) is reopened.
    act(() => (dialog() as HTMLDialogElement).close());
    expect(screen.getByRole("dialog", { name: "Sign in" })).toBeInTheDocument();

    await act(async () => {
      pending.resolve({ state: "signed-out" });
    });
    expect(await inDialog().findByRole("alert")).toBeInTheDocument();
  });

  it("Close, Cancel and Escape each close it and return focus to the Sign in button", async () => {
    await ready();
    await user().click(inDialog().getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener()).toHaveFocus();

    await user().click(opener());
    await user().click(inDialog().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener()).toHaveFocus();

    await user().click(opener());
    pressEscape(dialog());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener()).toHaveFocus();
  });

  it("clears every field, including the password, when it is reopened", async () => {
    const mock = await ready();
    mock.accountSignIn.mockRejectedValue(ipcError("account:sign-in", "UserFacingError", "Incorrect email or password"));
    await user().type(inDialog().getByLabelText("Email"), "ada@example.com");
    await user().type(inDialog().getByLabelText("Password"), "correct horse");
    await user().click(inDialog().getByRole("button", { name: "Sign in" }));
    await inDialog().findByRole("alert");
    await user().click(inDialog().getByRole("button", { name: "Cancel" }));

    // Closed: the password is already gone from the (hidden) field.
    expect(
      (document.getElementById("account-password") as HTMLInputElement).value,
    ).toBe("");

    await user().click(opener());
    expect(inDialog().getByLabelText("Email")).toHaveValue("");
    expect(inDialog().getByLabelText("Password")).toHaveValue("");
    expect(inDialog().queryByRole("alert")).not.toBeInTheDocument();
    expect(inDialog().getByLabelText("Email")).toHaveFocus();
  });
});

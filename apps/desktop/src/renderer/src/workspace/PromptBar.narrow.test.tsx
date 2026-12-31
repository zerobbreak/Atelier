import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL_STORAGE_KEY } from "./modelPref.ts";
import { PromptBar } from "./PromptBar.tsx";
import { NARROW_BAR_PX } from "./useNarrow.ts";

// In split view a pane is about 374 px wide, so the bar is about 342. Below NARROW_BAR_PX the bar takes two lines and a
// small model menu, so the text field keeps its room and Send and "Open as panel" stay inside. The state is the same.

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** jsdom has no layout: say how wide the bar is, then tell the observer it changed. */
function width(px: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(px);
  act(() => (ResizeObserver as unknown as { notifyAll: () => void }).notifyAll());
}

function renderBar(draft = "", extra: Partial<Parameters<typeof PromptBar>[0]> = {}) {
  const onSend = vi.fn(async () => null);
  const onDraft = vi.fn();
  const onOpenPanel = vi.fn();
  render(
    <PromptBar
      scope={{ kind: "selection", name: "A rather long name of a part of the screen" }}
      onRemoveScope={() => undefined}
      draft={draft}
      onDraft={onDraft}
      chips={["Tighten spacing", "Align contents", "Use tokens"]}
      paneHeight={700}
      onSend={onSend}
      onRun={vi.fn()}
      onLeave={vi.fn()}
      focusToken={0}
      requests={[]}
      now={Date.now()}
      showHint={false}
      onCancel={vi.fn()}
      onClear={vi.fn()}
      listToken={0}
      onOpenPanel={onOpenPanel}
      {...extra}
    />,
  );
  return { onSend, onDraft, onOpenPanel };
}
const group = () => screen.getByRole("group", { name: "Ask an agent to edit" });

describe("the prompt bar in a narrow pane", () => {
  it("keeps the wide look where the width is wide or can't be told", () => {
    renderBar();
    expect(group()).not.toHaveAttribute("data-narrow");
    expect(within(group()).getByRole("radiogroup", { name: "Model for this request" })).toBeInTheDocument();
    width(NARROW_BAR_PX + 1);
    expect(group()).not.toHaveAttribute("data-narrow");
    expect(screen.queryByRole("combobox", { name: "Model for this request" })).not.toBeInTheDocument();
  });

  it("below the limit shows the model as one small menu with the same name, and keeps every control in the bar", () => {
    const { onOpenPanel } = renderBar();
    width(342);
    expect(group()).toHaveAttribute("data-narrow", "true");
    expect(within(group()).queryByRole("radiogroup")).not.toBeInTheDocument();
    const menu = within(group()).getByRole("combobox", { name: "Model for this request" });
    expect(menu).toHaveValue("sonnet");
    // The text field, Send and "Open as panel" are all inside the bar, and the field keeps a minimum width.
    const field = within(group()).getByRole("textbox", { name: "Tell the agent what to change" });
    expect(field.className).toContain("min-w-[140px]");
    expect(within(group()).getByRole("button", { name: "Send (Enter)" })).toBeInTheDocument();
    fireEvent.click(within(group()).getByRole("button", { name: "Open as panel" }));
    expect(onOpenPanel).toHaveBeenCalledTimes(1);
    expect(within(group()).getByRole("button", { name: "Remove the selection from this request" })).toBeInTheDocument();
  });

  it("the small menu changes the same remembered choice, and the wide form shows it", async () => {
    renderBar();
    width(342);
    await userEvent.setup().selectOptions(within(group()).getByRole("combobox", { name: "Model for this request" }), "opus");
    expect(localStorage.getItem(MODEL_STORAGE_KEY)).toBe("opus");
    width(680);
    expect(within(group()).getByRole("radio", { name: "Opus" })).toHaveAttribute("aria-checked", "true");
  });

  it("sends the same way: Enter in the field sends with the chosen model", async () => {
    const { onSend } = renderBar("Make it calmer");
    width(342);
    await userEvent.setup().selectOptions(within(group()).getByRole("combobox", { name: "Model for this request" }), "haiku");
    const field = within(group()).getByRole("textbox", { name: "Tell the agent what to change" });
    fireEvent.keyDown(field, { key: "Enter" });
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    expect(onSend).toHaveBeenCalledWith("Make it calmer", "haiku");
  });

  it("lets the quick prompts scroll and drops the long note that would be cut", () => {
    renderBar();
    expect(screen.getByText("Agents suggest. You decide what is applied.")).toBeInTheDocument();
    width(342);
    expect(screen.queryByText("Agents suggest. You decide what is applied.")).not.toBeInTheDocument();
    expect(screen.getByTestId("prompt-chips").className).toContain("overflow-x-auto");
    expect(screen.getByRole("button", { name: "Use tokens" })).toBeInTheDocument();
  });
});

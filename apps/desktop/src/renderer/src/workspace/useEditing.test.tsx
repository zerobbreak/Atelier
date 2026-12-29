import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyBoardEdit, type Board, type BoardOperation, type Node, type Project } from "@atelier/schema";
import { installApi, ipcError, makeProject } from "../test-utils.ts";
import type { Selection } from "../canvas/selection.ts";
import { EditRefused, selectionForId, useEditing } from "./useEditing.ts";
import { SeqGate } from "./ordering.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "atelier");
});

const PATH = "C:\\Atelier\\editing-test";

function n(id: string, extra: Partial<Node> = {}): Node {
  return { id, type: "frame", name: id, size: { w: "hug", h: "hug" }, style: {}, children: [], ...extra };
}

const board = (): Board => ({
  id: "b1",
  kind: "screens",
  name: "Screens",
  chatIds: [],
  root: n("root", { children: [n("one", { size: { w: 300, h: 200 }, children: [n("leaf")] }), n("two", { size: { w: 300, h: 200 } })] }),
});
const project = (): Project => makeProject({ boards: [board()] });
const refused = (message: string) => new Error(`Error invoking remote method 'projects:edit': UserFacingError: ${message}`);

/** The hook with the same little app around it that the workspace has: it keeps the project and the ordering gate. */
function setup(extra: Partial<Parameters<typeof useEditing>[0]> = {}) {
  const api = installApi();
  const start = project();
  api.setProject(start);
  const selected: { boardId: string; selection: Selection | null }[] = [];
  const created: string[] = [];
  const view = renderHook(() => {
    const [current, setCurrent] = useState(start);
    const gate = useRef<SeqGate | null>(null);
    if (gate.current === null) {
      gate.current = new SeqGate();
      gate.current.reset(PATH);
    }
    const editing = useEditing({
      path: PATH,
      project: current,
      onSaved: (path, result) => {
        const ok = gate.current!.accept(path, result.seq);
        if (ok) setCurrent(result.project);
        return ok;
      },
      onSelect: (boardId, selection) => selected.push({ boardId, selection }),
      onCreated: (id) => created.push(id),
      ...extra,
    });
    return { editing, current };
  });
  const sizeOf = (id: string) => view.result.current.current.boards[0]!.root.children.find((c) => c.id === id)?.size;
  return { api, view, selected, created, sizeOf };
}

const widthOf = (w: number) => (): BoardOperation[] => [{ op: "update", nodeId: "one", set: { size: { w } } }];

describe("useEditing", () => {
  it("sends one edit at a time, in the order they were given", async () => {
    const { api, view, sizeOf } = setup();
    const order: number[] = [];
    let running = 0;
    let overlap = false;
    const real = api.edit.getMockImplementation()!;
    api.edit.mockImplementation(async (request) => {
      running += 1;
      if (running > 1) overlap = true;
      await new Promise((r) => setTimeout(r, 5));
      const result = await real(request);
      order.push(request.edit.type === "board" ? ((request.edit.operations[0] as { set: { size: { w: number } } }).set.size.w) : -1);
      running -= 1;
      return result;
    });
    let results: boolean[] = [];
    await act(async () => {
      results = await Promise.all([
        view.result.current.editing.send("b1", widthOf(310)),
        view.result.current.editing.send("b1", widthOf(320)),
        view.result.current.editing.send("b1", widthOf(330)),
      ]);
    });
    expect(results).toEqual([true, true, true]);
    expect(order).toEqual([310, 320, 330]);
    expect(overlap).toBe(false);
    expect(sizeOf("one")).toEqual({ w: 330, h: 200 });
  });

  it("works out operations from the board as it is when their turn comes, so quick edits both survive", async () => {
    const { view, sizeOf } = setup();
    await act(async () => {
      await Promise.all([
        view.result.current.editing.send("b1", () => [{ op: "update", nodeId: "one", set: { size: { w: 310 } } }]),
        view.result.current.editing.send("b1", (b) => {
          const one = b.root.children.find((c) => c.id === "one")!;
          // Built after the first was saved: the width is already 310.
          return [{ op: "update", nodeId: "one", set: { size: { h: (one.size.w as number) + 1 } } }];
        }),
      ]);
    });
    expect(sizeOf("one")).toEqual({ w: 310, h: 311 });
  });

  it("selects the part named after it was saved, or clears the selection", async () => {
    const { view, selected } = setup();
    await act(async () => {
      await view.result.current.editing.send("b1", [{ op: "update", nodeId: "leaf", set: { name: "Leaf" } }], { select: "leaf" });
      await view.result.current.editing.send("b1", [{ op: "update", nodeId: "two", set: { name: "Second" } }], { select: null });
    });
    expect(selected[0]).toEqual({ boardId: "b1", selection: { id: "leaf", artboardId: "one", artboardIndex: 0 } });
    expect(selected[1]).toEqual({ boardId: "b1", selection: null });
  });

  it("never rejects: a refused save becomes a plain message that can be dismissed", async () => {
    const { api, view } = setup();
    api.edit.mockRejectedValueOnce(refused("The folder is read-only."));
    let saved = true;
    await act(async () => {
      saved = await view.result.current.editing.send("b1", [{ op: "update", nodeId: "one", set: { name: "Z" } }]);
    });
    expect(saved).toBe(false);
    expect(view.result.current.editing.error).toBe("The folder is read-only.");
    act(() => view.result.current.editing.dismissError());
    expect(view.result.current.editing.error).toBeNull();
  });

  it("shows what an operation builder refused, and sends nothing", async () => {
    const { api, view } = setup();
    let saved = true;
    await act(async () => {
      saved = await view.result.current.editing.send("b1", () => {
        throw new EditRefused("That isn't a size.");
      });
    });
    expect(saved).toBe(false);
    expect(view.result.current.editing.error).toBe("That isn't a size.");
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("says so when the board is gone, and when there is nothing to send saves nothing", async () => {
    const { api, view } = setup();
    await act(async () => {
      await view.result.current.editing.send("missing", []);
    });
    expect(view.result.current.editing.error).toMatch(/isn't in the project/);
    act(() => view.result.current.editing.dismissError());
    let saved = false;
    await act(async () => {
      saved = await view.result.current.editing.send("b1", []);
    });
    expect(saved).toBe(true);
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("undoes and redoes through the queue, and keeps the labels main gives", async () => {
    const { view, sizeOf } = setup();
    await act(async () => {
      await view.result.current.editing.send("b1", widthOf(310));
    });
    await waitFor(() => expect(view.result.current.editing.history.undo).not.toBeNull());
    await act(async () => {
      await view.result.current.editing.undo();
    });
    expect(sizeOf("one")).toEqual({ w: 300, h: 200 });
    expect(view.result.current.editing.history.redo).not.toBeNull();
    await act(async () => {
      await view.result.current.editing.redo();
    });
    expect(sizeOf("one")).toEqual({ w: 310, h: 200 });
  });

  it("asks main for the history after a refused undo, and reports the refusal", async () => {
    const { api, view } = setup();
    api.undo.mockRejectedValueOnce(refused("Nothing to undo."));
    api.history.mockClear();
    api.history.mockResolvedValueOnce({ undo: null, redo: "Changed a size" });
    let ok = true;
    await act(async () => {
      ok = await view.result.current.editing.undo();
    });
    expect(ok).toBe(false);
    expect(api.history).toHaveBeenCalledWith(PATH);
    expect(view.result.current.editing.history).toEqual({ undo: null, redo: "Changed a size" });
    expect(view.result.current.editing.error).toBe("Nothing to undo.");
  });

  it("ignores a result numbered before one already applied", async () => {
    const { api, view, sizeOf } = setup();
    await act(async () => {
      await view.result.current.editing.send("b1", widthOf(310));
    });
    const first = await api.edit.mock.results[0]!.value;
    api.edit.mockResolvedValueOnce({ ...first, project: project(), seq: first.seq - 1 });
    await act(async () => {
      await view.result.current.editing.send("b1", widthOf(320));
    });
    expect(sizeOf("one")).toEqual({ w: 310, h: 200 });
  });

  it("makes a board and tells which one, so it can be opened", async () => {
    const { view, created } = setup();
    let id: string | null = null;
    await act(async () => {
      id = await view.result.current.editing.createBoard("flow", "Checkout");
    });
    expect(id).not.toBeNull();
    expect(created).toEqual([id]);
    expect(view.result.current.current.boards.map((b) => b.name)).toEqual(["Screens", "Checkout"]);
  });

  it("gives no board id when making one fails", async () => {
    const { api, view, created } = setup();
    api.edit.mockRejectedValueOnce(refused("There are too many boards."));
    let id: string | null = "x";
    await act(async () => {
      id = await view.result.current.editing.createBoard("flow", "Checkout");
    });
    expect(id).toBeNull();
    expect(created).toEqual([]);
    expect(view.result.current.editing.error).toBe("There are too many boards.");
  });

  it("is busy while a save is in flight", async () => {
    const { api, view } = setup();
    let release: () => void = () => undefined;
    const real = api.edit.getMockImplementation()!;
    api.edit.mockImplementationOnce(async (request) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return real(request);
    });
    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => {
      pending = view.result.current.editing.send("b1", widthOf(310));
    });
    await waitFor(() => expect(view.result.current.editing.busy).toBe(true));
    await act(async () => {
      release();
      await pending;
    });
    expect(view.result.current.editing.busy).toBe(false);
  });
});

describe("selectionForId", () => {
  it("finds the artboard that holds the part, and returns null for a part that isn't there", () => {
    expect(selectionForId(board(), "leaf")).toEqual({ id: "leaf", artboardId: "one", artboardIndex: 0 });
    expect(selectionForId(board(), "two")).toEqual({ id: "two", artboardId: "two", artboardIndex: 1 });
    expect(selectionForId(board(), "ghost")).toBeNull();
  });
});

describe("useEditing: accept and revert", () => {
  const suggestionOn = (id: string, w: number, nodeId = "one") => ({ id, boardId: "b1", nodeId, title: "Wider", reason: "", steps: applyBoardEdit(project(), "b1", [{ op: "update", nodeId, set: { size: { w } } }]).steps });

  it("accepts through the same queue: it waits for the edit before it, and the project shows both", async () => {
    const agentStates: unknown[] = [];
    const { api, view, sizeOf } = setup({ onAgentState: (state) => agentStates.push(state) });
    api.seedAgent({ suggestions: [suggestionOn("s1", 350)] });
    let release: () => void = () => undefined;
    const real = api.edit.getMockImplementation()!;
    api.edit.mockImplementationOnce(async (request) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return real(request);
    });
    let both: Promise<boolean[]> = Promise.resolve([]);
    act(() => {
      both = Promise.all([view.result.current.editing.send("b1", [{ op: "update", nodeId: "two", set: { size: { w: 280 } } }]), view.result.current.editing.accept("s1")]);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(api.agent.accept).not.toHaveBeenCalled();
    await act(async () => {
      release();
      expect(await both).toEqual([true, true]);
    });
    expect(api.agent.accept).toHaveBeenCalledWith({ projectPath: PATH, id: "s1" });
    expect(sizeOf("one")).toEqual({ w: 350, h: 200 });
    expect(sizeOf("two")).toEqual({ w: 280, h: 200 });
    expect(agentStates).toHaveLength(1);
  });

  it("hands on the agent state even when the saved project is older than the one on screen", async () => {
    const agentStates: unknown[] = [];
    const { api, view, sizeOf } = setup({ onAgentState: (state) => agentStates.push(state) });
    api.seedAgent({ suggestions: [suggestionOn("s1", 350, "two")] });
    await act(async () => {
      await view.result.current.editing.send("b1", widthOf(310));
    });
    const real = api.agent.accept.getMockImplementation()!;
    api.agent.accept.mockImplementationOnce(async (input) => {
      const answer = await real(input);
      return { ...answer, result: { ...answer.result, seq: 0 } }; // as if it was saved before the edit above
    });
    await act(async () => {
      expect(await view.result.current.editing.accept("s1")).toBe(true);
    });
    expect(sizeOf("one")).toEqual({ w: 310, h: 200 }); // the older project was not drawn
    expect(agentStates).toHaveLength(1);
  });

  it("shows why a refused accept failed, tells the caller to look again, and resolves false", async () => {
    const refusedCalls: number[] = [];
    const { api, view } = setup({ onAgentRefused: () => refusedCalls.push(1) });
    api.agent.accept.mockRejectedValueOnce(ipcError("agent:accept", "UserFacingError", "That suggestion was already accepted."));
    let ok = true;
    await act(async () => {
      ok = await view.result.current.editing.accept("s1");
    });
    expect(ok).toBe(false);
    expect(view.result.current.editing.error).toBe("That suggestion was already accepted.");
    expect(refusedCalls).toHaveLength(1);
  });

  it("says so when the notes file could not be written after a good save", async () => {
    const { api, view } = setup();
    api.seedAgent({ suggestions: [suggestionOn("s1", 350)] });
    const real = api.agent.accept.getMockImplementation()!;
    api.agent.accept.mockImplementationOnce(async (input) => {
      const answer = await real(input);
      return { ...answer, result: { ...answer.result, warnings: [{ nodeId: "", message: "The notes file could not be updated." }, { nodeId: "", message: "Another note." }] } };
    });
    await act(async () => {
      await view.result.current.editing.accept("s1");
    });
    expect(view.result.current.editing.error).toBe("The notes file could not be updated. (and 1 more notes)");
  });

  it("reverts an agent's edit through the same path", async () => {
    const { api, view, sizeOf } = setup();
    api.seedAgent({ suggestions: [suggestionOn("s1", 350)] });
    await act(async () => {
      await view.result.current.editing.accept("s1");
    });
    expect(sizeOf("one")).toEqual({ w: 350, h: 200 });
    const line = (await api.agent.state(PATH)) as { status: "ok"; activity: { id: string }[] };
    await act(async () => {
      expect(await view.result.current.editing.revert(line.activity[0]!.id)).toBe(true);
    });
    expect(api.agent.revert).toHaveBeenCalledTimes(1);
    expect(sizeOf("one")).toEqual({ w: 300, h: 200 });
  });

  it("refuses with a plain message when the agent calls are not there", async () => {
    const { view } = setup();
    Reflect.deleteProperty(window, "atelier");
    let ok = true;
    await act(async () => {
      ok = await view.result.current.editing.accept("s1");
    });
    expect(ok).toBe(false);
    expect(view.result.current.editing.error).toBe("Asking an agent isn't available right now.");
  });
});

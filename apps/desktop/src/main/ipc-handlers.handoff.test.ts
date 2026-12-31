import { describe, expect, it, vi } from "vitest";
import { CHANNELS } from "../shared/channels.ts";
import { registerHandlers, type HandlerDeps, type IpcEventLike } from "./ipc-handlers.ts";
import type { HandoffService } from "./handoff-service.ts";

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

const UUID = "3f1c2b5e-0000-4000-8000-000000000001";

function setup(withService = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain = { handle: (channel: string, l: Listener) => void handlers.set(channel, l) };
  const state = { trusted: true };
  const sender = { send: vi.fn(), isDestroyed: () => false, mainFrame: {} } as IpcEventLike["sender"];
  const event: IpcEventLike = { sender, senderFrame: null };
  const service = {
    agents: vi.fn(async () => []),
    pickCodeFolder: vi.fn(async () => null),
    make: vi.fn(async () => ({ packageId: UUID }) as never),
    launch: vi.fn(async () => ({ state: "opened" as const, message: "Opened in Claude Code" })),
    openFolder: vi.fn(async () => undefined),
  } satisfies HandoffService;
  const deps = {
    userDataDir: "/ud",
    isTrustedSender: vi.fn(() => state.trusted),
    openProject: vi.fn(async () => ({ project: {} as never, path: "/real/a" })),
    ...(withService ? { handoff: service } : {}),
  } as unknown as HandlerDeps;
  registerHandlers(ipcMain, deps);
  const call = (channel: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(channel)!(event, ...args));
  return { call, service, state, sender, handlers };
}

const make = { projectPath: "/real/a", rowKeys: ["0:0:a"], task: "Build it" };

describe("handoff handlers", () => {
  it("refuse an untrusted sender before reading any input", async () => {
    const t = setup();
    t.state.trusted = false;
    for (const [channel, arg] of [[CHANNELS.handoffAgents], [CHANNELS.handoffPickCodeFolder], [CHANNELS.handoffMake, make], [CHANNELS.handoffLaunch, { packageId: UUID, agent: "claude", folderId: UUID }], [CHANNELS.handoffOpenFolder, { packageId: UUID }]] as const) {
      await expect(t.call(channel, ...(arg === undefined ? [] : [arg]))).rejects.toThrow("Untrusted IPC sender");
    }
    expect(t.service.make).not.toHaveBeenCalled();
    expect(t.service.pickCodeFolder).not.toHaveBeenCalled();
  });

  it("make works only for a project open in that window, and passes the window and the parsed input", async () => {
    const t = setup();
    await expect(t.call(CHANNELS.handoffMake, make)).rejects.toThrow("isn't open in this window");
    await t.call(CHANNELS.projectsOpen, "/real/a");
    await t.call(CHANNELS.handoffMake, make);
    expect(t.service.make).toHaveBeenCalledWith(t.sender, make);
  });

  it("parse their input: unknown fields, wrong types, too many screens, a path for a folder id, an agent that isn't on the list", async () => {
    const t = setup();
    await t.call(CHANNELS.projectsOpen, "/real/a");
    for (const bad of [{ ...make, extra: 1 }, { ...make, rowKeys: [] }, { ...make, rowKeys: Array.from({ length: 501 }, (_, i) => `k${i}`) }, { ...make, rowKeys: [3] }, { ...make, task: 5 }, "nope", null]) {
      await expect(t.call(CHANNELS.handoffMake, bad)).rejects.toThrow();
    }
    for (const bad of [
      { packageId: UUID, agent: "claude", folderId: "C:\\Windows" },
      { packageId: UUID, agent: "claude --dangerously-skip-permissions", folderId: UUID },
      { packageId: "C:\\x", agent: "codex", folderId: UUID },
      { packageId: UUID, agent: "codex", folderId: UUID, path: "C:\\x" },
    ]) {
      await expect(t.call(CHANNELS.handoffLaunch, bad)).rejects.toThrow();
    }
    await expect(t.call(CHANNELS.handoffOpenFolder, { packageId: UUID, folder: "C:\\x" })).rejects.toThrow();
    await expect(t.call(CHANNELS.handoffAgents, "extra")).rejects.toThrow();
    expect(t.service.make).not.toHaveBeenCalled();
    expect(t.service.launch).not.toHaveBeenCalled();
    expect(t.service.openFolder).not.toHaveBeenCalled();
  });

  it("pass a valid launch and open request to the service with the window", async () => {
    const t = setup();
    await t.call(CHANNELS.handoffLaunch, { packageId: UUID, agent: "codex", folderId: UUID });
    expect(t.service.launch).toHaveBeenCalledWith(t.sender, { packageId: UUID, agent: "codex", folderId: UUID });
    await t.call(CHANNELS.handoffOpenFolder, { packageId: UUID });
    expect(t.service.openFolder).toHaveBeenCalledWith(t.sender, { packageId: UUID });
  });

  it("say so in plain words when the build has no handoff service", async () => {
    const t = setup(false);
    await expect(t.call(CHANNELS.handoffAgents)).rejects.toThrow("isn't available");
  });
});

describe("the drawing channels", () => {
  it("are not registered here and not in the list the app's page may invoke: only the drawer answers them, with its own check", async () => {
    const { INVOKE_CHANNELS } = await import("../shared/channels.ts");
    expect(INVOKE_CHANNELS).not.toContain(CHANNELS.handoffDrawJob);
    expect(INVOKE_CHANNELS).not.toContain(CHANNELS.handoffDrawDone);
    const t = setup();
    expect(t.handlers.has(CHANNELS.handoffDrawJob)).toBe(false);
    expect(t.handlers.has(CHANNELS.handoffDrawDone)).toBe(false);
  });
});

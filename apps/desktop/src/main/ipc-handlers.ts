import { z } from "zod";
import type { Project } from "@atelier/schema";
import { assertSafeAbsolutePath, canonicalPath, pathKey } from "@atelier/project-store";
import {
  agentAskInputSchema,
  agentIdInputSchema,
  agentRunInputSchema,
  agentSelectionInputSchema,
  agentStateInputSchema,
  artifactsAddInputSchema,
  artifactsListInputSchema,
  artifactsRemoveInputSchema,
  CHANNELS,
  createProjectInputSchema,
  noInputSchema,
  openExternalInputSchema,
  openProjectInputSchema,
  projectsEditInputSchema,
  projectsSaveBrainInputSchema,
  type AuthStatus,
  signInInputSchema,
  signUpInputSchema,
  type AccountStatus,
  type AgentState,
  type ApiHealth,
  type ArtifactsList,
  type CreateProjectInput,
  type EditHistory,
  type EditResult,
  type LinkedArtifact,
  type OpenedProject,
  type ProjectChange,
  type RecentProject,
} from "../shared/ipc.ts";
import { handoffLaunchInputSchema, handoffMakeInputSchema, handoffOpenInputSchema } from "../shared/handoff-ipc.ts";
import type { HandoffService } from "./handoff-service.ts";
import type { AgentService } from "./agent-service.ts";
import { guardEditInput } from "./edit-input.ts";
import { BOARD_NAME_SENTENCE } from "./edit-messages.ts";
import { LOCAL_ARTIFACT_MESSAGES } from "./local-artifacts.ts";
import type { ProjectSessions } from "./project-session.ts";
import type { ProjectWatcher } from "./project-watcher.ts";
import { UserFacingError } from "./projects.ts";

/** A plain message for bad sign-up/sign-in input. Never echoes the input (it may contain a password). */
function inputMessage(error: z.ZodError): string {
  const field = error.issues[0]?.path.at(-1);
  if (field === "email") return "Enter a valid email address";
  if (field === "name") return "Enter a name (1 to 80 characters)";
  if (field === "password") return "Password must be 8 to 128 characters";
  return "Check the details and try again";
}

/** Minimal slice of Electron's IpcMain, so handlers can be tested with a fake. */
export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => unknown): void;
}

/** The part of a navigation event the project watcher needs. */
export interface NavigationDetailsLike {
  isMainFrame: boolean;
  isSameDocument: boolean;
}

export interface IpcEventLike {
  sender: {
    send(channel: string, ...args: unknown[]): void;
    isDestroyed(): boolean;
    mainFrame: unknown;
    /** Lifecycle hooks (a real WebContents has them). Without them a watch ends only on unwatch or a new watch. */
    once?(event: "destroyed", listener: () => void): unknown;
    on?(event: "did-start-navigation", listener: (details: NavigationDetailsLike) => void): unknown;
    removeListener?(event: "destroyed", listener: () => void): unknown;
    removeListener?(event: "did-start-navigation", listener: (details: NavigationDetailsLike) => void): unknown;
  };
  senderFrame: { url: string } | null;
}

export interface HandlerDeps {
  userDataDir: string;
  /** Called first by every handler; untrusted senders are rejected before any input is read. */
  isTrustedSender(event: IpcEventLike): boolean;
  getAuthStatus(): Promise<AuthStatus>;
  login(onUrl: (url: string) => void): Promise<AuthStatus>;
  cancelLogin(): void | Promise<void>;
  listRecent(userDataDir: string): Promise<RecentProject[]>;
  createProject(input: CreateProjectInput, userDataDir: string): Promise<OpenedProject>;
  openProject(path: string, userDataDir: string): Promise<OpenedProject>;
  pickFolder(): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  account: {
    status(): Promise<AccountStatus>;
    signUp(input: { name: string; email: string; password: string }): Promise<AccountStatus>;
    signIn(input: { email: string; password: string }): Promise<AccountStatus>;
    signOut(): Promise<AccountStatus>;
  };
  apiHealth(): Promise<ApiHealth>;
  /** Starts watching a project folder's atelier.json. `onChange` is only called until the returned watcher is closed. */
  watchProject(path: string, onChange: (change: ProjectChange) => void, onAgentChange?: () => void): ProjectWatcher;
  /** Saves the person-edited part of the brain into the project's atelier.json and returns the saved project. */
  saveBrain(path: string, brain: z.output<typeof projectsSaveBrainInputSchema>["brain"]): Promise<Project>;
  /** Edits, undo and redo of a project's boards, with the undo stacks kept in main. */
  editing: ProjectSessions;
  /** Requests, suggestions, recent edits and the current selection. */
  agent: AgentService;
  /** What runs requests with Claude. Left out, nothing is run and nothing needs stopping. */
  runner?: {
    subscribe(cb: (folder: string) => void): () => void;
    stopProject(folder: string, reason: string): Promise<void>;
    stopAll(reason: string): Promise<void>;
  };
  /** Handoff of screens to another agent. Left out, the handoff calls say it isn't available. */
  handoff?: HandoffService;
  /** Claude artifact links, stored in the project's own atelier.json (no account, no network). */
  artifacts: {
    list(path: string): Promise<ArtifactsList>;
    add(path: string, input: { url: string; title?: string | undefined }): Promise<LinkedArtifact>;
    remove(path: string, artifactId: string): Promise<void>;
  };
}

/** One project watch per window. `stop` is safe to call more than once. */
interface ActiveWatch {
  active: boolean;
  stop(): void;
}

/** Register every IPC handler. Each one parses its input with a Zod schema before touching a module. */
export function registerHandlers(ipcMain: IpcMainLike, deps: HandlerDeps): void {
  // Keyed by the window's webContents, so one window can never end or read another window's watch.
  const watches = new WeakMap<object, ActiveWatch>();

  const stopWatching = (sender: object): void => {
    watches.get(sender)?.stop();
  };

  // The project each window has open (the folder main handed back from open or create). The agent calls only work
  // on that one, and when a window moves to another project or closes, what it had selected is cleared.
  const openProjects = new WeakMap<object, string>();
  const closeHooked = new WeakSet<object>();

  const quietly = (job: Promise<unknown>): void => {
    job.catch(() => undefined);
  };
  /** A project that is no longer open must not keep spending the person's Claude limit. */
  const stopRuns = async (folder: string): Promise<void> => deps.runner?.stopProject(folder, "Stopped because the project was closed. Press Run to try again.");

  async function markOpen(event: IpcEventLike, path: string): Promise<void> {
    let folder: string;
    try {
      folder = await canonicalPath(assertSafeAbsolutePath(path, "The project folder"));
    } catch {
      return; // opening already worked; this only gates the agent calls
    }
    const sender = event.sender;
    const previous = openProjects.get(sender);
    openProjects.set(sender, folder);
    if (previous !== undefined && pathKey(previous) !== pathKey(folder)) {
      quietly(deps.agent.clearSelection(previous));
      quietly(stopRuns(previous));
    }
    if (!closeHooked.has(sender)) {
      closeHooked.add(sender);
      sender.once?.("destroyed", () => {
        const open = openProjects.get(sender);
        openProjects.delete(sender);
        if (open !== undefined) {
          quietly(deps.agent.clearSelection(open));
          quietly(stopRuns(open));
        }
      });
    }
  }

  async function requireOpen(event: IpcEventLike, projectPath: string): Promise<void> {
    const open = openProjects.get(event.sender);
    if (open === undefined || pathKey(open) !== pathKey(await canonicalPath(projectPath))) {
      throw new UserFacingError("That project isn't open in this window");
    }
  }

  /** Parses one argument with a schema, and says something plain (never the raw input) when it is wrong. */
  function parseOne<T>(schema: z.ZodType<T>, args: unknown[], message = "Check the details and try again"): T {
    const parsed = z.tuple([schema]).safeParse(args);
    if (!parsed.success) throw new UserFacingError(message);
    return parsed.data[0];
  }

  const handle = (channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!deps.isTrustedSender(event)) throw new Error("Untrusted IPC sender");
      return listener(event, ...args);
    });
  };

  handle(CHANNELS.authStatus, async (_e, ...args) => {
    noInputSchema.parse(args);
    return deps.getAuthStatus();
  });

  handle(CHANNELS.authLogin, async (event, ...args) => {
    noInputSchema.parse(args);
    return deps.login((url) => {
      if (!event.sender.isDestroyed()) event.sender.send(CHANNELS.authLoginUrl, url);
    });
  });

  handle(CHANNELS.authCancelLogin, async (_e, ...args) => {
    noInputSchema.parse(args);
    await deps.cancelLogin();
  });

  handle(CHANNELS.projectsListRecent, async (_e, ...args) => {
    noInputSchema.parse(args);
    return deps.listRecent(deps.userDataDir);
  });

  handle(CHANNELS.projectsPickFolder, async (_e, ...args) => {
    noInputSchema.parse(args);
    return deps.pickFolder();
  });

  handle(CHANNELS.projectsCreate, async (event, ...args) => {
    const [input] = z.tuple([createProjectInputSchema]).parse(args);
    const created = await deps.createProject(input, deps.userDataDir);
    await markOpen(event, created.path);
    return created;
  });

  handle(CHANNELS.projectsOpen, async (event, ...args) => {
    const [path] = z.tuple([openProjectInputSchema]).parse(args);
    const opened = await deps.openProject(path, deps.userDataDir);
    await markOpen(event, opened.path);
    return opened;
  });

  handle(CHANNELS.projectsSaveBrain, async (_e, ...args) => {
    const parsed = z.tuple([projectsSaveBrainInputSchema]).safeParse(args);
    if (!parsed.success) throw new UserFacingError("Check the brain details and try again");
    const { projectPath, brain } = parsed.data[0];
    return deps.saveBrain(projectPath, brain);
  });

  handle(CHANNELS.projectsEdit, async (_e, ...args): Promise<EditResult> => {
    // Size, depth and shape first (iteratively), so nothing below ever recurses into something hostile.
    const [message, ...rest] = args;
    if (rest.length > 0) throw new UserFacingError("That edit isn't valid");
    const parsed = projectsEditInputSchema.safeParse(guardEditInput(message));
    if (!parsed.success) {
      // The one thing a person types into an edit is a new board's name.
      const badName = parsed.error.issues.some((i) => i.path.join(".") === "edit.name");
      throw new UserFacingError(badName ? BOARD_NAME_SENTENCE : "That edit isn't valid");
    }
    return deps.editing.edit(parsed.data.projectPath, parsed.data.edit);
  });

  handle(CHANNELS.projectsUndo, async (_e, ...args): Promise<EditResult> => {
    const [path] = z.tuple([openProjectInputSchema]).parse(args);
    return deps.editing.undo(path);
  });

  handle(CHANNELS.projectsRedo, async (_e, ...args): Promise<EditResult> => {
    const [path] = z.tuple([openProjectInputSchema]).parse(args);
    return deps.editing.redo(path);
  });

  handle(CHANNELS.projectsHistory, async (_e, ...args): Promise<EditHistory> => {
    const [path] = z.tuple([openProjectInputSchema]).parse(args);
    return deps.editing.history(path);
  });

  handle(CHANNELS.projectsWatch, async (event, ...args) => {
    const [path] = z.tuple([openProjectInputSchema]).parse(args);
    const sender = event.sender;
    stopWatching(sender); // a second watch replaces the first, which must not send again

    const entry: ActiveWatch = { active: true, stop: () => undefined };
    const onGone = (): void => entry.stop();
    const onNavigate = (details: NavigationDetailsLike): void => {
      if (details.isMainFrame && !details.isSameDocument) entry.stop(); // reload or navigation: the page that asked is gone
    };
    // The agent file changed on disk: tell the window what it says now. The state is read in the project's own queue,
    // so it is never older than an agent call that finished before it.
    const onAgentChange = (): void => {
      void deps.agent.state(path).then(
        (state: AgentState) => {
          if (entry.active && !sender.isDestroyed()) sender.send(CHANNELS.agentChanged, { projectPath: path, state });
        },
        () => undefined,
      );
    };
    // Atelier starting or finishing a run changes what the window should show, with no change to the file itself.
    const unsubscribeRunner = deps.runner?.subscribe((folder) => {
      if (pathKey(folder) === pathKey(path)) onAgentChange();
    });
    let watcher: ProjectWatcher;
    try {
      watcher = deps.watchProject(
        path,
        (change) => {
          if (entry.active && !sender.isDestroyed()) sender.send(CHANNELS.projectsChanged, change);
        },
        onAgentChange,
      );
    } catch {
      unsubscribeRunner?.();
      throw new UserFacingError("Couldn't watch this project for changes");
    }
    entry.stop = () => {
      if (!entry.active) return;
      entry.active = false;
      unsubscribeRunner?.();
      if (watches.get(sender) === entry) watches.delete(sender);
      watcher.close();
      if (!sender.isDestroyed()) {
        sender.removeListener?.("destroyed", onGone);
        sender.removeListener?.("did-start-navigation", onNavigate);
      }
    };
    watches.set(sender, entry);
    sender.once?.("destroyed", onGone);
    sender.on?.("did-start-navigation", onNavigate);

    return watcher.current();
  });

  handle(CHANNELS.projectsUnwatch, async (event, ...args) => {
    noInputSchema.parse(args);
    stopWatching(event.sender);
  });

  // ---- the agent loop ----

  handle(CHANNELS.agentState, async (event, ...args) => {
    const path = parseOne(agentStateInputSchema, args);
    await requireOpen(event, path);
    return deps.agent.state(path);
  });

  handle(CHANNELS.agentAsk, async (event, ...args) => {
    const input = parseOne(agentAskInputSchema, args, "Write what you'd like changed first");
    await requireOpen(event, input.projectPath);
    return deps.agent.ask(input);
  });

  handle(CHANNELS.agentCancelRequest, async (event, ...args) => {
    const input = parseOne(agentIdInputSchema, args);
    await requireOpen(event, input.projectPath);
    return deps.agent.cancelRequest(input);
  });

  handle(CHANNELS.agentRun, async (event, ...args) => {
    const input = parseOne(agentRunInputSchema, args);
    await requireOpen(event, input.projectPath);
    return deps.agent.run(input);
  });

  handle(CHANNELS.agentPreview, async (event, ...args) => {
    const input = parseOne(agentIdInputSchema, args);
    await requireOpen(event, input.projectPath);
    return deps.agent.preview(input);
  });

  handle(CHANNELS.agentAccept, async (event, ...args) => {
    const input = parseOne(agentIdInputSchema, args);
    await requireOpen(event, input.projectPath);
    return deps.agent.accept(input);
  });

  handle(CHANNELS.agentDismiss, async (event, ...args) => {
    const input = parseOne(agentIdInputSchema, args);
    await requireOpen(event, input.projectPath);
    return deps.agent.dismiss(input);
  });

  handle(CHANNELS.agentRevert, async (event, ...args) => {
    const input = parseOne(agentIdInputSchema, args);
    await requireOpen(event, input.projectPath);
    return deps.agent.revert(input);
  });

  handle(CHANNELS.agentSetSelection, async (event, ...args) => {
    const input = parseOne(agentSelectionInputSchema, args);
    await requireOpen(event, input.projectPath);
    await deps.agent.setSelection(input);
  });

  handle(CHANNELS.agentReset, async (event, ...args) => {
    const path = parseOne(agentStateInputSchema, args);
    await requireOpen(event, path);
    return deps.agent.reset(path);
  });

  // ---- handoff to another agent ----
  // The window names a project (which must be open in it), screens by key and its own choices. Everything that touches the
  // disk or starts a program is decided in main from what main handed out before.

  const handoff = (): HandoffService => {
    if (deps.handoff === undefined) throw new UserFacingError("Handoff isn't available in this version.");
    return deps.handoff;
  };

  handle(CHANNELS.handoffAgents, async (_e, ...args) => {
    noInputSchema.parse(args);
    return handoff().agents();
  });

  handle(CHANNELS.handoffPickCodeFolder, async (event, ...args) => {
    noInputSchema.parse(args);
    return handoff().pickCodeFolder(event.sender);
  });

  handle(CHANNELS.handoffMake, async (event, ...args) => {
    const input = parseOne(handoffMakeInputSchema, args, "Choose at least one screen first");
    await requireOpen(event, input.projectPath);
    return handoff().make(event.sender, input);
  });

  handle(CHANNELS.handoffLaunch, async (event, ...args) => {
    const input = parseOne(handoffLaunchInputSchema, args);
    return handoff().launch(event.sender, input);
  });

  handle(CHANNELS.handoffOpenFolder, async (event, ...args) => {
    const input = parseOne(handoffOpenInputSchema, args);
    return handoff().openFolder(event.sender, input);
  });

  handle(CHANNELS.openExternal, async (_e, ...args) => {
    const [url] = z.tuple([openExternalInputSchema]).parse(args);
    await deps.openExternal(url);
  });

  handle(CHANNELS.accountStatus, async (_e, ...args) => {
    noInputSchema.parse(args);
    return deps.account.status();
  });

  handle(CHANNELS.accountSignUp, async (_e, ...args) => {
    const parsed = z.tuple([signUpInputSchema]).safeParse(args);
    if (!parsed.success) throw new UserFacingError(inputMessage(parsed.error));
    return deps.account.signUp(parsed.data[0]);
  });

  handle(CHANNELS.accountSignIn, async (_e, ...args) => {
    const parsed = z.tuple([signInInputSchema]).safeParse(args);
    if (!parsed.success) throw new UserFacingError(inputMessage(parsed.error));
    return deps.account.signIn(parsed.data[0]);
  });

  handle(CHANNELS.accountSignOut, async (_e, ...args) => {
    noInputSchema.parse(args);
    await deps.runner?.stopAll("Stopped because you signed out. Press Run to try again.").catch(() => undefined);
    return deps.account.signOut();
  });

  handle(CHANNELS.apiHealth, async (_e, ...args) => {
    noInputSchema.parse(args);
    return deps.apiHealth();
  });

  handle(CHANNELS.artifactsList, async (_e, ...args) => {
    const [path] = z.tuple([artifactsListInputSchema]).parse(args);
    return deps.artifacts.list(path);
  });

  handle(CHANNELS.artifactsAdd, async (_e, ...args) => {
    const parsed = z.tuple([artifactsAddInputSchema]).safeParse(args);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.at(-1);
      throw new UserFacingError(field === "url" ? LOCAL_ARTIFACT_MESSAGES.invalidLink : "Check the details and try again");
    }
    const { projectPath, url, title } = parsed.data[0];
    return deps.artifacts.add(projectPath, { url, title });
  });

  handle(CHANNELS.artifactsRemove, async (_e, ...args) => {
    const parsed = z.tuple([artifactsRemoveInputSchema]).safeParse(args);
    if (!parsed.success) throw new UserFacingError("Check the details and try again");
    const { projectPath, artifactId } = parsed.data[0];
    await deps.artifacts.remove(projectPath, artifactId);
  });
}

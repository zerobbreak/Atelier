import { z } from "zod";
import type { Project } from "@atelier/schema";
import {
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
  watchProject(path: string, onChange: (change: ProjectChange) => void): ProjectWatcher;
  /** Saves the person-edited part of the brain into the project's atelier.json and returns the saved project. */
  saveBrain(path: string, brain: z.output<typeof projectsSaveBrainInputSchema>["brain"]): Promise<Project>;
  /** Edits, undo and redo of a project's boards, with the undo stacks kept in main. */
  editing: ProjectSessions;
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

  handle(CHANNELS.projectsCreate, async (_e, ...args) => {
    const [input] = z.tuple([createProjectInputSchema]).parse(args);
    return deps.createProject(input, deps.userDataDir);
  });

  handle(CHANNELS.projectsOpen, async (_e, ...args) => {
    const [path] = z.tuple([openProjectInputSchema]).parse(args);
    return deps.openProject(path, deps.userDataDir);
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
    let watcher: ProjectWatcher;
    try {
      watcher = deps.watchProject(path, (change) => {
        if (entry.active && !sender.isDestroyed()) sender.send(CHANNELS.projectsChanged, change);
      });
    } catch {
      throw new UserFacingError("Couldn't watch this project for changes");
    }
    entry.stop = () => {
      if (!entry.active) return;
      entry.active = false;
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

// Zod-free so the sandboxed preload bundle stays small.
export const CHANNELS = {
  authStatus: "auth:status",
  authLogin: "auth:login",
  authCancelLogin: "auth:cancel-login",
  authLoginUrl: "auth:login-url", // main to renderer event
  projectsListRecent: "projects:list-recent",
  projectsPickFolder: "projects:pick-folder",
  projectsCreate: "projects:create",
  projectsOpen: "projects:open",
  projectsSaveBrain: "projects:save-brain",
  projectsWatch: "projects:watch",
  projectsUnwatch: "projects:unwatch",
  projectsChanged: "projects:changed", // main to renderer event
  projectsEdit: "projects:edit",
  projectsUndo: "projects:undo",
  projectsRedo: "projects:redo",
  projectsHistory: "projects:history",
  openExternal: "app:open-external",
  accountStatus: "account:status",
  accountSignUp: "account:sign-up",
  accountSignIn: "account:sign-in",
  accountSignOut: "account:sign-out",
  apiHealth: "api:health",
  artifactsList: "artifacts:list",
  artifactsAdd: "artifacts:add",
  artifactsRemove: "artifacts:remove",
} as const;

export type Channel = (typeof CHANNELS)[keyof typeof CHANNELS];

/** Channels the renderer invokes (everything except the main-to-renderer event). */
export const INVOKE_CHANNELS: readonly Channel[] = [
  CHANNELS.authStatus,
  CHANNELS.authLogin,
  CHANNELS.authCancelLogin,
  CHANNELS.projectsListRecent,
  CHANNELS.projectsPickFolder,
  CHANNELS.projectsCreate,
  CHANNELS.projectsOpen,
  CHANNELS.projectsSaveBrain,
  CHANNELS.projectsWatch,
  CHANNELS.projectsUnwatch,
  CHANNELS.projectsEdit,
  CHANNELS.projectsUndo,
  CHANNELS.projectsRedo,
  CHANNELS.projectsHistory,
  CHANNELS.openExternal,
  CHANNELS.accountStatus,
  CHANNELS.accountSignUp,
  CHANNELS.accountSignIn,
  CHANNELS.accountSignOut,
  CHANNELS.apiHealth,
  CHANNELS.artifactsList,
  CHANNELS.artifactsAdd,
  CHANNELS.artifactsRemove,
];

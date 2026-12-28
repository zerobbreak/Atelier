import { randomUUID } from "node:crypto";
import { MAX_PROJECT_ARTIFACTS, type Project } from "@atelier/schema";
import { parseClaudeArtifactUrl, type ArtifactsList, type LinkedArtifact } from "../shared/ipc.ts";
import { UserFacingError } from "./projects.ts";

/** The only error text these functions send to the renderer. */
export const LOCAL_ARTIFACT_MESSAGES = {
  invalidLink: "Paste a claude.ai artifact link, like https://claude.ai/artifact/…",
  alreadyLinked: "That artifact is already linked to this project",
  alreadyRemoved: "That artifact was already removed",
  tooMany: `A project can link up to ${MAX_PROJECT_ARTIFACTS} artifacts`,
} as const;

export interface LocalArtifactDeps {
  readProject(folderPath: string): Promise<Project>;
  updateProject(folderPath: string, change: (project: Project) => Project): Promise<Project>;
  now?: () => Date;
  newId?: () => string;
}

/** Newest first, the order the card shows them in. */
const sorted = (items: readonly LinkedArtifact[]): LinkedArtifact[] =>
  [...items].sort((a, b) => b.addedAt.localeCompare(a.addedAt));

/**
 * Claude artifact links stored in the project's own atelier.json. No account, no network.
 * Every write goes through `updateProject`, which serialises saves per folder and validates the file.
 */
export function createLocalArtifacts(deps: LocalArtifactDeps) {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;

  return {
    async list(folderPath: string): Promise<ArtifactsList> {
      try {
        const project = await deps.readProject(folderPath);
        return { state: "ok", items: sorted(project.artifacts ?? []) };
      } catch (e) {
        if (e instanceof UserFacingError) return { state: "error", message: e.message };
        throw e;
      }
    },

    async add(folderPath: string, input: { url: string; title?: string | undefined }): Promise<LinkedArtifact> {
      const link = parseClaudeArtifactUrl(input.url);
      if (link === null) throw new UserFacingError(LOCAL_ARTIFACT_MESSAGES.invalidLink);
      const added: LinkedArtifact = {
        id: newId(),
        claudeId: link.claudeId,
        url: link.url,
        title: input.title?.trim() ? input.title.trim() : null,
        addedAt: now().toISOString(),
      };
      await deps.updateProject(folderPath, (project) => {
        const items = project.artifacts ?? [];
        if (items.some((a) => a.claudeId === added.claudeId)) {
          throw new UserFacingError(LOCAL_ARTIFACT_MESSAGES.alreadyLinked);
        }
        if (items.length >= MAX_PROJECT_ARTIFACTS) throw new UserFacingError(LOCAL_ARTIFACT_MESSAGES.tooMany);
        return { ...project, artifacts: [...items, added] };
      });
      return added;
    },

    async remove(folderPath: string, artifactId: string): Promise<void> {
      await deps.updateProject(folderPath, (project) => {
        const items = project.artifacts ?? [];
        if (!items.some((a) => a.id === artifactId)) {
          throw new UserFacingError(LOCAL_ARTIFACT_MESSAGES.alreadyRemoved);
        }
        return { ...project, artifacts: items.filter((a) => a.id !== artifactId) };
      });
    },
  };
}

export type LocalArtifacts = ReturnType<typeof createLocalArtifacts>;

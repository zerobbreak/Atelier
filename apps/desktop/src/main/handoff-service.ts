import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import {
  FILE_PROMPT_LIMIT,
  artboardOfRow,
  buildComponentIndex,
  buildHandoff,
  handoffDesign,
  handoffImages,
  handoffRows,
  handoffSlug,
  type HandoffImageRef,
  type HandoffImageSpec,
  type Project,
} from "@atelier/schema";
import { UserFacingError, assertSafeAbsolutePath, canonicalPath, pathKey } from "@atelier/project-store";
import type { HandoffAgentId, HandoffAgentInfo, HandoffLaunchResult, HandoffMakeResult, PickedCodeFolder } from "../shared/handoff-ipc.ts";
import { DrawError, type Drawer, type DrawnPicture } from "./handoff-draw.ts";
import { isRealFolder, writePackage, type PackageFile } from "./handoff-files.ts";

// Makes a handoff package and keeps what the window may point at later. The window sends only which screens, the task
// and its choices: the project is read from disk here, and what the window gets back (a package id, a folder id) are
// names main made this session. Nothing the window sends is ever used as a path.

export interface Launcher {
  agents(): Promise<HandoffAgentInfo[]>;
  /** Opens the agent in a terminal in `codeFolder`, pointing at the package. */
  launch(agent: HandoffAgentId, input: { codeFolder: string; packageFolder: string; promptFile: string; images: string[] }): Promise<HandoffLaunchResult>;
}

export interface HandoffServiceDeps {
  drawer: Drawer;
  readProject(folder: string): Promise<{ project: Project }>;
  launcher: Launcher;
  /** The system folder dialog. */
  pickFolder(): Promise<string | null>;
  /** Shows a folder in the file manager. Resolves to an error text, or "" when it worked (Electron's shell.openPath). */
  openPath(path: string): Promise<string>;
}

type Owned = {
  packages: Map<string, { folder: string; promptFile: string; images: string[] }>;
  folders: Map<string, string>;
};

export interface HandoffService {
  agents(): Promise<HandoffAgentInfo[]>;
  pickCodeFolder(owner: object): Promise<PickedCodeFolder | null>;
  make(owner: object, input: { projectPath: string; rowKeys: string[]; task: string }): Promise<HandoffMakeResult>;
  launch(owner: object, input: { packageId: string; agent: HandoffAgentId; folderId: string }): Promise<HandoffLaunchResult>;
  openFolder(owner: object, input: { packageId: string }): Promise<void>;
}

const MAX_REMEMBERED = 50;
const TOO_MANY = "That is more than Atelier can hand off at once. Choose fewer screens.";

function remember<K, V>(map: Map<K, V>, key: K, value: V): void {
  map.set(key, value);
  while (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value as K);
}

/** The reason a picture could not be made, in words that are safe to show. */
const reasonOf = (e: unknown): string => (e instanceof DrawError ? e.message : "The picture couldn't be drawn");

export function createHandoffService(deps: HandoffServiceDeps): HandoffService {
  const owned = new WeakMap<object, Owned>();
  const of = (owner: object): Owned => {
    let o = owned.get(owner);
    if (o === undefined) {
      o = { packages: new Map(), folders: new Map() };
      owned.set(owner, o);
    }
    return o;
  };

  return {
    agents: () => deps.launcher.agents(),

    async pickCodeFolder(owner) {
      const picked = await deps.pickFolder();
      if (picked === null) return null;
      let path: string;
      try {
        path = await canonicalPath(assertSafeAbsolutePath(picked, "The code folder"));
      } catch (e) {
        throw e instanceof UserFacingError ? e : new UserFacingError("Atelier can't use that folder.");
      }
      if (!(await isRealFolder(path))) throw new UserFacingError("Atelier can't use that folder. Pick a normal folder, not a link.");
      const id = randomUUID();
      remember(of(owner).folders, id, path);
      return { id, name: basename(path) || path, path };
    },

    async make(owner, input) {
      if (input.rowKeys.length > 500) throw new UserFacingError(TOO_MANY);
      const folder = await canonicalPath(assertSafeAbsolutePath(input.projectPath, "The project folder"));
      const { project } = await deps.readProject(folder);
      const wanted = new Set(input.rowKeys);
      const chosen = handoffRows(project).filter((r) => wanted.has(r.key));
      if (chosen.length === 0) throw new UserFacingError("Those screens aren't in the project any more. Choose them again.");
      const index = buildComponentIndex(project);
      const plan = handoffImages(project, chosen, index);
      if (plan.screens.length === 0) throw new UserFacingError("None of the chosen screens has anything on it yet, so there is nothing to hand off.");

      const tokens = project.brain.tokens;
      const componentBoards = project.boards.filter((b) => b.kind === "components");
      const pictures = new Map<string, DrawnPicture>();
      const notDrawn: { name: string; why: string }[] = [];
      const drawSpec = async (spec: HandoffImageSpec): Promise<void> => {
        const artboard = spec.row !== undefined ? artboardOfRow(project, spec.row) : (spec.component?.artboard ?? null);
        if (artboard === null) return void notDrawn.push({ name: spec.name, why: "It is not in the project any more" });
        try {
          pictures.set(`${spec.kind}:${spec.key}`, await deps.drawer.draw({ artboard, tokens, componentBoards }));
        } catch (e) {
          notDrawn.push({ name: spec.name, why: reasonOf(e) });
        }
      };
      for (const spec of plan.screens) await drawSpec(spec);
      // A screen that can't be drawn is left out of the package (and says so); a component's picture is only left out.
      const screenRows = plan.screens.filter((s) => pictures.has(`screen:${s.key}`)).map((s) => s.row!);
      if (screenRows.length === 0) {
        const why = notDrawn[0]?.why ?? "The picture couldn't be drawn";
        throw new UserFacingError(`None of the screens could be drawn. ${why}. Nothing was written.`);
      }
      const finalPlan = handoffImages(project, screenRows, index);
      for (const spec of finalPlan.components) await drawSpec(spec);

      const refs: HandoffImageRef[] = [];
      for (const spec of [...finalPlan.screens, ...finalPlan.components]) {
        const pic = pictures.get(`${spec.kind}:${spec.key}`);
        if (pic !== undefined) refs.push({ kind: spec.kind, key: spec.key, file: spec.file, width: pic.pixelWidth, height: pic.pixelHeight, scaled: pic.scaled });
      }
      const task = input.task;
      const file = buildHandoff(project, screenRows, { task, images: refs, limit: FILE_PROMPT_LIMIT });
      const copy = buildHandoff(project, screenRows, { task, images: refs });
      let designText: string;
      try {
        designText = JSON.stringify(handoffDesign(project, screenRows), null, 2) + "\n";
      } catch {
        throw new UserFacingError("The design is too large to write out as a file.");
      }

      const files: PackageFile[] = [
        { path: "PROMPT.md", data: file.text + "\n" },
        { path: "design.json", data: designText },
      ];
      for (const spec of [...finalPlan.screens, ...finalPlan.components]) {
        const pic = pictures.get(`${spec.kind}:${spec.key}`);
        if (pic !== undefined) files.push({ path: spec.file, data: pic.png });
      }
      const first = screenRows[0]!;
      const slug = handoffSlug(screenRows.length === 1 ? first.name : `screens ${screenRows.length} ${first.name}`);
      const written = await writePackage(folder, slug, files);

      const packageId = randomUUID();
      remember(of(owner).packages, packageId, {
        folder: written.folder,
        promptFile: "PROMPT.md",
        images: files.filter((f) => f.path.startsWith("images/") && !f.path.startsWith("images/components/")).map((f) => f.path),
      });
      return {
        packageId,
        folder: written.folder,
        screens: finalPlan.screens.filter((s) => pictures.has(`screen:${s.key}`)).length,
        components: finalPlan.components.filter((s) => pictures.has(`component:${s.key}`)).length,
        notDrawn,
        scaled: finalPlan.screens.filter((s) => pictures.get(`screen:${s.key}`)?.scaled === true).map((s) => s.name),
        skipped: plan.skipped.map((s) => s.row.name),
        cut: file.cut,
        promptText: copy.text,
        promptCut: copy.cut,
      };
    },

    async launch(owner, input) {
      const o = of(owner);
      const pack = o.packages.get(input.packageId);
      const code = o.folders.get(input.folderId);
      if (pack === undefined) return { state: "failed", message: "That package isn't known any more. Make it again." };
      if (code === undefined) return { state: "failed", message: "Choose the code folder again." };
      // The folder was real when it was picked; look again, because anything may have happened since.
      if (!(await isRealFolder(code)) || !(await isRealFolder(pack.folder))) return { state: "failed", message: "The code folder or the package folder isn't there any more." };
      if (pathKey(code) === pathKey(pack.folder)) return { state: "failed", message: "Choose your code folder, not the package folder." };
      return deps.launcher.launch(input.agent, { codeFolder: code, packageFolder: pack.folder, promptFile: pack.promptFile, images: pack.images });
    },

    async openFolder(owner, input) {
      const pack = of(owner).packages.get(input.packageId);
      if (pack === undefined) throw new UserFacingError("That package isn't known any more. Make it again.");
      // Only ever a folder: opening a file would run it.
      if (!(await isRealFolder(pack.folder))) throw new UserFacingError("The package folder isn't there any more.");
      const problem = await deps.openPath(pack.folder);
      if (problem !== "") throw new UserFacingError("Atelier couldn't open the folder.");
    },
  };
}

import { useRef, useState } from "react";
import type { ComponentProps } from "react";
import type { Project } from "@atelier/schema";
import type { EditResult } from "../../../shared/ipc.ts";
import { SeqGate } from "./ordering.ts";
import { Workspace } from "./Workspace.tsx";

// Test helper: the workspace needs an app around it that keeps the project and applies saved results, the way
// App does. This is that app in a few lines, with the same ordering rule. `onEdited` is told what was applied.

export type HarnessProps = Omit<ComponentProps<typeof Workspace>, "path" | "onEdited"> & {
  path?: string;
  onEdited?: (result: EditResult, applied: boolean) => void;
  /** Called with every project the harness holds, so a test can read the latest. */
  onProject?: (project: Project) => void;
};

export const HARNESS_PATH = "C:\\Atelier\\harness-project";

export function EditableWorkspace({ project: given, path = HARNESS_PATH, onEdited, onProject, ...rest }: HarnessProps) {
  const [project, setProject] = useState(given);
  const seen = useRef(given);
  if (seen.current !== given) {
    seen.current = given;
    setProject(given);
  }
  const gate = useRef<SeqGate | null>(null);
  if (gate.current === null) {
    gate.current = new SeqGate();
    gate.current.reset(path);
  }
  onProject?.(project);
  return (
    <Workspace
      {...rest}
      project={project}
      path={path}
      onEdited={(p, result) => {
        const applied = gate.current!.accept(p, result.seq);
        if (applied) setProject(result.project);
        onEdited?.(result, applied);
        return applied;
      }}
    />
  );
}

import { useMemo, useRef, useState } from "react";
import type { Project } from "@atelier/schema";
import type { OpenTarget } from "../app/reducer.ts";
import { SeqGate } from "../workspace/ordering.ts";
import { EditSession } from "../workspace/useEditing.ts";
import { BoardGraph } from "./BoardGraph.tsx";

// Test helper: the graph needs an app around it that holds the project and applies saved results, the way App does.

export const GRAPH_PATH = "C:\\Atelier\\graph-project";

export type GraphHarnessProps = {
  project: Project;
  path?: string;
  lastBoardId?: string | null;
  issue?: string | null;
  onHome?: () => void;
  onSwitch?: () => void;
  onOpenBoard?: (boardId: string, target?: OpenTarget) => void;
  /** Called with every project the harness holds. */
  onProject?: (project: Project) => void;
  /** A session made by the test (so it can outlive the screen). */
  session?: EditSession;
};

export function GraphHarness({ project: given, path = GRAPH_PATH, lastBoardId = null, issue = null, onHome, onSwitch, onOpenBoard, onProject, session: given2 }: GraphHarnessProps) {
  const [project, setProject] = useState(given);
  const gate = useRef<SeqGate | null>(null);
  if (gate.current === null) {
    gate.current = new SeqGate();
    gate.current.reset(path);
  }
  const session = useMemo(
    () =>
      given2 ??
      new EditSession(path, (p, result) => {
        const applied = gate.current!.accept(p, result.seq);
        if (applied) setProject(result.project);
        return applied;
      }),
    [path, given2],
  );
  onProject?.(project);
  return (
    <BoardGraph
      project={project}
      account={{ email: "you@example.com", plan: "pro" }}
      path={path}
      lastBoardId={lastBoardId}
      issue={issue}
      session={session}
      onSwitch={onSwitch ?? (() => undefined)}
      onHome={onHome ?? (() => undefined)}
      onOpenBoard={onOpenBoard ?? (() => undefined)}
    />
  );
}

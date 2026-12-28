import type { Board, Project } from "@atelier/schema";

/**
 * What the Assets slot receives. Task B3 fills it in; nothing in a project is an "asset" yet, so for now it
 * says so instead of showing a made-up list.
 */
export type AssetsPanelProps = {
  project: Project;
  board: Board;
};

export function AssetsPanel(_props: AssetsPanelProps) {
  return (
    <div className="px-4 py-4 text-[13px] leading-5 text-ink-muted">
      <p className="font-medium text-ink">No assets yet</p>
      <p className="mt-1">Components and images this project can reuse will be listed here.</p>
    </div>
  );
}

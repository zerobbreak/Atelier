import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import type { Board, Node, StyleIssue } from "@atelier/schema";
import { breakpointFor, describeNode, effectiveNode } from "./render/index.ts";
import type { RenderContext } from "./render/index.ts";
import type { MeasuredSize } from "./Outline.tsx";
import { childNodes, labelFor, selectionFor } from "./selection.ts";
import type { Located, Selection } from "./selection.ts";

const MAX_LIST = 100;
const MAX_TEXT = 2000;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Any value from the file as plain text. Never throws (deep or cyclic data) and never returns something huge. */
export function plain(value: unknown, max = 300): string {
  if (typeof value === "string") return clip(value, max);
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) return String(value);
  try {
    return clip(JSON.stringify(value) ?? String(value), max);
  } catch {
    return "(too complex to show)";
  }
}

/** A colour is only drawn as a swatch when it is one plain colour value. */
const COLOUR = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%/-]+\))$/i;
export const isColour = (value: unknown): value is string => typeof value === "string" && COLOUR.test(value.trim());

/** A style issue in plain words. */
export function describeIssue(issue: StyleIssue): string {
  const property = plain(issue.property, 60);
  const value = plain(issue.value, 80);
  switch (issue.reason) {
    case "unknown-property":
      return `"${property}" isn't a style Atelier draws, so it was left out.`;
    case "unknown-token":
      return `"${value}" (for ${property}) names a token this project doesn't have, so it was left out.`;
    case "unsafe-value":
      return `The value for ${property} isn't allowed, because it could load something or break out of the style, so it was left out.`;
    default:
      return `${property} was left out.`;
  }
}

const sectionTitle = "text-[13px] font-semibold text-ink";
const rowButton =
  "flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-control px-2 py-1 text-left text-[14px] hover:bg-ground";

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-t border-line px-4 py-3">
      <h3 id={id} className={sectionTitle}>
        {title}
      </h3>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

function Facts({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-ink-muted">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function NodeButton({ node, onClick }: { node: Node; onClick: () => void }) {
  return (
    <button type="button" className={rowButton} onClick={onClick}>
      <span className="min-w-0 truncate">{labelFor(node)}</span>
      <span className="shrink-0 text-[12px] text-ink-muted">{plain(node.type, 20)}</span>
    </button>
  );
}

function List({ nodes, onPick }: { nodes: Node[]; onPick: (node: Node, index: number) => void }) {
  return (
    <>
      <ul className="-mx-2 flex flex-col">
        {nodes.slice(0, MAX_LIST).map((node, index) => (
          <li key={`${index}:${plain(node.id, 60)}`}>
            <NodeButton node={node} onClick={() => onPick(node, index)} />
          </li>
        ))}
      </ul>
      {nodes.length > MAX_LIST ? (
        <p className="mt-1 text-[12px] text-ink-muted">and {nodes.length - MAX_LIST} more</p>
      ) : null}
    </>
  );
}

function StyleRows({ node, ctx, breakpoint }: { node: Node; ctx: RenderContext; breakpoint: ReturnType<typeof breakpointFor> }) {
  const effective = effectiveNode(node, breakpoint);
  const stored = isRecord(effective.style) ? Object.entries(effective.style) : [];
  if (stored.length === 0) return <p className="text-[13px] text-ink-muted">No styles.</p>;
  const { style: resolved } = describeNode(node, ctx, breakpoint);
  return (
    <ul className="flex flex-col gap-2">
      {stored.map(([property, raw]) => {
        const font = property === "font";
        const value = font
          ? (["fontFamily", "fontSize", "fontWeight", "lineHeight"] as const)
              .map((k) => resolved[k])
              .filter((v) => v !== undefined)
              .join(" · ")
          : resolved[property];
        const applied = value !== undefined && value !== "";
        return (
          <li key={property} className="text-[13px]">
            <div className="font-medium break-words">{clip(property, 60)}</div>
            <div className="text-ink-muted break-words">as written: {plain(raw, 200)}</div>
            {applied ? (
              <div className="flex items-center gap-2 break-words">
                {!font && isColour(value) ? (
                  <span
                    aria-hidden="true"
                    data-testid="swatch"
                    className="inline-block h-4 w-4 shrink-0 rounded-sm border border-line-strong"
                    style={{ backgroundColor: value }}
                  />
                ) : null}
                <span>drawn as: {plain(value, 200)}</span>
              </div>
            ) : (
              <div className="text-ink-muted">not drawn</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The right-hand panel. Read-only: it shows the board, or the selected node as it is stored and as it is
 * drawn. Everything from the file is a text child. Nothing here is an input.
 */
export function Inspector({
  board,
  artboards,
  located,
  ctx,
  measured,
  onSelect,
  onClear,
  focusToken,
}: {
  board: Board;
  artboards: Node[];
  located: Located | null;
  ctx: RenderContext;
  measured: MeasuredSize | null;
  onSelect: (selection: Selection) => void;
  onClear: () => void;
  /** Changes when a selection was made from inside the panel, which then takes focus so a keyboard user isn't dropped. */
  focusToken: number;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusToken > 0) heading.current?.focus({ preventScroll: true });
  }, [focusToken]);

  if (located === null) {
    return (
      <aside aria-label="Inspector" className="flex h-full w-[300px] shrink-0 flex-col overflow-y-auto border-l border-line bg-surface">
        <div className="px-4 py-4">
          <h2 ref={heading} tabIndex={-1} className="text-[15px] font-semibold break-words outline-none">
            {board.name.trim() === "" ? "Untitled board" : board.name}
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-muted">Click something on the board to inspect it.</p>
        </div>
        <Section title="Board">
          <Facts
            rows={[
              ["Kind", <span className="capitalize">{plain(board.kind, 20)}</span>],
              ["Artboards", String(artboards.length)],
            ]}
          />
        </Section>
        {artboards.length > 0 ? (
          <Section title="Artboards">
            <List
              nodes={artboards}
              onPick={(node, index) => {
                const selection = selectionFor(artboards, index, node);
                if (selection) onSelect(selection);
              }}
            />
          </Section>
        ) : null}
      </aside>
    );
  }

  const { node, artboard, artboardIndex, ancestors } = located;
  const breakpoint = breakpointFor(artboard);
  const { issues } = describeNode(node, ctx, breakpoint);
  const children = childNodes(node);
  const layout = isRecord(node.layout) ? node.layout : null;
  const size = isRecord(node.size) ? node.size : null;
  const component = isRecord(node.component) ? node.component : null;
  const states = isRecord(node.states) ? Object.keys(node.states) : [];
  const responsive = isRecord(node.responsive) ? Object.keys(node.responsive) : [];
  const a11y = isRecord(node.a11y) ? node.a11y : null;
  const text = typeof node.text === "string" ? node.text : "";
  const pick = (target: Node) => {
    const selection = selectionFor(artboards, artboardIndex, target);
    if (selection) onSelect(selection);
  };
  const measuredText = measured ? `${Math.round(measured.w * 10) / 10} × ${Math.round(measured.h * 10) / 10} px` : "not measured";

  return (
    <aside aria-label="Inspector" className="flex h-full w-[300px] shrink-0 flex-col overflow-y-auto border-l border-line bg-surface">
      <div className="px-4 py-4">
        <h2 ref={heading} tabIndex={-1} className="text-[15px] font-semibold break-words outline-none">
          {labelFor(node)}
        </h2>
        <p className="mt-0.5 text-[13px] text-ink-muted">
          <span className="capitalize">{plain(node.type, 20)}</span>
          {ancestors.length === 0 ? " · artboard" : ""}
        </p>
        <p className="mt-1 text-[12px] break-all text-ink-muted">
          id: <span className="font-mono">{plain(node.id, 120)}</span>
        </p>
        <button
          type="button"
          onClick={onClear}
          className="mt-3 inline-flex min-h-9 cursor-pointer items-center rounded-control border border-line bg-surface px-3 text-[13px] font-medium hover:bg-ground"
        >
          Clear selection
        </button>
      </div>

      {ancestors.length > 0 ? (
        <Section title="Path">
          <nav aria-label="Path to this element">
            <ol className="-mx-2 flex flex-col">
              {ancestors.map((a, i) => (
                <li key={`${i}:${plain(a.id, 60)}`} style={{ paddingLeft: Math.min(i, 8) * 8 }}>
                  <NodeButton node={a} onClick={() => pick(a)} />
                </li>
              ))}
              <li style={{ paddingLeft: Math.min(ancestors.length, 8) * 8 }} aria-current="location">
                <span className="flex min-h-9 items-center px-2 text-[14px] font-semibold break-words">{labelFor(node)}</span>
              </li>
            </ol>
          </nav>
        </Section>
      ) : null}

      {children.length > 0 ? (
        <Section title={`Children (${children.length})`}>
          <List nodes={children} onPick={(child) => pick(child)} />
        </Section>
      ) : null}

      <Section title="Size and layout">
        <Facts
          rows={[
            ["Width", size ? plain(size["w"], 40) : "not set"],
            ["Height", size ? plain(size["h"], 40) : "not set"],
            ["Drawn at", measuredText],
            ...(layout
              ? ([
                  ["Layout", plain(layout["mode"], 20)],
                  ["Gap", plain(layout["gap"], 60)],
                  ["Padding", plain(layout["padding"], 60)],
                  ["Align", plain(layout["align"], 60)],
                  ["Wrap", plain(layout["wrap"], 10)],
                ] as [string, ReactNode][])
              : ([["Layout", "none"]] as [string, ReactNode][])),
          ]}
        />
      </Section>

      <Section title="Style">
        {breakpoint !== undefined && responsive.includes(breakpoint) ? (
          <p className="mb-2 text-[12px] text-ink-muted">Includes the {breakpoint} overrides for this artboard's width.</p>
        ) : null}
        <StyleRows node={node} ctx={ctx} breakpoint={breakpoint} />
      </Section>

      {text !== "" ? (
        <Section title="Text">
          <p className="text-[13px] break-words whitespace-pre-wrap">{clip(text, MAX_TEXT)}</p>
        </Section>
      ) : null}

      {component ? (
        <Section title="Component">
          <Facts
            rows={[
              ["Ref", plain(component["ref"], 120)],
              ["Variant", component["variant"] === undefined ? "none" : plain(component["variant"], 120)],
              ["Props", component["props"] === undefined ? "none" : <span className="font-mono text-[12px]">{plain(component["props"], 600)}</span>],
            ]}
          />
        </Section>
      ) : null}

      {states.length > 0 || responsive.length > 0 ? (
        <Section title="States and breakpoints">
          <Facts
            rows={[
              ["States", states.length > 0 ? states.map((s) => plain(s, 20)).join(", ") : "none"],
              ["Breakpoints", responsive.length > 0 ? responsive.map((s) => plain(s, 20)).join(", ") : "none"],
              ["This artboard", breakpoint ?? "no fixed width, so no breakpoint"],
            ]}
          />
        </Section>
      ) : null}

      {a11y ? (
        <Section title="Accessibility">
          <Facts
            rows={[
              ["Role", a11y["role"] === undefined ? "none" : plain(a11y["role"], 60)],
              ["Label", a11y["label"] === undefined ? "none" : plain(a11y["label"], 200)],
            ]}
          />
        </Section>
      ) : null}

      <Section title="Issues">
        {issues.length === 0 ? (
          <p className="text-[13px] text-ink-muted">Nothing was left out.</p>
        ) : (
          <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[13px]">
            {issues.slice(0, MAX_LIST).map((issue, i) => (
              <li key={i}>{describeIssue(issue)}</li>
            ))}
          </ul>
        )}
      </Section>
    </aside>
  );
}

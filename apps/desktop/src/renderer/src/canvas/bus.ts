import { createContext } from "react";

/**
 * Small channel between the artboards and the selection outline. Artboards say "my content changed" (after
 * they have written to the DOM), and the outline measures again. It also remembers each artboard's body
 * element by React Flow id, so nothing ever builds a selector out of an id from the file.
 */
export class CanvasBus {
  private listeners = new Set<() => void>();
  private bodies = new Map<string, HTMLElement>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify(): void {
    for (const listener of [...this.listeners]) listener();
  }

  setBody(key: string, element: HTMLElement | null): void {
    if (element === null) this.bodies.delete(key);
    else this.bodies.set(key, element);
  }

  body(key: string): HTMLElement | null {
    return this.bodies.get(key) ?? null;
  }
}

export const CanvasBusContext = createContext<CanvasBus | null>(null);

/** The artboard element for a node id from the DOM (`data-node-id`), looked up by comparing strings, never by selector. */
export function findRenderedElement(body: Element | null, domId: string): HTMLElement | null {
  if (body === null || domId === "") return null;
  for (const element of body.querySelectorAll<HTMLElement>("[data-node-id]")) {
    if (element.getAttribute("data-node-id") === domId) return element;
  }
  return null;
}

/** The drawn copy for one state of a variant on a variant sheet, matched by comparing strings, never by selector. */
export function findRenderedCell(body: Element | null, variantId: string, state: string): HTMLElement | null {
  if (body === null || variantId === "") return null;
  for (const element of body.querySelectorAll<HTMLElement>("[data-sheet-state]")) {
    if (element.getAttribute("data-sheet-state") === state && element.getAttribute("data-sheet-cell") === variantId) return element;
  }
  return null;
}

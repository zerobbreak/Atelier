import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => cleanup());

// How long findBy… and waitFor keep looking before they fail. The default 1 s is too short on a busy machine; a test that passes is no slower.
configure({ asyncUtilTimeout: 10_000 });

// jsdom has no HTMLDialogElement.showModal/close. Add minimal versions only when they are missing.
if (typeof HTMLDialogElement !== "undefined") {
  const proto = HTMLDialogElement.prototype as Partial<HTMLDialogElement>;
  if (typeof proto.showModal !== "function") {
    proto.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (typeof proto.close !== "function") {
    proto.close = function close(this: HTMLDialogElement) {
      if (!this.hasAttribute("open")) return;
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  }
}

// jsdom does no layout. React Flow needs these stand-ins to measure nodes and read the viewport transform.
// They follow React Flow's testing guide; sizes come from an element's inline style (1 when it has none).
type ObserverEntry = { target: Element; contentRect: { width: number; height: number } };
type ObserverCallback = (entries: ObserverEntry[], observer: unknown) => void;
const entryFor = (target: Element): ObserverEntry => ({
  target,
  contentRect: { width: (target as HTMLElement).clientWidth ?? 0, height: (target as HTMLElement).clientHeight ?? 0 },
});
class ResizeObserverStub {
  static instances = new Set<ResizeObserverStub>();
  /** Tests call this to say "everything being observed changed size". */
  static notifyAll(): void {
    for (const observer of [...ResizeObserverStub.instances]) observer.fire();
  }
  private targets = new Set<Element>();
  constructor(private callback: ObserverCallback) {
    ResizeObserverStub.instances.add(this);
  }
  private fire(): void {
    if (this.targets.size > 0) this.callback([...this.targets].map(entryFor), this);
  }
  observe(target: Element): void {
    this.targets.add(target);
    this.callback([entryFor(target)], this);
  }
  unobserve(target: Element): void {
    this.targets.delete(target);
  }
  disconnect(): void {
    this.targets.clear();
    ResizeObserverStub.instances.delete(this);
  }
}
if (typeof globalThis.ResizeObserver === "undefined") {
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, writable: true, value: ResizeObserverStub });
}

class DOMMatrixReadOnlyStub {
  m22: number;
  constructor(transform?: string) {
    const scale = transform?.match(/scale\(([0-9.]+)\)/)?.[1];
    this.m22 = scale !== undefined ? Number(scale) : 1;
  }
}
if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
  Object.defineProperty(globalThis, "DOMMatrixReadOnly", {
    configurable: true,
    writable: true,
    value: DOMMatrixReadOnlyStub,
  });
}

if (typeof HTMLElement !== "undefined") {
  // The canvas's own pane gets a window-like size: fitting the view subtracts margins in px, which a 1px pane can't hold.
  const pane = { width: 1000, height: 800 };
  const sizeFrom = (element: HTMLElement, property: "width" | "height") => {
    const isPane = element.classList.contains("react-flow") || element.classList.contains("react-flow__renderer");
    return isPane ? pane[property] : parseFloat(element.style[property]) || 1;
  };
  for (const [name, property] of [
    ["offsetWidth", "width"],
    ["offsetHeight", "height"],
  ] as const) {
    // jsdom defines these as 0, so they are replaced, not just filled in.
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return sizeFrom(this, property);
      },
    });
  }
}
if (typeof HTMLElement !== "undefined") {
  // The canvas's pan and zoom maths divides by the pane's size; jsdom says 0, which gives NaN.
  for (const [name, property, fallback] of [
    ["clientWidth", "width", 1000],
    ["clientHeight", "height", 800],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        const value = this.style[property];
        return value.endsWith("px") ? parseFloat(value) || fallback : fallback;
      },
    });
  }
}
if (typeof SVGElement !== "undefined" && !("getBBox" in SVGElement.prototype)) {
  Object.defineProperty(SVGElement.prototype, "getBBox", {
    configurable: true,
    value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  });
}

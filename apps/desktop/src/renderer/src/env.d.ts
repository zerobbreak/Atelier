/// <reference types="vite/client" />
import type { AtelierDrawApi } from "../../shared/handoff-ipc.ts";
import type { AtelierApi } from "../../shared/ipc.ts";

declare global {
  interface Window {
    atelier: AtelierApi;
    /** Only in the hidden drawing window. */
    atelierDraw?: AtelierDrawApi;
  }
}

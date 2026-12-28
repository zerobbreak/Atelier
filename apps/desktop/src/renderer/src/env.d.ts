/// <reference types="vite/client" />
import type { AtelierApi } from "../../shared/ipc.ts";

declare global {
  interface Window {
    atelier: AtelierApi;
  }
}

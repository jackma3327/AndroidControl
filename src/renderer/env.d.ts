/// <reference types="vite/client" />

import type { ControlApi } from "../shared/ipc.js";

declare global {
  interface Window {
    api: ControlApi;
  }
}

export {};

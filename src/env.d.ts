/// <reference types="vite/client" />

declare module "*?worker" {
  class ViteWorker extends Worker {
    constructor();
  }
  export default ViteWorker;
}

// pdf.js's worker module has no types; it's imported only for its side effect (pdfjs-engine.ts).
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs";

/** This build's own id (vite.config.ts). */
declare const __BUILD_ID__: string;

/** When this build was made, as an ISO date (vite.config.ts). */
declare const __BUILD_DATE__: string;

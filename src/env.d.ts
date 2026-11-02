/// <reference types="vite/client" />

declare module "*?worker" {
  class ViteWorker extends Worker {
    constructor();
  }
  export default ViteWorker;
}

declare module "*.md" {
  const content: Array<{ title: string; id: string; html: string }>;
  export default content;
}

// pdf.js's worker module has no types; it's imported only for its side effect (pdfjs-engine.ts).
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs";

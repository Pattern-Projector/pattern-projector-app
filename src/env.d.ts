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

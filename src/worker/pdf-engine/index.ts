import type { EngineDocument, PdfEngine } from "./types";
import { pdfjsEngine } from "./pdfjs-engine";

export type { EngineDocument, PdfEngine } from "./types";
export { setPdfjsAssetBase } from "./pdfjs-engine";

/** The PDF engine: pdf.js (Apache-2.0) with src/lib/pdfjs-svg. */
export function currentEngine(): PdfEngine {
  return pdfjsEngine;
}

/**
 * Open documents, reused across worker messages. Every message carries the whole file, and the
 * worker used to reopen it each time; with pdf.js that re-parses fonts and pages, so a document
 * stays open while the same file keeps arriving.
 */
const MAX_OPEN = 2;
const cache: { key: string; doc: Promise<EngineDocument>; users: number; lastUsed: number }[] = [];

/** Length plus a hash of up to ~64K bytes sampled across the file: cheap, and enough to tell files apart. */
function fileKey(engine: string, format: string, bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(bytes.length / 65536));
  for (let i = 0; i < bytes.length; i += step) h = Math.imul(h ^ bytes[i], 0x01000193);
  for (let i = Math.max(0, bytes.length - 1024); i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return `${engine}|${format}|${bytes.length}|${(h >>> 0).toString(16)}`;
}

/**
 * Runs `fn` with the document for `buffer`, opening it or reusing the open one. The document
 * must not be used after `fn` resolves.
 */
export async function withDocument<T>(buffer: ArrayBuffer | Uint8Array, format: string, fn: (doc: EngineDocument) => Promise<T>): Promise<T> {
  const engine = currentEngine();
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const key = fileKey(engine.name, format, bytes);
  let entry = cache.find((e) => e.key === key);
  if (!entry) {
    entry = { key, doc: engine.open(bytes, format), users: 0, lastUsed: 0 };
    cache.push(entry);
    entry.doc.catch(() => {
      const i = cache.indexOf(entry!);
      if (i >= 0) cache.splice(i, 1);
    });
  }
  entry.users++;
  entry.lastUsed = Date.now();
  try {
    return await fn(await entry.doc);
  } finally {
    entry.users--;
    evict();
  }
}

function evict() {
  while (cache.length > MAX_OPEN) {
    const idle = cache.filter((e) => e.users === 0).sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (!idle) return;
    cache.splice(cache.indexOf(idle), 1);
    idle.doc.then((d) => d.close(), () => {});
  }
}

/** Closes every open document (tests, and when the worker is done with a session). */
export function closeAllDocuments() {
  for (const e of cache.splice(0)) e.doc.then((d) => d.close(), () => {});
}

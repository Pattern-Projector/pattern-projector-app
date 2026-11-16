import { getLayers, pageToSvg, PDFJS_VERSION, type PdfjsDocument, type PdfjsPage } from "@/lib/pdfjs-svg";
import type { Layer } from "@/lib/pdf-utils";
import type { EngineDocument, PdfEngine } from "./types";
import { openImage } from "./image-document";
import { pageOutline } from "./page-outline";

/**
 * The pdf.js engine (Apache-2.0): pdf.js parses the PDF, src/lib/pdfjs-svg turns pages into
 * SVG. pdf.js's own worker code runs in this thread (we're already in a Web Worker), so no
 * second worker is started. Fonts, CMaps and wasm come from /pdfjs/ (see pdfjsAssets in
 * vite.config.ts).
 */

let assetBase: string | null = null;

/** Where pdf.js's standard_fonts/, cmaps/, wasm/ and iccs/ are served from (tests point it at node_modules). */
export function setPdfjsAssetBase(url: string) {
  assetBase = url.endsWith("/") ? url : url + "/";
}

function defaultAssetBase(): string {
  const base = (import.meta as any).env?.BASE_URL ?? "/";
  return new URL(`${base}pdfjs/`, self.location.href).href;
}

let pdfjsPromise: Promise<any> | null = null;

function loadPdfjs(): Promise<any> {
  pdfjsPromise ??= (async () => {
    // Importing the worker module first sets globalThis.pdfjsWorker, which makes pdf.js run its
    // worker code in this thread instead of spawning another worker.
    //
    // When that module loads inside a Web Worker it assumes it *is* pdf.js's worker: it listens
    // on `self` and posts a "ready" message to the page, which the app would take as the reply to
    // its request. Its check (WorkerMessageHandler's static block) needs self.postMessage to be a
    // function, so hide that while the module loads.
    const original = typeof window === "undefined" && typeof self !== "undefined" ? (self as any).postMessage : undefined;
    if (typeof original === "function") {
      Object.defineProperty(self, "postMessage", { value: undefined, configurable: true, writable: true });
    }
    try {
      await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    } finally {
      if (typeof original === "function") {
        Object.defineProperty(self, "postMessage", { value: original, configurable: true, writable: true });
      }
    }
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    if (pdfjs.version !== PDFJS_VERSION) {
      console.warn(`[pdf.js] ${pdfjs.version} is installed but src/lib/pdfjs-svg was built for ${PDFJS_VERSION}.`);
    }
    return pdfjs;
  })();
  return pdfjsPromise;
}

const isPdf = (format: string) => !format || /pdf/i.test(format);

export const pdfjsEngine: PdfEngine = {
  name: "pdfjs",
  async open(buffer, format) {
    if (!isPdf(format)) return openImage(buffer, format);
    const pdfjs = await loadPdfjs();
    const base = assetBase ?? defaultAssetBase();
    const task = pdfjs.getDocument({
      // pdf.js may take ownership of the buffer; the caller's copy stays usable.
      data: new Uint8Array(buffer).slice(),
      cMapUrl: `${base}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${base}standard_fonts/`,
      wasmUrl: `${base}wasm/`,
      iccUrl: `${base}iccs/`,
      // Fetch those files directly. Left to pdf.js, it decides this by reading document.baseURI,
      // which doesn't exist in a Web Worker. The URLs above are absolute, so it isn't needed.
      useWorkerFetch: true,
      // Raw pixels for images (encoded to PNG by pdfjs-svg) rather than ImageBitmaps.
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      // Font names for font-family; no font loading, the SVG uses the browser's fonts.
      fontExtraProperties: true,
      disableFontFace: true,
      useSystemFonts: false,
      isEvalSupported: false,
      verbosity: 0,
    });
    const doc = (await task.promise) as PdfjsDocument;
    const pages = new Map<number, Promise<PdfjsPage>>();
    const getPage = (i: number) => {
      let p = pages.get(i);
      if (!p) {
        p = doc.getPage(i + 1);
        pages.set(i, p);
      }
      return p;
    };
    let layers: Promise<Layer[]> | null = null;
    const result: EngineDocument = {
      pageCount: doc.numPages,
      async pageSize(pageIndex) {
        const vp = (await getPage(pageIndex)).getViewport({ scale: 1 });
        return { width: vp.width, height: vp.height };
      },
      layers() {
        layers ??= getLayers(doc).then(mergeLayersByName);
        return layers;
      },
      async renderSvg(pageIndex, { enabledLayers, rotation = 0 }) {
        const { svg } = await pageToSvg(doc, await getPage(pageIndex), { enabledLayers, rotation });
        return svg;
      },
      async outline(pageIndex) {
        return pageOutline(await getPage(pageIndex));
      },
      close() {
        void task.destroy();
      },
    };
    return result;
  },
};

/** Layers with the same name act as one (as the MuPDF-based import did). */
function mergeLayersByName(list: { index: number; name: string; visible: boolean }[]): Layer[] {
  const byName = new Map<string, Layer & { indices: number[] }>();
  for (const l of list) {
    const name = (l.name || `Layer ${l.index + 1}`).trim();
    const existing = byName.get(name);
    if (existing) {
      existing.indices.push(l.index);
      existing.visible = existing.visible || l.visible;
    } else {
      byName.set(name, { id: l.index, name, visible: l.visible, indices: [l.index] });
    }
  }
  return Array.from(byName.values());
}

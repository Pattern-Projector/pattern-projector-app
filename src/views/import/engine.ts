import { getPageNumbers } from "@/lib/pagination";
import type { PatternLayer } from "@/lib/pattern-layers";
export { stitchSVGs } from "@/lib/svg-stitching";
import { state } from "@/state";
import PdfWorker from "@/worker/pdf-worker.ts?worker";
import { ToolbarState } from "@/views/import/toolbar";
import { computeSourceFingerprint, loadImportSettings, saveImportSettings } from "@/lib/storage";
import { extractElementStyles } from "@/worker/svg-processor";
import type { StitchGuess } from "@/lib/auto-stitch";

const isTouchDevice = typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;
const MAX_WORKERS = Math.min(navigator.hardwareConcurrency || 3, isTouchDevice ? 2 : 4);
const WORKER_TASK_TIMEOUT_MS = 30000;

interface WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: any) => void) | null;
  postMessage(message: any, transfer?: Transferable[]): void;
  terminate(): void;
}

/**
 * Pool of PDF/SVG workers that tags each task with a unique requestId and terminates any worker
 * that times out, replacing it so late replies cannot leak into subsequent tasks.
 */
export function createWorkerPool(
  createWorker: () => WorkerLike = () => new PdfWorker(),
  maxWorkers: number = MAX_WORKERS,
  timeoutMs: number = WORKER_TASK_TIMEOUT_MS,
) {
  const pool: { w: WorkerLike; busy: boolean }[] = [];
  const queue: {
    pdfBuffer: ArrayBuffer;
    mimeType: string;
    message: any;
    resolve: (val: any) => void;
    reject: (err: any) => void;
  }[] = [];
  let nextRequestId = 1;

  function acquireSlot() {
    const available = pool.find((slot) => !slot.busy);
    if (available) {
      available.busy = true;
      return available;
    }
    if (pool.length < maxWorkers) {
      const slot = { w: createWorker(), busy: true };
      pool.push(slot);
      return slot;
    }
    return null;
  }

  function processQueue() {
    if (queue.length === 0) return;
    const slot = acquireSlot();
    if (!slot) return;

    const { pdfBuffer, mimeType, message, resolve, reject } = queue.shift()!;
    const requestId = nextRequestId++;
    let settled = false;

    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      slot.w.onmessage = null;
      slot.w.onerror = null;
      slot.w.terminate();
      slot.w = createWorker();
      slot.busy = false;
      console.warn("[Engine] Worker task timed out after", timeoutMs, "ms");
      reject(new Error("Worker task timed out"));
      processQueue();
    }, timeoutMs);

    slot.w.onmessage = (e) => {
      if (settled || e.data?.requestId !== requestId) return;
      settled = true;
      clearTimeout(timeoutId);
      slot.busy = false;
      resolve(e.data);
      processQueue();
    };
    slot.w.onerror = (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      slot.busy = false;
      reject(e);
      processQueue();
    };

    const buf = pdfBuffer.slice(0);
    slot.w.postMessage({ ...message, requestId, pdfBuffer: buf, mimeType }, [buf]);
  }

  function runTask(pdfBuffer: ArrayBuffer, mimeType: string, message: any): Promise<any> {
    return new Promise((resolve, reject) => {
      queue.push({ pdfBuffer, mimeType, message, resolve, reject });
      processQueue();
    });
  }

  function clearQueue() {
    queue.length = 0;
  }

  return { runTask, clearQueue };
}

const defaultPool = createWorkerPool();

async function runTask(pdfBuffer: ArrayBuffer, mimeType: string, message: any): Promise<any> {
  return defaultPool.runTask(pdfBuffer, mimeType, message);
}

export let currentSessionId = 0;
interface ImportCache {
  fileName: string;
  fingerprint?: string;
  pdfBuffer: ArrayBuffer | null;
  layers: any[] | null;
  /** The pieces of a pattern saved by the edit view (by name), shown or hidden when projecting. */
  pieces?: PatternLayer[] | null;
  pageCount: number;
  lineStyles: any[] | null;
  selectedElementIds?: string[];
  deletedElementHistory?: string[][];
  dimensions: { width: number; height: number } | null;
  pageSizes?: { width: number; height: number }[] | null;
  svgs: string[] | null;
  viewTransform: { zoom: number; x: number; y: number } | null;
}

export function updateRangeDimensions(): { width: number; height: number } | null {
  if (!cachedPrepData) {
    return { width: settings.pageWidth, height: settings.pageHeight };
  }
  const pageSizes = cachedPrepData.pageSizes;
  if (!pageSizes || pageSizes.length === 0) {
    if (cachedPrepData.dimensions) {
      settings.pageWidth = cachedPrepData.dimensions.width;
      settings.pageHeight = cachedPrepData.dimensions.height;
      return cachedPrepData.dimensions;
    }
    return { width: settings.pageWidth, height: settings.pageHeight };
  }

  const pageCount = cachedPrepData.pageCount || pageSizes.length;
  const pagesToRender = getPageNumbers(settings.currentPageRange || "1-", pageCount, settings.currentLineCount);
  const validPages = (pagesToRender || []).filter((p) => p !== undefined && p >= 0 && p < pageSizes.length);

  let maxWidth = 0;
  let maxHeight = 0;

  for (const pageIdx of validPages) {
    const s = pageSizes[pageIdx];
    if (s) {
      if (s.width > maxWidth) maxWidth = s.width;
      if (s.height > maxHeight) maxHeight = s.height;
    }
  }

  if (maxWidth === 0 || maxHeight === 0) {
    for (const s of pageSizes) {
      if (s.width > maxWidth) maxWidth = s.width;
      if (s.height > maxHeight) maxHeight = s.height;
    }
  }

  if (maxWidth > 0 && maxHeight > 0) {
    settings.pageWidth = maxWidth;
    settings.pageHeight = maxHeight;
    cachedPrepData.dimensions = { width: maxWidth, height: maxHeight };
    return cachedPrepData.dimensions;
  }
  return null;
}

export let cachedPrepData: ImportCache | null = null;
let isFetchingStyles = false;
export let currentPdfBuffer: ArrayBuffer | null = null;
export const currentPageSVGs: string[] = [];

// Initial default settings for the toolbar/import wizard
export const settings: ToolbarState = {
  currentLineCount: 1,
  currentLineDirection: "column",
  currentVerticalAlignment: "top",
  currentHorizontalMargin: 0,
  currentVerticalMargin: 0,
  currentOverlap: 0,
  overlapUnit: "pt",
  isDraggingOverlap: false,
  currentPageRange: "1-",
  exportFormat: "svg",
  showAdvancedStitch: false,
  pageWidth: 595,
  pageHeight: 842,
  pageCount: 1,
  pageRotation: 0,
  lineOffsets: {},
  deletedElementIds: [],
  elementOverrides: {},
}; 
const initialSettings = { ...settings };

let mainWorker: Worker | null = null;
let externalHandler: ((data: any) => void) | null = null;
let workerInitialized = false;
let renderTimeout: number | null = null;

let lastRenderMime = "application/pdf";

export function requestRender(
  runMime: string,
  disabledStyleIds: string[],
  onPlaceholders: (svgs: string[]) => void
) {
  lastRenderMime = runMime;
  if (renderTimeout) clearTimeout(renderTimeout);
  renderTimeout = window.setTimeout(async () => {
    if (!currentPdfBuffer || !cachedPrepData || !cachedPrepData.pageCount || !cachedPrepData.layers) {
      return;
    }
    
    const { enabledLayers, styleOverrides } = getRenderFilters();

    incrementSession();

    updateRangeDimensions();

    const pagesToRender = getPageNumbers(settings.currentPageRange, cachedPrepData.pageCount, settings.currentLineCount);
    let { pageWidth, pageHeight, pageRotation } = settings;
    pageRotation = pageRotation || 0;
    if (pageRotation === 90 || pageRotation === 270) {
      [pageWidth, pageHeight] = [pageHeight, pageWidth];
    }
    const results = new Array(pagesToRender.length).fill("");
    let completedCount = 0;
    pagesToRender.forEach((idx, resultIdx) => {
      if (idx === -1) { results[resultIdx] = `<svg></svg>`; completedCount++; }
      else { results[resultIdx] = `<svg viewBox="0 0 ${pageWidth} ${pageHeight}"><rect width="100%" height="100%" fill="white"/><text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" fill="#999" font-family="sans-serif">Loading...</text></svg>`; }
    });

    if (runMime !== "image/svg+xml") onPlaceholders([...results]);
    if (completedCount === pagesToRender.length) return;

    const taskId = currentSessionId;
    try {
      const data = await runTask(currentPdfBuffer!, runMime, {
        type: "RENDER", enabledLayers, disabledStyleIds, deletedElementIds: settings.deletedElementIds, pageRange: settings.currentPageRange, cols: settings.currentLineCount,
        renderIndividual: true, gridDimensions: cachedPrepData!.dimensions, pageCount: cachedPrepData!.pageCount, mimeType: runMime,
        styleOverrides,
        pageRotation: settings.pageRotation || 0
      });
      if (taskId !== currentSessionId) {
        return;
      }
      
      if (externalHandler) externalHandler({ type: "RESULT", svgs: data.svgs, dimensions: data.dimensions });
    } catch (err) {
      console.error(`[Engine] Render failed for session ${taskId}:`, err);
    }
  }, 300);
}

// Pictures of the pages the range leaves out, kept until the pattern or what's shown changes.
let hiddenPageSvgs = new Map<number, string>();
let hiddenPageKey = "";
let hiddenPageBuffer: ArrayBuffer | null = null;

function syncHiddenPageCache() {
  const { enabledLayers, disabledStyleIds, styleOverrides } = getRenderFilters();
  const key = JSON.stringify([enabledLayers, disabledStyleIds, styleOverrides, settings.deletedElementIds, settings.pageRotation || 0]);
  if (key !== hiddenPageKey || currentPdfBuffer !== hiddenPageBuffer) {
    hiddenPageSvgs = new Map();
    hiddenPageKey = key;
    hiddenPageBuffer = currentPdfBuffer;
  }
}

/** A hidden page's picture, if it's been drawn already. */
export function getHiddenPageSvg(page: number): string | undefined {
  syncHiddenPageCache();
  return hiddenPageSvgs.get(page);
}

/** Draws pages (counting from 1) that aren't in the range, so they can be shown as thumbnails. */
export async function renderHiddenPages(pages: number[]): Promise<void> {
  syncHiddenPageCache();
  const todo = pages.filter((p) => !hiddenPageSvgs.has(p));
  if (todo.length === 0 || !currentPdfBuffer || !cachedPrepData?.pageCount) return;
  const key = hiddenPageKey;
  const { enabledLayers, disabledStyleIds, styleOverrides } = getRenderFilters();
  try {
    const data = await runTask(currentPdfBuffer, lastRenderMime, {
      type: "RENDER", enabledLayers, disabledStyleIds, deletedElementIds: settings.deletedElementIds,
      pageRange: todo.join(","), cols: 1, renderIndividual: true, gridDimensions: cachedPrepData.dimensions,
      pageCount: cachedPrepData.pageCount, mimeType: lastRenderMime, styleOverrides,
      pageRotation: settings.pageRotation || 0,
    });
    if (key !== hiddenPageKey || !Array.isArray(data?.svgs)) return;
    todo.forEach((page, i) => {
      if (data.svgs[i]) hiddenPageSvgs.set(page, data.svgs[i]);
    });
  } catch (err) {
    console.error("[Engine] Hidden pages failed:", err);
  }
}

/** Asks how the current file's pages go together. Null when there's no telling. */
export async function detectStitch(mimeType: string): Promise<StitchGuess | null> {
  if (!currentPdfBuffer) return null;
  try {
    const data = await runTask(currentPdfBuffer, mimeType, { type: "DETECT_STITCH" });
    return data?.type === "STITCH_GUESS" ? data.guess : null;
  } catch (err) {
    console.error("[Engine] Auto stitch failed:", err);
    return null;
  }
}

/** Sets the stitch settings to a guess from detectStitch. */
export function applyStitchGuess(guess: StitchGuess) {
  settings.currentPageRange = guess.pageRange;
  settings.currentLineCount = guess.lineCount;
  settings.currentLineDirection = guess.lineDirection;
  settings.currentVerticalAlignment = guess.verticalAlignment;
  settings.currentHorizontalMargin = guess.horizontalMargin;
  settings.currentVerticalMargin = guess.verticalMargin;
  settings.currentOverlap = guess.horizontalMargin;
  settings.lineOffsets = {};
  // Show Horizontal and Vertical when they differ, and the order when it isn't the usual one.
  if (guess.horizontalMargin !== guess.verticalMargin || guess.lineDirection === "row" || guess.verticalAlignment === "bottom") {
    settings.showAdvancedStitch = true;
  }
}

/** Put the layout back to the defaults: every page, one column, no overlap, no rotation. */
export function resetStitch() {
  settings.currentPageRange = `1-${settings.pageCount || 1}`;
  settings.currentLineCount = initialSettings.currentLineCount;
  settings.currentLineDirection = initialSettings.currentLineDirection;
  settings.currentVerticalAlignment = initialSettings.currentVerticalAlignment;
  settings.currentHorizontalMargin = initialSettings.currentHorizontalMargin;
  settings.currentVerticalMargin = initialSettings.currentVerticalMargin;
  settings.currentOverlap = initialSettings.currentOverlap;
  settings.pageRotation = initialSettings.pageRotation;
  settings.lineOffsets = {};
}

function prefetchPdfLibs() {
  const load = () => {
    import("jspdf").catch(() => {});
    import("svg2pdf.js").catch(() => {});
  };
  if ("requestIdleCallback" in window) {
    (window as any).requestIdleCallback(load);
  } else {
    setTimeout(load, 3000);
  }
}

export function initEngine(onMessage?: (data: any) => void) {
  if (onMessage) externalHandler = onMessage;
  if (!workerInitialized && typeof window !== "undefined" && typeof Worker !== "undefined") {
    workerInitialized = true;
    mainWorker = new PdfWorker();
    mainWorker.onmessage = (event) => {
      const { type, layers, pageCount, dimensions, pageSizes, styles: incomingStyles } = event.data;
      if (cachedPrepData) {
        if (type === "METADATA") {
          Object.assign(cachedPrepData, { pageCount, dimensions, pageSizes });
          settings.pageCount = pageCount;
          if (settings.currentPageRange === "1-") settings.currentPageRange = `1-${pageCount}`;
          updateRangeDimensions();
        } else if (type === "LAYERS") {
          if (cachedPrepData.layers && layers) {
            cachedPrepData.layers = layers.map((l: any) => {
              const existing = (cachedPrepData!.layers as any[]).find(ex => ex.id === l.id || ex.name === l.name);
              return existing ? { ...l, visible: existing.visible } : l;
            });
          } else {
            cachedPrepData.layers = layers;
            debouncedPersist();
          }
        } else if (type === "STYLES") {
          const existing = cachedPrepData.lineStyles || [];
          const styleMap = new Map<string, any>();
          (incomingStyles || []).forEach((s: any) => {
            const baseId = s.id.includes(":::") ? s.id.split(":::")[0] : s.id;
            const variantArray = Array.isArray(s.variants) ? s.variants : Array.from(s.variants || []);
            const sortedVariants = [...new Set(variantArray)].sort();
            const finalId = `${baseId}:::${sortedVariants.join(";")}`;
            const match = existing.find((ex: any) => ex.id === finalId) || 
                          existing.find((ex: any) => ex.id.startsWith(baseId + ":::"));
            styleMap.set(finalId, {
              ...s,
              id: finalId,
              variants: sortedVariants,
              visible: match ? match.visible : (s.visible ?? true),
              bookmarked: match ? match.bookmarked : (s.bookmarked ?? false),
              fontSizeOverride: match ? match.fontSizeOverride : undefined,
              strokeWidthOverride: match ? match.strokeWidthOverride : undefined,
            });
          });
          existing.forEach((ex: any) => {
            const baseId = ex.id.split(":::")[0].replace("#", "");
            const exists = Array.from(styleMap.keys()).some((k) => k.split(":::")[0].replace("#", "") === baseId);
            if (!exists) {
              styleMap.set(ex.id, ex);
            }
          });
          cachedPrepData.lineStyles = Array.from(styleMap.values());
          isFetchingStyles = false;
          debouncedPersist();
        }
      }
      if (externalHandler) externalHandler(event.data);
    };
  }
  prefetchPdfLibs();
}

export async function persistState() {
  if (!state.currentFileName || !cachedPrepData) return;
  
  const metadata = {
    settings: JSON.parse(JSON.stringify(settings)),
    layers: cachedPrepData.layers ? cachedPrepData.layers.map(l => ({ ...l })) : undefined,
    lineStyles: cachedPrepData.lineStyles ? cachedPrepData.lineStyles.map(s => ({
      ...s,
      variants: Array.isArray(s.variants) ? s.variants : Array.from(s.variants || [])
    })) : undefined,
    pageSizes: cachedPrepData.pageSizes ? cachedPrepData.pageSizes.map(s => ({ ...s })) : undefined,
  };

  const toSave = {
    settings: metadata.settings,
    layers: metadata.layers,
    lineStyles: metadata.lineStyles,
    importSettings: metadata.settings,
    pageSizes: metadata.pageSizes,
  };
  await saveImportSettings(cachedPrepData.fingerprint || cachedPrepData.fileName, toSave);
}

let saveTimeout: number | null = null;
export function debouncedPersist() {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = window.setTimeout(() => persistState(), 1000);
}

export function preRenderPDF(file: File, existingBuffer?: ArrayBuffer) {
  if (cachedPrepData?.fileName === file.name && cachedPrepData.pdfBuffer) return;

  initEngine();
  resetSession(file.name);

  cachedPrepData = {
    fileName: file.name, pdfBuffer: existingBuffer || null, layers: null,
    dimensions: null, pageSizes: null, lineStyles: null, pageCount: 0, svgs: null,
    viewTransform: null,
  };
  if (existingBuffer) {
    currentPdfBuffer = existingBuffer;
  }

  const handleBuffer = async (buf: ArrayBuffer) => {
    if (!cachedPrepData || cachedPrepData.fileName !== file.name) return;
    cachedPrepData.pdfBuffer = buf;
    if (state.currentFileName === file.name) currentPdfBuffer = buf;
    const fingerprint = await computeSourceFingerprint(file);
    if (!cachedPrepData || cachedPrepData.fileName !== file.name) return;
    cachedPrepData.fingerprint = fingerprint;

    const mime = file.type || "application/pdf";
    if (mime === "image/svg+xml") {
      const text = new TextDecoder().decode(buf);
      mainWorker?.postMessage({ type: "GET_SVG_METADATA", svgString: text, mimeType: mime, sessionId: currentSessionId });
    } else {
      mainWorker?.postMessage({ type: "GET_METADATA", pdfBuffer: buf, mimeType: mime, sessionId: currentSessionId });
      mainWorker?.postMessage({ type: "GET_LAYERS", pdfBuffer: buf, mimeType: mime, sessionId: currentSessionId });
    }

    await restoreImportSettings(file.name, fingerprint);
  };

  if (existingBuffer) {
    handleBuffer(existingBuffer);
  } else {
    const reader = new FileReader();
    reader.onload = () => handleBuffer(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  }
}

/** Puts back the import settings the file had last time (stitching, layers, line styles). */
export async function restoreImportSettings(fileName: string, fingerprint?: string) {
  const savedMetadata = await loadImportSettings(fingerprint || fileName) as any;
  if (savedMetadata && cachedPrepData && cachedPrepData.fileName === fileName) {
    const fullFile = { metadata: savedMetadata };
    if (fullFile.metadata) {
      const fileSettings = (fullFile.metadata.importSettings || fullFile.metadata.settings) as any;
      if (fileSettings) {
        Object.assign(settings, fileSettings);
        settings.currentHorizontalMargin = Math.round(settings.currentHorizontalMargin || 0);
        settings.currentVerticalMargin = Math.round(settings.currentVerticalMargin || 0);
        settings.currentOverlap = Math.round(settings.currentOverlap || 0);

        if (settings.pageCount) cachedPrepData.pageCount = settings.pageCount;
        if (settings.pageWidth && settings.pageHeight) {
          cachedPrepData.dimensions = { width: settings.pageWidth, height: settings.pageHeight };
        }
        if (settings.currentOverlap === undefined) {
          settings.currentOverlap = settings.currentHorizontalMargin;
        }
      }
      if (fullFile.metadata.pageSizes) {
        cachedPrepData.pageSizes = fullFile.metadata.pageSizes;
        updateRangeDimensions();
      }
      if (fullFile.metadata.layers) cachedPrepData.layers = fullFile.metadata.layers;
      if (fullFile.metadata.lineStyles) {
        const styleMap = new Map<string, any>();
        (fullFile.metadata.lineStyles || []).forEach((item: any) => {
          if (item.type !== "path" && item.type !== "text" && item.type !== "image" && item.type !== "clip-path") return;
          const migratedId = item.id.replace(/\|/g, "__");
          const baseId = migratedId.includes(":::") ? migratedId.split(":::")[0] : migratedId;
          const variants = Array.isArray(item.variants) ? item.variants : Array.from(item.variants || []);
          const sortedVariants = [...new Set(variants)].sort();
          const finalId = `${baseId}:::${sortedVariants.join(";")}`;
          if (!styleMap.has(finalId)) {
            styleMap.set(finalId, { ...item, id: finalId, variants: sortedVariants, visible: item.visible ?? true });
          }
        });
        cachedPrepData.lineStyles = Array.from(styleMap.values());
        isFetchingStyles = false;
      }
      state.triggerNotify();
    }
  }
}

export function populateStylesFromCurrentSVGs(): boolean {
  if (!cachedPrepData || currentPageSVGs.length === 0) return false;
  const existing = cachedPrepData.lineStyles || [];
  const styleMap = new Map<string, any>();
  existing.forEach((s: any) => {
    styleMap.set(s.id, s);
  });
  let added = false;
  currentPageSVGs.forEach((svg) => {
    if (!svg || svg.includes("Loading...")) return;
    const extracted = extractElementStyles(svg);
    extracted.forEach((s) => {
      const baseId = s.id.includes(":::") ? s.id.split(":::")[0] : s.id;
      const variantArray = Array.isArray(s.variants) ? s.variants : Array.from(s.variants || []);
      const sortedVariants = [...new Set(variantArray)].sort();
      const finalId = `${baseId}:::${sortedVariants.join(";")}`;
      if (!styleMap.has(finalId)) {
        const match = existing.find((ex: any) => ex.id === finalId || ex.id.startsWith(baseId + ":::"));
        styleMap.set(finalId, {
          ...s,
          id: finalId,
          variants: sortedVariants,
          visible: match ? match.visible : (s.visible ?? true),
          bookmarked: match ? match.bookmarked : false,
          fontSizeOverride: match ? match.fontSizeOverride : undefined,
          strokeWidthOverride: match ? match.strokeWidthOverride : undefined,
        });
        added = true;
      }
    });
  });
  if (added || !cachedPrepData.lineStyles) {
    cachedPrepData.lineStyles = Array.from(styleMap.values());
    return true;
  }
  return false;
}

export function isImagePdf(): boolean {
  const styles = cachedPrepData?.lineStyles;
  if (styles && styles.length > 0) {
    const hasImage = styles.some((s: any) => s.type === "image");
    const hasVectorStrokes = styles.some((s: any) => s.type === "path" && Boolean(s.stroke));
    return hasImage && !hasVectorStrokes;
  }
  const svgs = currentPageSVGs.filter((s) => s && !s.includes("Loading..."));
  if (svgs.length === 0) return false;
  const hasImage = svgs.some((s) => /<image[\s>]/i.test(s));
  if (!hasImage) return false;
  return !svgs.some((s) => extractElementStyles(s).some((st) => st.type === "path" && Boolean((st as any).stroke)));
}

export function fetchStyles(refresh: () => void) {
  if (isFetchingStyles || !cachedPrepData) return;
  if (cachedPrepData.lineStyles && cachedPrepData.lineStyles.length > 0) {
    if (externalHandler) externalHandler({ type: "STYLES", styles: cachedPrepData.lineStyles });
    return;
  }

  if (populateStylesFromCurrentSVGs()) {
    refresh();
  }

  if (!currentPdfBuffer) return;

  isFetchingStyles = true;
  const indices = getPageNumbers(settings.currentPageRange, cachedPrepData.pageCount);
  const pages = indices.filter((i) => i !== -1);
  const step = Math.max(1, Math.floor(pages.length / 20));
  const sampled = pages.filter((_, i) => i % step === 0).slice(0, 20);

  mainWorker?.postMessage({
    type: "GET_STYLES", pdfBuffer: currentPdfBuffer,
    pageIndices: sampled, sessionId: currentSessionId
  });
  refresh();
}


export function triggerExport(
  enabledLayers: number[] | null,
  disabledStyleIds: string[],
  format?: "pdf" | "svg",
  stitch: boolean = true,
  fileName?: string,
  /** Paths to leave out of the export; defaults to the ones hidden in the Paths tab. */
  deletedElementIds: string[] = settings.deletedElementIds || []
) {
  if (!currentPdfBuffer) return;

  const styleOverrides: Record<string, { fontSize?: number; strokeWidth?: number }> = {};
  if (cachedPrepData?.lineStyles) {
    cachedPrepData.lineStyles.forEach((s: any) => {
      if (s.fontSizeOverride !== undefined || s.strokeWidthOverride !== undefined) {
        styleOverrides[s.id.split(":::")[0].replace("#", "")] = {
          fontSize: s.fontSizeOverride,
          strokeWidth: s.strokeWidthOverride,
        };
      }
    });
  }

  const bufferCopy = currentPdfBuffer.slice(0);
  mainWorker?.postMessage({
    type: "EXPORT", pdfBuffer: bufferCopy, format: format || settings.exportFormat,
    enabledLayers, disabledStyleIds, deletedElementIds, cols: settings.currentLineCount,
    marginPtX: settings.currentHorizontalMargin, marginPtY: settings.currentVerticalMargin, pageRange: settings.currentPageRange,
    lineDirection: settings.currentLineDirection, verticalAlignment: settings.currentVerticalAlignment,
    stitch, fileName: fileName || state.currentFileName.replace(/\.[^/.]+$/, ""),
    gridDimensions: cachedPrepData?.dimensions,
    styleOverrides,
    pageRotation: settings.pageRotation || 0,
    lineOffsets: settings.lineOffsets || {},
  }, [bufferCopy]);
}

export function resetSession(fileName: string) {
  incrementSession();
  currentPageSVGs.length = 0;
  cachedPrepData = null;
  currentPdfBuffer = null;
  Object.assign(settings, initialSettings);
  settings.lineOffsets = {};
  settings.deletedElementIds = [];
  settings.elementOverrides = {};
  settings.currentPageRange = "1-";
}

function incrementSession() {
  currentSessionId++;
  defaultPool.clearQueue();
}

export function updateCurrentSVGs(svgs: string[]) {
  currentPageSVGs.length = 0;
  currentPageSVGs.push(...svgs);
}

export function setPdfBuffer(buf: ArrayBuffer) { currentPdfBuffer = buf; }
export function postToWorker(msg: any) { mainWorker?.postMessage(msg); }
export function setCachedPrepData(data: ImportCache | null) { cachedPrepData = data; }

/** The layers to show, the line styles to hide and the size overrides for a render of the current pattern. */
function getRenderFilters() {
  const layers = cachedPrepData?.layers || [];
  const enabledLayers: number[] | null = layers.length > 0
    ? layers.filter((l: any) => l.visible !== false).flatMap((l: any) => Array.isArray(l.indices) ? l.indices : [l.id])
    : null;
  const lineStyles: any[] = cachedPrepData?.lineStyles || [];
  const disabledStyleIds: string[] = lineStyles.filter((s) => s.visible === false).map((s) => s.id);
  const styleOverrides: Record<string, { fontSize?: number; strokeWidth?: number }> = {};
  for (const s of lineStyles) {
    if (s.fontSizeOverride !== undefined || s.strokeWidthOverride !== undefined) {
      styleOverrides[s.id.split(":::")[0].replace("#", "")] = {
        fontSize: s.fontSizeOverride,
        strokeWidth: s.strokeWidthOverride,
      };
    }
  }
  return { enabledLayers, disabledStyleIds, styleOverrides };
}

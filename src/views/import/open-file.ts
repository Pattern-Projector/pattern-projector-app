/** Reading the file being imported, and asking the worker about it. */
import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { openingText } from "@/lib/opening";
import { state } from "@/state";
import { t } from "@/lib/i18n";
import { getPageNumbers } from "@/lib/pagination";
import { sniffMimeType } from "@/lib/file-utils";
import * as Engine from "@/views/import/engine";
import type { ImportViewState } from "./view-state";

// Kept between renders: the view is drawn again while a file is still being read.
let isReadingFile = false;

export const isFileBeingRead = () => isReadingFile;

interface OpenFileContext {
  vs: ImportViewState;
  showStatus: (text: string) => void;
  /** Shows an SVG, which can be drawn before the worker has answered. */
  showSvg: () => void;
  /** Called when the same file is shown again. */
  onReopen: () => void;
  triggerRender: () => void;
  onNewFile: () => void;
  /** Called when the file can't be read, or the worker never answers about it. */
  onFailed: () => void;
}

/** How long to wait for the worker to say what's in a file before giving up on it. */
const METADATA_TIMEOUT_MS = 60_000;

/** Starts reading a new file, or carries on with the one already read. */
export function openImportFile({ vs, showStatus, showSvg, onReopen, triggerRender, onNewFile, onFailed }: OpenFileContext) {
  const { settings } = Engine;
  const transform = { zoom: vs.zoomScale, x: vs.panX, y: vs.panY };

  const startWorkerTasks = (buf: ArrayBuffer) => {
    if (!Engine.cachedPrepData) {
      Engine.setCachedPrepData({
        fileName: state.currentFileName, pdfBuffer: buf, layers: null,
        dimensions: null, lineStyles: null, pageCount: 0, svgs: null,
        viewTransform: transform,
      });
    }

    let actualMime = sniffMimeType(buf) || "application/pdf";
    vs.mime = actualMime;

    if (actualMime === "image/svg+xml") {
      const text = new TextDecoder().decode(buf);
      Engine.postToWorker({ type: "GET_SVG_METADATA", svgString: text, mimeType: actualMime, sessionId: Engine.currentSessionId });
    } else {
      Engine.postToWorker({ type: "GET_METADATA", pdfBuffer: buf, mimeType: actualMime, sessionId: Engine.currentSessionId });
    }
    Engine.postToWorker({ type: "GET_LAYERS", pdfBuffer: buf, mimeType: actualMime, sessionId: Engine.currentSessionId });

    // A file the worker can't make sense of may never answer.
    const sessionId = Engine.currentSessionId;
    window.setTimeout(() => {
      if (sessionId === Engine.currentSessionId && state.view === "import" && !Engine.cachedPrepData?.pageCount) onFailed();
    }, METADATA_TIMEOUT_MS);
  };

  const isNewFile = state.fileData && Engine.cachedPrepData?.fileName !== state.currentFileName;

  if (isNewFile) {
    onNewFile();
    if (isReadingFile) {
      showStatus(openingText(state.currentFileName));
    } else {
      isReadingFile = true;
      if (state.fileData) {
        const fileToProcess = state.fileData instanceof File ? state.fileData : new File([state.fileData], state.currentFileName, { type: state.fileData.type });
        Engine.resetSession(state.currentFileName);
        Engine.setCachedPrepData({
          fileName: state.currentFileName,
          pdfBuffer: null,
          layers: null,
          pageCount: 0,
          lineStyles: null,
          dimensions: null,
          svgs: null,
          viewTransform: null,
        });

        const reader = new FileReader();
        reader.onerror = () => { isReadingFile = false; onFailed(); };
        reader.onload = () => {
          isReadingFile = false;
          const buf = reader.result as ArrayBuffer;
          let actualMime = sniffMimeType(buf) || "application/pdf";
          vs.mime = actualMime;

          if (actualMime === "image/svg+xml") {
            const text = new TextDecoder().decode(buf);
            Engine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: new ArrayBuffer(0), layers: null, pageCount: 1, lineStyles: null, dimensions: { width: 1000, height: 1000 }, svgs: [text], viewTransform: transform });
            const parser = new DOMParser(), doc = parser.parseFromString(text, "image/svg+xml"), svgEl = doc.querySelector("svg");
            if (!svgEl || doc.querySelector("parsererror")) {
              onFailed();
              return;
            }
            if (svgEl && Engine.cachedPrepData) {
              const vb = svgEl.viewBox.baseVal;
              let w = vb.width || 1000;
              let h = vb.height || 1000;
              w = parseSvgLengthToPixels(svgEl.getAttribute("width"), w);
              h = parseSvgLengthToPixels(svgEl.getAttribute("height"), h);
              Engine.cachedPrepData.dimensions = { width: w, height: h };
            }
            Engine.updateCurrentSVGs([text]);
            showSvg();
            Engine.setPdfBuffer(buf);
            startWorkerTasks(buf);
          } else {
            Engine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: buf, layers: null, pageCount: 0, lineStyles: null, dimensions: null, svgs: null, viewTransform: null });
            Engine.setPdfBuffer(buf);
            startWorkerTasks(buf);
          }
          // The settings this file had last time it was imported.
          void Engine.restoreImportSettings(state.currentFileName);
        };
        reader.readAsArrayBuffer(fileToProcess);
        showStatus(t("Common.loading"));
      } else {
        isReadingFile = false;
      }
    }
  } else if (Engine.currentPdfBuffer) {
    onReopen();
    if (!Engine.cachedPrepData?.pageCount || !Engine.cachedPrepData?.layers) {
      startWorkerTasks(Engine.currentPdfBuffer);
    }
    const expectedPages = getPageNumbers(settings.currentPageRange, Engine.cachedPrepData?.pageCount || 1, settings.currentLineCount).length;
    if (Engine.currentPageSVGs.length !== expectedPages && Engine.cachedPrepData?.pageCount) {
      triggerRender();
    }
  }
}

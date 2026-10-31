import { state, type ViewMode } from "@/state";
import { saveFileToIDB } from "@/lib/storage";
import MupdfWorker from "@/worker/mupdf-worker.ts?worker";
import { preRenderPDF, resetSession } from "@/views/import/engine";

export function sniffMimeType(buf: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buf.slice(0, 12));
  const sig = Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
  if (sig.startsWith("25504446")) {
    return "application/pdf";
  } else {
    const textPrefix = new TextDecoder().decode(new Uint8Array(buf.slice(0, 2048)));
    if (textPrefix.includes("%PDF-")) {
      return "application/pdf";
    }
    if (/<svg/i.test(textPrefix)) {
      return "image/svg+xml";
    }
  }
  return null;
}

export async function getPDFThumbnail(file: File): Promise<string> {
  return new Promise((resolve) => {
    const tempWorker = new MupdfWorker();
    let timeoutId: number | null = null;
    
    const cleanup = (result: string) => {
      if (timeoutId) clearTimeout(timeoutId);
      tempWorker.terminate();
      resolve(result);
    };

    timeoutId = window.setTimeout(() => {
      cleanup("");
    }, 10000); // 10 second timeout

    tempWorker.onmessage = (e) => {
      if (e.data.type === "THUMBNAIL") cleanup(e.data.svg);
      else if (e.data.type === "ERROR") cleanup("");
    };
    
    tempWorker.onerror = () => {
      cleanup("");
    };

    file
      .arrayBuffer()
      .then((buf) => {
        tempWorker.postMessage({ type: "GET_THUMBNAIL", pdfBuffer: buf });
      })
      .catch(() => cleanup(""));
  });
}

export async function getImageThumbnail(file: File): Promise<string> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const MAX_SIZE = 200;
      let width = img.naturalWidth; // also prefer naturalWidth/naturalHeight
      let height = img.naturalHeight;

      if (width > height) {
        if (width > MAX_SIZE) {
          height *= MAX_SIZE / width;
          width = MAX_SIZE;
        }
      } else {
        if (height > MAX_SIZE) {
          width *= MAX_SIZE / height;
          height = MAX_SIZE;
        }
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(img, 0, 0, width, height);

      URL.revokeObjectURL(url); // ✅ safe to revoke now — drawing is done
      resolve(canvas.toDataURL("image/webp", 0.7));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve("");
    };
    img.src = url;
  });
}

async function convertImageBlobToSvg(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width || 1000;
      const h = img.naturalHeight || img.height || 1000;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")?.drawImage(img, 0, 0);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
      URL.revokeObjectURL(url);
      resolve(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}pt" height="${h}pt">\n  <image href="${dataUrl}" x="0" y="0" width="${w}" height="${h}" />\n</svg>`
      );
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export async function handleFileSelection(
  file: File,
  reRenderCallback: () => void,
  switchView: boolean = true
) {
  state.isLoading = true;
  state.currentSvg = "";
  reRenderCallback();

  // Reset the engine's session data for the previous file
  resetSession(file.name);

  if (state.fileHandle && state.fileHandle.name !== file.name) {
    state.fileHandle = null;
  }

  // Read file into memory once so iPadOS clearing <input>.value or revoking file handles cannot invalidate later reads
  let fullBuf: ArrayBuffer | null = null;
  let headerBuf: ArrayBuffer | null = null;
  try {
    fullBuf = await file.arrayBuffer();
    headerBuf = fullBuf.slice(0, 2048);
  } catch (err) {
    try {
      headerBuf = await file.slice(0, 2048).arrayBuffer();
    } catch (e2) {
      console.warn("Could not read file header:", e2);
    }
  }
  const realMimeType = (headerBuf ? sniffMimeType(headerBuf) : null) || file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
  let trueFile = new File([fullBuf || file], file.name, { type: realMimeType, lastModified: file.lastModified });
  const isPdf = realMimeType === "application/pdf" || trueFile.type.includes("pdf");
  const isImage = !isPdf && ((realMimeType.startsWith("image/") && !realMimeType.includes("svg")) || /\.(png|jpe?g|webp|gif)$/i.test(file.name));

  if (isImage) {
    try {
      const svgString = await convertImageBlobToSvg(trueFile);
      const baseName = file.name.replace(/\.[^/.]+$/, "");
      const svgBytes = new TextEncoder().encode(svgString);
      fullBuf = svgBytes.buffer;
      trueFile = new File([svgBytes], `${baseName}.svg`, { type: "image/svg+xml", lastModified: Date.now() });
      state.currentSvg = svgString;
    } catch (err) {
      console.error("Failed to convert image to SVG:", err);
    }
  }

  // 1. Save to IDB immediately (without waiting for thumbnail)
  // Only save if it's not a PDF, because PDFs are meant to be imported to SVG
  let savedFile;
  if (isPdf) {
    savedFile = {
      id: "temp",
      name: trueFile.name,
      mimeType: trueFile.type,
      lastOpened: Date.now(),
      data: trueFile
    };
  } else {
    savedFile = await saveFileToIDB(trueFile, state.currentSvg || undefined);
  }

  // 2. Update state so buttons/tools are available right away
  state.fileData = savedFile.data;
  state.currentFileName = savedFile.name;
  state.thumbnail = savedFile.thumbnail || state.currentSvg || "";
  state.isLoading = false;

  if (state.view === "info") {
    state.view = "load";
  }

  // 3. Trigger background rendering for Import view immediately if it's a PDF
  if (isPdf) {
    preRenderPDF(trueFile, fullBuf || undefined);
  }

  // 4. Auto-route: if SVG, set currentSvg and route to project; otherwise route to import
  if (trueFile.type.includes("svg") || trueFile.name.toLowerCase().endsWith(".svg")) {
    if (!state.currentSvg) {
      try {
        state.currentSvg = fullBuf ? new TextDecoder().decode(fullBuf) : await trueFile.text();
      } catch (err) {
        console.warn("Failed to read SVG text:", err);
      }
    }
    if (switchView) state.view = "project";
  } else {
    if (switchView) state.view = "import";
  }
  reRenderCallback();

  // 5. Kick off background thumbnail generation if missing (for non-PDF files saved to IDB)
  if (!isPdf && !state.thumbnail) {
    state.isThumbnailLoading = true;
    reRenderCallback();

    let thumbnail = "";
    if (trueFile.type.includes("svg")) {
      thumbnail = state.currentSvg || (fullBuf ? new TextDecoder().decode(fullBuf) : await trueFile.text().catch(() => ""));
    } else if (trueFile.type.startsWith("image/")) {
      thumbnail = await getImageThumbnail(trueFile);
    }

    // Only update if the user hasn't switched files in the meantime
    if (state.currentFileName === trueFile.name) {
      state.thumbnail = thumbnail;
      state.isThumbnailLoading = false;
      await saveFileToIDB(trueFile, thumbnail);
      reRenderCallback();
    }
  }
}

/**
 * Determines whether a given view is supported for a specific file name.
 */
export function isViewSupported(view: ViewMode | "calibrate", fileName?: string, mimeType?: string): boolean {
  if (view === "load" || view === "info") return true;
  
  if (!fileName && !mimeType) return false;
  
  const lowerName = fileName?.toLowerCase() || "";
  const isPDF = mimeType ? mimeType.includes("pdf") : lowerName.endsWith(".pdf");
  const isSVG = mimeType ? mimeType.includes("svg") : lowerName.endsWith(".svg");
  const isImage = mimeType 
    ? (mimeType === "image/png" || mimeType === "image/jpeg" || mimeType === "image/jpg")
    : (lowerName.endsWith(".png") || lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg"));

  switch (view) {
    case "import":
      return isPDF || isImage;
    case "project":
    case "calibrate":
      return isSVG;
    default:
      return false;
  }
}

/**
 * Returns a list of supported file types for a specific view mode.
 */
export function getSupportedFileTypesList(view: ViewMode | "calibrate"): string[] {
  switch (view) {
    case "import":
      return ["PDF", "Image"];
    case "project":
    case "calibrate":
      return ["PDF", "SVG", "Image"];
    default:
      return [];
  }
}



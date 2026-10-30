/// <reference lib="webworker" />
import { handlePdfMessage } from "./pdf-actions";
import { handleSvgMessage } from "./svg-actions";

/**
 * Detects the document format from the buffer signature.
 * Returns format strings recognizable by MuPDF's openDocument.
 */
function getMuPDFFormat(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer.slice(0, 12));
  const signature = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (signature.startsWith("25504446")) return "pdf";
  if (signature.startsWith("89504e47")) return "png";
  if (signature.startsWith("ffd8ff")) return "jpeg";
  if (signature.startsWith("47494638")) return "gif";
  if (signature.startsWith("52494646") && signature.endsWith("57454250"))
    return "webp";

  // Stricter SVG check: must find <svg tag early, and NOT be a PDF
  const text = new TextDecoder().decode(new Uint8Array(buffer.slice(0, 2048)));
  const isPDF = text.includes("%PDF-");
  if (!isPDF && /<svg/i.test(text)) return "svg";

  return "pdf";
}

function normalizeFormat(mime: string): string | undefined {
  if (!mime) return undefined;
  if (mime.includes("pdf")) return "pdf";
  if (mime.includes("svg")) return "svg";
  if (mime.includes("png")) return "png";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpeg";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("webp")) return "webp";
  return mime;
}

const ctx: Worker = self as any;
let mupdf: any = null;

self.onmessage = async (event) => {
  const { pdfBuffer: buffer, mimeType: providedMimeType } = event.data;
  const srcFormat = normalizeFormat(providedMimeType) || getMuPDFFormat(buffer);

  try {
    if (srcFormat === "svg") {
      handleSvgMessage(ctx as any, event.data);
      return;
    }

    if (!mupdf) {
      mupdf = await import("mupdf");
    }

    handlePdfMessage(ctx as any, mupdf, srcFormat, event.data);
  } catch (error) {
    console.error("[Worker] Error handling message:", error);
    ctx.postMessage({ type: "ERROR", error: (error as Error).message });
  }
};

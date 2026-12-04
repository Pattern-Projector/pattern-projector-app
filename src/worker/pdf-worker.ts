/// <reference lib="webworker" />
// First, so pdf.js finds what it needs on older Safari.
import "./older-safari";
import { handlePdfMessage } from "./pdf-actions";
import { handleSvgMessage } from "./svg-actions";

/**
 * Detects the document format from the buffer signature.
 * Returns the format string the PDF engine expects ("pdf", "png", …).
 */
function detectFormat(buffer: ArrayBuffer): string {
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
  const lower = mime.toLowerCase();
  if (lower.includes("pdf")) return "pdf";
  if (lower.includes("svg")) return "svg";
  if (lower.includes("png")) return "png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpeg";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("webp")) return "webp";
  return undefined;
}

const ctx: Worker = self as any;

// Messages are handled one at a time, in order: rendering is async now, and a slow page must not
// let a later request's reply overtake an earlier one.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (event) => {
  queue = queue.then(() => handle(event)).catch(() => {});
};

async function handle(event: MessageEvent) {
  const { pdfBuffer: buffer, mimeType: providedMimeType, requestId } = event.data;
  const replyCtx = {
    postMessage(msg: any, transfer?: Transferable[]) {
      const payload = requestId !== undefined ? { ...msg, requestId } : msg;
      if (transfer) {
        ctx.postMessage(payload, transfer);
      } else {
        ctx.postMessage(payload);
      }
    },
  };

  try {
    const srcFormat = normalizeFormat(providedMimeType) || (buffer ? detectFormat(buffer) : "pdf");

    if (srcFormat === "svg") {
      handleSvgMessage(replyCtx, event.data);
      return;
    }

    if (!buffer || buffer.byteLength === 0) {
      // An empty file would otherwise never answer, and the import view would wait for it.
      if (event.data?.type === "GET_METADATA") throw new Error("The file is empty");
      return;
    }

    await handlePdfMessage(replyCtx, srcFormat, event.data);
  } catch (error) {
    console.error("[Worker] Error handling message:", error);
    const msg = error instanceof Error ? error.message : String(error);
    replyCtx.postMessage({
      type: "ERROR",
      error: msg,
      message: msg,
      requestType: event.data?.type,
      sessionId: event.data?.sessionId,
    });
  }
}

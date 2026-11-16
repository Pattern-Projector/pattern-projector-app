import { state, type ViewMode } from "@/state";
import {
  findProjectByHandle,
  findProjectByNativeRef,
  generateProjectId,
  getProject,
  getProjectWithContent,
  saveProject,
  type ProjectRecord,
} from "@/lib/storage";
import { readPatternBlock } from "@/lib/pattern-block";
import { preRenderPDF, resetSession } from "@/views/import/engine";

export function sniffMimeType(buf: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buf.slice(0, 12));
  const sig = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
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

/** Whether a file name is a photo (not a PDF or SVG): those are imported with Calibrate and Enhance. */
export function isRasterImageName(name: string | undefined | null): boolean {
  return !!name && /\.(png|jpe?g|webp|gif)$/i.test(name);
}

export async function handleFileSelection(
  file: File,
  reRenderCallback: () => void,
  switchView: boolean = true,
  options?: { handle?: FileSystemFileHandle; nativeRef?: string; projectId?: string },
) {
  state.isLoading = true;
  state.currentSvg = "";
  reRenderCallback();

  // Reset the engine's session data for the previous file
  resetSession(file.name);

  // Read file into memory once so iPadOS clearing <input>.value or revoking file handles cannot invalidate later reads
  let fullBuf: ArrayBuffer | null = null;
  let headerBuf: ArrayBuffer | null = null;
  try {
    fullBuf = await file.arrayBuffer();
    headerBuf = fullBuf.slice(0, 2048);
  } catch {
    try {
      headerBuf = await file.slice(0, 2048).arrayBuffer();
    } catch (e2) {
      console.warn("Could not read file header:", e2);
    }
  }
  const realMimeType =
    (headerBuf ? sniffMimeType(headerBuf) : null) ||
    file.type ||
    (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
  const trueFile = new File([fullBuf || file], file.name, {
    type: realMimeType,
    lastModified: file.lastModified,
  });
  const isPdf = realMimeType === "application/pdf" || trueFile.type.includes("pdf");
  const isImage =
    !isPdf &&
    ((realMimeType.startsWith("image/") && !realMimeType.includes("svg")) ||
      /\.(png|jpe?g|webp|gif)$/i.test(file.name));

  if (isPdf || isImage) {
    state.currentProjectId = null;
    state.fileData = trueFile;
    state.currentFileName = trueFile.name;
    state.thumbnail = "";
    state.isLoading = false;

    if (state.view === "info") {
      state.view = "load";
    }
    if (isPdf) {
      preRenderPDF(trueFile, fullBuf || undefined);
    }
    if (switchView) state.view = "import";
    reRenderCallback();
    return;
  }

  // SVG pattern: match existing project by explicit id or same FileSystemFileHandle, else create a new project.
  const svgText = fullBuf ? new TextDecoder().decode(fullBuf) : await trueFile.text().catch(() => "");
  const encoded = fullBuf ?? new TextEncoder().encode(svgText).buffer;

  let existing: ProjectRecord | undefined;
  let keepActiveCopy = false;
  if (options?.projectId) {
    existing = await getProject(options.projectId);
  } else if (options?.handle) {
    existing = await findProjectByHandle(options.handle);
  } else if (options?.nativeRef) {
    existing = await findProjectByNativeRef(options.nativeRef);
  }

  const block = readPatternBlock(svgText);
  if (!existing && block?.id) {
    const byEmbeddedId = await getProject(block.id);
    if (byEmbeddedId && !byEmbeddedId.home) {
      // A downloaded copy coming back to its active project.
      if (typeof block.revision === "number" && block.revision < byEmbeddedId.revision) {
        const { createModal } = await import("@/components/modal");
        const { el } = await import("@/lib/dom");
        const { t } = await import("@/lib/i18n");
        const choice = await new Promise<"active" | "file">((resolve) => {
          let settled = false;
          const finish = (c: "active" | "file") => {
            if (settled) return;
            settled = true;
            modal.close();
            resolve(c);
          };
          const modal = createModal({
            title: t("Files.olderCopyTitle"),
            body: t("Files.olderCopyBody").replace("{name}", byEmbeddedId.name),
            onClose: () => {
              if (!settled) {
                settled = true;
                resolve("active");
              }
            },
            actions: [
              el("button", { type: "button", class: "btn-ghost", onclick: () => finish("file") }, [
                t("Files.openThisFile"),
              ]),
              el("button", { type: "button", class: "btn-primary", onclick: () => finish("active") }, [
                t("Files.keepActiveCopy"),
              ]),
            ],
          });
        });
        if (choice === "active") {
          keepActiveCopy = true;
        }
      }
      existing = byEmbeddedId;
    }
  }

  const now = Date.now();
  const id = existing?.id || generateProjectId();
  if (!existing) {
    const { makeRoomForProject } = await import("@/lib/save");
    const hasRoom = await makeRoomForProject(id);
    if (!hasRoom) {
      state.isLoading = false;
      reRenderCallback();
      return;
    }
  }

  let finalSvgText = svgText;
  let finalEncoded = encoded;
  // The card's preview is drawn when the cards are shown (see the load view).
  const finalThumb = existing?.thumbnail || "";
  if (keepActiveCopy && existing) {
    const active = await getProjectWithContent(existing.id);
    if (active) {
      finalSvgText = new TextDecoder().decode(active.data);
      finalEncoded = active.data;
    }
  }

  const revision = existing ? existing.revision : 1;
  const homeFromOpen = options?.handle
    ? {
        fileName: trueFile.name,
        savedRevision: revision,
        fileLastModified: trueFile.lastModified,
        handle: options.handle,
      }
    : options?.nativeRef
      ? {
          fileName: trueFile.name,
          savedRevision: revision,
          fileLastModified: trueFile.lastModified,
          nativeRef: options.nativeRef,
        }
      : undefined;

  const record: ProjectRecord = existing
    ? {
        ...existing,
        name: keepActiveCopy ? existing.name : trueFile.name,
        lastOpenedAt: now,
        bytes: finalEncoded.byteLength,
        thumbnail: finalThumb,
        // The file's own pattern may differ from the one the preview was drawn from.
        thumbnailRevision: keepActiveCopy ? existing.thumbnailRevision : undefined,
        home: homeFromOpen ?? existing.home,
      }
    : {
        id,
        name: trueFile.name,
        lastOpenedAt: now,
        revision,
        bytes: finalEncoded.byteLength,
        thumbnail: finalThumb,
        home: homeFromOpen,
      };

  await saveProject(record, finalEncoded);

  state.currentProjectId = id;
  state.fileData = new File([finalEncoded], record.name, { type: "image/svg+xml", lastModified: now });
  state.currentFileName = record.name;
  state.currentSvg = finalSvgText;
  state.thumbnail = finalThumb;
  state.isLoading = false;

  if (state.view === "info") {
    state.view = "load";
  }

  if (switchView) state.view = "load";
  reRenderCallback();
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
    ? mimeType === "image/png" || mimeType === "image/jpeg" || mimeType === "image/jpg"
    : lowerName.endsWith(".png") || lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg");

  switch (view) {
    case "import":
      return isPDF || isImage;
    case "edit":
      // Patterns (SVG): a PDF or photo is imported to one first.
      return isSVG;
    case "project":
    case "calibrate":
      // A photo can be projected as it is, without a size (see the image import's "Use without a size").
      return isSVG || isImage;
    default:
      return false;
  }
}

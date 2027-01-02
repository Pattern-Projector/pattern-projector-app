import { setSessionCalibration } from "@/lib/calibration-session";
import { state } from "@/state";
import { renderButton } from "@/components/button";
import {
  findProjectByHandle,
  findProjectByNativeRef,
  generateProjectId,
  getProject,
  getProjectWithContent,
  saveProject,
  type ProjectRecord,
} from "@/lib/storage";
import { hashBytes } from "@/lib/hash";
import { isProjectInFile } from "@/lib/save-status";
import { readPatternBlock } from "@/lib/pattern-block";
import { guessSvgPerInch, setSvgPerInch, svgSizeIsUncertain } from "@/lib/svg-scale";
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
  return !!name && /\.(png|jpe?g|gif)$/i.test(name);
}

/**
 * An SVG at its real size. A file that doesn't say how big it is (Affinity and Illustrator save 72
 * to the inch, not 96): asks the first time, then the answer is kept with the pattern. Patterns
 * saved by this app already carry their real size (unless opened and re-exported from
 * Affinity/Illustrator).
 */
export async function sizeSvg(svgText: string, svgPerInch?: number): Promise<{ text: string; svgPerInch?: number }> {
  if (!svgSizeIsUncertain(svgText)) return { text: svgText, svgPerInch };
  if (!svgPerInch) {
    const fromExternalVectorApp = /affinity\.studio|serif\.com|Adobe Illustrator/i.test(svgText.slice(0, 4000));
    const fromThisApp = !!readPatternBlock(svgText) && !fromExternalVectorApp;
    // Inkscape always works at 96 to the inch, so there's nothing to ask. (Files saved by this app
    // carry Inkscape's namespace, but not its version.)
    const fromInkscape = /inkscape:version\s*=/.test(svgText.slice(0, 4000));
    if (!fromThisApp && !fromInkscape) {
      const { askSvgPerInch } = await import("@/components/svg-scale-modal");
      svgPerInch = await askSvgPerInch(svgText, guessSvgPerInch(svgText));
    }
  }
  return { text: svgPerInch ? setSvgPerInch(svgText, svgPerInch) : svgText, svgPerInch };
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
  const isWebp = realMimeType === "image/webp" || /\.webp$/i.test(file.name);
  if (isWebp) {
    state.isLoading = false;
    reRenderCallback();
    return;
  }
  const isPdf = realMimeType === "application/pdf" || trueFile.type.includes("pdf");
  const isImage =
    !isPdf &&
    ((realMimeType.startsWith("image/") && !realMimeType.includes("svg")) ||
      /\.(png|jpe?g|gif)$/i.test(file.name));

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
              renderButton({ variant: "ghost", text: t("Files.openThisFile"), onclick: () => finish("file") }),
              renderButton({ variant: "primary", text: t("Files.keepActiveCopy"), onclick: () => finish("active") }),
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
  // Picked again while it has changes here that aren't in the file: they aren't lost without asking.
  const pickedAgain = !!existing?.home && !options?.projectId;
  if (pickedAgain && existing && !isProjectInFile(existing)) {
    const { askWhichVersion } = await import("@/lib/newest-version");
    keepActiveCopy = (await askWhichVersion(trueFile.name)) === "mine";
  }

  const sized = keepActiveCopy ? { text: svgText, svgPerInch: existing?.svgPerInch } : await sizeSvg(svgText, existing?.svgPerInch);
  const { svgPerInch } = sized;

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

  let finalSvgText = sized.text;
  let finalEncoded = sized.text === svgText ? encoded : new TextEncoder().encode(sized.text).buffer;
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
  const openedFrom = options?.handle ? { handle: options.handle } : options?.nativeRef ? { nativeRef: options.nativeRef } : null;
  // Keeping the version here leaves it as it was: not in its file yet.
  const homeFromOpen = openedFrom && !(pickedAgain && keepActiveCopy)
    ? {
        fileName: trueFile.name,
        savedRevision: revision,
        fileLastModified: trueFile.lastModified,
        fileHash: await hashBytes(new Uint8Array(encoded)),
        ...openedFrom,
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
        svgPerInch,
      }
    : {
        id,
        name: trueFile.name,
        lastOpenedAt: now,
        revision,
        bytes: finalEncoded.byteLength,
        thumbnail: finalThumb,
        home: homeFromOpen,
        // Opened from a file it can't write back to (Safari, Firefox): it's in that file until
        // it's changed, so closing it doesn't ask.
        exportedRevision: homeFromOpen ? undefined : revision,
        svgPerInch,
      };

  await saveProject(record, finalEncoded);

  // Opened while another pattern was being projected (from Files, say): its calibration is checked too.
  setSessionCalibration(null);
  state.currentProjectId = id;
  state.fileData = new File([finalEncoded], record.name, { type: "image/svg+xml", lastModified: now });
  state.currentFileName = record.name;
  state.currentSvg = finalSvgText;
  state.thumbnail = finalThumb;
  state.isLoading = false;

  if (state.view === "info") {
    state.view = "load";
  }

  reRenderCallback();
  if (switchView) {
    // Straight into the mode it was opened for (Edit or Project), not back to the library.
    const { consumePendingImportTarget, defaultOpenMode, openPatternMode } = await import("@/lib/navigation");
    await openPatternMode(consumePendingImportTarget() ?? defaultOpenMode(record.name));
  }
}

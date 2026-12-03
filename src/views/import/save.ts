/**
 * Leaving the import view with a pattern: saving it (then opening it), printing it, and offering
 * to save before leaving any other way.
 */
import { state } from "@/state";
import { t, tCount } from "@/lib/i18n";
import { showToast } from "@/lib/dom";
import * as Engine from "@/views/import/engine";
import { invalidateLoadViewCache } from "@/views/load";
import { askSaveBeforeExit, savePattern } from "@/lib/save";
import { isProjectInFile } from "@/lib/save-status";
import { deleteProject, getProject } from "@/lib/storage";
import { openPatternMode, setPendingImportTarget } from "@/lib/navigation";
import { convertSvgsToPdf, removeHiddenSvgElements } from "@/lib/pdf-export";
import { tagLayersInSvg } from "@/lib/pattern-layers";
import { embedImportEdits } from "@/views/project/edits";
import type { ImportViewState } from "./view-state";

/** The active project this import was saved as, so saving again updates it. */
let savedProjectId: string | null = null;
let savedProjectSource = "";

/** Called as the view is drawn: another pattern has its own project to save to. */
export function trackSavedProject() {
  if (savedProjectSource !== state.currentFileName) {
    // Another pattern: an SVG that's already an active project keeps saving to that project.
    savedProjectSource = state.currentFileName;
    savedProjectId = state.currentProjectId;
  }
}

interface SaveContext {
  vs: ImportViewState;
  showStatus: (text: string) => void;
  hideStatus: () => void;
  isReadingFile: () => boolean;
}

export function createSaveActions({ vs, showStatus, hideStatus, isReadingFile }: SaveContext) {
  const { settings } = Engine;

  const handleExportResult = async (data: any) => {
    let exportData = data.data;
    const lineStyles = Engine.cachedPrepData?.lineStyles || [];
    let decodedSvgString: string | null = null;
    /** Hidden layers too big to keep in the file. */
    const leftOut: string[] = [];
    if (data.format === "svg" && exportData) {
      decodedSvgString = new TextDecoder().decode(exportData);
      const hiddenLayerNames = (Engine.cachedPrepData?.layers || [])
        .filter((l: any) => l.visible === false)
        .map((l: any) => String(l.name || ""));
      decodedSvgString = tagLayersInSvg(decodedSvgString, hiddenLayerNames, { leftOut });
      // Styles and paths hidden here stay in the file, hidden, so the project view can show them.
      decodedSvgString = embedImportEdits(
        decodedSvgString,
        lineStyles.filter((s: any) => s.type !== "image"),
        settings.deletedElementIds || []
      );
      exportData = new TextEncoder().encode(decodedSvgString ?? "");
    } else if (data.isSvgIntermediate) {
      showStatus(t("Import.finalizing"));
      let svgInput = data.svgs || data.svg;
      // Take hidden styles and paths out for real: svg2pdf.js ignores the CSS that hides them.
      const hiddenStyleIds = lineStyles.filter((s: any) => s.visible === false).map((s: any) => String(s.id));
      const hiddenPathIds = settings.deletedElementIds || [];
      const stripHidden = (svg: string) => removeHiddenSvgElements(svg, hiddenStyleIds, hiddenPathIds);
      svgInput = Array.isArray(svgInput) ? svgInput.map(stripHidden) : stripHidden(svgInput);
      exportData = await convertSvgsToPdf(svgInput, data.dimensions.width, data.dimensions.height, data.fileName);
    }
    const fileName = `${data.fileName || "pattern"}.${data.format}`;

    if (data.format === "pdf") {
      const blob = new Blob([exportData], { type: "application/pdf" });
      const { downloadBlob } = await import("@/lib/pdf-export");
      await downloadBlob(blob, fileName);
      vs.afterSaveTarget = null;
      hideStatus();
      showToast(t("Files.downloaded").replace("{name}", fileName));
      return;
    }

    const svgText = decodedSvgString ?? new TextDecoder().decode(exportData);
    // Save writes the pattern's file: it asks where the first time, then saves there. Without a
    // file picker (Safari, Firefox) it downloads a copy.
    const res = await savePattern({
      projectId: savedProjectId,
      svg: svgText,
      name: fileName,
      silent: false,
    });
    if (!res.workingCopySaved || !res.fileSaved) {
      if (res.workingCopySaved && !savedProjectId) {
        await deleteProject(res.projectId);
        invalidateLoadViewCache();
      }
      vs.afterSaveTarget = null;
      hideStatus();
      return;
    }

    if (leftOut.length > 0) showToast(tCount("Import.hiddenLayersLeftOut", leftOut.length));

    const savedName = res.record?.name || fileName;
    savedProjectId = res.projectId;
    savedProjectSource = savedName;
    state.currentProjectId = res.projectId;
    state.currentSvg = svgText;
    state.fileData = new File([exportData], savedName, { type: "image/svg+xml" });
    state.currentFileName = savedName;
    state.thumbnail = res.record?.thumbnail || "";
    invalidateLoadViewCache();

    const target = vs.afterSaveTarget ?? "load";
    vs.afterSaveTarget = null;
    const imagePdf = Engine.isImagePdf();
    state.onNavigateRequest = null;
    Engine.setPdfBuffer(undefined as any);
    Engine.updateCurrentSVGs([]);
    hideStatus();

    if (target === "project") {
      await openPatternMode("project", { replace: true });
    } else if (target === "edit") {
      await openPatternMode("edit", { replace: true, tool: imagePdf ? "trace" : "split" });
    } else {
      state.view = "load";
      state.triggerNotify();
    }
  };

  // Print: download a PDF of the original pages, leaving out the layers, styles and paths hidden
  // here. It's a one-off download: the import isn't changed and nothing is added to the library.
  const printPdf = () => {
    const layers = Engine.cachedPrepData?.layers || [];
    const enabledLayers = layers.length > 0 ? layers.filter((l: any) => l.visible !== false).flatMap((l: any) => Array.isArray(l.indices) ? l.indices : [l.id]) : null;
    const disabledStyleIds = (Engine.cachedPrepData?.lineStyles || []).filter((s: any) => s.visible === false).map((s: any) => s.id);
    vs.afterSaveTarget = null;
    showStatus(t("Import.preparing"));
    const baseName = state.currentFileName.replace(/\.[^/.]+$/, "") || "pattern";
    Engine.triggerExport(enabledLayers, disabledStyleIds, "pdf", false, `${baseName}-print`);
  };

  const doImport = async (target: "project" | "edit" | "load") => {
    vs.afterSaveTarget = target;

    // Render every layer and style into the project SVG. Ones hidden here are marked
    // hidden in the file (see handleExportResult) so they can be toggled when projecting.
    const layers = Engine.cachedPrepData?.layers || [];
    const enabledLayers = layers.length > 0 ? layers.flatMap((l: any) => Array.isArray(l.indices) ? l.indices : [l.id]) : null;
    // Hidden embedded images are still dropped: they can be very large.
    const disabledStyleIds = (Engine.cachedPrepData?.lineStyles || []).filter((s: any) => s.visible === false && s.type === "image").map((s: any) => s.id);
    vs.loadPendingExport = true;
    showStatus(t("Common.saving"));
    // Hidden paths are kept in the file too (marked hidden by handleExportResult). A hidden layer
    // that's very big is left out there.
    Engine.triggerExport(enabledLayers, disabledStyleIds, "svg", true, undefined, []);
  };

  // Leaving with a pattern that isn't in a file yet: offer to save it first.
  const askBeforeLeaving = (_newView: unknown, proceed: () => void) => {
    void (async () => {
      const hasPattern = Engine.currentPageSVGs.length > 0 && !isReadingFile();
      const record = savedProjectId ? await getProject(savedProjectId) : undefined;
      if (!hasPattern || isProjectInFile(record)) {
        proceed();
        return;
      }
      const choice = await askSaveBeforeExit();
      if (choice === "discard") {
        setPendingImportTarget(null);
        proceed();
      } else if (choice === "save") void doImport("load");
    })();
  };

  return { handleExportResult, printPdf, doImport, askBeforeLeaving };
}

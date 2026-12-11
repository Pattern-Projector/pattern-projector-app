import * as Engine from "@/views/project/engine";
import { state } from "@/state";
import { applyDraftedBoundsToPatternLayer, getProjectSvgWithAnnotations } from "./drafted-svg";
import { withoutPieceBase } from "./piece-moves";
import type { ProjectContext } from "./types";

/** Saving the project, and exporting it as a PDF or SVG, with what's drafted on it written in. */
export function createProjectSave(ctx: ProjectContext) {
  const exportProject = (format: "pdf" | "svg", fileName: string, loadAfterExport?: boolean, pdfOptions?: any) => {
    applyDraftedBoundsToPatternLayer(ctx.dom);
    const svgContent = getProjectSvgWithAnnotations(ctx.dom);
    if (!svgContent) return;
    if (format === "svg") {
      state.currentSvg = svgContent;
    }
    Engine.saveSettings();
    ctx.refreshView();
    import("@/lib/pdf-export").then(({ exportSvgContent }) => {
      exportSvgContent(withoutPieceBase(svgContent), format, fileName, loadAfterExport, pdfOptions);
    });
  };

  const save = async () => {
    applyDraftedBoundsToPatternLayer(ctx.dom);
    const svgContent = getProjectSvgWithAnnotations(ctx.dom);
    if (!svgContent) return;
    state.currentSvg = svgContent;
    const { savePattern, isFileSystemAccessSupported } = await import("@/lib/save");
    const res = await savePattern({
      projectId: state.currentProjectId,
      svg: svgContent,
      name: state.currentFileName || "pattern.svg",
      silent: false,
    });
    if (res.workingCopySaved) {
      state.currentProjectId = res.projectId;
      state.thumbnail = res.record?.thumbnail || state.thumbnail;
    }
    if (res.fileSaved) {
      Engine.saveSettings();
      ctx.refreshView();
    } else if (!isFileSystemAccessSupported()) {
      const { showExportModal } = await import("@/components/export-modal");
      showExportModal({
        formats: ["svg", "pdf"],
        defaultFormat: "svg",
        defaultNameSuffix: "-drafted",
        onExport: (format, fileName, extraData) => exportProject(format, fileName, extraData.loadAfterExport, extraData.pdfOptions)
      });
    }
  };

  return { exportProject, save };
}

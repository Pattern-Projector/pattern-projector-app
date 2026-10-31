import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderToolbar } from "@/components/toolbar";
import { showExportModal } from "@/components/export-modal";
import { renderStepper } from "@/components/stepper";
import * as CalibrateGrid from "@/components/calibrate-grid";
import * as Engine from "@/views/project/engine";

export interface ProjectActions {
  updateTransform: () => void;
  refreshView: () => void;
  resetSession: () => void;
  recenter: () => void;
  fitToScreen: () => void;
  rotate: () => void;
  flipH: () => void;
  flipV: () => void;
  toggleGuideline: () => void;
  toggleDraftingToolbar: () => void;
  toggleMagnify: () => void;
  toggleZoomOut: () => void;
  toggleLineSettings: () => void;
  toggleLayers: () => void;
  startProjecting: () => void;
  deleteLine: () => void;
  alignToCenter: () => void;
  flipAlong: () => void;
  export: (format: "pdf" | "svg", fileName: string, loadAfterExport: boolean, pdfOptions?: any) => void;
  save?: () => void;
  translatePatternByLine: () => void;
  updateLineDistance: (distance: string) => void;
  updateLineAngle: (angle: string) => void;
}

export function renderProjectToolbar(s: Engine.ProjectSettings, actions: ProjectActions, isMetadataLoaded: boolean = true) {
  let content: HTMLElement[] = [];

  if (s.isCalibrating) {
    content = CalibrateGrid.renderCalibrateControls(s, actions.refreshView, actions.resetSession, Engine.saveSettings) as HTMLElement[];
  } else {
    const quickActions = el("div", { class: "toolbar-group" }, [
      el("button", { 
        class: "btn-ghost", 
        title: `${t("Header.rotate90") || "Rotate 90"} (R)`,
        onclick: () => actions.rotate()
      }, [el("span", { class: "material-symbols-rounded" }, ["rotate_right"])]),
      el("button", { 
        class: "btn-ghost", 
        title: `${t("Header.flipHorizontal") || "Flip Horizontal"} (H)`,
        onclick: () => actions.flipH()
      }, [el("span", { class: "material-symbols-rounded" }, ["flip"])]),
      el("button", { 
        class: "btn-ghost", 
        title: `${t("Header.flipVertical") || "Flip Vertical"} (V)`,
        onclick: () => actions.flipV()
      }, [el("span", { class: "material-symbols-rounded", style: "transform: rotate(90deg)" }, ["flip"])]),
      el("button", { 
        class: `btn-ghost btn-magnify ${s.isMagnifying ? "active" : ""}`, 
        title: `${t("Header.magnify") || "Magnify"} (M)`,
        onclick: () => actions.toggleMagnify()
      }, [el("span", { class: "material-symbols-rounded" }, ["zoom_in"])]),
      el("button", { 
        class: `btn-ghost ${s.isZoomedOut ? "active" : ""}`, 
        title: `${t("Header.zoomOut") || "Zoom Out"} (Z)`,
        onclick: () => actions.toggleZoomOut()
      }, [el("span", { class: "material-symbols-rounded" }, ["zoom_out"])]),
      el("button", { 
        class: "btn-ghost", 
        title: `${t("Header.recenter") || "Recenter"} (C)`,
        onclick: () => actions.recenter() 
      }, [el("span", { class: "material-symbols-rounded" }, ["\ue3b4"])])
    ]);

    const toolModes = el("div", { class: "toolbar-group" }, [
      el("button", { 
        class: `btn-ghost btn-layers ${s.showLayers ? "active" : ""}`, 
        title: `${t("Core.layers") || "Layers"}`,
        onclick: () => actions.toggleLayers() 
      }, [el("span", { class: "material-symbols-rounded" }, ["layers"])]),
      el("button", { 
        class: `btn-ghost btn-lineweight ${s.showLineSettings ? "active" : ""}`, 
        title: `${t("Header.lineWeight") || "Line Weight"} (W)`,
        onclick: () => actions.toggleLineSettings()
      }, [el("span", { class: "material-symbols-rounded" }, ["line_weight"])]),
      el("button", { 
        class: `btn-ghost btn-guideline ${s.showGuideline ? "active" : ""}`, 
        title: `${t("Core.guideline") || "Guideline"} (L)`,
        onclick: () => actions.toggleGuideline() 
      }, [el("span", { class: "material-symbols-rounded" }, ["square_foot"])]),
      el("button", { 
        class: `btn-ghost btn-drafting ${s.showDraftingToolbar ? "active" : ""}`, 
        title: `${t("Core.draft") || "Drafting"} (D)`,
        onclick: () => actions.toggleDraftingToolbar() 
      }, [el("span", { class: "material-symbols-rounded" }, ["gesture"])]),
      el("button", { 
        class: `btn-ghost btn-move-tool ${s.showMovement ? "active" : ""}`, 
        title: s.showMovement ? `${t("Header.hideMovement") || "Hide move tool"} (P)` : `${t("Header.showMovement") || "Show move tool"} (P)`,
        onclick: () => {
          s.showMovement = !s.showMovement;
          actions.refreshView();
          Engine.saveSettings();
        }
      }, [el("span", { class: "material-symbols-rounded" }, ["open_with"])])
    ]);

    const saveActions = el("div", { class: "toolbar-group save-actions" }, [
      el("button", {
        class: "btn-ghost",
        title: "Save (Ctrl+S)",
        onclick: () => {
          if (actions.save) actions.save();
          else actions.export("svg", "-drafted", true);
        }
      }, [el("span", { class: "material-symbols-rounded" }, ["save"])]),
      el("button", { 
        class: "btn-ghost", 
        title: t("SaveMenu.save") || "Export",
        onclick: () => showExportModal({
          formats: ["pdf", "svg"],
          defaultFormat: "svg",
          defaultNameSuffix: "-drafted",
          onExport: (format, fileName, extraData) => actions.export(format, fileName, extraData.loadAfterExport, extraData.pdfOptions)
        })
      }, [el("span", { class: "material-symbols-rounded" }, ["download"])])
    ]);

    content = [quickActions, toolModes, saveActions];
  }

  const globalActions = s.isCalibrating ? [
    el("button", {
      class: "rail-btn-labeled",
      title: t("Header.project") || "Project",
      "aria-label": t("Header.project") || "Project",
      onclick: () => actions.startProjecting(),
    }, [
      el("span", { class: "material-symbols-rounded", style: "font-size: 28px;" }, ["videocam"]),
      el("span", { class: "rail-btn-label" }, [t("Header.project") || "Project"]),
    ])
  ] : [];

  return renderToolbar(content, globalActions);
}
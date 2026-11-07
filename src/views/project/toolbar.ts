import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderToolbar } from "@/components/toolbar";
import { showExportModal } from "@/components/export-modal";
import { renderStepper } from "@/components/stepper";
import * as CalibrateGrid from "@/components/calibrate-grid";
import * as Engine from "@/views/project/engine";
import { resolveAppearanceTab } from "@/components/appearance-tabs";
import { withShortcut } from "@/lib/shortcuts";
import * as Extend from "@/lib/extend/controller";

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
  /** Whether the pattern has layers (the Layers tab is hidden otherwise). */
  hasLayers?: () => boolean;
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


/**
 * Extend: projects from a second window on the projector's display, with this one as the
 * controller (src/lib/extend). On again, it ends that. Only where a second window can be opened.
 */
function renderExtendButton(): HTMLElement | null {
  if (!Extend.canExtend()) return null;
  const on = Extend.isExtended();
  return el("button", {
    class: `btn-ghost btn-extend ${on ? "active" : ""}`,
    title: on ? t("Extend.stop") : t("Extend.start"),
    "data-label": t("Extend.label"),
    onclick: () => {
      if (Extend.isExtended()) Extend.stopExtend();
      else Extend.startExtend();
    },
  }, [el("span", { class: "material-symbols-rounded" }, [on ? "cast_connected" : "cast"])]);
}

export function renderProjectToolbar(s: Engine.ProjectSettings, actions: ProjectActions, isMetadataLoaded: boolean = true) {
  let content: HTMLElement[] = [];
  const extendButton = renderExtendButton();

  if (s.isCalibrating) {
    content = CalibrateGrid.renderCalibrateControls(s, actions.refreshView, actions.resetSession, Engine.saveSettings) as HTMLElement[];
    // Before Reset, which stays last.
    if (extendButton) content.splice(content.length - 1, 0, extendButton);
  } else {
    const quickActions = el("div", { class: "toolbar-group" }, [
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Header.rotate90") || "Rotate 90", "rotateCW"),
        "data-label": "Rotate",
        onclick: () => actions.rotate()
      }, [el("span", { class: "material-symbols-rounded" }, ["rotate_right"])]),
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Header.flipHorizontal") || "Flip Horizontal", "flipH"),
        "data-label": "Flip H",
        onclick: () => actions.flipH()
      }, [el("span", { class: "material-symbols-rounded" }, ["flip"])]),
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Header.flipVertical") || "Flip Vertical", "flipV"),
        "data-label": "Flip V",
        onclick: () => actions.flipV()
      }, [el("span", { class: "material-symbols-rounded", style: "transform: rotate(90deg)" }, ["flip"])]),
      el("button", { 
        class: `btn-ghost btn-magnify ${s.isMagnifying ? "active" : ""}`, 
        title: withShortcut(t("Header.magnify") || "Magnify", "magnify"),
        onclick: () => actions.toggleMagnify()
      }, [el("span", { class: "material-symbols-rounded" }, ["zoom_in"])]),
      el("button", { 
        class: `btn-ghost ${s.isZoomedOut ? "active" : ""}`, 
        title: withShortcut(t("Header.zoomOut") || "Zoom Out", "fit"),
        onclick: () => actions.toggleZoomOut()
      }, [el("span", { class: "material-symbols-rounded" }, ["zoom_out"])]),
      el("button", { 
        class: `btn-ghost btn-move-tool ${s.showMovement ? "active" : ""}`, 
        title: withShortcut(s.showMovement ? t("Header.hideMovement") : t("Header.showMovement"), "movement"),
        "data-label": "Nudge",
        onclick: () => {
          s.showMovement = !s.showMovement;
          actions.refreshView();
          Engine.saveSettings();
        }
      }, [el("span", { class: "material-symbols-rounded" }, ["open_with"])]),
      // Reset lives in the guideline tool now (C still works everywhere).
    ]);

    const toolModes = el("div", { class: "toolbar-group" }, [
      el("button", { 
        class: `btn-ghost btn-appearance ${s.showLayers || s.showLineSettings ? "active" : ""}`, 
        title: "Show / Hide",
        onclick: () => {
          // Close whichever sub-tool is open, otherwise reopen the last used one.
          const hasLayers = actions.hasLayers ? actions.hasLayers() : true;
          const useStyles = s.showLayers ? false : s.showLineSettings ? true : resolveAppearanceTab(hasLayers) !== "layers";
          if (useStyles) actions.toggleLineSettings();
          else actions.toggleLayers();
        }
      }, [el("span", { class: "material-symbols-rounded" }, ["visibility"])]),
      el("button", { 
        class: `btn-ghost btn-guideline ${s.showGuideline ? "active" : ""}`, 
        title: withShortcut(t("Core.guideline") || "Guideline", "guideline"),
        onclick: () => actions.toggleGuideline() 
      }, [el("span", { class: "material-symbols-rounded" }, ["square_foot"])]),
      el("button", { 
        class: `btn-ghost btn-drafting ${s.showDraftingToolbar ? "active" : ""}`, 
        title: withShortcut(t("Core.draft") || "Drafting", "drafting"),
        onclick: () => actions.toggleDraftingToolbar() 
      }, [el("span", { class: "material-symbols-rounded" }, ["gesture"])]),
    ]);

    const saveActions = el("div", { class: "toolbar-group" }, [
      el("button", {
        class: "btn-ghost",
        title: withShortcut("Save", "save"),
        onclick: () => {
          if (actions.save) actions.save();
          else actions.export("svg", "-drafted", true);
        }
      }, [el("span", { class: "material-symbols-rounded" }, ["save"])])
    ]);

    if (extendButton) saveActions.append(extendButton);
    content = [quickActions, toolModes, saveActions];
  }

  const globalActions: HTMLElement[] = [];

  return renderToolbar(content, globalActions);
}
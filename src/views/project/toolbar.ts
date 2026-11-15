import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderToolbar } from "@/components/toolbar";
import * as CalibrateGrid from "@/components/calibrate-grid";
import * as Engine from "@/views/project/engine";
import { renderShowButton } from "@/components/show-hide-bar";
import { withShortcut } from "@/lib/shortcuts";
import { renderDisplayButton, renderProjectOnButton } from "./display-panel";
import { bindHoldButton } from "./rail-button";
import { icon } from "@/lib/icons";

export interface ProjectActions {
  updateTransform: () => void;
  refreshView: () => void;
  resetSession: () => void;
  recenter: () => void;
  fitToScreen: () => void;
  rotate: () => void;
  setRotation?: (angleDeg: number) => void;
  flipH: () => void;
  flipV: () => void;
  toggleGuideline: () => void;
  toggleDraftingToolbar: () => void;
  toggleMagnify: () => void;
  toggleZoomOut: () => void;
  toggleScaleMenu: () => void;
  toggleRotateMenu: () => void;
  toggleLineWeightMenu: () => void;
  toggleLayers: () => void;
  /** Whether the pattern has layers or pieces to show or hide (the Show button is hidden otherwise). */
  hasLayers?: () => boolean;
  startProjecting: () => void;
  /** Back to calibrating, for when the setup's been bumped. */
  recalibrate: () => void;
  deleteLine: () => void;
  alignToCenter: () => void;
  export: (format: "pdf" | "svg", fileName: string, loadAfterExport: boolean, pdfOptions?: any) => void;
  save?: () => void;
  translatePatternByLine: () => void;
  updateLineDistance: (distance: string) => void;
  updateLineAngle: (angle: string) => void;
}


export function renderProjectToolbar(s: Engine.ProjectSettings, actions: ProjectActions, isMetadataLoaded: boolean = true) {
  let content: HTMLElement[] = [];
  const extendButton = s.isCalibrating ? renderProjectOnButton() : null;

  if (s.isCalibrating) {
    content = CalibrateGrid.renderCalibrateControls(
      actions.refreshView,
      actions.resetSession,
      actions.startProjecting
    ) as HTMLElement[];
    // Before Reset, which stays last.
    if (extendButton) content.splice(content.length - 1, 0, extendButton);
  } else {
    const isCustomAngle = s.rotation % 90 !== 0;
    const rotateBtn: HTMLButtonElement = el("button", {
      class: `btn-ghost btn-rotate ${isCustomAngle ? "has-custom-angle" : ""} ${s.showRotateMenu ? "active" : ""}`,
      title: withShortcut(t("Common.rotateRight"), "rotateCW"),
      "data-label": t("Common.rotate"),
    }, [
      icon("rotate_right"),
      icon("arrow_drop_down", { class: "rotate-btn-chevron", title: t("Project.rotationOptions") }),
      ...(isCustomAngle ? [
        el("span", {
          class: "rotate-btn-badge",
          title: t("Project.rotated").replace("{n}", String(Math.round(s.rotation))),
        }, [`${Math.round(s.rotation)}°`])
      ] : []),
    ]) as HTMLButtonElement;
    // A tap turns a quarter; a long press, right-click or the chevron opens the rotation toolbar.
    bindHoldButton(rotateBtn, {
      isOpen: () => !!s.showRotateMenu,
      open: () => actions.toggleRotateMenu(),
      close: () => actions.toggleRotateMenu(),
      onTap: () => actions.rotate(),
      opensOn: ".rotate-btn-chevron, .rotate-btn-badge",
    });

    const quickActions = el("div", { class: "toolbar-group" }, [
      rotateBtn,
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Common.flipHorizontal"), "flipH"),
        "data-label": t("Common.flipH"),
        onclick: () => actions.flipH()
      }, [icon("flip")]),
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Common.flipVertical"), "flipV"),
        "data-label": t("Common.flipV"),
        onclick: () => actions.flipV()
      }, [icon("flip", { style: "transform: rotate(90deg)" })]),
      el("button", { 
        class: `btn-ghost btn-magnify ${s.isMagnifying ? "active" : ""}`, 
        title: withShortcut(t("Header.magnify"), "magnify"),
        onclick: () => actions.toggleMagnify()
      }, [icon("zoom_in")]),
      el("button", {
        class: `btn-ghost btn-zoom-out ${s.isZoomedOut ? "active" : ""}`,
        title: withShortcut(t("Header.zoomOut"), "fit"),
        onclick: () => actions.toggleZoomOut(),
      }, [icon("picture_in_picture")]),
      // Reset & Recenter lives in the rotation toolbar (C still works everywhere).
    ]);

    const toolModes = el("div", { class: "toolbar-group" }, [
      el("button", { 
        class: `btn-ghost btn-guideline ${s.showGuideline ? "active" : ""}`, 
        title: withShortcut(t("Core.guideline"), "guideline"),
        onclick: () => actions.toggleGuideline() 
      }, [icon("guideline")]),
      // The layers panel: only for a pattern that has layers.
      ...(actions.hasLayers?.() ? [renderShowButton({ active: s.showLayers, onClick: () => actions.toggleLayers() })] : []),
      el("button", { 
        class: `btn-ghost btn-pen btn-drafting ${s.showDraftingToolbar ? "active" : ""}`, 
        title: withShortcut(t("Edit.pen"), "line"),
        "data-label": t("Edit.pen"),
        onclick: () => actions.toggleDraftingToolbar() 
      }, [icon("pen")]),
    ]);

    // Display (overlays, line colour, line width, scale) and Recalibrate, at the end of the rail.
    // (Save is in the pen's toolbar; the nudge pad comes out with a double tap.)
    const displayGroup = el("div", { class: "toolbar-group" }, [
      renderDisplayButton(s.patternScale),
      el("button", {
        class: "btn-ghost btn-recalibrate",
        title: t("Core.navCalibration"),
        "data-label": t("Core.navCalibration"),
        onclick: () => actions.recalibrate(),
      }, [icon("perspective")]),
    ]);

    content = [quickActions, toolModes, displayGroup];
  }

  const globalActions: HTMLElement[] = [];

  return renderToolbar(content, globalActions);
}
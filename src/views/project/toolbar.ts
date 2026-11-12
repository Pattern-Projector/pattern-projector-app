import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderToolbar } from "@/components/toolbar";
import * as CalibrateGrid from "@/components/calibrate-grid";
import * as Engine from "@/views/project/engine";
import { resolveAppearanceTab } from "@/components/appearance-tabs";
import { renderShowButton } from "@/components/show-hide-bar";
import { withShortcut } from "@/lib/shortcuts";
import * as Extend from "@/lib/extend/controller";
import { openRotatePopover, closeRotatePopover, isRotatePopoverOpen } from "./rotation-popover";
import { openScalePopover, closeScalePopover, isScalePopoverOpen } from "./scale-popover";
import { openLineWeightPopover, closeLineWeightPopover, isLineWeightPopoverOpen } from "./line-weight-popover";
import { bindPopoverButton } from "./rail-popover";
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
  toggleScaleMenu?: () => void;
  toggleLineSettings: () => void;
  toggleLayers: () => void;
  /** Whether the pattern has layers (the Layers tab is hidden otherwise). */
  hasLayers?: () => boolean;
  startProjecting: () => void;
  deleteLine: () => void;
  alignToCenter: () => void;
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
function renderExtendButton(isCalibrating = false): HTMLElement | null {
  if (!Extend.canExtend()) return null;
  const on = Extend.isExtended();
  if (isCalibrating) {
    return el("button", {
      class: `rail-btn-labeled btn-extend ${on ? "active" : ""}`,
      title: on ? t("Extend.stop") : t("Extend.start"),
      "aria-label": t("Extend.label"),
      "data-label": t("Extend.label"),
      onclick: () => {
        if (Extend.isExtended()) Extend.stopExtend();
        else void Extend.startExtend();
      },
    }, [
      icon(on ? "cast_connected" : "cast"),
      el("span", { class: "rail-btn-label" }, [t("Extend.label")]),
    ]);
  }
  return el("button", {
    class: `btn-ghost btn-extend ${on ? "active" : ""}`,
    title: on ? t("Extend.stop") : t("Extend.start"),
    "data-label": t("Extend.label"),
    onclick: () => {
      if (Extend.isExtended()) Extend.stopExtend();
      else void Extend.startExtend();
    },
  }, [icon(on ? "cast_connected" : "cast")]);
}

export function renderProjectToolbar(s: Engine.ProjectSettings, actions: ProjectActions, isMetadataLoaded: boolean = true) {
  let content: HTMLElement[] = [];
  const extendButton = renderExtendButton(s.isCalibrating);

  if (s.isCalibrating) {
    content = CalibrateGrid.renderCalibrateControls(
      s,
      actions.refreshView,
      actions.resetSession,
      Engine.saveSettings,
      actions.startProjecting
    ) as HTMLElement[];
    // Before Reset, which stays last.
    if (extendButton) content.splice(content.length - 1, 0, extendButton);
  } else {
    const isCustomAngle = s.rotation % 90 !== 0;
    const rotateBtn: HTMLButtonElement = el("button", {
      class: `btn-ghost btn-rotate ${isCustomAngle ? "has-custom-angle" : ""}`,
      title: withShortcut(t("Header.rotate90"), "rotateCW"),
      "data-label": t("Edit.rotateLabel"),
    }, [
      icon("rotate_right"),
      icon("arrow_drop_down", { class: "rotate-btn-chevron", title: t("Project.rotationOptionsTitle") }),
      ...(isCustomAngle ? [
        el("span", {
          class: "rotate-btn-badge",
          title: t("Project.rotated").replace("{n}", String(Math.round(s.rotation))),
        }, [`${Math.round(s.rotation)}°`])
      ] : []),
    ]) as HTMLButtonElement;
    // A tap turns a quarter; a long press, right-click or the chevron opens the angle options.
    bindPopoverButton(rotateBtn, {
      isOpen: isRotatePopoverOpen,
      open: () => openRotatePopover(rotateBtn, s, actions),
      close: closeRotatePopover,
      onTap: () => actions.rotate(),
      opensOn: ".rotate-btn-chevron, .rotate-btn-badge",
    });

    const isCustomScale = s.patternScale !== 100;
    const scaleBtn: HTMLButtonElement = el("button", {
      class: `btn-ghost btn-scale ${s.showScaleMenu ? "active" : ""}`,
      title: isCustomScale ? t("Project.patternScale").replace("{n}", String(Math.round(s.patternScale))) : t("Core.scale"),
      "data-label": t("Project.scaleLabel"),
    }, [
      icon("resize"),
      ...(isCustomScale ? [el("span", { class: "rail-value-badge" }, [`${Math.round(s.patternScale)}%`])] : []),
    ]) as HTMLButtonElement;
    bindPopoverButton(scaleBtn, {
      isOpen: isScalePopoverOpen,
      open: () => openScalePopover(scaleBtn, s, actions),
      close: closeScalePopover,
    });

    const lineWeightBtn: HTMLButtonElement = el("button", {
      class: "btn-ghost btn-line-weight",
      title: t("Header.lineWeight"),
      "data-label": t("Project.lineWeightLabel"),
    }, [
      icon("line_weight"),
      ...(s.lineWeight !== 1 ? [el("span", { class: "rail-value-badge" }, [String(s.lineWeight)])] : []),
    ]) as HTMLButtonElement;
    bindPopoverButton(lineWeightBtn, {
      isOpen: isLineWeightPopoverOpen,
      open: () => openLineWeightPopover(lineWeightBtn, s, actions),
      close: closeLineWeightPopover,
    });

    const quickActions = el("div", { class: "toolbar-group" }, [
      rotateBtn,
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Header.flipHorizontal"), "flipH"),
        "data-label": t("Core.flipH"),
        onclick: () => actions.flipH()
      }, [icon("flip")]),
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Header.flipVertical"), "flipV"),
        "data-label": t("Core.flipV"),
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
      scaleBtn,
      el("button", { 
        class: `btn-ghost btn-move-tool ${s.showMovement ? "active" : ""}`, 
        title: withShortcut(s.showMovement ? t("Header.hideMovement") : t("Header.showMovement"), "movement"),
        "data-label": t("Core.nudge"),
        onclick: () => {
          s.showMovement = !s.showMovement;
          actions.refreshView();
          Engine.saveSettings();
        }
      }, [icon("open_with")]),
      // Reset & Recenter lives in the rotate popover (C still works everywhere).
    ]);

    const toolModes = el("div", { class: "toolbar-group" }, [
      renderShowButton({
        active: s.showLayers || s.showLineSettings,
        onClick: () => {
          // Close whichever sub-tool is open, otherwise reopen the last used one.
          const hasLayers = actions.hasLayers ? actions.hasLayers() : true;
          const useStyles = s.showLayers ? false : s.showLineSettings ? true : resolveAppearanceTab(hasLayers) !== "layers";
          if (useStyles) actions.toggleLineSettings();
          else actions.toggleLayers();
        },
      }),
      lineWeightBtn,
      el("button", { 
        class: `btn-ghost btn-guideline ${s.showGuideline ? "active" : ""}`, 
        title: withShortcut(t("Core.guideline"), "guideline"),
        onclick: () => actions.toggleGuideline() 
      }, [icon("guideline")]),
      el("button", { 
        class: `btn-ghost btn-pen btn-drafting ${s.showDraftingToolbar ? "active" : ""}`, 
        title: withShortcut(t("Edit.pen"), "line"),
        "data-label": t("Edit.pen"),
        onclick: () => actions.toggleDraftingToolbar() 
      }, [icon("pen")]),
    ]);

    const saveActions = el("div", { class: "toolbar-group" }, [
      el("button", {
        class: "btn-ghost",
        title: withShortcut(t("ImageImport.save"), "save"),
        onclick: () => {
          if (actions.save) actions.save();
          else actions.export("svg", "-drafted", true);
        }
      }, [icon("save")])
    ]);

    content = [quickActions, toolModes, saveActions];
  }

  const globalActions: HTMLElement[] = [];

  return renderToolbar(content, globalActions);
}
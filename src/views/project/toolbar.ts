import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderToolbar } from "@/components/toolbar";
import * as CalibrateGrid from "@/components/calibrate-grid";
import * as Engine from "@/views/project/engine";
import { resolveAppearanceTab } from "@/components/appearance-tabs";
import { renderShowButton } from "@/components/show-hide-bar";
import { withShortcut } from "@/lib/shortcuts";
import { penNibIcon } from "@/components/icons";
import * as Extend from "@/lib/extend/controller";
import { openRotatePopover } from "./rotation-popover";
import { openScalePopover } from "./scale-popover";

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
      el("span", { class: "material-symbols-rounded" }, [on ? "cast_connected" : "cast"]),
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
  }, [el("span", { class: "material-symbols-rounded" }, [on ? "cast_connected" : "cast"])]);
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
    let longPressTimer: ReturnType<typeof setTimeout> | null = null;
    let didLongPress = false;

    const rotateBtn: HTMLButtonElement = el("button", { 
      class: `btn-ghost btn-rotate ${isCustomAngle ? "has-custom-angle" : ""}`, 
      title: withShortcut(t("Header.rotate90"), "rotateCW"),
      "data-label": t("Edit.rotateLabel"),
      onpointerdown: () => {
        didLongPress = false;
        longPressTimer = setTimeout(() => {
          didLongPress = true;
          openRotatePopover(rotateBtn, s, actions);
        }, 350);
      },
      onpointermove: () => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      },
      onpointerup: () => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      },
      onpointercancel: () => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      },
      oncontextmenu: (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        openRotatePopover(rotateBtn, s, actions);
      },
      onclick: (e: MouseEvent) => {
        if (didLongPress) {
          didLongPress = false;
          return;
        }
        const target = e.target as HTMLElement;
        if (target.closest(".rotate-btn-chevron") || target.closest(".rotate-btn-badge")) {
          e.stopPropagation();
          openRotatePopover(rotateBtn, s, actions);
          return;
        }
        actions.rotate();
      }
    }, [
      el("span", { class: "material-symbols-rounded" }, ["rotate_right"]),
      el("span", { 
        class: "material-symbols-rounded rotate-btn-chevron",
        title: t("Project.rotationOptionsTitle"),
      }, ["arrow_drop_down"]),
      ...(isCustomAngle ? [
        el("span", {
          class: "rotate-btn-badge",
          title: t("Project.rotated").replace("{n}", String(Math.round(s.rotation))),
        }, [`${Math.round(s.rotation)}°`])
      ] : []),
    ]) as HTMLButtonElement;

    const quickActions = el("div", { class: "toolbar-group" }, [
      rotateBtn,
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Header.flipHorizontal"), "flipH"),
        "data-label": t("Core.flipH"),
        onclick: () => actions.flipH()
      }, [el("span", { class: "material-symbols-rounded" }, ["flip"])]),
      el("button", { 
        class: "btn-ghost", 
        title: withShortcut(t("Header.flipVertical"), "flipV"),
        "data-label": t("Core.flipV"),
        onclick: () => actions.flipV()
      }, [el("span", { class: "material-symbols-rounded", style: "transform: rotate(90deg)" }, ["flip"])]),
      el("button", { 
        class: `btn-ghost btn-magnify ${s.isMagnifying ? "active" : ""}`, 
        title: withShortcut(t("Header.magnify"), "magnify"),
        onclick: () => actions.toggleMagnify()
      }, [el("span", { class: "material-symbols-rounded" }, ["zoom_in"])]),
      (() => {
        let zoomLongPressTimer: ReturnType<typeof setTimeout> | null = null;
        let zoomDidLongPress = false;
        const isCustomScale = s.patternScale !== 100;

        const zoomOutBtn: HTMLButtonElement = el("button", { 
          class: `btn-ghost btn-zoom-out ${s.isZoomedOut ? "active" : ""} ${s.showScaleMenu ? "scale-active" : ""} ${isCustomScale ? "has-custom-scale" : ""}`, 
          title: withShortcut(t("Header.zoomOut"), "fit"),
          onpointerdown: () => {
            zoomDidLongPress = false;
            zoomLongPressTimer = setTimeout(() => {
              zoomDidLongPress = true;
              openScalePopover(zoomOutBtn, s, actions);
            }, 350);
          },
          onpointermove: () => {
            if (zoomLongPressTimer) {
              clearTimeout(zoomLongPressTimer);
              zoomLongPressTimer = null;
            }
          },
          onpointerup: () => {
            if (zoomLongPressTimer) {
              clearTimeout(zoomLongPressTimer);
              zoomLongPressTimer = null;
            }
          },
          onpointercancel: () => {
            if (zoomLongPressTimer) {
              clearTimeout(zoomLongPressTimer);
              zoomLongPressTimer = null;
            }
          },
          oncontextmenu: (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            openScalePopover(zoomOutBtn, s, actions);
          },
          onclick: (e: MouseEvent) => {
            if (zoomDidLongPress) {
              zoomDidLongPress = false;
              return;
            }
            const target = e.target as HTMLElement;
            if (target.closest(".zoom-btn-chevron") || target.closest(".zoom-btn-badge")) {
              e.stopPropagation();
              openScalePopover(zoomOutBtn, s, actions);
              return;
            }
            actions.toggleZoomOut();
          }
        }, [
          el("span", { class: "material-symbols-rounded" }, ["zoom_out"]),
          el("span", { 
            class: "material-symbols-rounded zoom-btn-chevron",
            title: t("Project.scaleOptionsTitle"),
          }, ["arrow_drop_down"]),
          ...(isCustomScale ? [
            el("span", {
              class: "zoom-btn-badge",
              title: t("Project.patternScale").replace("{n}", String(Math.round(s.patternScale))),
            }, [`${Math.round(s.patternScale)}%`])
          ] : []),
        ]) as HTMLButtonElement;

        return zoomOutBtn;
      })(),
      el("button", { 
        class: `btn-ghost btn-move-tool ${s.showMovement ? "active" : ""}`, 
        title: withShortcut(s.showMovement ? t("Header.hideMovement") : t("Header.showMovement"), "movement"),
        "data-label": t("Core.nudge"),
        onclick: () => {
          s.showMovement = !s.showMovement;
          actions.refreshView();
          Engine.saveSettings();
        }
      }, [el("span", { class: "material-symbols-rounded" }, ["open_with"])]),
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
      el("button", { 
        class: `btn-ghost btn-guideline ${s.showGuideline ? "active" : ""}`, 
        title: withShortcut(t("Core.guideline"), "guideline"),
        onclick: () => actions.toggleGuideline() 
      }, [el("span", { class: "material-symbols-rounded" }, ["square_foot"])]),
      el("button", { 
        class: `btn-ghost btn-pen btn-drafting ${s.showDraftingToolbar ? "active" : ""}`, 
        title: withShortcut(t("Edit.pen"), "line"),
        "data-label": t("Edit.pen"),
        onclick: () => actions.toggleDraftingToolbar() 
      }, [penNibIcon()]),
    ]);

    const saveActions = el("div", { class: "toolbar-group" }, [
      el("button", {
        class: "btn-ghost",
        title: withShortcut(t("ImageImport.save"), "save"),
        onclick: () => {
          if (actions.save) actions.save();
          else actions.export("svg", "-drafted", true);
        }
      }, [el("span", { class: "material-symbols-rounded" }, ["save"])])
    ]);

    content = [quickActions, toolModes, saveActions];
  }

  const globalActions: HTMLElement[] = [];

  return renderToolbar(content, globalActions);
}
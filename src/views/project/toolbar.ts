import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderToolbar } from "@/components/toolbar";
import * as Engine from "@/views/project/engine";
import { renderShowButton } from "@/components/show-hide-bar";
import { withShortcut } from "@/lib/shortcuts";
import { renderDisplayButton, renderProjectOnButton } from "./display-panel";
import { bindHoldButton } from "./rail-button";
import { icon } from "@/lib/icons";
import { applyTheme, getLineColour, setLineColour } from "@/lib/theme";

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


function alignIcon(): HTMLElement {
  const span = el("span", { class: "icon", "data-icon": "guideline", "aria-hidden": "true" });
  span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="17" x2="21" y2="17" stroke-dasharray="2.5 2.5" opacity="0.55"/><line x1="5" y1="15" x2="19" y2="7"/><circle cx="5" cy="15" r="2" fill="currentColor"/><circle cx="19" cy="7" r="2" fill="currentColor"/></svg>`;
  return span;
}

/** A switch for green lines, the one display option calibrating needs. */
function greenLinesButton(actions: ProjectActions): HTMLElement {
  const green = getLineColour() === "green";
  return el("button", {
    class: `btn-ghost btn-green-lines ${green ? "active" : ""}`.trim(),
    title: t("Project.greenLines"),
    "aria-label": t("Project.greenLines"),
    "aria-pressed": String(green),
    "data-label": t("Project.greenLines"),
    onclick: () => {
      setLineColour(green ? "standard" : "green");
      applyTheme("project");
      actions.refreshView();
    },
  }, [el("span", { class: "line-colour-swatch is-green", "aria-hidden": "true" })]);
}

/**
 * The rail while calibrating: only what calibrating needs, in one group. Green lines (to see
 * the grid on the mat), where to project (when a second display is available), Reset, and Done
 * to finish. The other tools come back with the pattern.
 */
function renderCalibrateRail(s: Engine.ProjectSettings, actions: ProjectActions): HTMLElement {
  const extendButton = renderProjectOnButton();
  return renderToolbar([
    el("div", { class: "toolbar-group" }, [
      greenLinesButton(actions),
      ...(extendButton ? [extendButton] : []),
      el("button", {
        class: "btn-ghost btn-reset-calibrate",
        title: t("Common.reset"),
        "aria-label": t("Common.reset"),
        "data-label": t("Common.reset"),
        onclick: () => {
          actions.resetSession();
          actions.refreshView();
        },
      }, [icon("restart_alt")]),
      el("button", {
        class: "btn-primary btn-done btn-save-project-calibrate",
        title: t("Common.done"),
        "aria-label": t("Common.done"),
        "data-label": t("Common.done"),
        onclick: () => actions.startProjecting(),
      }, [icon("check")]),
    ]),
  ]);
}

export function renderProjectToolbar(s: Engine.ProjectSettings, actions: ProjectActions, isMetadataLoaded: boolean = true) {
  if (s.isCalibrating) return renderCalibrateRail(s, actions);
  const isCustomAngle = s.rotation % 90 !== 0;
  const rotateEllipsis = el("span", {
    class: "rotate-btn-ellipsis",
    title: t("Project.rotationOptions"),
    "aria-hidden": "true",
  });
  rotateEllipsis.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="4" viewBox="0 0 12 4" fill="currentColor"><circle cx="2" cy="2" r="1.3"/><circle cx="6" cy="2" r="1.3"/><circle cx="10" cy="2" r="1.3"/></svg>`;

  const rotateBtn: HTMLButtonElement = el("button", {
    class: `btn-ghost btn-rotate ${isCustomAngle ? "has-custom-angle" : ""} ${s.showRotateMenu ? "active" : ""}`,
    title: withShortcut(t("Common.rotateRight"), "rotateCW"),
    "data-label": t("Common.rotate"),
  }, [
    icon("rotate_right"),
    rotateEllipsis,
    ...(isCustomAngle ? [
      el("span", {
        class: "rotate-btn-badge",
        title: t("Project.rotated").replace("{n}", String(Math.round(s.rotation))),
      }, [`${Math.round(s.rotation)}°`])
    ] : []),
  ]) as HTMLButtonElement;
  // A tap turns a quarter; a long press, right-click or the ellipsis opens the rotation toolbar.
  bindHoldButton(rotateBtn, {
    isOpen: () => !!s.showRotateMenu,
    open: () => actions.toggleRotateMenu(),
    close: () => actions.toggleRotateMenu(),
    onTap: () => actions.rotate(),
    opensOn: ".rotate-btn-ellipsis, .rotate-btn-badge",
  });

  // 1. Pattern Orientation: Rotate (action + more options ⋯), Flip H, Flip V
  const orientationGroup = el("div", { class: "toolbar-group" }, [
    rotateBtn,
    el("button", {
      class: "btn-ghost",
      title: withShortcut(t("Common.flipHorizontal"), "flipH"),
      "data-label": t("Common.flipH"),
      onclick: () => actions.flipH(),
    }, [icon("flip")]),
    el("button", {
      class: "btn-ghost",
      title: withShortcut(t("Common.flipVertical"), "flipV"),
      "data-label": t("Common.flipV"),
      onclick: () => actions.flipV(),
    }, [icon("flip", { style: "transform: rotate(90deg)" })]),
  ]);

  // 2. View: Magnify (mode), Zoom Out (one-shot action)
  const viewportGroup = el("div", { class: "toolbar-group" }, [
    el("button", {
      class: `btn-ghost btn-magnify has-mode ${s.isMagnifying ? "active" : ""}`,
      title: withShortcut(t("Header.magnify"), "magnify"),
      onclick: () => actions.toggleMagnify(),
    }, [icon("zoom_in")]),
    el("button", {
      class: `btn-ghost btn-zoom-out has-mode ${s.isZoomedOut ? "active" : ""}`,
      title: withShortcut(t("Header.zoomOut"), "fit"),
      onclick: () => actions.toggleZoomOut(),
    }, [icon("picture_in_picture")]),
  ]);

  // 3. On-Pattern Tools: Align & Measure (mode), Pen (mode)
  const toolGroup = el("div", { class: "toolbar-group" }, [
    el("button", {
      class: `btn-ghost btn-guideline has-mode ${s.showGuideline ? "active" : ""}`,
      title: withShortcut(t("Core.guideline"), "guideline"),
      "data-label": t("Core.align"),
      onclick: () => actions.toggleGuideline(),
    }, [alignIcon()]),
    el("button", {
      class: `btn-ghost btn-pen btn-drafting has-mode ${s.showDraftingToolbar ? "active" : ""}`,
      title: withShortcut(t("Edit.pen"), "line"),
      "data-label": t("Edit.pen"),
      onclick: () => actions.toggleDraftingToolbar(),
    }, [icon("pen")]),
  ]);

  // 4. Setup: Show (when pattern has layers), Display (popover), Calibrate (mode)
  const setupGroup = el("div", { class: "toolbar-group" }, [
    ...(actions.hasLayers?.() ? [renderShowButton({ active: s.showLayers, onClick: () => actions.toggleLayers() })] : []),
    renderDisplayButton(s.patternScale),
    el("button", {
      class: "btn-ghost btn-recalibrate",
      title: t("Core.navCalibration"),
      "data-label": t("Core.navCalibration"),
      onclick: () => actions.recalibrate(),
    }, [icon("perspective")]),
  ]);

  const content: HTMLElement[] = [orientationGroup, viewportGroup, toolGroup, setupGroup];
  const globalActions: HTMLElement[] = [];

  return renderToolbar(content, globalActions);
}
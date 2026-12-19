import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderToolbar, renderToolbarGroup } from "@/components/toolbar";
import { renderButton } from "@/components/button";
import * as Engine from "@/views/project/engine";
import { renderShowButton } from "@/components/show-hide-bar";
import { withShortcut } from "@/lib/shortcuts";
import { colourModeIcon, lineColourLabel, renderDisplayButton, renderProjectOnButton } from "./display-panel";
import { bindHoldButton } from "./rail-button";
import { icon } from "@/lib/icons";
import { renderCalibrateUnitDropdown } from "@/components/calibrate-grid/unit";
import { getLineColour, nextLineColour, setLineColour } from "@/lib/theme";

export interface ProjectActions {
  updateTransform: () => void;
  refreshView: () => void;
  resetSession: () => void;
  setCalibrationUnit: (unit: Engine.CalibrateSettings["unit"]) => void;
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
  /** Whether fabrics are laid out beside the pattern (the Show button then says so). */
  hasFabrics?: () => boolean;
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

/** Cycles through the three projection colour modes (lines and background) while calibrating. */
function lineColourButton(actions: ProjectActions): HTMLElement {
  const colour = getLineColour();
  const title = `${t("Project.lineColour")}: ${lineColourLabel(colour)}`;
  return renderButton({
    variant: "ghost",
    className: "btn-line-colour",
    icon: colourModeIcon(colour),
    title,
    ariaLabel: title,
    label: t("Project.lineColour"),
    onclick: () => {
      setLineColour(nextLineColour(colour));
      actions.refreshView();
    },
  });
}

/**
 * The rail while calibrating: only what calibrating needs, in one group. Line colour (to see
 * the grid on the mat), the unit of its size, where to project (when a second display is available), Reset, and Done
 * to finish. The other tools come back with the pattern.
 */
function renderCalibrateRail(s: Engine.ProjectSettings, actions: ProjectActions): HTMLElement {
  const extendButton = renderProjectOnButton();
  return renderToolbar([
    renderToolbarGroup([
      renderCalibrateUnitDropdown(s.unit, (unit) => actions.setCalibrationUnit(unit)),
      lineColourButton(actions),
      ...(extendButton ? [extendButton] : []),
      renderButton({
        variant: "ghost",
        className: "btn-reset-calibrate",
        icon: "undo",
        title: t("Common.reset"),
        ariaLabel: t("Common.reset"),
        label: t("Common.reset"),
        onclick: () => {
          actions.resetSession();
          actions.refreshView();
        },
      }),
      renderButton({
        variant: "done",
        className: "btn-save-project-calibrate",
        icon: "check",
        title: t("Project.saveCalibration"),
        ariaLabel: t("Project.saveCalibration"),
        label: t("Project.saveCalibration"),
        onclick: () => actions.startProjecting(),
      }),
    ]),
  ]);
}

export function renderProjectToolbar(s: Engine.ProjectSettings, actions: ProjectActions, isMetadataLoaded: boolean = true) {
  if (s.isCalibrating) return renderCalibrateRail(s, actions);
  const isCustomAngle = s.rotation % 90 !== 0;
  const rotateEllipsis = el("span", {
    class: "rotate-btn-ellipsis",
    title: t("Common.options"),
    "aria-hidden": "true",
  });
  rotateEllipsis.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="4" viewBox="0 0 12 4" fill="currentColor"><circle cx="2" cy="2" r="1.3"/><circle cx="6" cy="2" r="1.3"/><circle cx="10" cy="2" r="1.3"/></svg>`;

  const rotateBtn = renderButton({
    variant: "ghost",
    className: `btn-rotate ${isCustomAngle ? "has-custom-angle" : ""}`.trim(),
    icon: "rotate_right",
    title: withShortcut(t("Common.rotateRight"), "rotateCW"),
    label: t("Common.rotate"),
    active: s.showRotateMenu,
  });
  rotateBtn.appendChild(rotateEllipsis);
  if (isCustomAngle) {
    rotateBtn.appendChild(
      el("span", {
        class: "rotate-btn-badge",
        title: t("Project.rotated").replace("{n}", String(Math.round(s.rotation))),
      }, [`${Math.round(s.rotation)}°`]),
    );
  }
  // A tap turns a quarter; a long press, right-click or the ellipsis opens the rotation toolbar.
  bindHoldButton(rotateBtn, {
    isOpen: () => !!s.showRotateMenu,
    open: () => actions.toggleRotateMenu(),
    close: () => actions.toggleRotateMenu(),
    onTap: () => actions.rotate(),
    opensOn: ".rotate-btn-ellipsis, .rotate-btn-badge",
  });

  // 1. Pattern Orientation: Rotate (action + more options ⋯), Flip H, Flip V
  const orientationGroup = renderToolbarGroup([
    rotateBtn,
    renderButton({
      variant: "ghost",
      icon: "flip",
      title: withShortcut(t("Common.flipHorizontal"), "flipH"),
      label: t("Common.flipH"),
      onclick: () => actions.flipH(),
    }),
    renderButton({
      variant: "ghost",
      icon: icon("flip", { style: "transform: rotate(90deg)" }),
      title: withShortcut(t("Common.flipVertical"), "flipV"),
      label: t("Common.flipV"),
      onclick: () => actions.flipV(),
    }),
  ]);

  // 2. Layers & Pieces, or Fabric & Pieces (when the pattern has layers or pieces): opens the show/hide toolbar.
  const showGroup = actions.hasLayers?.()
    ? renderToolbarGroup([
      renderShowButton({ active: s.showLayers, label: t(actions.hasFabrics?.() ? "Project.fabricAndPieces" : "Project.layersAndPieces"), onClick: () => actions.toggleLayers() }),
    ])
    : null;

  // 3. View: Magnify (mode), Zoom Out (one-shot action)
  const viewportGroup = renderToolbarGroup([
    renderButton({
      variant: "ghost",
      className: "btn-magnify has-mode",
      icon: "zoom_in",
      title: withShortcut(t("Header.magnify"), "magnify"),
      active: s.isMagnifying,
      onclick: () => actions.toggleMagnify(),
    }),
    renderButton({
      variant: "ghost",
      className: "btn-zoom-out has-mode",
      icon: "picture_in_picture",
      title: withShortcut(t("Header.zoomOut"), "fit"),
      active: s.isZoomedOut,
      onclick: () => actions.toggleZoomOut(),
    }),
  ]);

  // 4. On-Pattern Tools: Align & Measure (mode), Pen (mode)
  const toolGroup = renderToolbarGroup([
    renderButton({
      variant: "ghost",
      className: "btn-guideline has-mode",
      icon: alignIcon(),
      title: withShortcut(t("Core.guideline"), "guideline"),
      label: t("Core.align"),
      active: s.showGuideline,
      onclick: () => actions.toggleGuideline(),
    }),
    renderButton({
      variant: "ghost",
      className: "btn-pen btn-drafting has-mode",
      icon: "pen",
      title: withShortcut(t("Edit.pen"), "line"),
      label: t("Edit.pen"),
      active: s.showDraftingToolbar,
      onclick: () => actions.toggleDraftingToolbar(),
    }),
  ]);

  // 5. Setup: Display (popover), Calibrate (mode)
  const setupGroup = renderToolbarGroup([
    renderDisplayButton(s.patternScale, actions.refreshView),
    renderButton({
      variant: "ghost",
      className: "btn-recalibrate",
      icon: "perspective",
      title: t("Core.navCalibration"),
      label: t("Core.navCalibration"),
      onclick: () => actions.recalibrate(),
    }),
  ]);

  const content: HTMLElement[] = [orientationGroup, ...(showGroup ? [showGroup] : []), viewportGroup, toolGroup, setupGroup];
  const globalActions: HTMLElement[] = [];

  return renderToolbar(content, globalActions);
}
import * as PrepEngine from "@/views/import/engine";
import { state, type ViewResult } from "@/state";
import { el, isFullscreen, requestFullscreen, exitFullscreen } from "@/lib/dom";
import { createMagnifierCallout } from "@/lib/magnifier";
import { renderLayersToolbar } from "@/components/layers-toolbar";
import * as Engine from "@/views/project/engine";
import { renderCalibrateGrid } from "@/components/calibrate-grid";
import { renderMovementPad } from "@/components/movement-pad";
import { renderProjectToolbar } from "@/views/project/toolbar";
import { openScalePopover, closeScalePopover, isScalePopoverOpen } from "./scale-popover";
import { closeRotatePopover } from "./rotation-popover";
import { closeLineWeightPopover } from "./line-weight-popover";
import { renderWarningBanner, warningText } from "@/components/warning-banner";
import { getCalibrationMismatch, getWarningParts, type ProjectWarning, type WarningActions } from "./warnings";
import { getIsInvalidatedCalibrationContext, getCalibrationContext, isOnScreenKeyboardLikelyOpen, calibrationContextsDiffer } from "@/lib/calibration-context";
import { t } from "@/lib/i18n";
import { setupProjectInteractions } from "./interaction";
import { withShortcut } from "@/lib/shortcuts";
import { renderLineSettings } from "@/components/line-settings";
import { createShowHideBar } from "@/components/show-hide-bar";
import { createStyleList } from "@/components/style-list";
import {
  applyStyleEdits, applyStyleHighlight, stripTransientMarkup, hitTestPattern,
  toggleStyleSelection, getSelectedStyleGroupIds, clearStyleSelection,
  hideElements, undoHide, showAllElements, getHiddenElementCount, canUndoHide, baseStyleId,
  recordEdit, undoEdit, redoEdit, canUndoEdit, canRedoEdit, setEditHistoryListener,
} from "./edits";
import { createProjectPathList } from "@/components/project-path-list";
import { createHistoryButtons, planKeep } from "@/components/selection-bar";
import { getLastAppearanceTab, setLastAppearanceTab, type AppearanceTab } from "@/components/appearance-tabs";
import { renderGuidelineToolbar } from "@/components/guideline/toolbar";
import { renderDraftingToolbar } from "@/components/drafting/toolbar";
import { MeasureInputs, getMeasureGroups } from "@/components/measure-inputs";
import { DraftingTextEditor } from "@/components/drafting/text-editor";
import { getDraftingViewMatrix } from "@/components/drafting/overlay";
import type { ProjectViewState, ProjectDOM, ProjectContext } from "./types";
import { showAutoFullScreenModal, showOnePageModal } from "./modals";
import { findPatternLineAt, getSnapToLines } from "./line-snap";
import { updateTransform, getStitchedDimensions } from "./rendering";
import { initPattern } from "./init";
import { WebGLPatternRenderer } from "./webgl-renderer";
import * as Extend from "@/lib/extend/controller";
import "@/views/project/style.css";
import { icon } from "@/lib/icons";

let lastView = "";
let lastFileName = "";

state.onViewChange((v) => {
  if (v !== "project") {
    lastView = "";
    Engine.settings.isZoomedOut = false;
  }
});

let filtersSvg: SVGElement | null = null;
let recolorMatrixEl: SVGFEColorMatrixElement | null = null;
let erodeMorphologyEl: SVGFEMorphologyElement | null = null;

if (!filtersSvg) {
  filtersSvg = el("svg", { style: "visibility: hidden; position: absolute; width: 0; height: 0; pointer-events: none;", "aria-hidden": "true" }) as SVGElement;
  filtersSvg.innerHTML = `
    <filter id="image-erode" color-interpolation-filters="sRGB"><feMorphology operator="erode" radius="0"/></filter>
    <filter id="push-darks" color-interpolation-filters="sRGB">
      <feComponentTransfer><feFuncR type="gamma" amplitude="1" exponent="2" offset="0"/><feFuncG type="gamma" amplitude="1" exponent="2" offset="0"/><feFuncB type="gamma" amplitude="1" exponent="2" offset="0"/></feComponentTransfer>
    </filter>
    <filter id="recolor" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"/></filter>
  `;
  recolorMatrixEl = filtersSvg.querySelector("#recolor feColorMatrix") as SVGFEColorMatrixElement;
  erodeMorphologyEl = filtersSvg.querySelector("#image-erode feMorphology") as SVGFEMorphologyElement;
}

export function renderProjectView(): ViewResult {
  const vs: ProjectViewState = {
    renderingFile: "", warnedFile: "", isPanning: false, startPan: { x: 0, y: 0 },
    invCal: [1, 0, 0, 0, 1, 0, 0, 0, 1], resizeObserver: null, currentUpdateTransform: null,
    lastObservedRect: { w: 0, h: 0 }, resizeDebounceTimer: null, panRequestRef: null, drawRequestRef: null,
    cachedPages: [], dragLineIndex: -1, dragHandleIndex: -1, dragRectIndex: -1, dragRectHandleIndex: -1,
    isShiftKey: false, isDrawingNewLine: false, pendingProjection: false
  };

  const isFreshEntry = lastView !== "project" || lastFileName !== state.currentFileName;
  if (isFreshEntry) {
    Engine.settings.isCalibrating = true;
  }
  if (lastFileName !== state.currentFileName) {
    Engine.resetPatternState();
    Engine.settings.showLineSettings = false;
    Engine.settings.showGuideline = false;
    Engine.settings.showDraftingToolbar = false;
    Engine.settings.showScaleMenu = false;
    Engine.settings.isZoomedOut = false;
    Engine.settings.isMagnifying = false;
  }
  
  lastView = "project";
  lastFileName = state.currentFileName;

  const container = el("div", { class: "view-project" });
  const calWrapper = el("div", { class: "calibration-offset", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0;" });
  const patternLayer = el("div", { class: "pattern-layer", style: `position: absolute; top: 0; left: 0; transform-origin: 0 0; display: ${Engine.settings.isCalibrating ? "none" : "block"};` });
  const mirroredLayer = el("div", { class: "pattern-layer mirrored-layer", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0; display: none; pointer-events: none;" });
  const magContent = el("div", { class: "magnifier-content pattern-layer", style: `position: absolute; top: 0; left: 0; transform-origin: 0 0; display: ${Engine.settings.isCalibrating ? "none" : "block"};` });
  const crosshair = el("div", { class: "magnifier-crosshair" });
  // The mirrored half of the pattern in the magnifier (see setMagnifierView).
  const magMirror = el("div", { class: "magnifier-content pattern-layer magnifier-mirror", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0; display: none;" });
  const magnifier = el("div", { class: "magnifier", style: "display: none; width: 400px; height: 400px;" }, [magContent, magMirror, crosshair]);
  const callout = createMagnifierCallout();
  const viewportRect = el("div", { class: "viewport-rect", style: "display: none;" });
  const guidelinesSvg = el("svg", { class: "guidelines-overlay" }) as SVGElement;
  const draftingSvg = el("svg", { class: "drafting-overlay", style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; z-index: 14;" }) as SVGElement;
  const gridOverlay = el("div", { class: "project-grid-overlay", style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none;" });
  const movementPad = renderMovementPad(Engine.settings, {
    onUpdate: () => {
      updateTransform(ctx);
      (dom.calibrateGridNode as any)?.updateUI?.();
    },
    isProjecting: () => !Engine.settings.isCalibrating,
    getFocusIdx: () => (dom.calibrateGridNode as any)?.getFocusIdx?.() ?? -1,
    setFocusIdx: (idx) => (dom.calibrateGridNode as any)?.setFocusIdx?.(idx),
    getFocusIndices: () => (dom.calibrateGridNode as any)?.getFocusIndices?.() ?? [],
    setFocusIndices: (indices) => (dom.calibrateGridNode as any)?.setFocusIndices?.(indices),
    onClose: () => {
      Engine.settings.showMovement = false;
      Engine.saveSettings();
      ctx.refreshView();
    },
    closeTitle: withShortcut(t("Header.hideMovement"), "movement"),
  });
  const workspace = el("div", { class: "project-workspace", tabindex: "0" });
  const loaderText = el("div", { class: "loading-text" });
  const loaderHint = el("div", { class: "loading-hint" });
  const projectLoader = el("div", { class: "full-page-loader", role: "status", "aria-live": "polite", style: "display: none;" }, [
    icon("progress_activity", { class: "spinning spinner", style: "font-size: 3rem;" }),
    loaderText,
    // Moves on its own (no script), so it keeps going while a big pattern is being drawn.
    el("div", { class: "loading-bar" }, [el("div", { class: "loading-bar-fill" })]),
    loaderHint,
  ]);
  let isTransitioningToProject = false;
  // The grid overlay is hidden behind the loader; it's drawn again once the loader goes.
  let gridHiddenForLoader = false;
  const updateLoaderVisibility = () => {
    const openingProjection = vs.pendingProjection || isTransitioningToProject;
    const shouldShowLoader =
      openingProjection ||
      (!Engine.settings.isCalibrating &&
        (vs.renderingFile !== "" ||
          webglRenderer.isLoadingTexture()));
    projectLoader.style.display = shouldShowLoader ? "flex" : "none";
    loaderText.textContent = openingProjection ? t("Project.openingPattern") : t("Core.loading");
    loaderHint.textContent = openingProjection ? t("Project.openingPatternHint") : "";
    if (openingProjection) {
      gridOverlay.style.display = "none";
      gridHiddenForLoader = true;
    } else if (gridHiddenForLoader) {
      // Draw the overlays (grid, wrong side) the loader was hiding, without waiting for a move.
      gridHiddenForLoader = false;
      updateTransform(ctx);
    }
  };
  const webglRenderer = new WebGLPatternRenderer(workspace, patternLayer, () => {
    workspace.classList.toggle("webgl-ready", webglRenderer.hasTexture());
    updateLoaderVisibility();
  });
  workspace.append(calWrapper, patternLayer, mirroredLayer, webglRenderer.canvas, viewportRect, guidelinesSvg, draftingSvg);
  // Always says when the pattern is mirrored, and turns it off in one tap.
  const mirrorChip = el("button", {
    type: "button",
    class: "mirror-chip",
    title: t("Project.turnOffMirror"),
    "aria-label": t("Project.turnOffMirror"),
    style: "display: none;",
    onclick: () => interactions.turnOffMirror(),
  }, [
    el("span", { class: "mirror-chip-label" }, [t("Project.mirrored")]),
    icon("close", { class: "mirror-chip-close" }),
  ]);
  const mainArea = el("div", { class: "project-main-area" }, [workspace, gridOverlay, movementPad, mirrorChip, projectLoader]);
  document.body.appendChild(magnifier);

  let toolbar: HTMLElement = el("div");
  let lineSettingsElement: HTMLElement = el("div");
  let layersToolbarElement: HTMLElement = el("div");
  let guidelineToolbarElement: HTMLElement = el("div");
  let draftingToolbarElement: HTMLElement = el("div");
  // Style selected in the project Styles panel (tap a line on the pattern to select it).
  let selectedStyleGroupId: string | null = null;
  // Paths selected in the project Paths panel.
  let selectedElementIds = new Set<string>();

  const dom: ProjectDOM = {
    container, workspace, calWrapper, patternLayer, mirroredLayer, webglRenderer, magContent, crosshair, magnifier,
    viewportRect, guidelinesSvg, draftingSvg, gridOverlay, movementPad, 
    calibrateGridNode: el("div"), toolbar, lineSettingsElement, layersToolbarElement, guidelineToolbarElement, 
    draftingToolbarElement, recolorMatrixEl, erodeMorphologyEl, mainArea
  };

  // The fix for each warning, as a link in it.
  // In extended mode the calibration is the projector window's, so it's that window's screen
  // that's checked (this one can be resized freely).
  const currentCalibrationContext = () => Extend.getProjectorContext() ?? getCalibrationContext(isFullscreen());

  const warningActions: WarningActions = {
    // In extended mode, the projector window's own button puts it back in full screen.
    enterFullScreen: () => { if (Extend.isExtended()) Extend.focusProjector(); else requestFullscreen(); },
    exitFullScreen: () => { exitFullscreen(); },
    recalibrate: () => {
      Engine.settings.isCalibrating = true;
      Engine.settings.isZoomedOut = false;
      state.triggerNotify();
    },
    resetScale: () => {
      Engine.settings.patternScale = 100;
      Engine.saveSettings();
      updateTransform(ctx);
      state.triggerNotify();
    },
    // Opens the scale popover on the rail's scale button.
    editScale: () => {
      if (!isScalePopoverOpen()) toolbarCallbacks.toggleScaleMenu();
    },
    resetZoom: () => Extend.resetView(),
  };

  // While typing on a touch screen, the on-screen keyboard shrinks the window, which isn't the
  // window changing since calibrating: keep the verdict from before the keyboard came up.
  let wasInvalidated = false;
  const updateWarningBanner = () => {
    const s = Engine.settings;
    const fullScreen = isFullscreen();
    const projectorContext = Extend.getProjectorContext();
    const isInvalidated = projectorContext
      ? s.savedCalibrationContext !== null && calibrationContextsDiffer(s.savedCalibrationContext, projectorContext)
      : isOnScreenKeyboardLikelyOpen()
        ? wasInvalidated
        : s.savedCalibrationContext !== null && getIsInvalidatedCalibrationContext(s.savedCalibrationContext, fullScreen);
    wasInvalidated = isInvalidated;
    const isImage = !!state.currentFileName.toLowerCase().match(/\.(png|jpe?g|webp)$/i);
    const isScaleChanged = s.patternScale !== 100;
    const isZoomed = Extend.isViewZoomed();
    const shouldShowWarning = !s.isCalibrating && (isInvalidated || isZoomed || (!Engine.session.isScaleWarningDismissed && (isImage || isScaleChanged)));

    const existingBanner = mainArea.querySelector(".warning-banner-container") as HTMLElement | null;
    if (!shouldShowWarning) {
      existingBanner?.remove();
      return;
    }
    const warning: ProjectWarning = isInvalidated
      ? { kind: "calibration", mismatch: getCalibrationMismatch(s.savedCalibrationContext!, currentCalibrationContext()) }
      : isZoomed
        ? { kind: "zoomed" }
        : isImage
          ? { kind: "image" }
          : { kind: "scale", percent: s.patternScale };
    const parts = getWarningParts(warning, warningActions);
    // Rebuilt only when the message changes (it's redrawn on every resize).
    if (existingBanner?.dataset.message === warningText(parts)) return;
    const newBanner = renderWarningBanner(parts);
    if (existingBanner) existingBanner.replaceWith(newBanner);
    else mainArea.append(newBanner);
  };

  const ctx: ProjectContext = {
    vs,
    dom,
    refreshView: () => state.triggerNotify(),
    updateTransform: () => updateTransform(ctx),
    updateWarningBanner
  };

  let wasCalibrating = Engine.settings.isCalibrating;

  ctx.refreshView = () => {
    const s = Engine.settings;
    const calibratingChanged = s.isCalibrating !== wasCalibrating;
    if (calibratingChanged) {
      wasCalibrating = s.isCalibrating;
    }
    document.querySelector(".app-rail")?.classList.toggle("is-calibrating", s.isCalibrating);
    const oldHeaderToolbar = document.querySelector(".rail-tools .rail-toolbar");
    
    
    const isMetadataLoaded = !!(PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount > 0);
    const newToolbar = renderProjectToolbar(s, toolbarCallbacks, isMetadataLoaded);
    if (s.isCalibrating) newToolbar.classList.add("calibrate-toolbar");
    if (toolbar && toolbar.parentNode) toolbar.replaceWith(newToolbar);
    toolbar = newToolbar;
    dom.toolbar = newToolbar;

    const railTools = document.querySelector(".app-rail .rail-tools");
    if (railTools && state.headerToolbar) {
      if (oldHeaderToolbar) {
        oldHeaderToolbar.replaceWith(state.headerToolbar);
      } else {
        railTools.replaceChildren(state.headerToolbar);
      }
    } else if (oldHeaderToolbar && state.headerToolbar) {
      oldHeaderToolbar.replaceWith(state.headerToolbar);
    }

    if (calibratingChanged) {
      closeScalePopover();
      closeRotatePopover();
      closeLineWeightPopover();
      state.headerActions = null;
      const railActions = document.querySelector(".app-rail .rail-actions");
      if (railActions) {
        const fileInput = railActions.querySelector("#header-file-input");
        railActions.replaceChildren(...(fileInput ? [fileInput] : []));
      }
    }
    syncStyleHighlight();
    const newLineSettings = renderLineSettings(s, lineSettingsCallbacks);
    lineSettingsElement.replaceWith(newLineSettings);
    lineSettingsElement = newLineSettings;
    dom.lineSettingsElement = newLineSettings;

    const newLayersToolbar = renderLayersToolbar(s, layersToolbarCallbacks);
    layersToolbarElement.replaceWith(newLayersToolbar);
    layersToolbarElement = newLayersToolbar;
    dom.layersToolbarElement = newLayersToolbar;

    const newGuidelineToolbar = renderGuidelineToolbar(s, guidelineToolbarCallbacks);
    guidelineToolbarElement.replaceWith(newGuidelineToolbar);
    guidelineToolbarElement = newGuidelineToolbar;
    dom.guidelineToolbarElement = newGuidelineToolbar;

    const newDraftingToolbar = renderDraftingToolbar(s, draftingToolbarCallbacks);
    draftingToolbarElement.replaceWith(newDraftingToolbar);
    draftingToolbarElement = newDraftingToolbar;
    dom.draftingToolbarElement = newDraftingToolbar;

    workspace.className = `project-workspace ${webglRenderer.hasTexture() ? "webgl-ready" : ""} ${s.isZoomedOut ? "zoomed-out" : ""} ${s.isMagnifying ? "magnifying" : ""} ${s.showGuideline && !s.isDrawing && s.isWaitingToDrawNewLine ? "guideline-active" : ""} ${s.showDraftingToolbar && !s.isDrawing && s.isWaitingToDrawNewRectangle ? "drafting-active" : ""} ${s.showDraftingToolbar && s.draftingMode === "line" ? "drafting-line" : ""} ${s.showDraftingToolbar && s.draftingMode === "text" ? "drafting-text" : ""} ${s.isDrawing ? "drawing" : ""}`;
    if (!s.isMagnifying && !s.showGuideline && !s.showDraftingToolbar) {
      magnifier.style.display = "none";
      magnifier.classList.remove("magnifier-lens");
      callout.hide();
    }
    gridOverlay.style.pointerEvents = "none";
    if (movementPad) {
      movementPad.style.display = s.showMovement ? "grid" : "none";
      (movementPad as any).updatePadState?.();
    }
    mirrorChip.style.display = Engine.getActiveMirror(s) ? "flex" : "none";
    (dom.calibrateGridNode as any).updateHandlesVisibility?.();
    updateTransform(ctx);
    updateLoaderVisibility();
    syncToolbarOffset();
    requestAnimationFrame(syncToolbarOffset);
  };

  /**
   * How far the open toolbar reaches down from the top of the view, as --toolbar-offset, so the
   * warning banner frame starts below it instead of underneath it.
   */
  function syncToolbarOffset() {
    const viewTop = container.getBoundingClientRect().top;
    let bottom = 0;
    container.querySelectorAll(".line-settings-toolbar:not(.scale-menu), .calibrate-toolbar").forEach((el) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.height > 0 && r.top - viewTop < 24) bottom = Math.max(bottom, r.bottom - viewTop);
    });
    const value = `${Math.round(bottom)}px`;
    if (container.style.getPropertyValue("--toolbar-offset") !== value) {
      container.style.setProperty("--toolbar-offset", value);
    }
  }

  const updateCachedPages = () => {
    vs.cachedPages = Array.from(patternLayer.querySelectorAll('.pattern-page')).map(el => {
      return {
        el: el as SVGGElement,
        x: parseFloat(el.getAttribute('data-x') || '0'),
        y: parseFloat(el.getAttribute('data-y') || '0'),
        w: parseFloat(el.getAttribute('data-w') || '0'),
        h: parseFloat(el.getAttribute('data-h') || '0'),
      };
    });
  };

  const calibrateGridNode = renderCalibrateGrid(Engine.settings, { 
    onUpdate: () => updateTransform(ctx), 
    isOverlay: () => !Engine.settings.isCalibrating, 
    theme: document.documentElement.dataset.theme as any || "light",
    isLoaded: () => Engine.settingsLoaded,
    onSave: () => Engine.saveSettings(),
    // Extended: the default corners for the projector window, not this one.
    onResetPoints: (w, h, s) => (Extend.isExtended() ? Extend.resetCalibrationPoints(s) : Engine.resetPoints(w, h, s as any)),
    onSaveAndProject: () => toolbarCallbacks.startProjecting()
  });
  dom.calibrateGridNode = calibrateGridNode;
  calWrapper.appendChild(calibrateGridNode);

  // Extended mode changes this window's corners (fitting the projector frame, or the flat view
  // while projecting): redraw to match.
  Extend.setViewListener(() => {
    updateTransform(ctx);
    (calibrateGridNode as any).updateUI?.();
  });
  const unsubExtend = Extend.onExtendChange(() => {
    ctx.refreshView();
    updateWarningBanner();
  });

  const getProjectSvgWithAnnotations = (): string => {
    const originalSvg = dom.patternLayer.querySelector("svg");
    if (!originalSvg) return "";

    const svgEl = originalSvg.cloneNode(true) as SVGSVGElement;
    svgEl.querySelectorAll(".drafting-annotations").forEach((el) => el.remove());
    stripTransientMarkup(svgEl);

    const { totalW, totalH } = getStitchedDimensions();
    let vbMinX = 0;
    let vbMinY = 0;
    let vbW = totalW || 1000;
    let vbH = totalH || 800;

    const vbAttr = svgEl.getAttribute("viewBox");
    if (vbAttr) {
      const parts = vbAttr.split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts.every((n) => !isNaN(n))) {
        [vbMinX, vbMinY, vbW, vbH] = parts;
      }
    }

    const scaleX = totalW > 0 ? vbW / totalW : 1;
    const scaleY = totalH > 0 ? vbH / totalH : 1;
    const toSvgX = (px: number) => vbMinX + px * scaleX;
    const toSvgY = (py: number) => vbMinY + py * scaleY;
    const toSvgW = (pw: number) => pw * scaleX;
    const toSvgH = (ph: number) => ph * scaleY;

    let minX = vbMinX;
    let minY = vbMinY;
    let maxX = vbMinX + vbW;
    let maxY = vbMinY + vbH;

    const expandBounds = (x: number, y: number, pad = 0) => {
      if (x - pad < minX) minX = x - pad;
      if (y - pad < minY) minY = y - pad;
      if (x + pad > maxX) maxX = x + pad;
      if (y + pad > maxY) maxY = y + pad;
    };

    if (Engine.settings.rectangles.length > 0 || Engine.settings.draftingLines.length > 0 || Engine.settings.draftingTexts.length > 0) {
      const annotationsGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
      annotationsGroup.setAttribute("class", "drafting-annotations");
      annotationsGroup.setAttribute("data-drafting-json", JSON.stringify({
        rectangles: Engine.settings.rectangles,
        draftingLines: Engine.settings.draftingLines,
        draftingTexts: Engine.settings.draftingTexts,
      }));

      Engine.settings.rectangles.forEach((rect) => {
        const rx = toSvgX(rect.x);
        const ry = toSvgY(rect.y);
        const rw = toSvgW(rect.w);
        const rh = toSvgH(rect.h);
        const pad = 4 * Math.max(scaleX, scaleY);
        expandBounds(rx, ry, pad);
        expandBounds(rx + rw, ry + rh, pad);

        const rectEl = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        rectEl.setAttribute("x", rx.toString());
        rectEl.setAttribute("y", ry.toString());
        rectEl.setAttribute("width", rw.toString());
        rectEl.setAttribute("height", rh.toString());
        rectEl.setAttribute("fill", "none");
        rectEl.setAttribute("stroke", "#000");
        rectEl.setAttribute("stroke-width", "4");
        rectEl.setAttribute("vector-effect", "non-scaling-stroke");
        annotationsGroup.appendChild(rectEl);
      });
      Engine.settings.draftingLines.forEach((line) => {
        const toSvg = (p: { x: number; y: number }) => ({ x: toSvgX(p.x), y: toSvgY(p.y) });
        const d = Engine.draftingLinePathD(line, toSvg);
        if (!d) return;
        const pad = (line.lineWeight || 2) * Math.max(scaleX, scaleY);
        Engine.draftingLineExtent(line).forEach((p) => {
          const q = toSvg(p);
          expandBounds(q.x, q.y, pad);
        });

        const pathEl = document.createElementNS("http://www.w3.org/2000/svg", "path");
        pathEl.setAttribute("d", d);
        pathEl.setAttribute("fill", "none");
        pathEl.setAttribute("stroke", "#000");
        pathEl.setAttribute("stroke-width", (line.lineWeight || 2).toString());
        pathEl.setAttribute("stroke-linejoin", "round");
        pathEl.setAttribute("vector-effect", "non-scaling-stroke");
        annotationsGroup.appendChild(pathEl);
      });
      Engine.settings.draftingTexts.forEach((textObj) => {
        const tx = toSvgX(textObj.x);
        const ty = toSvgY(textObj.y);
        const fs = toSvgH(textObj.fontSize);
        const box = Engine.draftingTextBox(textObj);
        const lines = box.lines;
        for (const [bx, by] of [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]]) {
          const p = Engine.draftingTextToPattern(textObj, { x: bx, y: by });
          expandBounds(toSvgX(p.x), toSvgY(p.y), 0);
        }

        const textEl = document.createElementNS("http://www.w3.org/2000/svg", "text");
        textEl.setAttribute("x", tx.toString());
        textEl.setAttribute("y", ty.toString());
        textEl.setAttribute("font-size", fs.toString());
        textEl.setAttribute("font-family", Engine.DRAFTING_TEXT_FONT);
        if (textObj.rotation) textEl.setAttribute("transform", `rotate(${textObj.rotation} ${tx} ${ty})`);
        textEl.setAttribute("fill", "#000");
        textEl.setAttribute("text-anchor", "middle");
        textEl.setAttribute("dominant-baseline", "middle");
        lines.forEach((l, i) => {
          const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
          tspan.setAttribute("x", tx.toString());
          if (i > 0) tspan.setAttribute("dy", `${Engine.DRAFTING_TEXT_LINE_HEIGHT}em`);
          tspan.textContent = l;
          textEl.appendChild(tspan);
        });
        annotationsGroup.appendChild(textEl);
      });

      svgEl.appendChild(annotationsGroup);
    }

    const newVbW = maxX - minX;
    const newVbH = maxY - minY;
    if (minX < vbMinX || minY < vbMinY || maxX > vbMinX + vbW || maxY > vbMinY + vbH) {
      svgEl.setAttribute("viewBox", `${minX} ${minY} ${newVbW} ${newVbH}`);
      const newWidthIn = (newVbW / scaleX) / 96;
      const newHeightIn = (newVbH / scaleY) / 96;
      svgEl.setAttribute("width", `${newWidthIn}in`);
      svgEl.setAttribute("height", `${newHeightIn}in`);
    }

    let svgContent = "";
    try {
      const serializer = new XMLSerializer();
      svgContent = serializer.serializeToString(svgEl);
    } catch (e) {
      console.error("XMLSerializer failed, falling back to innerHTML", e);
    }

    if (!svgContent || svgContent === "undefined") {
      svgContent = dom.patternLayer.innerHTML;
    }

    if (svgContent && !svgContent.includes('xmlns="http://www.w3.org/2000/svg"')) {
      svgContent = svgContent.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    }

    return svgContent;
  };

  const applyDraftedBoundsToPatternLayer = () => {
    const svgEl = dom.patternLayer.querySelector("svg") as SVGSVGElement | null;
    if (!svgEl) return;

    const { totalW: currentW, totalH: currentH } = getStitchedDimensions();
    let baseMinX = Number(svgEl.getAttribute("data-base-min-x"));
    let baseMinY = Number(svgEl.getAttribute("data-base-min-y"));
    let baseVbW = Number(svgEl.getAttribute("data-base-vb-w"));
    let baseVbH = Number(svgEl.getAttribute("data-base-vb-h"));
    let baseW = Number(svgEl.getAttribute("data-base-w-px"));
    let baseH = Number(svgEl.getAttribute("data-base-h-px"));
    let offsetPxX = Number(svgEl.getAttribute("data-offset-px-x"));
    let offsetPxY = Number(svgEl.getAttribute("data-offset-px-y"));

    if (isNaN(baseVbW) || baseVbW <= 0) {
      baseMinX = 0;
      baseMinY = 0;
      baseVbW = currentW || 1000;
      baseVbH = currentH || 800;
      const vbAttr = svgEl.getAttribute("viewBox");
      if (vbAttr) {
        const parts = vbAttr.split(/[\s,]+/).map(Number);
        if (parts.length === 4 && parts.every((n) => !isNaN(n))) {
          [baseMinX, baseMinY, baseVbW, baseVbH] = parts;
        }
      }
      baseW = currentW || 1000;
      baseH = currentH || 800;
      offsetPxX = 0;
      offsetPxY = 0;
      svgEl.setAttribute("data-base-min-x", String(baseMinX));
      svgEl.setAttribute("data-base-min-y", String(baseMinY));
      svgEl.setAttribute("data-base-vb-w", String(baseVbW));
      svgEl.setAttribute("data-base-vb-h", String(baseVbH));
      svgEl.setAttribute("data-base-w-px", String(baseW));
      svgEl.setAttribute("data-base-h-px", String(baseH));
      svgEl.setAttribute("data-offset-px-x", "0");
      svgEl.setAttribute("data-offset-px-y", "0");
    }

    const scaleX = baseW > 0 ? baseVbW / baseW : 1;
    const scaleY = baseH > 0 ? baseVbH / baseH : 1;

    let minPxX = offsetPxX;
    let minPxY = offsetPxY;
    let maxPxX = offsetPxX + baseW;
    let maxPxY = offsetPxY + baseH;

    const expandPx = (x: number, y: number, pad = 0) => {
      if (x - pad < minPxX) minPxX = x - pad;
      if (y - pad < minPxY) minPxY = y - pad;
      if (x + pad > maxPxX) maxPxX = x + pad;
      if (y + pad > maxPxY) maxPxY = y + pad;
    };

    Engine.settings.rectangles.forEach((r) => {
      expandPx(r.x, r.y, 4);
      expandPx(r.x + r.w, r.y + r.h, 4);
    });
    Engine.settings.draftingLines.forEach((l) => {
      const pad = l.lineWeight || 2;
      Engine.draftingLineExtent(l).forEach((p) => expandPx(p.x, p.y, pad));
    });
    Engine.settings.draftingTexts.forEach((tObj) => {
      const box = Engine.draftingTextBox(tObj);
      for (const [bx, by] of [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]]) {
        const p = Engine.draftingTextToPattern(tObj, { x: bx, y: by });
        expandPx(p.x, p.y, 0);
      }
    });

    const shiftPxX = -minPxX;
    const shiftPxY = -minPxY;
    const newW = maxPxX - minPxX;
    const newH = maxPxY - minPxY;

    if (Math.abs(shiftPxX) > 1e-3 || Math.abs(shiftPxY) > 1e-3 || Math.abs(newW - currentW) > 1e-3 || Math.abs(newH - currentH) > 1e-3) {
      const newOffsetPxX = offsetPxX + shiftPxX;
      const newOffsetPxY = offsetPxY + shiftPxY;
      const newMinX = baseMinX - newOffsetPxX * scaleX;
      const newMinY = baseMinY - newOffsetPxY * scaleY;
      const newVbW = newW * scaleX;
      const newVbH = newH * scaleY;

      svgEl.setAttribute("viewBox", `${newMinX} ${newMinY} ${newVbW} ${newVbH}`);
      svgEl.setAttribute("width", `${newW / 96}in`);
      svgEl.setAttribute("height", `${newH / 96}in`);
      svgEl.setAttribute("data-offset-px-x", String(newOffsetPxX));
      svgEl.setAttribute("data-offset-px-y", String(newOffsetPxY));

      if (Math.abs(shiftPxX) > 1e-3 || Math.abs(shiftPxY) > 1e-3) {
        Engine.settings.rectangles.forEach((r) => { r.x += shiftPxX; r.y += shiftPxY; });
        Engine.settings.draftingLines.forEach((l) => Engine.translateDraftingLine(l, shiftPxX, shiftPxY));
        Engine.settings.draftingTexts.forEach((tObj) => { tObj.x += shiftPxX; tObj.y += shiftPxY; });
        Engine.settings.lines.forEach((gLine) => {
          gLine.points[0].x += shiftPxX; gLine.points[0].y += shiftPxY;
          gLine.points[1].x += shiftPxX; gLine.points[1].y += shiftPxY;
        });
      }

      if (PrepEngine.cachedPrepData) {
        PrepEngine.cachedPrepData.dimensions = { width: newW, height: newH };
      }

      const deltaCenterX = (minPxX + maxPxX - currentW) / 2;
      const deltaCenterY = (minPxY + maxPxY - currentH) / 2;
      if (Math.abs(deltaCenterX) > 1e-3 || Math.abs(deltaCenterY) > 1e-3) {
        const s = Engine.settings;
        const unitFactor = s.unit === "in" ? 1 : 2.54;
        const pxToUnits = unitFactor / 96;
        const scale = (s.patternScale || 100) / 100;
        let dx = deltaCenterX * pxToUnits * scale;
        let dy = deltaCenterY * pxToUnits * scale;
        if (s.flipH) dx = -dx;
        if (s.flipV) dy = -dy;
        const rad = (s.rotation * Math.PI) / 180;
        const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
        const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
        s.panX += rx * s.zoom;
        s.panY += ry * s.zoom;
      }

      if (dom.magContent.firstElementChild) {
        dom.magContent.firstElementChild.setAttribute("viewBox", `${newMinX} ${newMinY} ${newVbW} ${newVbH}`);
        dom.magContent.firstElementChild.setAttribute("width", `${newW / 96}in`);
        dom.magContent.firstElementChild.setAttribute("height", `${newH / 96}in`);
      }
      dom.webglRenderer?.invalidateTexture();
    }
  };

  const exportProject = (format: "pdf" | "svg", fileName: string, loadAfterExport?: boolean, pdfOptions?: any) => {
    applyDraftedBoundsToPatternLayer();
    const svgContent = getProjectSvgWithAnnotations();
    if (!svgContent) return;
    if (format === "svg") {
      state.currentSvg = svgContent;
      if (loadAfterExport) {
        lastFileName = fileName + ".svg";
      }
    }
    Engine.saveSettings();
    ctx.refreshView();
    import("@/lib/pdf-export").then(({ exportSvgContent }) => {
      exportSvgContent(svgContent, format, fileName, loadAfterExport, pdfOptions);
    });
  };

  const handleProjectSave = async () => {
    applyDraftedBoundsToPatternLayer();
    const svgContent = getProjectSvgWithAnnotations();
    if (!svgContent) return;
    state.currentSvg = svgContent;
    const { saveFileDirectly, isFileSystemAccessSupported } = await import("@/lib/file-system");
    const saved = await saveFileDirectly(svgContent);
    if (saved) {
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

  const interactions = setupProjectInteractions({
    elements: { container, workspace, magnifier, magContent, crosshair, guidelinesSvg, draftingSvg, callout },
    state: vs,
    callbacks: {
      updateTransform: () => updateTransform(ctx),
      refreshView: ctx.refreshView,
      getStitchedDimensions,
      save: handleProjectSave,
      onPatternTap: (x, y, e) => handlePatternTap(x, y, e),
      findPatternLineAt: (clientX, clientY) => {
        const r = workspace.getBoundingClientRect();
        const { totalW, totalH } = getStitchedDimensions();
        const s = Engine.settings;
        const invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        return findPatternLineAt({
          patternLayer,
          renderer: webglRenderer,
          toPattern: (x, y) => Engine.transformPoint(Engine.transformPoint({ x, y }, invCal), matToPattern),
          patternW: totalW,
          patternH: totalH,
          lineWeight: s.lineWeight,
        }, { x: clientX - r.left, y: clientY - r.top });
      },
      snapToLines: () => getSnapToLines(),
      editDraftingText: (index) => textEditor.start(index),
      hasLayers: () => (PrepEngine.cachedPrepData?.layers?.length || 0) > 0,
    }
  });

  // Typing drafted text in place, over the text on the pattern.
  const textEditor = new DraftingTextEditor({
    getText: (i) => Engine.settings.draftingTexts[i],
    getViewMatrix: () => getDraftingViewMatrix(Engine.settings, {
      workspaceRect: workspace.getBoundingClientRect(),
      ...getStitchedDimensions(),
    }),
    onChange: (i, text) => interactions.setDraftingTextContent(i, text),
    onDone: (i) => interactions.finishDraftingTextEdit(i),
  }, [draftingSvg]);
  workspace.append(textEditor.root);


  // A rectangle resized with its steppers on the canvas: redraw the toolbar's steppers to match,
  // once the clicks or typing pause (redrawing on every step would be wasted work).
  let toolbarRefreshTimer: number | null = null;
  const measureActions = {
    ...interactions,
    onRectangleEdited: () => {
      if (toolbarRefreshTimer !== null) clearTimeout(toolbarRefreshTimer);
      toolbarRefreshTimer = window.setTimeout(() => {
        toolbarRefreshTimer = null;
        ctx.refreshView();
      }, 200);
    },
  };

  const measureInputs = new MeasureInputs(
    () => getMeasureGroups(Engine.settings, {
      isPanning: vs.isPanning,
      workspaceRect: workspace.getBoundingClientRect(),
      ...getStitchedDimensions(),
    }, measureActions),
    [guidelinesSvg, draftingSvg]
  );
  workspace.append(measureInputs.root);

  const proceedToProject = () => {
    isTransitioningToProject = true;
    updateLoaderVisibility();

    // Let the loader show before the pattern is drawn, which can keep the page busy for a while.
    requestAnimationFrame(() => setTimeout(() => {
      Engine.settings.isCalibrating = false;
      Engine.settings.showMovement = false;
      Engine.settings.savedCalibrationContext = currentCalibrationContext();
      Engine.saveSettings();
      ctx.refreshView();

      // The loader stays until the pattern's drawn for projecting: with WebGL that starts a moment
      // after, and ending at a set time showed the loader, hid it, then showed it again. A few
      // seconds at most.
      const started = Date.now();
      const finishTransition = () => {
        const drawing = webglRenderer.isSupported() && !webglRenderer.hasTexture();
        if (drawing && Date.now() - started < 3000) {
          setTimeout(finishTransition, 100);
          return;
        }
        isTransitioningToProject = false;
        updateLoaderVisibility();
      };
      setTimeout(finishTransition, 300);
    }, 0));
  };

  const proceed = () => {
    const isMultiPage = PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount > 1;
    if (isMultiPage && vs.warnedFile !== state.currentFileName) {
      vs.warnedFile = state.currentFileName;
      showOnePageModal(ctx, () => proceedToProject());
    } else {
      proceedToProject();
    }
  };

  const toolbarCallbacks = {
    updateTransform: () => updateTransform(ctx), 
    refreshView: ctx.refreshView, 
    recenter: interactions.recenter, 
    rotate: interactions.rotate, 
    setRotation: interactions.setRotation, 
    flipH: interactions.flipH, 
    flipV: interactions.flipV, 
    toggleMagnify: interactions.toggleMagnify, 
    toggleZoomOut: interactions.toggleZoomOut,
    toggleScaleMenu: () => {
      if (isScalePopoverOpen()) {
        closeScalePopover();
      } else {
        const scaleBtn = document.querySelector(".btn-scale") as HTMLElement;
        if (scaleBtn) {
          openScalePopover(scaleBtn, Engine.settings, toolbarCallbacks);
        }
      }
    },
    toggleLineSettings: () => { 
      Engine.settings.showLineSettings = !Engine.settings.showLineSettings;
      if (Engine.settings.showLineSettings) {
        Engine.settings.showGuideline = false;
        Engine.settings.showDraftingToolbar = false;
        Engine.settings.showLayers = false;
      }
      ctx.refreshView(); 
    },
    hasLayers: () => (PrepEngine.cachedPrepData?.layers?.length || 0) > 0,
    toggleLayers: () => {
      Engine.settings.showLayers = !Engine.settings.showLayers;
      if (Engine.settings.showLayers) {
        Engine.settings.showGuideline = false;
        Engine.settings.showDraftingToolbar = false;
        Engine.settings.showLineSettings = false;
      }
      ctx.refreshView();
    },
    resetSession: () => { Engine.resetSession(); state.triggerNotify(); }, 
    fitToScreen: () => { Engine.settings.showGuideline = false; Engine.settings.zoom = 1; Engine.settings.panX = 0; Engine.settings.panY = 0; updateTransform(ctx); ctx.refreshView(); },
    startProjecting: () => {
      if (!PrepEngine.cachedPrepData || PrepEngine.cachedPrepData.pageCount === 0 || vs.renderingFile !== "") {
        vs.pendingProjection = true;
        updateLoaderVisibility();
      } else {
        proceed();
      }
    },
    toggleDraftingToolbar: interactions.toggleDraftingToolbar,
    toggleGuideline: interactions.toggleGuideline,
    deleteLine: interactions.deleteLine,
    alignToCenter: interactions.alignToCenter,
    translatePatternByLine: interactions.translatePatternByLine,
    updateLineDistance: interactions.updateLineDistance,
    updateLineAngle: interactions.updateLineAngle,
    export: exportProject,
    save: handleProjectSave
  };


  const selectAppearanceTab = (tab: AppearanceTab) => {
    setLastAppearanceTab(tab);
    Engine.settings.showLayers = tab === "layers";
    Engine.settings.showLineSettings = tab !== "layers";
    ctx.refreshView();
  };

  const activeEditTab = (): "styles" | "paths" | null =>
    Engine.settings.showLineSettings && !Engine.settings.isCalibrating
      ? (getLastAppearanceTab() === "paths" ? "paths" : "styles")
      : null;

  /**
   * Shows the current selection on the pattern. Styles and Paths share one selection, so it
   * survives switching tabs and is only cleared when the show/hide panel closes.
   */
  function syncStyleHighlight() {
    const panelOpen = (Engine.settings.showLineSettings || Engine.settings.showLayers) && !Engine.settings.isCalibrating;
    if (!panelOpen) {
      selectedStyleGroupId = null;
      clearStyleSelection();
      selectedElementIds.clear();
    }
    const groupIds = panelOpen ? getSelectedStyleGroupIds(selectedStyleGroupId) : [];
    const elementIds = panelOpen ? Array.from(selectedElementIds) : [];
    // With WebGL the highlight is a recolour in the shader (an ID texture plus a lookup of
    // what's selected), so selecting doesn't touch the SVG or rasterize the pattern again.
    // Without it, the SVG itself is restyled.
    const viaWebGL = webglRenderer.isSupported();
    if (applyStyleHighlight(patternLayer, viaWebGL ? [] : groupIds, viaWebGL ? [] : elementIds)) {
      magContent.innerHTML = "";
      magMirror.innerHTML = "";
      mirroredLayer.innerHTML = "";
      webglRenderer.invalidateTexture();
    }
    if (viaWebGL) {
      webglRenderer.setIdsWanted(panelOpen && Engine.settings.showLineSettings);
      webglRenderer.setSelection(groupIds, elementIds);
    }
  }

  /**
   * The style group or path under a tap: read from the renderer's ID textures when they're
   * ready (no work for the browser), else by hit-testing the pattern SVG.
   */
  const pickOnPattern = (clientX: number, clientY: number, attr: "data-style-group-id" | "data-element-id"): string | null => {
    const picked = webglRenderer.pickAt(clientX, clientY);
    if (picked !== undefined) {
      const id = picked && (attr === "data-element-id" ? picked.elementId : picked.groupId);
      return id || null;
    }
    return hitTestPattern(workspace, patternLayer, clientX, clientY, attr);
  };

  const applyEdits = () => {
    applyStyleEdits(patternLayer, [magContent, magMirror, mirroredLayer], () => webglRenderer.invalidateTexture());
    syncStyleHighlight();
    PrepEngine.debouncedPersist();
  };

  const handlePatternTap = (clientX: number, clientY: number, e?: MouseEvent | PointerEvent) => {
    const tab = activeEditTab();
    const isStyleMode = tab === "styles" || Boolean(e?.altKey);
    if (isStyleMode) {
      const gid = pickOnPattern(clientX, clientY, "data-style-group-id");
      if (!gid) return;
      selectedStyleGroupId = toggleStyleSelection(gid, selectedStyleGroupId);
      styleListComponent.update();
    } else if (tab === "paths") {
      const id = pickOnPattern(clientX, clientY, "data-element-id");
      if (!id) return;
      if (selectedElementIds.has(id)) selectedElementIds.delete(id);
      else selectedElementIds.add(id);
      pathListComponent.update();
    } else {
      return;
    }
    syncStyleHighlight();
    showHideBarComponent.update();
    updateTransform(ctx);
  };

  const afterPathChange = () => {
    applyEdits();
    showHideBarComponent.update();
    pathListComponent.update();
    updateTransform(ctx);
  };

  // Shared Styles + Paths selection: Hide, Clear and Show all act on both tabs at once.
  const projectHistory = createHistoryButtons({
    canUndo: canUndoEdit,
    canRedo: canRedoEdit,
    onUndo: () => undoEdit(),
    onRedo: () => redoEdit(),
  });
  const afterSelectionChange = () => {
    applyEdits();
    showHideBarComponent.update();
    pathListComponent.update();
    styleListComponent.update();
    projectHistory.update();
    updateTransform(ctx);
  };
  setEditHistoryListener(afterSelectionChange);
  const getHistoryButtons = () => {
    projectHistory.update();
    return projectHistory.group;
  };
  const projectStyles = () => PrepEngine.cachedPrepData?.lineStyles || [];
  const selectionBar = {
    getStyleCount: () => getSelectedStyleGroupIds(selectedStyleGroupId).length,
    getPathCount: () => selectedElementIds.size,
    getHiddenCount: () =>
      new Set(projectStyles().filter((s: any) => s.visible === false).map((s: any) => baseStyleId(s.id))).size +
      getHiddenElementCount(),
    onHide: () => {
      const styleIds = new Set(getSelectedStyleGroupIds(selectedStyleGroupId));
      recordEdit(() => {
        projectStyles().forEach((s: any) => {
          if (styleIds.has(baseStyleId(s.id))) s.visible = false;
        });
        if (selectedElementIds.size > 0) hideElements(selectedElementIds);
      });
      clearStyleSelection();
      selectedStyleGroupId = null;
      selectedElementIds.clear();
      afterSelectionChange();
    },
    // Keep: hide everything that is not selected, styles and paths alike.
    onKeep: () => {
      const styleIds = new Set(getSelectedStyleGroupIds(selectedStyleGroupId));
      const pathIds = new Set(selectedElementIds);
      if (styleIds.size === 0 && pathIds.size === 0) return;
      const { visibleStyleIds, hidePathIds } = planKeep(
        patternLayer.querySelectorAll("[data-element-id]"),
        styleIds,
        pathIds
      );
      recordEdit(() => {
        projectStyles().forEach((s: any) => {
          if (s.visible !== false) s.visible = visibleStyleIds.has(baseStyleId(s.id));
        });
        if (hidePathIds.length > 0) hideElements(hidePathIds);
      });
      clearStyleSelection();
      selectedStyleGroupId = null;
      selectedElementIds.clear();
      afterSelectionChange();
    },
    onClear: () => {
      clearStyleSelection();
      selectedStyleGroupId = null;
      selectedElementIds.clear();
      afterSelectionChange();
    },
    onShowAll: () => {
      recordEdit(() => {
        projectStyles().forEach((s: any) => (s.visible = true));
        showAllElements();
      });
      afterSelectionChange();
    },
  };
  const pathListComponent = createProjectPathList({
    getSelectedCount: () => selectedElementIds.size,
    getHiddenCount: getHiddenElementCount,
    canUndo: canUndoHide,
    onHideSelected: () => {
      hideElements(selectedElementIds);
      selectedElementIds.clear();
      afterPathChange();
    },
    onClearSelection: () => {
      selectedElementIds.clear();
      syncStyleHighlight();
      pathListComponent.update();
      updateTransform(ctx);
    },
    onUndo: () => {
      undoHide();
      afterPathChange();
    },
    onShowAll: () => {
      showAllElements();
      afterPathChange();
    },
    selectionBar,
    getHistoryButtons,
  });

  const styleListComponent = createStyleList(
    () => PrepEngine.cachedPrepData?.lineStyles || [],
    {
      onStyleChange: applyEdits,
      onHighlightStyle: () => {},
      getSelectedStyleGroupId: () => selectedStyleGroupId,
      onClearSelection: () => {
        selectedStyleGroupId = null;
      },
      // The list sets the font size override on the style before calling this; just re-render.
      onLiveUpdateStyle: () => applyEdits(),
      selectionBar,
      getHistoryButtons,
    }
  );

  const showHideBarComponent = createShowHideBar({
    getMode: () => (activeEditTab() === "paths" ? "path" : "style"),
    onModeChange: (newMode) => {
      setLastAppearanceTab(newMode === "path" ? "paths" : "styles");
      showHideBarComponent.update();
      ctx.refreshView();
    },
    getSelectedCount: () =>
      getSelectedStyleGroupIds(selectedStyleGroupId).length + selectedElementIds.size,
    getHiddenCount: () => selectionBar.getHiddenCount(),
    onShowOnly: () => selectionBar.onKeep(),
    onHide: () => selectionBar.onHide(),
    onClear: () => selectionBar.onClear(),
    onShowAll: () => selectionBar.onShowAll(),
    canUndo: canUndoEdit,
    onUndo: () => {
      undoEdit();
      afterSelectionChange();
    },
    hasLayers: () => (PrepEngine.cachedPrepData?.layers?.length || 0) > 0,
    onSelectLayers: () => selectAppearanceTab("layers"),
  });

  const lineSettingsCallbacks = {
    getShowHideBar: () => {
      showHideBarComponent.update();
      return showHideBarComponent.container;
    },
    getPathList: () => {
      pathListComponent.update();
      return pathListComponent.container;
    },
    getStyleList: () => {
      styleListComponent.update();
      return styleListComponent.container;
    },
    onUpdateTransform: () => {
      if (vs.currentUpdateTransform) vs.currentUpdateTransform();
    },
    onSaveSettings: Engine.saveSettings,
    onSelectTab: selectAppearanceTab,
    hasLayers: () => (PrepEngine.cachedPrepData?.layers?.length || 0) > 0,
  };
    
  const guidelineToolbarCallbacks = {
    onTurnOffMirror: () => interactions.turnOffMirror(),
    onDeleteLine: interactions.deleteLine,
    onAlignToCenter: interactions.alignToCenter,
    onTranslatePatternByLine: interactions.translatePatternByLine,
  };
    
  const draftingToolbarCallbacks = {
    onSetMode: interactions.setDraftingMode,
    onAddRectangleAtCenter: interactions.addRectangleAtCenter,
    onAddDraftingTextAtCenter: interactions.addDraftingTextAtCenter,
    onEditDraftingText: interactions.editSelectedDraftingText,
    onDeleteSelected: interactions.deleteSelected,
    onUpdateRectangleDimensions: (w: string, h: string) => interactions.updateRectangleDimensions(w, h),
    onUpdateRectangleUnit: interactions.updateRectangleUnit,
    onTurnOffMirror: () => interactions.turnOffMirror(),
    onPenDone: (close?: boolean) => interactions.finishPen(!!close),
    onPenUndo: () => interactions.penUndoPoint(),
    onDuplicateSelected: () => { interactions.duplicateSelected(); },
    onUpdateDraftingLineUnit: (unit: "in" | "cm") => interactions.updateDraftingLineUnit(unit),
  };

  const layersToolbarCallbacks = {
    onSelectTab: selectAppearanceTab,
    hasLayers: () => (PrepEngine.cachedPrepData?.layers?.length || 0) > 0,
    getLayers: () => {
      const raw = PrepEngine.cachedPrepData?.layers || [];
      const seen = new Set<string>();
      return raw.filter((l) => {
        const key = (l.name || l.id || "").toString().trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    onLayerChange: () => {
      const layers = PrepEngine.cachedPrepData?.layers || [];
      if (PrepEngine.currentPdfBuffer) {
        const isMultiPage = PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount > 1;
        const range = isMultiPage ? "1" : "1-";
        const mime = state.fileData instanceof File ? state.fileData.type : "application/pdf";
        PrepEngine.postToWorker({
          type: "RENDER",
          pageRange: range,
          renderIndividual: true,
          pdfBuffer: PrepEngine.currentPdfBuffer,
          mimeType: mime,
          ...PrepEngine.getRenderFilters(),
        });
      } else {
        layers.forEach((l) => {
          const els = patternLayer.querySelectorAll(`[data-layer-id="${l.id}"]`);
          els.forEach((el) => {
            (el as HTMLElement).style.display = l.visible === false ? "none" : "";
          });
          if (dom.magnifier) {
            const magEls = dom.magnifier.querySelectorAll(`[data-layer-id="${l.id}"]`);
            magEls.forEach((el) => {
              (el as HTMLElement).style.display = l.visible === false ? "none" : "";
            });
          }
        });
      }
      PrepEngine.debouncedPersist();
    },
    onToggleAll: (targetVisible: boolean) => {
      const layers = PrepEngine.cachedPrepData?.layers || [];
      layers.forEach((l) => (l.visible = targetVisible));
      layersToolbarCallbacks.onLayerChange();
    }
  };

  initPattern(ctx, updateCachedPages, toolbarCallbacks);

  // Initial render of toolbars
  ctx.refreshView();
  
  if (filtersSvg) {
    mainArea.prepend(filtersSvg);
  }

  
  container.append(toolbar);
  container.append(lineSettingsElement);
  container.append(layersToolbarElement);
  container.append(guidelineToolbarElement);
  container.append(draftingToolbarElement);
  container.append(mainArea);
  


  if (!Engine.settings.isCalibrating && !Engine.settings.savedCalibrationContext) {
    Engine.settings.savedCalibrationContext = currentCalibrationContext();
  }

  updateWarningBanner();

  const onViewportResize = () => {
    updateWarningBanner();
  };
  window.addEventListener("resize", onViewportResize);
  window.addEventListener("fullscreenchange", onViewportResize);
  // Check again once the keyboard has gone (focus can leave after the last resize).
  const onFocusOut = () => setTimeout(updateWarningBanner, 0);
  document.addEventListener("focusout", onFocusOut);
  // A click off the guideline (another tool, a menu) unselects it. Presses on the pattern are
  // handled by the gestures, and the guideline's own toolbar keeps it.
  const onClickOffGuideline = (e: MouseEvent) => {
    const s = Engine.settings;
    if (!s.showGuideline || s.selectedLineIndex < 0) return;
    const target = e.target as Element | null;
    if (!target?.closest || target.closest(".project-workspace, .guideline-toolbar, .btn-guideline")) return;
    s.selectedLineIndex = -1;
    ctx.refreshView();
  };
  document.addEventListener("click", onClickOffGuideline, true);

  if (!vs.resizeObserver) {
    vs.resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      const ws = document.querySelector(".project-workspace");
      if (!entry || !ws) { 
        if (vs.resizeObserver) vs.resizeObserver.disconnect();
        return;
      }
      const { width, height } = entry.contentRect;
      const roundedWidth = Math.round(width);
      const roundedHeight = Math.round(height);
      if (roundedWidth === 0 || roundedHeight === 0 || (roundedWidth === Math.round(vs.lastObservedRect.w) && roundedHeight === Math.round(vs.lastObservedRect.h))) {
        return;
      }
      vs.lastObservedRect = { w: width, h: height };
      if (vs.currentUpdateTransform) vs.currentUpdateTransform();
      updateWarningBanner();
    });
  }

  requestAnimationFrame(() => {
    if (workspace.isConnected) {
      container.focus();
      if (Engine.settings.isCalibrating) {
        showAutoFullScreenModal();
      }
      Engine.loadSettings().then(() => {
        if (isFreshEntry) {
          return Engine.loadPatternSettings(state.currentFileName);
        }
        return Engine.ensurePatternSettingsLoaded(state.currentFileName);
      }).then(() => {
        const svgEl = dom.patternLayer.querySelector("svg");
        const draftingJson = svgEl?.getAttribute("data-drafting-json");
        if (draftingJson && Engine.settings.rectangles.length === 0 && Engine.settings.draftingLines.length === 0 && Engine.settings.draftingTexts.length === 0) {
          try {
            const parsed = JSON.parse(draftingJson);
            if (Array.isArray(parsed.rectangles)) Engine.settings.rectangles = parsed.rectangles;
            if (Array.isArray(parsed.draftingLines)) Engine.settings.draftingLines = Engine.normalizeDraftingLines(parsed.draftingLines);
            if (Array.isArray(parsed.draftingTexts)) Engine.settings.draftingTexts = parsed.draftingTexts;
          } catch {
            // ignore malformed JSON
          }
        }
        if (vs.resizeObserver) {
          vs.resizeObserver.disconnect();
          vs.resizeObserver.observe(workspace);
        }
        updateTransform(ctx);
        (calibrateGridNode as any).updateHandlesVisibility?.();
        ctx.refreshView();
      });
    }
  });

  const unsubUnit = state.onUnitChange(() => {
    ctx.refreshView();
  });

  return {
    element: container,
    destroy: () => {
      unsubUnit();
      unsubExtend();
      Extend.setViewListener(null);
      webglRenderer.destroy();
      interactions.destroy();
      measureInputs.destroy();
      textEditor.destroy();
      window.removeEventListener("resize", onViewportResize);
      window.removeEventListener("fullscreenchange", onViewportResize);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("click", onClickOffGuideline, true);
      if (document.body.contains(magnifier)) {
        document.body.removeChild(magnifier);
      }
      callout.destroy();
      if (vs.resizeObserver) {
        vs.resizeObserver.disconnect();
        vs.resizeObserver = null;
      }
      if (vs.panRequestRef !== null) {
        cancelAnimationFrame(vs.panRequestRef);
        vs.panRequestRef = null;
      }
      if (vs.resizeDebounceTimer !== null) {
        clearTimeout(vs.resizeDebounceTimer);
        vs.resizeDebounceTimer = null;
      }
      closeScalePopover();
      closeRotatePopover();
      closeLineWeightPopover();
      state.headerActions = null;
      state.headerToolbar = null;
      document.querySelector(".app-rail")?.classList.remove("is-calibrating");
    },
  };
}

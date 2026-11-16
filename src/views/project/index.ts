import * as PrepEngine from "@/views/import/engine";
import { openDisplayPanel, setDisplaySteppers } from "@/views/project/display-panel";
import { getSessionCalibration, setSessionCalibration } from "@/lib/calibration-session";
import { state, type ViewResult } from "@/state";
import { el, isFullscreen, requestFullscreen, exitFullscreen } from "@/lib/dom";
import { createMagnifierCallout } from "@/lib/magnifier";
import { renderLayersToolbar } from "@/components/layers-toolbar";
import * as Engine from "@/views/project/engine";
import { renderCalibrateGrid } from "@/components/calibrate-grid";
import { renderMovementPad } from "@/components/movement-pad";
import { renderProjectToolbar } from "@/views/project/toolbar";
import { createValueToolbars } from "./value-toolbars";
import { pinToRail } from "./rail-pin";
import { renderWarningBanner, warningText } from "@/components/warning-banner";
import { getCalibrationMismatch, getWarningParts, type ProjectWarning, type WarningActions } from "./warnings";
import { getIsInvalidatedCalibrationContext, getCalibrationContext, isOnScreenKeyboardLikelyOpen, calibrationContextsDiffer } from "@/lib/calibration-context";
import { t } from "@/lib/i18n";
import { setupProjectInteractions } from "./interaction";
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
import { applyLayerVisibility, applyPieceVisibility, setHiddenInSvgText } from "@/lib/pattern-layers";
import { WebGLPatternRenderer } from "./webgl-renderer";
import * as Extend from "@/lib/extend/controller";
import "@/views/project/style.css";
import { icon, spinner } from "@/lib/icons";

/** Two taps closer together than this (ms, px) are a double tap; a tap moves less than TAP_SLOP_PX. */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 30;
const TAP_SLOP_PX = 10;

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

  let calibratingWhenLastDrawn = false;
  let padPutAway = false;
  const bringPadOutOnCalibrate = () => {
    const s = Engine.settings;
    if (s.isCalibrating && !calibratingWhenLastDrawn && !s.showMovement) {
      s.showMovement = true;
      Engine.saveSettings();
    }
    calibratingWhenLastDrawn = s.isCalibrating;
  };

  // Calibration comes first once a session; after that, straight to projecting.
  Engine.settings.isCalibrating = !getSessionCalibration();
  Engine.resetPatternState();
  Engine.settings.showGuideline = false;
  Engine.settings.showDraftingToolbar = false;
  Engine.settings.showScaleMenu = false;
  Engine.settings.showRotateMenu = false;
  Engine.settings.showLineWeightMenu = false;
  Engine.settings.isZoomedOut = false;
  Engine.settings.isMagnifying = false;

  bringPadOutOnCalibrate();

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
    onPutAwayChange: (putAway) => { padPutAway = putAway; },
  });
  if (padPutAway && Engine.settings.showMovement) {
    requestAnimationFrame(() => (movementPad as any).putAway?.(true));
  }
  const workspace = el("div", { class: "project-workspace", tabindex: "0" });
  const loaderText = el("div", { class: "loading-text" });
  const projectLoader = el("div", { class: "full-page-loader", role: "status", "aria-live": "polite", style: "display: none;" }, [
    spinner({ class: "spinner", style: "font-size: 3rem;" }),
    loaderText,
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
    loaderText.textContent = openingProjection ? t("Project.openingPattern") : t("Common.loading");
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
  }, { minMipmaps: true });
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
  let layersToolbarElement: HTMLElement = el("div");
  let guidelineToolbarElement: HTMLElement = el("div");
  // Made once (below), so a redraw doesn't cut off typing in their steppers.
  let valueToolbars: ReturnType<typeof createValueToolbars> | null = null;
  /** The toolbars pinned beside their rail buttons (rail-pin.ts). */
  let railPins: ReturnType<typeof pinToRail> | null = null;
  let draftingToolbarElement: HTMLElement = el("div");

  const dom: ProjectDOM = {
    container, workspace, calWrapper, patternLayer, mirroredLayer, webglRenderer, magContent, crosshair, magnifier,
    viewportRect, guidelinesSvg, draftingSvg, gridOverlay, movementPad, 
    calibrateGridNode: el("div"), toolbar, layersToolbarElement, guidelineToolbarElement, 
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
      ctx.refreshView();
    },
    resetScale: () => {
      Engine.settings.patternScale = 100;
      Engine.saveSettings();
      updateTransform(ctx);
      ctx.refreshView();
    },
    // Opens the scale toolbar.
    editScale: () => {
      openDisplayPanel();
    },
    // Back to where the pattern was before zooming, at this screen's normal zoom.
    goBackFromZoom: () => {
      if (Extend.resetView(true)) {
        Engine.saveSettings();
        updateTransform(ctx);
      }
    },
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
    bringPadOutOnCalibrate();
    const calibratingChanged = s.isCalibrating !== wasCalibrating;
    if (calibratingChanged) {
      wasCalibrating = s.isCalibrating;
      // Calibrating again brings a put-away pad back out.
      if (s.isCalibrating && padPutAway) {
        padPutAway = false;
        requestAnimationFrame(() => (movementPad as any).bringBackOnScreen?.());
      }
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
      state.headerActions = null;
      document.querySelector(".app-rail .rail-actions")?.replaceChildren();
    }
    const newLayersToolbar = renderLayersToolbar(s, layersToolbarCallbacks);
    layersToolbarElement.replaceWith(newLayersToolbar);
    layersToolbarElement = newLayersToolbar;
    dom.layersToolbarElement = newLayersToolbar;

    // The rotation, scale and line width toolbars give way to the other tools' toolbars (opening
    // one of them closes those), and aren't there while calibrating.
    if (s.showGuideline || s.showDraftingToolbar || s.showLayers || s.isCalibrating) {
      s.showRotateMenu = false;
      s.showScaleMenu = false;
      s.showLineWeightMenu = false;
    }
    valueToolbars?.sync();

    const newGuidelineToolbar = renderGuidelineToolbar(s, guidelineToolbarCallbacks);
    guidelineToolbarElement.replaceWith(newGuidelineToolbar);
    guidelineToolbarElement = newGuidelineToolbar;
    dom.guidelineToolbarElement = newGuidelineToolbar;

    const newDraftingToolbar = renderDraftingToolbar(s, draftingToolbarCallbacks);
    draftingToolbarElement.replaceWith(newDraftingToolbar);
    draftingToolbarElement = newDraftingToolbar;
    dom.draftingToolbarElement = newDraftingToolbar;
    railPins?.place();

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
    if (patternLayer.style.display !== (s.isCalibrating ? "none" : "block")) {
      patternLayer.style.display = s.isCalibrating ? "none" : "block";
    }
    mirrorChip.style.display = Engine.getActiveMirror(s) ? "flex" : "none";
    (dom.calibrateGridNode as any).updateHandlesVisibility?.();
    updateTransform(ctx);
    updateWarningBanner();
    updateLoaderVisibility();
  };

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
    onSaveAndProject: () => toolbarCallbacks.startProjecting(),
    insetPoint: true,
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

  /** Whether there's anything for the Show toolbar: layers, or pieces from the edit view. */
  const hasShowList = () =>
    (PrepEngine.cachedPrepData?.layers?.length || 0) > 0 || (PrepEngine.cachedPrepData?.pieces?.length || 0) > 0;

  const interactions = setupProjectInteractions({
    elements: { container, workspace, magnifier, magContent, crosshair, guidelinesSvg, draftingSvg, callout },
    state: vs,
    callbacks: {
      updateTransform: () => updateTransform(ctx),
      refreshView: ctx.refreshView,
      getStitchedDimensions,
      save: handleProjectSave,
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
      hasLayers: hasShowList,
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
      // The nudge pad comes along if it was left out while calibrating; otherwise it's put away
      // in the bottom right, a tap away.
      const padWasOut = !!Engine.settings.showMovement && !(movementPad as any).isPutAway?.();
      Engine.settings.isCalibrating = false;
      Engine.settings.showMovement = true;
      Engine.settings.savedCalibrationContext = currentCalibrationContext();
      setSessionCalibration(Engine.settings.savedCalibrationContext);
      Engine.saveSettings();
      ctx.refreshView();
      if (!padWasOut) (movementPad as any).putAway?.(true);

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
    toggleScaleMenu: interactions.toggleScaleMenu,
    toggleRotateMenu: interactions.toggleRotateMenu,
    toggleLineWeightMenu: interactions.toggleLineWeightMenu,
    hasLayers: hasShowList,
    toggleLayers: () => {
      Engine.settings.showLayers = !Engine.settings.showLayers;
      if (Engine.settings.showLayers) {
        Engine.settings.showGuideline = false;
        Engine.settings.showDraftingToolbar = false;
      }
      ctx.refreshView();
    },
    resetSession: () => { Engine.resetSession(); ctx.refreshView(); }, 
    recalibrate: () => warningActions.recalibrate(),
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


  valueToolbars = createValueToolbars(Engine.settings, toolbarCallbacks);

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
    onSave: () => toolbarCallbacks.save(),
  };

  // The Show toolbar's lists: the pattern's layers, and (once pieced out in the edit view) its pieces.
  const patternPieces = () => PrepEngine.cachedPrepData?.pieces || [];
  /** Shown or hidden layers and pieces: on the pattern, its copies, and in its text (so the edit view sees them). */
  const afterShowChange = () => {
    // The magnifier and mirrored copies are rebuilt from the pattern layer.
    [magContent, magMirror, mirroredLayer].forEach((c) => (c.innerHTML = ""));
    webglRenderer.invalidateTexture();
    if (state.currentSvg) {
      state.currentSvg = setHiddenInSvgText(state.currentSvg, "layer", PrepEngine.cachedPrepData?.layers || []);
      state.currentSvg = setHiddenInSvgText(state.currentSvg, "piece", patternPieces());
    }
  };
  const onLayerChange = () => {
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
      applyLayerVisibility(patternLayer, layers);
      afterShowChange();
    }
    PrepEngine.debouncedPersist();
  };
  const onPieceChange = () => {
    applyPieceVisibility(patternLayer, patternPieces());
    afterShowChange();
  };
  const layersToolbarCallbacks = {
    layers: {
      getItems: () => {
        const raw = PrepEngine.cachedPrepData?.layers || [];
        const seen = new Set<string>();
        return raw.filter((l) => {
          const key = (l.name || l.id || "").toString().trim().toLowerCase();
          if (!key || seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      },
      onChange: onLayerChange,
      onToggleAll: (targetVisible: boolean) => {
        (PrepEngine.cachedPrepData?.layers || []).forEach((l) => (l.visible = targetVisible));
        onLayerChange();
      },
    },
    pieces: {
      getItems: patternPieces,
      onChange: onPieceChange,
      onToggleAll: (targetVisible: boolean) => {
        patternPieces().forEach((p) => (p.visible = targetVisible));
        onPieceChange();
      },
    },
    refresh: () => ctx.refreshView(),
  };


  initPattern(ctx, updateCachedPages, toolbarCallbacks);

  // Initial render of toolbars
  ctx.refreshView();
  
  if (filtersSvg) {
    mainArea.prepend(filtersSvg);
  }

  
  container.append(toolbar);
  container.append(layersToolbarElement);
  container.append(guidelineToolbarElement);
  container.append(valueToolbars.rotate);
  // Line width and scale are in the Display panel.
  setDisplaySteppers([valueToolbars.lineWeight, valueToolbars.scale]);
  railPins = pinToRail([
    { bar: valueToolbars.rotate, button: ".btn-rotate" },
    { bar: () => guidelineToolbarElement, button: ".btn-guideline" },
    { bar: () => draftingToolbarElement, button: ".btn-drafting" },
  ]);
  const projectStatusSlot = el("div", {
    class: "edit-status-slot project-status-slot",
  });
  let projectDestroyed = false;
  const refreshProjectStatusChip = async () => {
    if (projectDestroyed || !state.currentProjectId) {
      projectStatusSlot.replaceChildren();
      return;
    }
    const [{ getProject }, { getRuntimeSaveState, handleSaveStatusAction, isFileSystemAccessSupported }, { getProjectSaveStatus, isSaveProblem }, { renderSaveStatus }] =
      await Promise.all([
        import("@/lib/storage"),
        import("@/lib/save"),
        import("@/lib/save-status"),
        import("@/components/save-status"),
      ]);
    const record = await getProject(state.currentProjectId);
    if (projectDestroyed || !record) return;
    const rt = getRuntimeSaveState(record.id);
    const status = getProjectSaveStatus({
      record,
      permission: rt.permission,
      isSaving: rt.isSaving,
      workingCopyFailed: rt.workingCopyFailed,
      homeWriteFailed: rt.homeWriteFailed,
      fileChangedOutside: rt.fileChangedOutside,
      supportsFilePicker: isFileSystemAccessSupported() && (typeof navigator === "undefined" || !navigator.webdriver),
    });
    // Shown only when saving has gone wrong.
    if (!isSaveProblem(status.kind)) {
      projectStatusSlot.replaceChildren();
      return;
    }
    projectStatusSlot.replaceChildren(
      renderSaveStatus({
        status,
        variant: "chip",
        onAction: async (action) => {
          if (!state.currentProjectId) return;
          await handleSaveStatusAction(state.currentProjectId, action, state.currentSvg || undefined);
          void refreshProjectStatusChip();
        },
      }),
    );
  };
  let unsubSaveState: (() => void) | null = null;
  void import("@/lib/save").then(({ subscribeSaveState }) => {
    if (projectDestroyed) return;
    unsubSaveState = subscribeSaveState(() => void refreshProjectStatusChip());
    void refreshProjectStatusChip();
  });

  container.append(draftingToolbarElement);
  container.append(projectStatusSlot);
  container.append(mainArea);

  // A double tap (or double click) on the pattern or grid brings the nudge pad there, out from
  // wherever it was put away. Not on the toolbars, or while a tool that's drawing with taps is on.
  let press: { x: number; y: number; time: number } | null = null;
  let lastTap: { x: number; y: number; time: number } | null = null;
  container.addEventListener("pointerdown", (e: PointerEvent) => {
    press = e.isPrimary ? { x: e.clientX, y: e.clientY, time: e.timeStamp } : null;
  }, true);
  container.addEventListener("pointerup", (e: PointerEvent) => {
    const s = Engine.settings;
    const target = e.target as Element | null;
    const isTap = !!press && e.isPrimary && Math.hypot(e.clientX - press.x, e.clientY - press.y) < TAP_SLOP_PX;
    press = null;
    const drawing = s.showGuideline || s.showDraftingToolbar || s.isMagnifying;
    const onControl = !!target?.closest?.(
      "button, input, textarea, select, .movement-pad, .measure-inputs, .line-settings-toolbar, .calibrate-toolbar, .mirror-chip, .calibrate-stepper"
    );
    if (!isTap || drawing || onControl) {
      lastTap = null;
      return;
    }
    const tap = { x: e.clientX, y: e.clientY, time: e.timeStamp };
    if (lastTap && tap.time - lastTap.time < DOUBLE_TAP_MS && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < DOUBLE_TAP_PX) {
      lastTap = null;
      s.showMovement = true;
      Engine.saveSettings();
      ctx.refreshView();
      (movementPad as any).bringTo?.(tap.x, tap.y);
      return;
    }
    lastTap = tap;
  }, true);
  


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
        return Engine.loadPatternSettings(state.currentFileName);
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
      projectDestroyed = true;
      unsubSaveState?.();
      unsubUnit();
      unsubExtend();
      railPins?.stop();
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
      state.headerActions = null;
      state.headerToolbar = null;
      document.querySelector(".app-rail")?.classList.remove("is-calibrating");
    },
  };
}

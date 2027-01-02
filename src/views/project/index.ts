import { blockPressAndHoldMenu } from "../../lib/gestures";
import * as PrepEngine from "@/views/import/engine";
import { closeDisplayPanel, setDisplaySteppers } from "@/views/project/display-panel";
import { getLineColour } from "@/lib/theme";
import { getSessionCalibration, setSessionCalibration } from "@/lib/calibration-session";
import { state, type ViewResult } from "@/state";
import { el, showToast } from "@/lib/dom";
import { createMagnifierCallout } from "@/lib/magnifier";
import { renderLayersToolbar } from "@/components/layers-toolbar";
import * as Engine from "@/views/project/engine";
import { renderCalibrateGrid } from "@/components/calibrate-grid";
import { renderMovementPad } from "@/components/movement-pad";
import { renderProjectToolbar } from "@/views/project/toolbar";
import { createValueToolbars } from "./value-toolbars";
import { pinToRail } from "./rail-pin";
import { t } from "@/lib/i18n";
import { setupProjectInteractions } from "./interaction";
import { renderGuidelineToolbar } from "@/components/guideline/toolbar";
import { renderDraftingToolbar } from "@/components/drafting/toolbar";
import { MeasureInputs, getMeasureGroups } from "@/components/measure-inputs";
import { DraftingTextEditor } from "@/components/drafting/text-editor";
import { getDraftingViewMatrix } from "@/components/drafting/overlay";
import type { ProjectViewState, ProjectDOM, ProjectContext } from "./types";
import { showAutoFullScreenModal, confirmCalibrationUnchecked } from "./modals";
import { createCornerTracker, shouldCheckCalibration } from "./calibration-check";
import { getCalibrationMismatch } from "./warnings";
import { findPatternLineAt, getSnapToLines } from "./line-snap";
import { updateTransform, getStitchedDimensions, patternPages, showFabricsFirstTime } from "./rendering";
import { initPattern } from "./init";
import { WebGLPatternRenderer } from "./webgl-renderer";
import * as Extend from "@/lib/extend/controller";
import "@/components/stepper/index.css";
import "@/views/project/style.css";
import { icon } from "@/lib/icons";
import { filtersSvg, recolorMatrixEl, erodeMorphologyEl } from "./filters";
import { createProjectLoader } from "./loader";
import { createProjectWarnings } from "./project-warnings";
import { createProjectSave } from "./project-save";
import { createShowCallbacks } from "./show-callbacks";
import { isPieceHeld, setPieceLayer } from "./piece-moves";
import { createSaveStatusChip } from "./save-status-chip";
import { setupPadDoubleTap } from "./pad-double-tap";

export function renderProjectView(): ViewResult {
  const vs: ProjectViewState = {
    renderingFile: "", isPanning: false, startPan: { x: 0, y: 0 },
    invCal: [1, 0, 0, 0, 1, 0, 0, 0, 1], resizeObserver: null, currentUpdateTransform: null,
    lastObservedRect: { w: 0, h: 0 }, resizeDebounceTimer: null, panRequestRef: null, drawRequestRef: null,
    cachedPages: [], dragLineIndex: -1, dragHandleIndex: -1, dragRectIndex: -1, dragRectHandleIndex: -1,
    isShiftKey: false, isDrawingNewLine: false, pendingProjection: false
  };

  // Corners saved on another screen and not moved since were probably saved without a look: Save
  // asks once before projecting with them (see needsCalibrationCheck).
  const cornerTracker = createCornerTracker();
  let calibrationCheckPassed = false;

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

  // Calibration comes first each time a pattern is opened; after that, straight to projecting.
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
  blockPressAndHoldMenu(container);
  const initialColour = getLineColour();
  container.dataset.projectionColour = initialColour;
  const calWrapper = el("div", { class: "calibration-offset", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0;" });
  const patternLayer = el("div", { class: "pattern-layer", style: `position: absolute; top: 0; left: 0; transform-origin: 0 0; display: ${Engine.settings.isCalibrating ? "none" : "block"};` });
  const mirroredLayer = el("div", { class: "pattern-layer mirrored-layer", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0; display: none; pointer-events: none;" });
  const magContent = el("div", { class: "magnifier-content pattern-layer", style: `position: absolute; top: 0; left: 0; transform-origin: 0 0; display: ${Engine.settings.isCalibrating ? "none" : "block"};` });
  const crosshair = el("div", { class: "magnifier-crosshair" });
  // The mirrored half of the pattern in the magnifier (see setMagnifierView).
  const magMirror = el("div", { class: "magnifier-content pattern-layer magnifier-mirror", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0; display: none;" });
  const magStage = el("div", { class: "magnifier-stage" }, [magContent, magMirror]);
  const magnifier = el("div", { class: "magnifier", style: "display: none; width: 400px; height: 400px;" }, [magStage, crosshair]);
  magnifier.dataset.projectionColour = initialColour;
  const callout = createMagnifierCallout();
  const viewportRect = el("div", { class: "viewport-rect", style: "display: none;" });
  const guidelinesSvg = el("svg", { class: "guidelines-overlay" }) as SVGElement;
  const draftingSvg = el("svg", { class: "drafting-overlay", style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; z-index: 14;" }) as SVGElement;
  const gridOverlay = el("div", { class: "project-grid-overlay", style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none;" });
  const movementPad = renderMovementPad(Engine.settings, {
    onUpdate: () => {
      updateTransform(ctx);
      dom.calibrateGridNode.updateUI?.();
    },
    isProjecting: () => !Engine.settings.isCalibrating,
    getFocusIdx: () => dom.calibrateGridNode.getFocusIdx?.() ?? -1,
    setFocusIdx: (idx) => dom.calibrateGridNode.setFocusIdx?.(idx),
    getFocusIndices: () => dom.calibrateGridNode.getFocusIndices?.() ?? [],
    setFocusIndices: (indices) => dom.calibrateGridNode.setFocusIndices?.(indices),
    onPutAwayChange: (putAway) => { padPutAway = putAway; },
  });
  if (padPutAway && Engine.settings.showMovement) {
    requestAnimationFrame(() => (movementPad as any).putAway?.(true));
  }
  const workspace = el("div", { class: "project-workspace", tabindex: "-1" });
  const loader = createProjectLoader({
    vs,
    gridOverlay,
    isLoadingTexture: () => webglRenderer.isLoadingTexture(),
    redraw: () => updateTransform(ctx),
  });
  const projectLoader = loader.element;
  const updateLoaderVisibility = loader.update;
  const webglRenderer = new WebGLPatternRenderer(workspace, patternLayer, () => {
    workspace.classList.toggle("webgl-ready", webglRenderer.hasTexture());
    workspace.classList.toggle("webgl-drawn", webglRenderer.drawsPattern());
    updateLoaderVisibility();
  }, { minMipmaps: true });
  workspace.append(calWrapper, patternLayer, mirroredLayer, webglRenderer.canvas, viewportRect, guidelinesSvg, draftingSvg);
  // Always says when the pattern is mirrored, and turns it off in one tap.
  const mirrorChip = el("button", {
    type: "button",
    class: "view-chip mirror-chip",
    title: t("Project.turnOffMirror"),
    "aria-label": t("Project.turnOffMirror"),
    style: "display: none;",
    onclick: () => interactions.turnOffMirror(),
  }, [
    el("span", { class: "view-chip-label" }, [t("Project.mirrored")]),
    icon("close", { class: "view-chip-close" }),
  ]);
  // Extended mode: says when this screen is zoomed (the projector never is), and goes back to
  // where the pattern was before zooming in one tap.
  const zoomChip = el("button", {
    type: "button",
    class: "view-chip zoom-chip",
    title: t("Project.goBackFromZoom"),
    "aria-label": t("Project.goBackFromZoom"),
    style: "display: none;",
    onclick: () => {
      if (!Extend.resetView(true)) return;
      Engine.saveSettings();
      updateTransform(ctx);
    },
  }, [
    el("span", { class: "view-chip-label" }, [t("Project.zoomed")]),
    icon("close", { class: "view-chip-close" }),
  ]);
  const viewChips = el("div", { class: "view-chips" }, [zoomChip, mirrorChip]);
  const mainArea = el("div", { class: "project-main-area" }, [workspace, gridOverlay, movementPad, viewChips, projectLoader]);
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

  const { update: updateWarningBanner, actions: warningActions, currentCalibrationContext } = createProjectWarnings(mainArea, () => ctx);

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
    const projectionColour = getLineColour();
    container.dataset.projectionColour = projectionColour;
    magnifier.dataset.projectionColour = projectionColour;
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

    workspace.className = `project-workspace ${webglRenderer.hasTexture() ? "webgl-ready" : ""} ${webglRenderer.drawsPattern() ? "webgl-drawn" : ""} ${isPieceHeld() ? "moving-piece" : ""} ${s.isZoomedOut ? "zoomed-out" : ""} ${s.isMagnifying ? "magnifying" : ""} ${s.showGuideline && !s.isDrawing && s.isWaitingToDrawNewLine ? "guideline-active" : ""} ${s.showDraftingToolbar && !s.isDrawing && s.isWaitingToDrawNewRectangle ? "drafting-active" : ""} ${s.showDraftingToolbar && s.draftingMode === "line" ? "drafting-line" : ""} ${s.showDraftingToolbar && s.draftingMode === "text" ? "drafting-text" : ""} ${s.isDrawing ? "drawing" : ""}`;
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
    zoomChip.style.display = Extend.isViewZoomed() && !s.isCalibrating ? "flex" : "none";
    dom.calibrateGridNode.updateHandlesVisibility?.();
    cornerTracker.update(s.isCalibrating, s.points);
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
    // Asked for on each redraw: the projection colour mode can change while the grid is up.
    getTheme: () => getLineColour(),
    isLoaded: () => Engine.settingsLoaded,
    onSave: () => Engine.saveSettings(),
    // Extended: the default corners for the projector window, not this one.
    onResetPoints: (w, h, s) => {
      if (Extend.isExtended()) Extend.resetCalibrationPoints(s);
      else Engine.resetPoints(w, h, s as any);
      // New corners (Reset, or none yet) are where moving starts from.
      cornerTracker.update(Engine.settings.isCalibrating, s.points);
    },
    onSaveAndProject: () => toolbarCallbacks.startProjecting(),
  });
  dom.calibrateGridNode = calibrateGridNode;
  calWrapper.appendChild(calibrateGridNode);

  // Extended mode changes this window's corners (fitting the projector frame, or the flat view
  // while projecting): redraw to match.
  Extend.setViewListener(() => {
    updateTransform(ctx);
    calibrateGridNode.updateUI();
  });
  const unsubExtend = Extend.onExtendChange(() => {
    ctx.refreshView();
    updateWarningBanner();
  });

  const { exportProject, save: handleProjectSave } = createProjectSave(ctx);

  const show = createShowCallbacks({ ctx, patternLayer, webglRenderer, copies: [magContent, magMirror, mirroredLayer] });
  const hasShowList = show.hasShowList;
  setPieceLayer(patternLayer);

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
        const invCal = Engine.screenToMatMatrix(s);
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
      piecesChanged: show.piecesChanged,
      piecePicked: show.piecePicked,
    undoPieces: show.undoPieces,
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
    loader.beginTransition();

    // Let the loader show before the pattern is drawn, which can keep the page busy for a while.
    requestAnimationFrame(() => setTimeout(() => {
      // Closed meanwhile: saving now would count as the next pattern's check.
      if (!container.isConnected) return;
      try {
        // The nudge pad comes along if it was left out while calibrating; otherwise it's put away
        // in the bottom right, a tap away.
        const padWasOut = !!Engine.settings.showMovement && !(movementPad as any).isPutAway?.();
        // The screen these corners were saved on, for the check next time (one window only: in
        // extended mode the corners saved are kept apart from the projector's).
        if (Engine.settings.isCalibrating && !Extend.isExtended()) {
          Engine.settings.calibratedContext = currentCalibrationContext();
        }
        calibrationCheckPassed = false;
        Engine.settings.isCalibrating = false;
        Engine.settings.showMovement = true;
        Engine.settings.savedCalibrationContext = currentCalibrationContext();
        setSessionCalibration(Engine.settings.savedCalibrationContext);
        Engine.saveSettings();
        ctx.refreshView();
        if (!padWasOut) (movementPad as any).putAway?.(true);
      } catch (e) {
        // The loader mustn't stay up for good if drawing the view fails.
        loader.endTransition();
        throw e;
      }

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
        loader.endTransition();
      };
      setTimeout(finishTransition, 300);
    }, 0));
  };

  const proceed = () => {
    proceedToProject();
  };

  /** Whether Save should ask for the corners to be checked first. */
  const needsCalibrationCheck = () => {
    const s = Engine.settings;
    if (!s.isCalibrating || calibrationCheckPassed || Extend.isExtended()) return false;
    return shouldCheckCalibration(s.calibratedContext, currentCalibrationContext(), cornerTracker.moved(s.points), Engine.cornersSavedBeforeCheck);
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
    hasFabrics: () => patternPages(patternLayer).length > 1,
    toggleLayers: () => {
      Engine.settings.showLayers = !Engine.settings.showLayers;
      if (Engine.settings.showLayers) {
        Engine.settings.showGuideline = false;
        Engine.settings.showDraftingToolbar = false;
      }
      ctx.refreshView();
    },
    resetSession: () => {
      Engine.resetSession();
      cornerTracker.forget();
      // Extended mode puts the projector's corners back whenever this window's are cleared, so
      // those are the ones to reset.
      if (Extend.isExtended()) {
        Extend.resetCalibrationPoints(Engine.settings);
        calibrateGridNode.updateUI();
      }
      ctx.refreshView();
    },
    setCalibrationUnit: (unit: "in" | "cm") => {
      // Says what the width and height typed are in, so the numbers stay as they are.
      Engine.settings.unit = unit;
      Engine.saveSettings();
      ctx.refreshView();
      calibrateGridNode.updateUI();
      updateTransform(ctx);
    },
    recalibrate: () => warningActions.recalibrate(),
    fitToScreen: () => { Engine.settings.showGuideline = false; Engine.settings.zoom = 1; Engine.settings.panX = 0; Engine.settings.panY = 0; updateTransform(ctx); ctx.refreshView(); },
    startProjecting: async () => {
      if (needsCalibrationCheck()) {
        const saved = Engine.settings.calibratedContext;
        // Corners from before the screen was kept: nothing to compare, so the plain "window changed".
        const mismatch = saved ? getCalibrationMismatch(saved, currentCalibrationContext()) : { kind: "window" as const };
        if (!(await confirmCalibrationUnchecked(mismatch))) return;
        calibrationCheckPassed = true;
      }
      if (vs.renderingFile !== "") {
        // Projected once the pattern's ready (see initPattern).
        vs.pendingProjection = true;
        updateLoaderVisibility();
      } else if (!PrepEngine.cachedPrepData || PrepEngine.cachedPrepData.pageCount === 0) {
        // Nothing is on its way, so waiting would never end.
        showToast(t("Project.openFailed"), 6000);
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
    onSave: () => toolbarCallbacks.save(),
  };

  const layersToolbarCallbacks = show.callbacks;

  // The pattern's drawn while its saved view loads: the first visit's fabric is picked once both are in.
  let patternShown = false;
  let viewLoaded = false;
  const fabricsFirstTime = () => {
    if (patternShown && viewLoaded && showFabricsFirstTime(patternLayer)) {
      updateTransform(ctx);
      ctx.refreshView();
    }
  };
  initPattern(ctx, updateCachedPages, toolbarCallbacks, () => {
    patternShown = true;
    fabricsFirstTime();
  });

  // Initial render of toolbars
  ctx.refreshView();
  
  mainArea.prepend(filtersSvg);

  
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
  const saveStatusChip = createSaveStatusChip();

  container.append(draftingToolbarElement);
  container.append(saveStatusChip.element);
  container.append(mainArea);

  setupPadDoubleTap(container, movementPad, ctx);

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
    if (!target?.closest || target.closest(".project-workspace, .guideline-toolbar, .btn-guideline, .unit-menu")) return;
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
      // Unless the keyboard is somewhere already: on the button that opened this view, say.
      if (!document.activeElement || document.activeElement === document.body) container.focus();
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
        // Moves kept with the pattern are known now: the pattern may already be showing without them.
        if (Object.keys(Engine.settings.pieceMoves).length > 0) show.piecesMoved();
        updateTransform(ctx);
        calibrateGridNode.updateHandlesVisibility();
        ctx.refreshView();
        viewLoaded = true;
        fabricsFirstTime();
      });
    }
  });

  const unsubUnit = state.onUnitChange(() => {
    ctx.refreshView();
  });
  const unsubChrome = state.onChromeChange(() => {
    ctx.refreshView();
  });

  return {
    element: container,
    destroy: () => {
      saveStatusChip.destroy();
      closeDisplayPanel();
      unsubUnit();
      unsubChrome();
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

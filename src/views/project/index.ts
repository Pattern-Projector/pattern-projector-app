import * as PrepEngine from "@/views/import/engine";
import { state, type ViewResult } from "@/state";
import { el, isFullscreen } from "@/lib/dom";
import { renderLayersToolbar } from "@/components/layers-toolbar";
import * as Engine from "@/views/project/engine";
import { renderCalibrateGrid } from "@/components/calibrate-grid";
import { renderMovementPad } from "@/components/movement-pad";
import { renderProjectToolbar } from "@/views/project/toolbar";
import { renderScaleMenu } from "@/components/scale-menu";
import { renderWarningBanner } from "@/components/warning-banner";
import { getIsInvalidatedCalibrationContext, getCalibrationContext } from "@/lib/calibration-context";
import { t } from "@/lib/i18n";
import { setupProjectInteractions } from "./interaction";
import { renderLineSettings } from "@/components/line-settings";
import { renderGuidelineToolbar } from "@/components/guideline/toolbar";
import { renderDraftingToolbar } from "@/components/drafting/toolbar";
import { getTransformedLineAngle } from "@/components/guideline/overlay";
import type { ProjectViewState, ProjectDOM, ProjectContext } from "./types";
import { showAutoFullScreenModal, showOnePageModal } from "./modals";
import { updateTransform, getStitchedDimensions } from "./rendering";
import { initPattern } from "./init";
import { WebGLPatternRenderer } from "./webgl-renderer";
import "@/views/project/style.css";

let lastView = "";
let lastFileName = "";

const unsubViewChange = state.onViewChange((v) => {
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
    Engine.settings.showLineSettings = false;
    Engine.settings.showGuideline = false;
    Engine.settings.showDraftingToolbar = false;
    Engine.settings.showScaleMenu = false;
    Engine.settings.rotation = 0;
    Engine.settings.flipH = false;
    Engine.settings.flipV = false;
    Engine.settings.zoom = 1;
    Engine.settings.panX = 0;
    Engine.settings.panY = 0;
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
  const magnifier = el("div", { class: "magnifier", style: "display: none; width: 400px; height: 400px;" }, [magContent, crosshair]);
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
    setFocusIndices: (indices) => (dom.calibrateGridNode as any)?.setFocusIndices?.(indices)
  });
  const workspace = el("div", { class: "project-workspace", tabindex: "0" });
  const webglRenderer = new WebGLPatternRenderer(workspace, patternLayer);
  workspace.append(calWrapper, patternLayer, mirroredLayer, webglRenderer.canvas, viewportRect, guidelinesSvg, draftingSvg);
  const mainArea = el("div", { class: "project-main-area" }, [workspace, gridOverlay, movementPad]);
  document.body.appendChild(magnifier);

  let toolbar: HTMLElement = el("div");
  let lineSettingsElement: HTMLElement = el("div");
  let layersToolbarElement: HTMLElement = el("div");
  let guidelineToolbarElement: HTMLElement = el("div");
  let draftingToolbarElement: HTMLElement = el("div");

  const dom: ProjectDOM = {
    container, workspace, calWrapper, patternLayer, mirroredLayer, webglRenderer, magContent, crosshair, magnifier,
    viewportRect, guidelinesSvg, draftingSvg, gridOverlay, movementPad, 
    calibrateGridNode: el("div"), toolbar, lineSettingsElement, layersToolbarElement, guidelineToolbarElement, 
    draftingToolbarElement, recolorMatrixEl, erodeMorphologyEl, mainArea
  };

  const updateWarningBanner = () => {
    const s = Engine.settings;
    const isInvalidated = s.savedCalibrationContext !== null && getIsInvalidatedCalibrationContext(s.savedCalibrationContext, isFullscreen());
    const isImage = !!state.currentFileName.toLowerCase().match(/\.(png|jpe?g|webp)$/i);
    const isScaleChanged = s.patternScale !== 100;
    const shouldShowWarning = !s.isCalibrating && (isInvalidated || (!Engine.session.isScaleWarningDismissed && (isImage || isScaleChanged)));
    
    let warningMessage = "";
    if (isInvalidated) warningMessage = t("Core.warningScaleInvalidated") || "Scale is off (Calibration needed)";
    else if (isImage) warningMessage = t("Core.warningScaleImage") || "Check scale before cutting (Image file)";
    else if (isScaleChanged) warningMessage = `${t("Core.warningScaleChanged") || "Scale is off"} (${s.patternScale}%)`;
    
    const existingBanner = mainArea.querySelector(".warning-banner-container");
    if (shouldShowWarning) {
      const newBanner = renderWarningBanner(warningMessage, true, () => {
        Engine.settings.showScaleMenu = true;
        state.triggerNotify();
      });
      if (existingBanner) {
        if (!existingBanner.querySelector(".warning-text")?.textContent?.includes(warningMessage)) {
          existingBanner.replaceWith(newBanner);
        }
      } else {
        mainArea.append(newBanner);
      }
    } else {
      if (existingBanner) existingBanner.remove();
    }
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
    if (s.isCalibrating !== wasCalibrating) {
      wasCalibrating = s.isCalibrating;
      state.triggerNotify();
      return;
    }
    const oldHeaderToolbar = document.querySelector(".rail-tools .rail-toolbar");
    
    
    const isMetadataLoaded = !!(PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount > 0);
    const newToolbar = renderProjectToolbar(s, toolbarCallbacks, isMetadataLoaded);
    if (s.isCalibrating) newToolbar.classList.add("calibrate-toolbar");
    if (toolbar && toolbar.parentNode) toolbar.replaceWith(newToolbar);
    toolbar = newToolbar;
    dom.toolbar = newToolbar;

    if (oldHeaderToolbar && state.headerToolbar) {
      oldHeaderToolbar.replaceWith(state.headerToolbar);
    }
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

    workspace.className = `project-workspace ${webglRenderer.hasTexture() ? "webgl-ready" : ""} ${s.isZoomedOut ? "zoomed-out" : ""} ${s.isMagnifying ? "magnifying" : ""} ${s.showGuideline && !s.isDrawing && s.isWaitingToDrawNewLine ? "guideline-active" : ""} ${s.showDraftingToolbar && !s.isDrawing && s.isWaitingToDrawNewRectangle ? "drafting-active" : ""} ${s.isDrawing ? "drawing" : ""}`;
    if (!s.isMagnifying && !s.showGuideline && !s.showDraftingToolbar) {
      magnifier.style.display = "none";
    }
    gridOverlay.style.pointerEvents = "none";
    if (movementPad) {
      movementPad.style.display = s.showMovement ? "grid" : "none";
      (movementPad as any).updatePadState?.();
    }
    (dom.calibrateGridNode as any).updateHandlesVisibility?.();
    updateTransform(ctx);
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
    onResetPoints: (w, h, s) => Engine.resetPoints(w, h, s as any)
  });
  dom.calibrateGridNode = calibrateGridNode;
  calWrapper.appendChild(calibrateGridNode);

  const getProjectSvgWithAnnotations = (): string => {
    const originalSvg = dom.patternLayer.querySelector("svg");
    if (!originalSvg) return "";

    const svgEl = originalSvg.cloneNode(true) as SVGSVGElement;

    if (Engine.settings.rectangles.length > 0 || Engine.settings.draftingLines.length > 0 || Engine.settings.draftingTexts.length > 0) {
      Engine.settings.rectangles.forEach((rect) => {
        const rectEl = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        rectEl.setAttribute("x", rect.x.toString());
        rectEl.setAttribute("y", rect.y.toString());
        rectEl.setAttribute("width", rect.w.toString());
        rectEl.setAttribute("height", rect.h.toString());
        rectEl.setAttribute("fill", "none");
        rectEl.setAttribute("stroke", "#000");
        rectEl.setAttribute("stroke-width", "4");
        rectEl.setAttribute("vector-effect", "non-scaling-stroke");
        svgEl.appendChild(rectEl);
      });
      Engine.settings.draftingLines.forEach((line) => {
        const pathEl = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const cx = line.cx !== undefined ? line.cx : (line.x1 + line.x2) / 2;
        const cy = line.cy !== undefined ? line.cy : (line.y1 + line.y2) / 2;
        const d = `M ${line.x1} ${line.y1} Q ${cx} ${cy} ${line.x2} ${line.y2}`;
        pathEl.setAttribute("d", d);
        pathEl.setAttribute("fill", "none");
        pathEl.setAttribute("stroke", "#000");
        pathEl.setAttribute("stroke-width", (line.lineWeight || 2).toString());
        pathEl.setAttribute("vector-effect", "non-scaling-stroke");
        svgEl.appendChild(pathEl);
      });
      Engine.settings.draftingTexts.forEach((textObj) => {
        const textEl = document.createElementNS("http://www.w3.org/2000/svg", "text");
        textEl.setAttribute("x", textObj.x.toString());
        textEl.setAttribute("y", textObj.y.toString());
        textEl.setAttribute("font-size", textObj.fontSize.toString());
        textEl.setAttribute("font-family", "sans-serif");
        textEl.setAttribute("fill", "#000");
        const lines = textObj.text.split("\n");
        lines.forEach((l, i) => {
          const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
          tspan.setAttribute("x", textObj.x.toString());
          if (i > 0) tspan.setAttribute("dy", "1.2em");
          tspan.textContent = l;
          textEl.appendChild(tspan);
        });
        svgEl.appendChild(textEl);
      });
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

  const exportProject = (format: "pdf" | "svg", fileName: string, loadAfterExport?: boolean, pdfOptions?: any) => {
    import("@/lib/pdf-export").then(({ exportSvgContent }) => {
      const svgContent = getProjectSvgWithAnnotations();
      if (!svgContent) return;
      exportSvgContent(svgContent, format, fileName, loadAfterExport, pdfOptions);
    });
  };

  const handleProjectSave = async () => {
    const svgContent = getProjectSvgWithAnnotations();
    if (!svgContent) return;
    const { saveFileDirectly, isFileSystemAccessSupported } = await import("@/lib/file-system");
    const saved = await saveFileDirectly(svgContent);
    if (saved) {
      dom.patternLayer.innerHTML = svgContent;
      Engine.settings.rectangles = [];
      Engine.settings.draftingLines = [];
      Engine.settings.draftingTexts = [];
      Engine.settings.selectedRectangleIndex = -1;
      Engine.settings.selectedDraftingLineIndex = -1;
      Engine.settings.selectedDraftingTextIndex = -1;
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
    elements: { container, workspace, magnifier, magContent, crosshair, guidelinesSvg, draftingSvg },
    state: vs,
    callbacks: {
      updateTransform: () => updateTransform(ctx),
      refreshView: ctx.refreshView,
      getStitchedDimensions,
      save: handleProjectSave
    }
  });


  const proceed = () => {
    
    const isMultiPage = PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount > 1;
    if (isMultiPage && vs.warnedFile !== state.currentFileName) {
      vs.warnedFile = state.currentFileName;
      showOnePageModal(ctx);
    } else {
      Engine.settings.isCalibrating = false;
      Engine.settings.showMovement = false;
      Engine.settings.savedCalibrationContext = getCalibrationContext(isFullscreen());
      Engine.saveSettings();
      ctx.refreshView();
    }
  };

  const toolbarCallbacks = {
    updateTransform: () => updateTransform(ctx), 
    refreshView: ctx.refreshView, 
    recenter: interactions.recenter, 
    rotate: interactions.rotate, 
    flipH: interactions.flipH, 
    flipV: interactions.flipV, 
    toggleMagnify: interactions.toggleMagnify, 
    toggleZoomOut: interactions.toggleZoomOut,
    toggleLineSettings: () => { 
      Engine.settings.showLineSettings = !Engine.settings.showLineSettings;
      if (Engine.settings.showLineSettings) {
        Engine.settings.showGuideline = false;
        Engine.settings.showDraftingToolbar = false;
        Engine.settings.showLayers = false;
      }
      ctx.refreshView(); 
    },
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
      
      if (PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount === 0) {
        vs.pendingProjection = true;
      } else {
        proceed();
      }
    },
    toggleDraftingToolbar: interactions.toggleDraftingToolbar,
    toggleGuideline: interactions.toggleGuideline,
    deleteLine: interactions.deleteLine,
    alignToCenter: interactions.alignToCenter,
    flipAlong: interactions.flipAlong,
    translatePatternByLine: interactions.translatePatternByLine,
    updateLineDistance: interactions.updateLineDistance,
    updateLineAngle: interactions.updateLineAngle,
    export: exportProject,
    save: handleProjectSave
  };


  const lineSettingsCallbacks = {
    onUpdateTransform: () => {
      if (vs.currentUpdateTransform) vs.currentUpdateTransform();
    },
    onSaveSettings: Engine.saveSettings
  };
    
  const guidelineToolbarCallbacks = {
    onDeleteLine: interactions.deleteLine,
    onAlignToCenter: interactions.alignToCenter,
    onFlipAlong: interactions.flipAlong,
    onToggleMirror: interactions.toggleMirror,
    onTranslatePatternByLine: interactions.translatePatternByLine,
    onAddBookmark: interactions.addBookmark,
    onUpdateLineDistance: interactions.updateLineDistance,
    onUpdateLineAngle: interactions.updateLineAngle,
    getTransformedLineAngle: (line: any) => getTransformedLineAngle(line, Engine.settings, {
      isPanning: vs.isPanning,
      workspaceRect: workspace.getBoundingClientRect(),
      totalW: getStitchedDimensions().totalW,
      totalH: getStitchedDimensions().totalH,
      isSVG: getStitchedDimensions().isSVG
    })
  };
    
  const draftingToolbarCallbacks = {
    onSetMode: interactions.setDraftingMode,
    onAddRectangleAtCenter: interactions.addRectangleAtCenter,
    onUpdateRectangleDimensions: interactions.updateRectangleDimensions,
    onUpdateRectangleUnit: interactions.updateRectangleUnit,
    onUpdateDraftingLineDimensions: interactions.updateDraftingLineDimensions,
    onUpdateDraftingLineUnit: interactions.updateDraftingLineUnit,
    onUpdateDraftingTextFontSize: interactions.updateDraftingTextFontSize,
    onUpdateDraftingTextContent: interactions.updateDraftingTextContent,
    onDeleteSelected: interactions.deleteSelected
  };

  const layersToolbarCallbacks = {
    getLayers: () => PrepEngine.cachedPrepData?.layers || [],
    onLayerChange: () => {
      const layers = PrepEngine.cachedPrepData?.layers || [];
      if (PrepEngine.currentPdfBuffer) {
        const isMultiPage = PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount > 1;
        const range = isMultiPage ? "1" : "1-";
        const mime = state.fileData instanceof File ? state.fileData.type : "application/pdf";
        const getEnabledLayers = () => PrepEngine.cachedPrepData?.layers ? PrepEngine.cachedPrepData.layers.filter((l: any) => l.visible !== false).map((l: any) => l.id) : null;
        const getDisabledStyles = () => PrepEngine.cachedPrepData?.lineStyles ? PrepEngine.cachedPrepData.lineStyles.filter((s: any) => s.visible === false).map((s: any) => s.id) : [];
        const getStyleOverrides = () => ({});
        PrepEngine.postToWorker({
          type: "RENDER",
          pageRange: range,
          renderIndividual: true,
          pdfBuffer: PrepEngine.currentPdfBuffer,
          mimeType: mime,
          enabledLayers: getEnabledLayers(),
          disabledStyleIds: getDisabledStyles(),
          styleOverrides: getStyleOverrides(),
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

  if (Engine.settings.isCalibrating) {
    const projectBtn = el("button", {
      class: "rail-btn-labeled",
      title: t("Header.project") || "Project",
      "aria-label": t("Header.project") || "Project",
      onclick: () => {
        toolbarCallbacks.startProjecting();
      },
    }, [
      el("span", { class: "material-symbols-rounded", style: "font-size: 28px;" }, ["videocam"]),
      el("span", { class: "rail-btn-label" }, [t("Header.project") || "Project"]),
    ]);
    state.headerActions = [projectBtn];
  }
  
  container.append(toolbar);
  container.append(lineSettingsElement);
  container.append(layersToolbarElement);
  container.append(guidelineToolbarElement);
  container.append(draftingToolbarElement);
  container.append(mainArea);
  
  const s = Engine.settings;
  if (s.showScaleMenu && !s.isCalibrating) {
    container.append(renderScaleMenu(s, {
      onUpdateTransform: () => updateTransform(ctx),
      onSaveSettings: () => Engine.saveSettings(),
      onClose: () => {
        Engine.settings.showScaleMenu = false;
        state.triggerNotify();
      }
    }));
  }

  if (!Engine.settings.isCalibrating && !Engine.settings.savedCalibrationContext) {
    Engine.settings.savedCalibrationContext = getCalibrationContext(isFullscreen());
  }

  updateWarningBanner();

  const onViewportResize = () => {
    updateWarningBanner();
  };
  window.addEventListener("resize", onViewportResize);
  window.addEventListener("fullscreenchange", onViewportResize);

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
      }).then(() => {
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

  return {
    element: container,
    destroy: () => {
      webglRenderer.destroy();
      interactions.destroy();
      window.removeEventListener("resize", onViewportResize);
      window.removeEventListener("fullscreenchange", onViewportResize);
      if (document.body.contains(magnifier)) {
        document.body.removeChild(magnifier);
      }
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
    },
  };
}

import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { getPageNumbers } from "@/lib/pagination";
import { state, type ViewResult } from "@/state";
import { t } from "@/lib/i18n";
import { el, isFullscreen, isFullscreenSupported, requestFullscreen } from "@/lib/dom";
import * as Engine from "@/views/import/engine";
import "@/views/import/style.css";
import {
  renderImportToolbar, renderNextButton, ToolbarActions, createPathList, createElementsList
} from "@/views/import/toolbar";
import { getWizardSteps } from "./wizard-steps";
import { ElementsHistory, type ElementsHistoryEntry } from "./history";
import { handleFileSelection, sniffMimeType } from "@/lib/file-utils";
import { invalidateLoadViewCache } from "@/views/load";
import { saveFileToIDB } from "@/lib/storage";
import { createLayerList } from "@/components/layer-list";
import { createStyleList } from "@/components/style-list";
import { createPageGrid } from "@/components/page-grid";
import * as Interaction from "@/views/import/interaction";
import { convertSvgsToPdf } from "@/lib/pdf-export";
import { adjustMultilineTextSpacing, adjustSvgTextSpacingOnMainThread } from "@/lib/svg-text-spacing";
import { computeConnectedPathGroups } from "./path-connectivity";
import type { ImageEnhanceSettings } from "@/lib/image-unwarp";

export interface ImportViewState {
  highlightedStyleGroupId: string | null;
  selectedStyleGroupId: string | null;
  highlightedElementId: string | null;
  selectedElementId: string | null;
  selectedElementIds: Set<string>;
  deletedElementHistory: string[][];
  elementsMode: "style" | "path";
  mergeConnectedPaths: boolean;
  connectedPathGroups: Map<string, string[]>;
  showStylesAsGrid: boolean;
  loadPendingExport: boolean;
  mime: string;
  zoomScale: number;
  panX: number;
  panY: number;
  isPanning: boolean;
  cachedImg?: HTMLImageElement;
  setupLayer?: HTMLElement;
  calibrateSettings?: any;
  enhanceSettings: ImageEnhanceSettings;
  overlapDragStart: { x: number; y: number; h: number; v: number; o: number };
  renderTimeout: number | null;
  isReadingFile: boolean;
  initialTransformX: number;
  initialTransformY: number;
  activeTab: "stitch" | "layers" | "styles" | "paths" | "elements"; // kept for pageGrid
}

let isReadingFile = false;
let stepIndex = 0;
let outputMode: "svg" | "pdf" = "svg";
let targetDestination: "project" = "project";
const elementsHistory = new ElementsHistory();
let historyFileName = "";

state.onViewChange((newView) => {
  if (newView !== "import") {
    stepIndex = 0;
    targetDestination = "project";
  }
});

let currentUpdateGridLayout: ((refresh?: boolean) => void) | null = null;
let currentApplyHighlight: (() => void) | null = null;
let currentUpdateTransform: (() => void) | null = null;
let currentFitToScreen: (() => void) | null = null;
let currentSetStatus: ((text: string) => void) | null = null;
let currentUpdateLayerList: (() => void) | null = null;
let currentUpdateLineStyleList: (() => void) | null = null;

export function renderImportView(): ViewResult {
  const isSameCachedFile = Boolean(Engine.cachedPrepData && Engine.cachedPrepData.fileName === state.currentFileName);
  const transform = (isSameCachedFile && Engine.cachedPrepData?.viewTransform) || { zoom: 1, x: 0, y: 0 };
  const vs: ImportViewState = {
    highlightedStyleGroupId: null,
    selectedStyleGroupId: null,
    highlightedElementId: null,
    selectedElementId: (isSameCachedFile && Engine.cachedPrepData?.selectedElementIds?.[0]) || null,
    selectedElementIds: new Set((isSameCachedFile && Engine.cachedPrepData?.selectedElementIds) || []),
    deletedElementHistory: (isSameCachedFile && Engine.cachedPrepData?.deletedElementHistory) || [],
    elementsMode: "style",
    mergeConnectedPaths: true,
    connectedPathGroups: new Map(),
    showStylesAsGrid: false,
    loadPendingExport: false,
    mime: (state.fileData && (state.fileData as any).type) ? (state.fileData as any).type : "",
    zoomScale: transform.zoom || 1,
    panX: transform.x || 0,
    panY: transform.y || 0,
    isReadingFile: false,
    isPanning: false,
    cachedImg: isSameCachedFile ? Engine.cachedPrepData?.cachedImg : undefined,
    setupLayer: isSameCachedFile ? Engine.cachedPrepData?.setupLayer : undefined,
    calibrateSettings: (isSameCachedFile && Engine.cachedPrepData?.calibrateSettings) || {
      points: [],
      width: 8.5,
      height: 11,
      unit: "in",
      calibrationMode: "custom_grid",
      handleUnitsX: 8.5,
      handleUnitsY: 11
    },
    enhanceSettings: (isSameCachedFile && Engine.cachedPrepData?.enhanceSettings) || {
      cropToGrid: false,
      cleanBackground: false,
      blurRadius: 16,
      contrast: 3.25,
      erode: 0,
    },
    overlapDragStart: { x: 0, y: 0, h: 0, v: 0, o: 0 },
    renderTimeout: null,
    initialTransformX: 0,
    initialTransformY: 0,
    activeTab: "stitch",
  };

  if (!vs.mime) {
    const name = state.currentFileName.toLowerCase();
    if (name.endsWith(".svg")) vs.mime = "image/svg+xml";
    else if (name.endsWith(".png")) vs.mime = "image/png";
    else if (name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".webp") || name.endsWith(".gif")) vs.mime = "image/jpeg";
    else vs.mime = "application/pdf";
  }

  const name = state.currentFileName.toLowerCase();
  const isImage = (vs.mime.startsWith("image/") || name.endsWith(".png") || name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".webp") || name.endsWith(".gif")) && vs.mime !== "image/svg+xml" && !name.endsWith(".svg");

  const { settings } = Engine;

  const refreshView = () => state.triggerNotify();
  const spinner = el("span", { class: "material-symbols-rounded spinning spinner" }, ["progress_activity"]);
  const loadingText = el("div", { class: "loading-text" }, [t("Core.loading")]);
  const status = el("div", { class: "full-page-loader" }, [spinner, loadingText]);
  
  const layerListComponent = createLayerList(
    () => Engine.cachedPrepData?.layers || [],
    () => { actions.triggerRender(); }
  );
  const layerList = layerListComponent.container;
  
  let deps: Interaction.PrepInteractionDeps;
  const pageGridComponent = createPageGrid({
    onShowPageMenu: (pageIdx, e) => Interaction.showPageMenu(deps, pageIdx, e),
    onHighlightStyle: (styleGroupId) => {
      if (vs.activeTab !== "styles") return;
      vs.highlightedStyleGroupId = styleGroupId;
      applyHighlightToSVGs();
    },
    onHighlightElement: (elementId) => {
      if (vs.activeTab !== "paths") return;
      vs.highlightedElementId = elementId;
      applyHighlightToSVGs();
    },
    onReapplyHighlight: () => {
      if (vs.activeTab === "paths" || (vs.activeTab === "elements" && vs.elementsMode === "path")) {
        vs.connectedPathGroups = computeConnectedPathGroups(pageGrid, Engine.settings as any);
      }
      applyHighlightToSVGs();
    },
    onUpdateTransform: () => updateTransform()
  });
  const pageGrid = pageGridComponent.element;
  const zoomWrapper = el("div", { class: "zoom-wrapper" }, [pageGrid]);
  
  const syncPathCache = () => {
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.selectedElementIds = Array.from(vs.selectedElementIds);
      Engine.cachedPrepData.deletedElementHistory = vs.deletedElementHistory;
    }
  };

  const getSnapshot = (): ElementsHistoryEntry => ({
    deletedElementIds: [...(settings.deletedElementIds || [])],
    elementOverrides: JSON.parse(JSON.stringify(settings.elementOverrides || {})),
    selectedStyleGroupId: vs.selectedStyleGroupId,
    lineStyles: (Engine.cachedPrepData?.lineStyles || []).map((s: any) => ({
      id: s.id,
      visible: s.visible,
      bookmarked: s.bookmarked,
      fontSizeOverride: s.fontSizeOverride,
      strokeWidthOverride: s.strokeWidthOverride,
    })),
  });

  const handleStyleChange = () => {
    elementsHistory.push(getSnapshot());
    elementsComponent.update();
    updateLineStyleList();
    applyHighlightToSVGs();
    Engine.debouncedPersist();
  };

  const styleListComponent = createStyleList(
    () => Engine.cachedPrepData?.lineStyles || [],
    {
      onStyleChange: handleStyleChange,
      onHighlightStyle: (styleGroupId) => {
        vs.highlightedStyleGroupId = styleGroupId;
        applyHighlightToSVGs();
      },
      getSelectedStyleGroupId: () => vs.selectedStyleGroupId,
      onClearSelection: () => {
        vs.selectedStyleGroupId = null;
      },
      onLiveUpdateStyle: (styleGroupId, isText, val) => {
        const allSvgElements = pageGrid.querySelectorAll(".page-item svg");
        allSvgElements.forEach(svgEl => {
          const elements = svgEl.querySelectorAll(`[data-style-group-id="${styleGroupId}"]`);
          elements.forEach(el => {
            if (el.closest(".hit-targets-group")) return;
            if (isText) {
              (el as SVGElement).style.fontSize = `${val}px`;
              el.querySelectorAll("tspan").forEach(t => (t as SVGElement).style.fontSize = `${val}px`);
            } else {
              (el as SVGElement).style.strokeWidth = `${val}px`;
              (el as SVGElement).style.setProperty("--base-stroke-width", `${val}px`);
            }
          });
        });
        adjustMultilineTextSpacing(pageGrid as HTMLElement, Engine.cachedPrepData?.lineStyles || []);
      }
    }
  );
  const lineStyleContainer = styleListComponent.container;
  const lineStyleList = styleListComponent.list;

  const applySnapshot = (entry: ElementsHistoryEntry) => {
    settings.deletedElementIds = [...(entry.deletedElementIds || [])];
    settings.elementOverrides = JSON.parse(JSON.stringify(entry.elementOverrides || {}));
    vs.selectedStyleGroupId = entry.selectedStyleGroupId ?? null;
    if (Engine.cachedPrepData?.lineStyles) {
      const map = new Map(entry.lineStyles.map((s) => [s.id, s]));
      Engine.cachedPrepData.lineStyles.forEach((s: any) => {
        const match = map.get(s.id);
        if (match) {
          s.visible = match.visible;
          s.bookmarked = match.bookmarked;
          s.fontSizeOverride = match.fontSizeOverride;
          s.strokeWidthOverride = match.strokeWidthOverride;
        }
      });
    }
    const deletedSet = new Set(settings.deletedElementIds);
    for (const id of Array.from(vs.selectedElementIds)) {
      if (deletedSet.has(id)) vs.selectedElementIds.delete(id);
    }
    if (vs.selectedElementId && !vs.selectedElementIds.has(vs.selectedElementId)) {
      vs.selectedElementId = Array.from(vs.selectedElementIds).pop() || null;
    }
    syncPathCache();
    elementsComponent.update();
    updateLineStyleList();
    applyHighlightToSVGs();
    Engine.debouncedPersist();
  };

  const onUndo = () => {
    const prev = elementsHistory.undo();
    if (prev) applySnapshot(prev);
  };

  const onRedo = () => {
    const next = elementsHistory.redo();
    if (next) applySnapshot(next);
  };

  if (historyFileName !== state.currentFileName || (!elementsHistory.canUndo && !elementsHistory.canRedo)) {
    historyFileName = state.currentFileName;
    elementsHistory.reset(getSnapshot());
  }

  const deleteSelectedPaths = () => {
    if (vs.selectedElementIds.size === 0) return;
    const batch = Array.from(vs.selectedElementIds);
    vs.deletedElementHistory.push(batch);
    const existing = new Set(settings.deletedElementIds || []);
    batch.forEach(id => existing.add(id));
    settings.deletedElementIds = Array.from(existing);
    vs.selectedElementIds.clear();
    vs.selectedElementId = null;
    vs.highlightedElementId = null;
    syncPathCache();
    elementsHistory.push(getSnapshot());
    elementsComponent.update();
    applyHighlightToSVGs();
    Engine.debouncedPersist();
  };

  const clearSelectedPaths = () => {
    if (vs.selectedElementIds.size === 0) return;
    vs.selectedElementIds.clear();
    vs.selectedElementId = null;
    syncPathCache();
    elementsComponent.update();
    applyHighlightToSVGs();
  };

  const undoDeletedPaths = onUndo;

  const restoreAllDeletedPaths = () => {
    if (!settings.deletedElementIds || settings.deletedElementIds.length === 0) return;
    settings.deletedElementIds = [];
    vs.deletedElementHistory = [];
    vs.selectedElementId = Array.from(vs.selectedElementIds).pop() || null;
    syncPathCache();
    elementsHistory.push(getSnapshot());
    elementsComponent.update();
    applyHighlightToSVGs();
    Engine.debouncedPersist();
  };

  const updateElementStrokeWidth = (val: number) => {
    if (!settings.elementOverrides) settings.elementOverrides = {};
    for (const id of vs.selectedElementIds) {
      settings.elementOverrides[id] = {
        ...(settings.elementOverrides[id] || {}),
        strokeWidth: val,
      };
    }
    elementsHistory.push(getSnapshot());
    applyHighlightToSVGs();
    elementsComponent.update();
    Engine.debouncedPersist();
  };

  const updateElementFontSize = (val: number) => {
    if (!settings.elementOverrides) settings.elementOverrides = {};
    for (const id of vs.selectedElementIds) {
      settings.elementOverrides[id] = {
        ...(settings.elementOverrides[id] || {}),
        fontSize: val,
      };
    }
    elementsHistory.push(getSnapshot());
    applyHighlightToSVGs();
    elementsComponent.update();
    Engine.debouncedPersist();
  };

  const resetElementOverrides = () => {
    if (!settings.elementOverrides) return;
    for (const id of vs.selectedElementIds) {
      delete settings.elementOverrides[id];
    }
    elementsHistory.push(getSnapshot());
    applyHighlightToSVGs();
    elementsComponent.update();
    Engine.debouncedPersist();
  };

  const getSelectedElementDetails = () => {
    const selectedEls = Array.from(vs.selectedElementIds)
      .map((id) => pageGrid.querySelector(`[data-element-id="${id}"]`))
      .filter(Boolean) as SVGElement[];

    const hasText = selectedEls.some((el) => el.tagName.toLowerCase() === "text");
    const hasPath = selectedEls.some(
      (el) => el.tagName.toLowerCase() !== "text" && el.tagName.toLowerCase() !== "image"
    );

    const activeEl = vs.selectedElementId
      ? (pageGrid.querySelector(`[data-element-id="${vs.selectedElementId}"]`) as SVGElement | null)
      : null;
    const prioritizedEls = activeEl ? [activeEl, ...selectedEls.filter((el) => el !== activeEl)] : selectedEls;

    let currentStrokeWidth: number | undefined;
    let currentFontSize: number | undefined;
    let hasOverride = false;

    if (vs.selectedElementId && settings.elementOverrides?.[vs.selectedElementId]) {
      const override = settings.elementOverrides[vs.selectedElementId];
      if (override?.strokeWidth !== undefined) {
        currentStrokeWidth = override.strokeWidth;
        hasOverride = true;
      }
      if (override?.fontSize !== undefined) {
        currentFontSize = override.fontSize;
        hasOverride = true;
      }
    }

    if (!hasOverride) {
      for (const id of vs.selectedElementIds) {
        const override = settings.elementOverrides?.[id];
        if (override?.strokeWidth !== undefined) {
          currentStrokeWidth = override.strokeWidth;
          hasOverride = true;
        }
        if (override?.fontSize !== undefined) {
          currentFontSize = override.fontSize;
          hasOverride = true;
        }
      }
    }

    if (currentStrokeWidth === undefined && hasPath) {
      const firstPath = prioritizedEls.find((el) => el.tagName.toLowerCase() !== "text");
      if (firstPath) {
        const gid = firstPath.getAttribute("data-style-group-id")?.replace("#", "");
        const gStyle = (Engine.cachedPrepData?.lineStyles || []).find(
          (s: any) => s.id.split(":::")[0].replace("#", "") === gid
        );
        if (gStyle?.strokeWidthOverride !== undefined) {
          currentStrokeWidth = Number(gStyle.strokeWidthOverride);
        } else if (gStyle?.width !== undefined) {
          const parsed = parseFloat(String(gStyle.width));
          currentStrokeWidth = !isNaN(parsed) ? parsed : 2;
        } else {
          const rawAttr = firstPath.getAttribute("stroke-width") || firstPath.style.strokeWidth;
          const parsed = rawAttr ? parseFloat(rawAttr) : NaN;
          currentStrokeWidth = !isNaN(parsed) ? parsed : 2;
        }
      } else {
        currentStrokeWidth = 2;
      }
    }

    if (currentFontSize === undefined && hasText) {
      const firstText = prioritizedEls.find((el) => el.tagName.toLowerCase() === "text");
      if (firstText) {
        const gid = firstText.getAttribute("data-style-group-id")?.replace("#", "");
        const gStyle = (Engine.cachedPrepData?.lineStyles || []).find(
          (s: any) => s.id.split(":::")[0].replace("#", "") === gid
        );
        if (gStyle?.fontSizeOverride !== undefined) {
          currentFontSize = Number(gStyle.fontSizeOverride);
        } else if (gStyle?.fontSize !== undefined) {
          currentFontSize = parseFloat(String(gStyle.fontSize)) || 12;
        } else {
          const rawAttr = firstText.getAttribute("font-size") || firstText.style.fontSize;
          currentFontSize = rawAttr ? parseFloat(rawAttr) || 12 : 12;
        }
      } else {
        currentFontSize = 12;
      }
    }

    return {
      hasPath,
      hasText,
      strokeWidth: currentStrokeWidth,
      fontSize: currentFontSize,
      hasOverride,
    };
  };

  const elementsComponent = createElementsList({
    getMode: () => vs.elementsMode,
    onSetMode: (mode) => {
      vs.elementsMode = mode;
      vs.activeTab = mode === "path" ? "paths" : "styles";
      if (mode === "style") {
        vs.highlightedElementId = null;
      } else {
        vs.highlightedStyleGroupId = null;
        if (vs.connectedPathGroups.size === 0) {
          vs.connectedPathGroups = computeConnectedPathGroups(pageGrid, Engine.settings as any);
        }
      }
      if (viewContainer) {
        viewContainer.classList.toggle("active-tab-styles", vs.elementsMode === "style");
        viewContainer.classList.toggle("active-tab-paths", vs.elementsMode === "path");
      }
      updateGridLayout(false);
      elementsComponent.update();
      applyHighlightToSVGs();
    },
    canUndo: () => elementsHistory.canUndo,
    canRedo: () => elementsHistory.canRedo,
    onUndo,
    onRedo,
    getSelectedCount: () => vs.selectedElementIds.size,
    getDeletedCount: () => (settings.deletedElementIds || []).length,
    getMergeConnected: () => vs.mergeConnectedPaths,
    onToggleMergeConnected: () => {
      vs.mergeConnectedPaths = !vs.mergeConnectedPaths;
      if (vs.mergeConnectedPaths && vs.selectedElementIds.size > 0) {
        const deletedSet = new Set(settings.deletedElementIds || []);
        for (const id of Array.from(vs.selectedElementIds)) {
          const group = vs.connectedPathGroups.get(id) || [id];
          group.forEach((gid) => {
            if (!deletedSet.has(gid)) vs.selectedElementIds.add(gid);
          });
        }
        syncPathCache();
      }
      elementsComponent.update();
      applyHighlightToSVGs();
    },
    onDeleteSelected: deleteSelectedPaths,
    onClearSelection: clearSelectedPaths,
    onRestoreAll: restoreAllDeletedPaths,
    getSelectedElementDetails,
    onUpdateElementStrokeWidth: updateElementStrokeWidth,
    onUpdateElementFontSize: updateElementFontSize,
    onResetElementOverrides: resetElementOverrides,
    getStyles: () => Engine.cachedPrepData?.lineStyles || [],
    getSelectedStyleGroupId: () => vs.selectedStyleGroupId,
    onHighlightStyle: (styleGroupId) => {
      vs.highlightedStyleGroupId = styleGroupId;
      applyHighlightToSVGs();
    },
    onStyleChange: handleStyleChange,
    onLiveUpdateStyle: (styleGroupId, isText, val) => {
      const allSvgElements = pageGrid.querySelectorAll(".page-item svg");
      allSvgElements.forEach((svgEl) => {
        const elements = svgEl.querySelectorAll(`[data-style-group-id="${styleGroupId}"]`);
        elements.forEach((el) => {
          if (el.closest(".hit-targets-group")) return;
          const elementId = el.getAttribute("data-element-id");
          if (elementId && settings.elementOverrides?.[elementId]) {
            return;
          }
          if (isText) {
            (el as SVGElement).style.fontSize = `${val}px`;
            el.querySelectorAll("tspan").forEach((t) => ((t as SVGElement).style.fontSize = `${val}px`));
          } else {
            (el as SVGElement).style.strokeWidth = `${val}px`;
          }
        });
      });
      adjustMultilineTextSpacing(pageGrid as HTMLElement, Engine.cachedPrepData?.lineStyles || []);
    },
    onClearStyleSelection: () => {
      vs.selectedStyleGroupId = null;
    },
  });

  const pathListComponent = elementsComponent;
  
  const preview = el("div", { class: "output-preview import-preview-area" }, [zoomWrapper]);

  let lastAppliedZoomScale = -1;
  let zoomCssUpdateTimer: number | null = null;

  const updateTransform = (saveToCache: boolean = true) => {
    zoomWrapper.style.transform = `translate3d(${vs.panX}px, ${vs.panY}px, 0) scale(${vs.zoomScale})`;
    if (vs.zoomScale !== lastAppliedZoomScale) {
      zoomWrapper.style.setProperty("--page-btn-scale", `${1 / vs.zoomScale}`);
      if (lastAppliedZoomScale < 0 || saveToCache) {
        if (zoomCssUpdateTimer !== null) {
          clearTimeout(zoomCssUpdateTimer);
          zoomCssUpdateTimer = null;
        }
        lastAppliedZoomScale = vs.zoomScale;
        zoomWrapper.style.setProperty("--zoom-scale", `${vs.zoomScale}`);
      }
    }
    if (saveToCache && Engine.cachedPrepData) {
      Engine.cachedPrepData.viewTransform = { zoom: vs.zoomScale, x: vs.panX, y: vs.panY };
    }
    if (pageGridComponent.updateVirtualization?.()) {
      applyHighlightToSVGs();
    }
  };

  const applyHighlightToSVGs = () => {
    const hasLayersForStyles = (Engine.cachedPrepData?.layers?.length || 0) > 0;
    const currentStepsForStyles = getWizardSteps(outputMode, hasLayersForStyles, isImage);
    const stepNameForStyles = currentStepsForStyles[stepIndex];
    const isElementsStep = stepNameForStyles === "Elements";
    const isStylesStep = stepNameForStyles === "Styles" || (isElementsStep && vs.elementsMode === "style");
    const isPathsStep = stepNameForStyles === "Paths" || (isElementsStep && vs.elementsMode === "path");
    if (!isStylesStep) {
      vs.highlightedStyleGroupId = null;
    }
    if (!isPathsStep) {
      vs.highlightedElementId = null;
    }
    const styles = Engine.cachedPrepData?.lineStyles || [];
    const hasHiddenStyles = styles.some((s: any) => s.visible === false);
    const hasStyleOverrides = styles.some((s: any) => s.fontSizeOverride !== undefined || s.strokeWidthOverride !== undefined);
    const hasDeletedElements = (settings.deletedElementIds?.length || 0) > 0;
    const hasElementOverrides = Boolean(settings.elementOverrides && Object.keys(settings.elementOverrides).length > 0);
    if (!isStylesStep && !isPathsStep && !hasHiddenStyles && !hasStyleOverrides && !hasDeletedElements && !hasElementOverrides) {
      return;
    }
    const allSvgElements = pageGrid.querySelectorAll(".page-item svg");
    const bookmarkedGroupIds = isStylesStep
      ? new Set(styles.filter((s: any) => s.bookmarked).map((s: any) => s.id.split(":::")[0].replace("#", "")))
      : new Set();
    const styleOverrides = new Map<string, { fontSize?: number, strokeWidth?: number }>();
    styles.forEach((s: any) => {
      const styleGroupId = s.id.split(":::")[0].replace("#", "");
      if (s.fontSizeOverride !== undefined || s.strokeWidthOverride !== undefined) {
        styleOverrides.set(styleGroupId, { fontSize: s.fontSizeOverride, strokeWidth: s.strokeWidthOverride });
      }
    });

    const disabledStyleGroupIds = new Set(
      styles.filter((s: any) => s.visible === false).map((s: any) => s.id.split(":::")[0].replace("#", ""))
    );
    const deletedElementIds = new Set(settings.deletedElementIds || []);
    const hoveredElementGroup = new Set(
      isPathsStep && vs.highlightedElementId
        ? vs.mergeConnectedPaths
          ? vs.connectedPathGroups.get(vs.highlightedElementId) || [vs.highlightedElementId]
          : [vs.highlightedElementId]
        : []
    );

    if (isPathsStep) {
      if (!vs.selectedElementId && vs.selectedElementIds.size > 0) {
        vs.selectedElementId = Array.from(vs.selectedElementIds)[0];
      } else if (vs.selectedElementIds.size === 0) {
        vs.selectedElementId = null;
      }
    } else if (isStylesStep) {
      if (!vs.selectedStyleGroupId && bookmarkedGroupIds.size > 0) {
        vs.selectedStyleGroupId = Array.from(bookmarkedGroupIds)[0];
      } else if (bookmarkedGroupIds.size === 0) {
        vs.selectedStyleGroupId = null;
      }
    }

    const selectedElementGroup = new Set(
      isPathsStep && vs.selectedElementId
        ? vs.mergeConnectedPaths
          ? vs.connectedPathGroups.get(vs.selectedElementId) || [vs.selectedElementId]
          : [vs.selectedElementId]
        : []
    );

    allSvgElements.forEach(svgEl => {
      const elementsToHighlight = svgEl.querySelectorAll("[data-style-group-id], [data-element-id]");
      elementsToHighlight.forEach(el => {
        const elementStyleGroupId = el.getAttribute("data-style-group-id")?.replace("#", "");
        const elementId = el.getAttribute("data-element-id");
        const isStyleHidden = elementStyleGroupId ? disabledStyleGroupIds.has(elementStyleGroupId) : false;
        const isElementDeleted = elementId ? deletedElementIds.has(elementId) : false;
        const isHidden = isStyleHidden || isElementDeleted;
        (el as SVGElement).style.display = isHidden ? "none" : "";
        if (el.closest(".hit-targets-group")) return;

        if (isPathsStep) {
          const isHovered = Boolean(elementId && hoveredElementGroup.has(elementId));
          const isSelected = Boolean(elementId && vs.selectedElementIds.has(elementId));
          const isCurrentlySelected = Boolean(elementId && selectedElementGroup.has(elementId));
          el.classList.toggle("highlighted-line", isHovered);
          el.classList.toggle("bookmarked-line", isSelected);
          el.classList.toggle("currently-selected-line", isCurrentlySelected);
        } else {
          const isHovered = Boolean(vs.highlightedStyleGroupId && elementStyleGroupId === vs.highlightedStyleGroupId);
          const isSelected = Boolean(elementStyleGroupId && bookmarkedGroupIds.has(elementStyleGroupId));
          const isCurrentlySelected = Boolean(isStylesStep && vs.selectedStyleGroupId && elementStyleGroupId === vs.selectedStyleGroupId);
          el.classList.toggle("highlighted-line", isHovered);
          el.classList.toggle("bookmarked-line", isSelected);
          el.classList.toggle("currently-selected-line", isCurrentlySelected);
        }

        const origStrokeWidth = (el as HTMLElement).dataset.origStrokeWidth;
        const defaultBaseWidth = origStrokeWidth ? `${origStrokeWidth}px` : "1px";
        const groupOverrides = elementStyleGroupId ? styleOverrides.get(elementStyleGroupId) : null;
        const elemOverride = elementId ? settings.elementOverrides?.[elementId] : null;

        const effectiveFontSize = elemOverride?.fontSize !== undefined ? elemOverride.fontSize : groupOverrides?.fontSize;
        const effectiveStrokeWidth = elemOverride?.strokeWidth !== undefined ? elemOverride.strokeWidth : groupOverrides?.strokeWidth;

        if (effectiveFontSize !== undefined) {
          (el as SVGElement).style.fontSize = `${effectiveFontSize}px`;
          el.querySelectorAll("tspan").forEach(t => t.style.fontSize = `${effectiveFontSize}px`);
        } else {
          (el as SVGElement).style.fontSize = "";
          el.querySelectorAll("tspan").forEach(t => t.style.fontSize = "");
        }

        if (effectiveStrokeWidth !== undefined) {
          (el as SVGElement).style.strokeWidth = `${effectiveStrokeWidth}px`;
          (el as SVGElement).style.setProperty("--base-stroke-width", `${effectiveStrokeWidth}px`);
        } else {
          (el as SVGElement).style.strokeWidth = "";
          (el as SVGElement).style.setProperty("--base-stroke-width", defaultBaseWidth);
        }
      });
    });

    adjustMultilineTextSpacing(pageGrid, styles);
  };

  const updateGridLayout = (refreshContent = true) => {
    const _hasLayers = (Engine.cachedPrepData?.layers?.length || 0) > 0;
    const _steps = getWizardSteps(outputMode, _hasLayers, isImage);
    const currentStepName = _steps[stepIndex];
    vs.activeTab = currentStepName === "Layout" ? "stitch" : currentStepName === "Elements" ? (vs.elementsMode === "path" ? "paths" : "styles") : currentStepName === "Paths" ? "paths" : "styles";
    pageGridComponent.update({
      settings: Engine.settings as any,
      activePrepTab: vs.activeTab,
      svgs: Engine.currentPageSVGs
    }, refreshContent);
  };

  const updateLayerList = layerListComponent.update;
  const updateLineStyleList = styleListComponent.update;

  const triggerRender = () => {
    vs.highlightedStyleGroupId = null;
    vs.highlightedElementId = null;
    applyHighlightToSVGs();

    const expectedPages = Engine.cachedPrepData?.pageCount
      ? getPageNumbers(settings.currentPageRange, Engine.cachedPrepData.pageCount, settings.currentLineCount).length
      : 0;
    const hasExistingContent = Engine.currentPageSVGs.length > 0 &&
      Engine.currentPageSVGs.length === expectedPages &&
      !Engine.currentPageSVGs.some(s => s.includes("Loading..."));

    if (!hasExistingContent && stepIndex > 0) {
      status.style.display = "flex";
      loadingText.textContent = t("Core.loading") || "Loading...";
    }
    
    let runMime = vs.mime;
    if (Engine.currentPdfBuffer) {
      runMime = sniffMimeType(Engine.currentPdfBuffer) || vs.mime;
    }

    Engine.requestRender(runMime, [], (placeholders) => {
      if (!hasExistingContent) {
        handleWorkerData({ type: "RESULT", svgs: placeholders });
      }
    });
  };

  const handleMetadata = (data: any) => {
    if (stepIndex > 0 && currentSetStatus) currentSetStatus(`PDF: ${data.pageCount} pages loaded.`);
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.pageCount = data.pageCount;
      Engine.cachedPrepData.dimensions = data.dimensions;
    }
    settings.pageWidth = data.dimensions.width;
    settings.pageHeight = data.dimensions.height;
    let stepChanged = false;
    if (stepIndex === 1 && data.pageCount === 1 && outputMode === "svg") {
      const currentSteps = getWizardSteps(outputMode, (Engine.cachedPrepData?.layers?.length || 0) > 0, isImage);
      const layersIdx = currentSteps.indexOf("Layers");
      const nextStep = layersIdx !== -1 ? layersIdx : (currentSteps.indexOf("Elements") !== -1 ? currentSteps.indexOf("Elements") : 1);
      if (nextStep !== stepIndex) {
        stepIndex = nextStep;
        stepChanged = true;
      }
    }
    if (stepChanged) refreshView();
    if (stepIndex > 0) triggerRender();
    else status.style.display = "none";
  };

  const handleLayers = (data: any) => {
    if (stepIndex > 0 && currentSetStatus) currentSetStatus(`Layers loaded: ${data.layers.length}`);
    if (currentUpdateLayerList) currentUpdateLayerList();
    let stepChanged = false;
    if (stepIndex === 1 && Engine.cachedPrepData?.pageCount === 1 && outputMode === "svg") {
      const currentSteps = getWizardSteps(outputMode, data.layers.length > 0, isImage);
      const layersIdx = currentSteps.indexOf("Layers");
      if (layersIdx !== -1 && layersIdx !== stepIndex) {
        stepIndex = layersIdx;
        stepChanged = true;
      }
    }
    if (stepChanged || (stepIndex > 0 && (data.layers?.length || 0) > 0)) {
      refreshView();
    }
    if (stepIndex > 0) triggerRender();
    else status.style.display = "none";
  };

  const handleStyles = (data: any) => {
    if (currentUpdateLineStyleList) currentUpdateLineStyleList();
    elementsHistory.reset(getSnapshot());
    if (stepIndex > 0) triggerRender();
    else status.style.display = "none";
    Engine.debouncedPersist();
  };

  const handleResult = (data: any) => {
    const isFirst = !Engine.cachedPrepData?.viewTransform || (vs.panX === 0 && vs.panY === 0 && vs.zoomScale === 1);
    Engine.updateCurrentSVGs(data.svgs || [data.svg]);
    if (Engine.cachedPrepData) Engine.cachedPrepData.svgs = [...Engine.currentPageSVGs];
    
    if (currentUpdateGridLayout) currentUpdateGridLayout(true);
    if (currentApplyHighlight) currentApplyHighlight();

    if (isFirst || (vs.panX === 0 && vs.panY === 0)) {
      if (currentFitToScreen) currentFitToScreen();
    } else {
      if (currentUpdateTransform) currentUpdateTransform();
    }
    
    const isStitchStep = outputMode === "svg" && stepIndex === 1;
    if (isStitchStep && Engine.cachedPrepData && Engine.cachedPrepData.lineStyles === null) {
      setTimeout(() => {
        Engine.fetchStyles(refreshView);
      }, 500);
    } else {
      status.style.display = "none";
    }
  };

  const handleExportResult = async (data: any) => {
    let exportData = data.data;
    const lineStyles = Engine.cachedPrepData?.lineStyles || [];
    const elementOverrides = settings.elementOverrides;
    let decodedSvgString: string | null = null;
    const hasStyleOverride = lineStyles.some((s: any) => s.fontSizeOverride !== undefined || s.strokeWidthOverride !== undefined);
    const hasElementOverride = Boolean(elementOverrides && Object.keys(elementOverrides).length > 0);

    if (data.format === "svg" && exportData && (hasStyleOverride || hasElementOverride)) {
      decodedSvgString = new TextDecoder().decode(exportData);
      const adjustedSvg = adjustSvgTextSpacingOnMainThread(decodedSvgString, lineStyles, "svg", elementOverrides);
      decodedSvgString = adjustedSvg;
      exportData = new TextEncoder().encode(adjustedSvg);
    } else if (data.isSvgIntermediate) {
      status.style.display = "flex";
      loadingText.textContent = "Finalizing PDF...";
      let svgInput = data.svgs || data.svg;
      if (Array.isArray(svgInput)) {
        svgInput = svgInput.map((s: string) => adjustSvgTextSpacingOnMainThread(s, lineStyles, "pdf", elementOverrides));
      } else if (typeof svgInput === "string") {
        svgInput = adjustSvgTextSpacingOnMainThread(svgInput, lineStyles, "pdf", elementOverrides);
      }
      exportData = await convertSvgsToPdf(svgInput, data.dimensions.width, data.dimensions.height, data.fileName);
    }
    let fileName = `${data.fileName || "pattern"}.${data.format}`;
    let savedViaHandle = false;

    if (data.format === "svg" && state.fileHandle && (state.fileHandle as any).name?.toLowerCase().endsWith(".svg")) {
      try {
        if ((state.fileHandle as any).name) {
          fileName = (state.fileHandle as any).name;
        }
        const writable = await (state.fileHandle as any).createWritable();
        await writable.write(exportData);
        await writable.close();
        savedViaHandle = true;
      } catch (err) {
        console.warn("Could not write to save handle, falling back to download:", err);
      }
    }

    const blob = new Blob([exportData], { type: data.format === "pdf" ? "application/pdf" : "image/svg+xml" });

    if (!savedViaHandle) {
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    const file = new File([exportData], fileName, { type: blob.type });

    if (vs.loadPendingExport) {
      vs.loadPendingExport = false;
      
      if (data.format === "svg") {
        state.currentSvg = decodedSvgString ?? new TextDecoder().decode(exportData);
      } else {
        state.currentSvg = "";
      }
      Engine.setPdfBuffer(undefined as any);
      Engine.updateCurrentSVGs([]);
      await new Promise((r) => setTimeout(r, 0));
      await handleFileSelection(file, () => {
        invalidateLoadViewCache();
        state.triggerNotify();
      });
      if (data.format === "svg" && targetDestination === "project") {
        const { settings: projectSettings } = await import("@/views/project/engine");
        projectSettings.isCalibrating = true;
        await new Promise((r) => setTimeout(r, 0));
        state.view = "project";
        state.triggerNotify();
      }
    } else {
      saveFileToIDB(file).then(() => {
        invalidateLoadViewCache();
        state.view = "load";
      });
    }
    
    status.style.display = "none";
  };

  const handleError = (data: any) => {
    const msg = data.message || data.error || "Unknown error";
    console.error("[ImportView] Worker reported error:", msg);
    status.style.display = "none";
    if (vs.loadPendingExport || data.requestType === "EXPORT") {
      vs.loadPendingExport = false;
      alert(`Export failed: ${msg}`);
    }
  };

  async function handleWorkerData(data: any) {
    if (data.sessionId && data.sessionId !== Engine.currentSessionId) return;
    if (data.renderIndividual === false && Engine.currentPageSVGs.length > 1) return;
    
    switch (data.type) {
      case "METADATA": handleMetadata(data); break;
      case "LAYERS": handleLayers(data); break;
      case "STYLES": handleStyles(data); break;
      case "RESULT": handleResult(data); break;
      case "EXPORT_RESULT": await handleExportResult(data); break;
      case "ERROR": handleError(data); break;
    }
  }

  const syncImageCache = () => {
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.calibrateSettings = vs.calibrateSettings;
      Engine.cachedPrepData.enhanceSettings = vs.enhanceSettings;
      Engine.cachedPrepData.cachedImg = vs.cachedImg;
      Engine.cachedPrepData.setupLayer = vs.setupLayer;
    }
  };

  const captureSetupDimensions = () => {
    if (vs.setupLayer && vs.setupLayer.clientWidth > 0 && vs.setupLayer.clientHeight > 0) {
      vs.calibrateSettings.containerWidth = vs.setupLayer.clientWidth;
      vs.calibrateSettings.containerHeight = vs.setupLayer.clientHeight;
    }
  };

  const invalidateUnwarpCache = () => {
    captureSetupDimensions();
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.unwarpedData = null;
      Engine.cachedPrepData.viewTransform = null;
    }
    syncImageCache();
  };

  const getNormalizedCalibrateSettings = () => {
    captureSetupDimensions();
    const cw = vs.calibrateSettings.containerWidth || 800;
    const ch = vs.calibrateSettings.containerHeight || 600;
    const natW = vs.cachedImg?.naturalWidth || 1000;
    const natH = vs.cachedImg?.naturalHeight || 1000;
    const imgRatio = natW / natH;
    const containerRatio = cw / ch;
    let renderW: number, renderH: number, offsetX: number, offsetY: number;
    if (imgRatio > containerRatio) {
      renderW = cw;
      renderH = cw / imgRatio;
      offsetX = 0;
      offsetY = (ch - renderH) / 2;
    } else {
      renderW = ch * imgRatio;
      renderH = ch;
      offsetX = (cw - renderW) / 2;
      offsetY = 0;
    }

    const rawPoints = vs.calibrateSettings.points?.length >= 4
      ? vs.calibrateSettings.points
      : [
          { x: cw * 0.05, y: ch * 0.05 },
          { x: cw * 0.95, y: ch * 0.05 },
          { x: cw * 0.95, y: ch * 0.95 },
          { x: cw * 0.05, y: ch * 0.95 },
        ];

    const mappedPoints = rawPoints.map((p: any) => ({
      x: (p.x - offsetX) / renderW,
      y: (p.y - offsetY) / renderH,
    }));

    return {
      ...vs.calibrateSettings,
      points: mappedPoints,
    };
  };

  const ensureUnwarpedData = async () => {
    if (Engine.cachedPrepData?.unwarpedData) {
      return Engine.cachedPrepData.unwarpedData;
    }
    if (vs.cachedImg && !vs.cachedImg.complete) {
      await new Promise<void>((resolve) => {
        vs.cachedImg!.addEventListener("load", () => resolve(), { once: true });
        vs.cachedImg!.addEventListener("error", () => resolve(), { once: true });
      });
    }
    const { unwarpImage } = await import("@/lib/image-unwarp");
    const exportSettings = getNormalizedCalibrateSettings();
    const unwarped = await unwarpImage(state.fileData as Blob, exportSettings);
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.unwarpedData = unwarped;
    }
    return unwarped;
  };

  const applyUnwarpedPreview = async (unwarped: any, autoFit: boolean) => {
    const { buildUnwarpedSvg } = await import("@/lib/image-unwarp");
    const { svgString, widthIn, heightIn } = buildUnwarpedSvg(unwarped, vs.enhanceSettings);
    settings.pageWidth = widthIn * 96;
    settings.pageHeight = heightIn * 96;
    settings.currentLineCount = 1;
    settings.currentHorizontalMargin = 0;
    settings.currentVerticalMargin = 0;
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.dimensions = { width: settings.pageWidth, height: settings.pageHeight };
    }
    Engine.updateCurrentSVGs([svgString]);
    updateGridLayout(true);
    if (autoFit || !Engine.cachedPrepData?.viewTransform) {
      Interaction.fitToScreen(deps, true);
    } else {
      updateTransform();
    }
    status.style.display = "none";
  };

  const actions: ToolbarActions = {
    triggerRender: () => { triggerRender(); Engine.debouncedPersist(); }, 
    updateGridLayout: (refresh) => { updateGridLayout(refresh); Engine.debouncedPersist(); },
    fitToScreen: () => Interaction.fitToScreen(deps), 
    refreshView: () => {
      if (isImage) invalidateUnwarpCache();
      refreshView();
      Engine.debouncedPersist();
    },
    rotateImage: async () => {
      if (!state.fileData) return;
      // Do not show the full-screen loader to avoid flashing the screen
      try {
        const { rotateImageBlob } = await import("@/lib/image-unwarp");
        const newBlob = await rotateImageBlob(state.fileData as Blob, 90);
        state.fileData = newBlob;
        
        import("@/lib/storage").then(({ saveFileToIDB }) => {
          saveFileToIDB(new File([newBlob], state.currentFileName, { type: newBlob.type || "image/jpeg" })).catch(console.error);
        });

        if (vs.cachedImg) {
          const newUrl = URL.createObjectURL(newBlob);
          const tempImg = new Image();
          tempImg.onload = () => {
            if (vs.cachedImg) {
              URL.revokeObjectURL(vs.cachedImg.src);
              vs.cachedImg.src = newUrl;
              
              const tmp = vs.calibrateSettings.width;
              vs.calibrateSettings.width = vs.calibrateSettings.height;
              vs.calibrateSettings.height = tmp;
              
              const tmp2 = vs.calibrateSettings.handleUnitsX;
              vs.calibrateSettings.handleUnitsX = vs.calibrateSettings.handleUnitsY;
              vs.calibrateSettings.handleUnitsY = tmp2;

              invalidateUnwarpCache();

              if (vs.setupLayer && (vs.setupLayer as any).updateUI) {
                (vs.setupLayer as any).updateUI();
              }
            }
          };
          tempImg.src = newUrl;
        }
      } catch (err) {
        console.error("Failed to rotate image:", err);
      }
    }
  };

  deps = {
    vs, preview, pageGrid, lineStyleList: styleListComponent.list, 
    actions: actions, updateTransform, updateLineStyleList: styleListComponent.update,
    updatePathList: pathListComponent.update,
    applyHighlight: applyHighlightToSVGs,
    onStyleChange: handleStyleChange,
  };
  const cleanupGestures = Interaction.setupPrepInteractions(deps);

  const handleKeyDown = (e: KeyboardEvent) => {
    const hasLayersSteps = (Engine.cachedPrepData?.layers?.length || 0) > 0;
    const currentSteps = getWizardSteps(outputMode, hasLayersSteps, isImage);
    const currentStepName = currentSteps[stepIndex];
    const isElementsOrPaths =
      currentStepName === "Elements" ||
      currentStepName === "Styles" ||
      currentStepName === "Paths" ||
      vs.activeTab === "styles" ||
      vs.activeTab === "paths";
    if (!isElementsOrPaths) return;

    const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
    if (tag === "input" || tag === "textarea") return;

    const isUndo = (e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "u" || e.code === "KeyZ" || e.code === "KeyU");
    const isRedo = (e.metaKey || e.ctrlKey) && ((e.shiftKey && (e.key.toLowerCase() === "z" || e.code === "KeyZ")) || e.key.toLowerCase() === "y" || e.code === "KeyY");

    if (e.key === "Delete" || e.key === "Backspace") {
      if (vs.selectedElementIds.size > 0 && (vs.elementsMode === "path" || currentStepName === "Paths")) {
        e.preventDefault();
        deleteSelectedPaths();
      }
    } else if (e.key === "Escape") {
      if (vs.selectedElementIds.size > 0) {
        e.preventDefault();
        clearSelectedPaths();
      }
    } else if (isUndo) {
      e.preventDefault();
      onUndo();
    } else if (isRedo) {
      e.preventDefault();
      onRedo();
    }
  };
  window.addEventListener("keydown", handleKeyDown);

  Engine.initEngine(handleWorkerData);

  currentUpdateGridLayout = updateGridLayout;
  currentApplyHighlight = applyHighlightToSVGs;
  currentUpdateTransform = updateTransform;
  currentFitToScreen = () => Interaction.fitToScreen(deps);
  currentUpdateLayerList = updateLayerList;
  currentUpdateLineStyleList = updateLineStyleList;
  currentSetStatus = (text: string) => { 
    status.style.display = "flex";
    loadingText.textContent = text; 
  };

  const startWorkerTasks = (buf: ArrayBuffer) => {
    if (!Engine.cachedPrepData) {
      Engine.setCachedPrepData({
        fileName: state.currentFileName, pdfBuffer: buf, layers: null,
        dimensions: null, lineStyles: null, pageCount: 0, svgs: null,
        viewTransform: transform,
        calibrateSettings: vs.calibrateSettings,
        enhanceSettings: vs.enhanceSettings,
      });
    }

    let actualMime = sniffMimeType(buf) || "application/pdf";
    vs.mime = actualMime;

    if (actualMime === "image/svg+xml") {
      const text = new TextDecoder().decode(buf);
      Engine.postToWorker({ type: "GET_SVG_METADATA", svgString: text, mimeType: actualMime, sessionId: Engine.currentSessionId });
    } else {
      Engine.postToWorker({ type: "GET_METADATA", pdfBuffer: buf, mimeType: actualMime, sessionId: Engine.currentSessionId });
    }
    Engine.postToWorker({ type: "GET_LAYERS", pdfBuffer: buf, mimeType: actualMime, sessionId: Engine.currentSessionId });
  };

  const isNewFile = state.fileData && Engine.cachedPrepData?.fileName !== state.currentFileName;
  
  if (isNewFile) {
    stepIndex = 0;
    if (isReadingFile) {
       status.style.display = "flex";
       loadingText.textContent = t("Core.loading") || "Loading...";
    } else {
      isReadingFile = true;
      if (state.fileData) {
        const fileToProcess = state.fileData instanceof File ? state.fileData : new File([state.fileData], state.currentFileName, { type: state.fileData.type });
        Engine.resetSession(state.currentFileName);
        Engine.setCachedPrepData({
          fileName: state.currentFileName,
          pdfBuffer: null,
          layers: null,
          pageCount: isImage ? 1 : 0,
          lineStyles: null,
          dimensions: null,
          svgs: null,
          viewTransform: null,
          calibrateSettings: vs.calibrateSettings,
          enhanceSettings: vs.enhanceSettings,
          unwarpedData: null,
        });
        
        const reader = new FileReader();
        reader.onerror = () => { isReadingFile = false; };
        reader.onload = () => { 
          isReadingFile = false;
          const buf = reader.result as ArrayBuffer;
          let actualMime = sniffMimeType(buf) || (isImage ? "image/jpeg" : "application/pdf");
          vs.mime = actualMime;

          if (isImage) {
            syncImageCache();
          } else if (actualMime === "image/svg+xml") {
            const text = new TextDecoder().decode(buf);
            Engine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: new ArrayBuffer(0), layers: null, pageCount: 1, lineStyles: null, dimensions: { width: 1000, height: 1000 }, svgs: [text], viewTransform: transform });
            const parser = new DOMParser(), doc = parser.parseFromString(text, "image/svg+xml"), svgEl = doc.querySelector("svg");
            if (svgEl && Engine.cachedPrepData) {
              const vb = svgEl.viewBox.baseVal;
              let w = vb.width || 1000;
              let h = vb.height || 1000;
              w = parseSvgLengthToPixels(svgEl.getAttribute("width"), w);
              h = parseSvgLengthToPixels(svgEl.getAttribute("height"), h);
              Engine.cachedPrepData.dimensions = { width: w, height: h };
            }
            Engine.updateCurrentSVGs([text]);
            updateGridLayout(true); 
            if (stepIndex > 0) Interaction.fitToScreen(deps);
            Engine.setPdfBuffer(buf);
            startWorkerTasks(buf);
          } else {
            Engine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: buf, layers: null, pageCount: 0, lineStyles: null, dimensions: null, svgs: null, viewTransform: null });
            Engine.setPdfBuffer(buf); 
            startWorkerTasks(buf);
          }
          if (stepIndex === 0) status.style.display = "none";
        };
        reader.readAsArrayBuffer(fileToProcess);
        status.style.display = "flex";
        loadingText.textContent = t("Core.loading") || "Loading...";
      } else {
        isReadingFile = false;
      }
    }
  } else if (Engine.currentPdfBuffer && !isImage) {
    updateLayerList(); 
    updateLineStyleList();
    pathListComponent.update();
    if (!Engine.cachedPrepData?.pageCount || !Engine.cachedPrepData?.layers) {
      startWorkerTasks(Engine.currentPdfBuffer);
    }
    const expectedPages = getPageNumbers(settings.currentPageRange, Engine.cachedPrepData?.pageCount || 1, settings.currentLineCount).length;
    if (Engine.currentPageSVGs.length !== expectedPages && Engine.cachedPrepData?.pageCount) {
      if (stepIndex > 0) triggerRender();
    }
  }

  function renderChooseStep(): HTMLElement {
    const isSinglePage = Engine.cachedPrepData?.pageCount === 1;
    const getSvgNextStep = () => {
      const steps = getWizardSteps("svg", (Engine.cachedPrepData?.layers?.length || 0) > 0, isImage);
      const layersIdx = steps.indexOf("Layers");
      return isSinglePage ? (layersIdx !== -1 ? layersIdx : (steps.indexOf("Elements") !== -1 ? steps.indexOf("Elements") : 1)) : 1;
    };

    const isProjectSelected = outputMode === "svg" && targetDestination === "project";
    const cardProject = el("div", {
      class: `import-choice-card ${isProjectSelected ? "selected" : ""}`,
      onclick: () => {
        outputMode = "svg";
        targetDestination = "project";
        stepIndex = getSvgNextStep();
        Engine.fetchLayers(refreshView);
        refreshView();
        triggerRender();
        if (!navigator.webdriver) {
          import("@/lib/file-system").then(({ isDesktopWithFileSystemAccess, promptForSaveHandle }) => {
            if (isDesktopWithFileSystemAccess()) {
              promptForSaveHandle(state.currentFileName.replace(/\.[^/.]+$/, "")).catch((err: any) => {
                if (err?.name === "AbortError") return;
              });
            }
          });
        }
      }
    }, [
      el("span", { class: "material-symbols-rounded" }, ["videocam"]),
      el("h3", {}, ["Project"]),
    ]);

    const isPdfSelected = outputMode === "pdf";
    const cardPdf = el("div", {
      class: `import-choice-card ${isPdfSelected ? "selected" : ""}`,
      onclick: () => {
        outputMode = "pdf";
        stepIndex = 1;
        Engine.fetchLayers(refreshView);
        Engine.fetchStyles(refreshView);
        refreshView();
        triggerRender();
      }
    }, [
      el("span", { class: "material-symbols-rounded" }, ["print"]),
      el("h3", {}, ["Print"]),
    ]);

    return el("div", { class: "import-choose-container" }, [cardProject, cardPdf]);
  }

  const hasLayers = (Engine.cachedPrepData?.layers?.length || 0) > 0;
  const navigateTo = (index: number) => {
      // Don't allow navigating past the end or to uninitialized SVG
      const steps = getWizardSteps(outputMode, hasLayers, isImage);
      if (index >= steps.length) return;
      if (isImage) {
        captureSetupDimensions();
        syncImageCache();
      }
      if (index > 0 && stepIndex === 0) {
        if (outputMode === "pdf" && index > 0 && !isImage) {
          Engine.fetchLayers(refreshView);
          Engine.fetchStyles(refreshView);
        }
      }
      stepIndex = index;
      refreshView();
  };
  const goBack = () => {
      const isSinglePage = Engine.cachedPrepData?.pageCount === 1;
      if (outputMode === "svg" && isSinglePage && stepIndex === 2) {
        navigateTo(0);
      } else {
        navigateTo(Math.max(0, stepIndex - 1));
      }
  };
  const doImport = async () => {
      if (state.autoFullScreen && isFullscreenSupported() && !isFullscreen()) {
        requestFullscreen();
      }

      if (outputMode === "svg" && !navigator.webdriver) {
        const { isDesktopWithFileSystemAccess, promptForSaveHandle } = await import("@/lib/file-system");
        if (isDesktopWithFileSystemAccess() && !state.fileHandle) {
          try {
            await promptForSaveHandle(state.currentFileName.replace(/\.[^/.]+$/, ""));
          } catch (err: any) {
            if (err?.name === "AbortError") return;
          }
        }
      }

      if (isImage) {
        vs.loadPendingExport = true;
        status.style.display = "flex";
        loadingText.textContent = "Unwarping & Importing...";
        ensureUnwarpedData().then(async (unwarped) => {
          const { buildUnwarpedSvg } = await import("@/lib/image-unwarp");
          const { svgString } = buildUnwarpedSvg(unwarped, vs.enhanceSettings);
          const uint8Array = new TextEncoder().encode(svgString);
          handleExportResult({
            format: "svg",
            data: uint8Array,
            fileName: state.currentFileName.replace(/\.[^/.]+$/, ""),
          });
        }).catch((err) => {
          console.error("Failed to unwarp image:", err);
          status.style.display = "none";
        });
        return;
      }

      if (outputMode === "svg") {
        const layers = Engine.cachedPrepData?.layers || [];
        const enabledLayers = layers.length > 0 ? layers.filter((l: any) => l.visible !== false).flatMap((l: any) => Array.isArray(l.indices) ? l.indices : [l.id]) : null;
        const disabledStyleIds = (Engine.cachedPrepData?.lineStyles || []).filter((s: any) => s.visible === false).map((s: any) => s.id);
        vs.loadPendingExport = true;
        status.style.display = "flex";
        loadingText.textContent = "Importing...";
        Engine.triggerExport(enabledLayers, disabledStyleIds, "svg", true, undefined);
      } else {
        const layers = Engine.cachedPrepData?.layers || [];
        const enabledLayers = layers.length > 0 ? layers.filter((l: any) => l.visible !== false).flatMap((l: any) => Array.isArray(l.indices) ? l.indices : [l.id]) : null;
        const disabledStyleIds = (Engine.cachedPrepData?.lineStyles || []).filter((s: any) => s.visible === false).map((s: any) => s.id);
        status.style.display = "flex";
        loadingText.textContent = "Exporting...";
        Engine.triggerExport(enabledLayers, disabledStyleIds, "pdf", false, undefined);
      }
  };
  const toolbar = renderImportToolbar(
    settings as any,
    actions,
    stepIndex,
    outputMode,
    layerList,
    styleListComponent.container,
    hasLayers,
    isImage,
    vs.calibrateSettings,
    navigateTo,
    doImport,
    pathListComponent,
    vs.enhanceSettings,
    (opts) => {
      syncImageCache();
      if (opts?.cropChanged && Engine.cachedPrepData) {
        Engine.cachedPrepData.viewTransform = null;
      }
      if (opts?.refreshToolbar) {
        refreshView();
      } else if (Engine.cachedPrepData?.unwarpedData) {
        applyUnwarpedPreview(Engine.cachedPrepData.unwarpedData, Boolean(opts?.cropChanged));
      }
    }
  );

  const body = el("div", { class: "import-wizard-body" }, []);
  const hasLayersBody = (Engine.cachedPrepData?.layers?.length || 0) > 0;
  const bodySteps = getWizardSteps(outputMode, hasLayersBody, isImage);
  const stepName = bodySteps[stepIndex];
  
  if (stepName === "Output") {
    body.appendChild(renderChooseStep());
    if (!isReadingFile) {
      status.style.display = "none";
    }
  } else if (stepName === "Calibrate") {
    if (!vs.cachedImg) {
      vs.cachedImg = el("img", {
        style: "position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none;"
      }) as HTMLImageElement;
      if (state.fileData) {
        vs.cachedImg.src = URL.createObjectURL(state.fileData);
      }
      syncImageCache();
    }
    
    if (!vs.setupLayer) {
      import("@/components/calibrate-grid").then(({ renderCalibrateGrid }) => {
        vs.setupLayer = renderCalibrateGrid(vs.calibrateSettings, {
          onUpdate: () => invalidateUnwarpCache(),
          content: [vs.cachedImg!],
          theme: "light",
          isLoaded: () => true,
          hideWarning: true,
          onResetPoints: (width, height, s) => {
            const padding = Math.min(width, height) * 0.05;
            s.points = [
              { x: padding, y: padding },
              { x: width - padding, y: padding },
              { x: width - padding, y: height - padding },
              { x: padding, y: height - padding }
            ];
            (s as any).containerWidth = width;
            (s as any).containerHeight = height;
            invalidateUnwarpCache();
          },
          onSave: () => invalidateUnwarpCache()
        });
        syncImageCache();
        body.appendChild(vs.setupLayer);
      });
    } else {
      body.appendChild(vs.setupLayer);
      requestAnimationFrame(() => captureSetupDimensions());
    }
    if (!isReadingFile) status.style.display = "none";
  } else if (stepName === "Enhance" && isImage) {
    if (vs.setupLayer && vs.setupLayer.parentElement) {
      vs.setupLayer.remove();
    }
    if (!vs.cachedImg && state.fileData) {
      vs.cachedImg = el("img", {
        style: "position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none;"
      }) as HTMLImageElement;
      vs.cachedImg.src = URL.createObjectURL(state.fileData);
      syncImageCache();
    }
    body.appendChild(preview);
    if (Engine.cachedPrepData?.unwarpedData) {
      applyUnwarpedPreview(Engine.cachedPrepData.unwarpedData, !Engine.cachedPrepData?.viewTransform);
    } else {
      status.style.display = "flex";
      loadingText.textContent = "Unwarping...";
      ensureUnwarpedData().then((unwarped) => {
        applyUnwarpedPreview(unwarped, true);
      }).catch((err) => {
        console.error("Failed to unwarp image for preview:", err);
        status.style.display = "none";
      });
    }
  } else {
    if (Engine.currentPageSVGs.length > 0) {
      updateGridLayout();
      const isFullyLoaded = !Engine.currentPageSVGs.some(svg => svg.includes("Loading..."));
      if (!Engine.cachedPrepData?.viewTransform) {
        Interaction.fitToScreen(deps, isFullyLoaded);
      } else {
        updateTransform();
      }
      if (isFullyLoaded && !vs.loadPendingExport && !isReadingFile) {
        status.style.display = "none";
      }
    }
    body.appendChild(preview);
  }

  const viewContainer = el("div", { 
    class: `view-import view-prep ${
      stepName === "Layout" ? "active-tab-stitch" : 
      stepName === "Elements" ? `active-tab-elements ${vs.elementsMode === "path" ? "active-tab-paths" : "active-tab-styles"}` :
      stepName === "Styles" ? "active-tab-styles" : 
      stepName === "Paths" ? "active-tab-paths" :
      stepName === "Layers" ? "active-tab-layers" : ""
    }` 
  }, [
    toolbar,
    body,
    status,
    renderNextButton(bodySteps, stepIndex, outputMode, isImage, navigateTo, doImport, goBack),
  ].filter(Boolean) as HTMLElement[]) as HTMLElement;

  return {
    element: viewContainer,
    destroy: () => {
      cleanupGestures();
      window.removeEventListener("keydown", handleKeyDown);
      currentUpdateGridLayout = null;
      currentApplyHighlight = null;
      currentUpdateTransform = null;
      currentFitToScreen = null;
      currentUpdateLayerList = null;
      currentUpdateLineStyleList = null;
      currentSetStatus = null;
      state.headerActions = null;
      state.headerToolbar = null;
      // Do not reset stepIndex here so that reloading the same file resumes where the user left off.
    }
  };
}

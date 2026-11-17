import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { getPageNumbers } from "@/lib/pagination";
import { state, type ViewResult } from "@/state";
import { t } from "@/lib/i18n";
import { el, showToast } from "@/lib/dom";
import * as Engine from "@/views/import/engine";
import "@/views/import/style.css";
import {
  renderImportToolbar, ToolbarActions, renderSelectionDetails, stepIndexForTab
} from "@/views/import/toolbar";
import { getWizardSteps } from "./wizard-steps";
import { findShortcut } from "@/lib/shortcuts";
import { applyWorkspaceZoom } from "@/lib/workspace";
import { resolveAppearanceTab, setLastAppearanceTab, type AppearanceTab } from "@/components/appearance-tabs";
import { createShowHideBar } from "@/components/show-hide-bar";
import { planKeep } from "@/components/selection-bar";
import { ElementsHistory, type ElementsHistoryEntry } from "./history";
import { sniffMimeType } from "@/lib/file-utils";
import { invalidateLoadViewCache } from "@/views/load";
import { askSaveBeforeExit, savePattern } from "@/lib/save";
import { isProjectInFile } from "@/lib/save-status";
import { deleteProject, getProject } from "@/lib/storage";
import { openPatternMode } from "@/lib/navigation";
import { createLayerList } from "@/components/layer-list";
import { createStyleList } from "@/components/style-list";
import { createPageGrid, pageChipSize, PAGE_CHIP_PX } from "@/components/page-grid";
import * as Interaction from "@/views/import/interaction";
import { convertSvgsToPdf, removeHiddenSvgElements } from "@/lib/pdf-export";
import { adjustMultilineTextSpacing, adjustSvgTextSpacingOnMainThread } from "@/lib/svg-text-spacing";
import { computeConnectedPathGroups } from "./path-connectivity";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { WebGLPatternRenderer } from "@/views/project/webgl-renderer";
import { tagLayersInSvg } from "@/lib/pattern-layers";
import { embedImportEdits } from "@/views/project/edits";
import { spinner } from "@/lib/icons";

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
  /** Where to open the saved pattern once the pending export finishes. */
  afterSaveTarget: "project" | "edit" | "load" | null;
  mime: string;
  zoomScale: number;
  panX: number;
  panY: number;
  isPanning: boolean;
  overlapDragStart: { x: number; y: number; h: number; v: number; o: number };
  renderTimeout: number | null;
  isReadingFile: boolean;
  initialTransformX: number;
  initialTransformY: number;
  activeTab: "stitch" | "layers" | "styles" | "paths" | "elements"; // kept for pageGrid
}

let isReadingFile = false;
let stepIndex = 0;
const elementsHistory = new ElementsHistory();
let historyFileName = "";
/** The active project this import was saved as, so saving again updates it. */
let savedProjectId: string | null = null;
let savedProjectSource = "";

let previousView = state.view;
state.onViewChange((newView) => {
  // Leaving the import view any way (Home, the sidebar, Back, Exit): write the pending edits
  // now instead of waiting for the debounced save, so the last change isn't dropped.
  if (previousView === "import" && newView !== "import") {
    const data = Engine.cachedPrepData;
    if (data && data.fileName === state.currentFileName) void Engine.persistState();
  }
  previousView = newView;
  if (newView !== "import") {
    stepIndex = 0;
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
  if (savedProjectSource !== state.currentFileName) {
    // Another pattern: an SVG that's already an active project keeps saving to that project.
    savedProjectSource = state.currentFileName;
    savedProjectId = state.currentProjectId;
  }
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
    afterSaveTarget: null,
    mime: (state.fileData && (state.fileData as any).type) ? (state.fileData as any).type : "",
    zoomScale: transform.zoom || 1,
    panX: transform.x || 0,
    panY: transform.y || 0,
    isReadingFile: false,
    isPanning: false,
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

  const initialHasLayers = (Engine.cachedPrepData?.layers?.length || 0) > 0;
  const initialSteps = getWizardSteps(initialHasLayers);
  if (Engine.cachedPrepData?.pageCount === 1 && initialSteps[stepIndex] === "Layout") {
    const layersIdx = initialSteps.indexOf("Layers");
    stepIndex = layersIdx !== -1 ? layersIdx : (initialSteps.indexOf("Styles") !== -1 ? initialSteps.indexOf("Styles") : 0);
  }
  vs.elementsMode = initialSteps[stepIndex] === "Paths" ? "path" : "style";
  if (initialSteps[stepIndex] === "Styles" || initialSteps[stepIndex] === "Paths") {
    if (Engine.cachedPrepData && (!Engine.cachedPrepData.lineStyles || Engine.cachedPrepData.lineStyles.length === 0)) {
      Engine.populateStylesFromCurrentSVGs();
    }
  }

  const { settings } = Engine;

  const refreshView = () => state.triggerNotify();
  const loader = spinner({ class: "spinner" });
  const loadingText = el("div", { class: "loading-text" }, [t("Common.loading")]);
  const status = el("div", { class: "full-page-loader" }, [loader, loadingText]);
  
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
      applyHoverHighlight("style", styleGroupId);
    },
    onHighlightElement: (elementId) => {
      if (vs.activeTab !== "paths") return;
      vs.highlightedElementId = elementId;
      applyHoverHighlight("path", elementId);
    },
    onReapplyHighlight: () => {
      if (
        (vs.activeTab === "paths" || vs.elementsMode === "path") &&
        vs.connectedPathGroups.size === 0
      ) {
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
        applyHoverHighlight("style", styleGroupId);
      },
      getSelectedStyleGroupId: () => vs.selectedStyleGroupId,
      onClearSelection: () => {
        vs.selectedStyleGroupId = null;
      },
      onLiveUpdateStyle: (styleGroupId, isText, val) => {
        const allSvgElements = pageGrid.querySelectorAll(".page-item svg");
        allSvgElements.forEach(svgEl => {
          const cleanId = styleGroupId.replace("#", "");
        const elements = svgEl.querySelectorAll(`[data-style-group-id="${cleanId}"], [data-style-group-id="#${cleanId}"]`);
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

  // Styles and Paths share one selection: Hide, Clear and Show all act on both.
  const baseStyleId = (id: string) => id.split(":::")[0].replace("#", "");
  const getSelectedStyleIds = (): Set<string> => {
    const ids = new Set<string>();
    (Engine.cachedPrepData?.lineStyles || []).forEach((s: any) => {
      if (s.bookmarked && s.visible !== false) ids.add(baseStyleId(s.id));
    });
    if (vs.selectedStyleGroupId) ids.add(baseStyleId(vs.selectedStyleGroupId));
    return ids;
  };
  const getHiddenStyleGroupCount = () =>
    new Set(
      (Engine.cachedPrepData?.lineStyles || [])
        .filter((s: any) => s.visible === false)
        .map((s: any) => baseStyleId(s.id))
    ).size;

  const hideSelection = () => {
    const styleIds = getSelectedStyleIds();
    if (styleIds.size === 0 && vs.selectedElementIds.size === 0) return;
    (Engine.cachedPrepData?.lineStyles || []).forEach((s: any) => {
      if (styleIds.has(baseStyleId(s.id))) {
        s.visible = false;
        s.bookmarked = false;
      }
    });
    vs.selectedStyleGroupId = null;
    vs.highlightedStyleGroupId = null;
    if (vs.selectedElementIds.size > 0) {
      const batch = Array.from(vs.selectedElementIds);
      vs.deletedElementHistory.push(batch);
      const existing = new Set(settings.deletedElementIds || []);
      batch.forEach((id) => existing.add(id));
      settings.deletedElementIds = Array.from(existing);
      vs.selectedElementIds.clear();
      vs.selectedElementId = null;
      vs.highlightedElementId = null;
      syncPathCache();
    }
    // One snapshot covers both, so a single undo brings everything back.
    elementsHistory.push(getSnapshot());
    elementsComponent.update();
    updateLineStyleList();
    applyHighlightToSVGs();
    Engine.debouncedPersist();
  };

  const clearSelection = () => {
    (Engine.cachedPrepData?.lineStyles || []).forEach((s: any) => (s.bookmarked = false));
    vs.selectedStyleGroupId = null;
    vs.selectedElementIds.clear();
    vs.selectedElementId = null;
    syncPathCache();
    elementsComponent.update();
    updateLineStyleList();
    applyHighlightToSVGs();
  };

  // Keep: hide everything that is not selected (styles and paths), as one undo step.
  const keepSelection = () => {
    const styleIds = getSelectedStyleIds();
    const pathIds = new Set(vs.selectedElementIds);
    if (styleIds.size === 0 && pathIds.size === 0) return;
    const { visibleStyleIds, hidePathIds } = planKeep(
      pageGrid.querySelectorAll("[data-element-id]"),
      styleIds,
      pathIds
    );
    (Engine.cachedPrepData?.lineStyles || []).forEach((s: any) => {
      if (s.visible !== false) s.visible = visibleStyleIds.has(baseStyleId(s.id));
    });
    if (hidePathIds.length > 0) {
      vs.deletedElementHistory.push(hidePathIds);
      const existing = new Set(settings.deletedElementIds || []);
      hidePathIds.forEach((id) => existing.add(id));
      settings.deletedElementIds = Array.from(existing);
    }
    // The selection stays: what you kept is still selected afterwards.
    vs.highlightedStyleGroupId = null;
    vs.highlightedElementId = null;
    syncPathCache();
    elementsHistory.push(getSnapshot());
    elementsComponent.update();
    updateLineStyleList();
    applyHighlightToSVGs();
    Engine.debouncedPersist();
  };

  const showAllHidden = () => {
    (Engine.cachedPrepData?.lineStyles || []).forEach((s: any) => (s.visible = true));
    settings.deletedElementIds = [];
    vs.deletedElementHistory = [];
    vs.highlightedStyleGroupId = null;
    syncPathCache();
    elementsHistory.push(getSnapshot());
    elementsComponent.update();
    updateLineStyleList();
    applyHighlightToSVGs();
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

  const liveUpdateStyle = (styleGroupId: string, isText: boolean, val: number) => {
    const allSvgElements = pageGrid.querySelectorAll(".page-item svg");
    allSvgElements.forEach((svgEl) => {
      const cleanId = styleGroupId.replace("#", "");
      const elements = svgEl.querySelectorAll(`[data-style-group-id="${cleanId}"], [data-style-group-id="#${cleanId}"]`);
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
  };

  const hasLayersNow = () => (Engine.cachedPrepData?.layers?.length || 0) > 0;
  /** Opens the wizard step for a show/hide tab. */
  const goToAppearanceTab = (tab: AppearanceTab) => {
    const target = stepIndexForTab(getWizardSteps(hasLayersNow()), tab);
    if (target !== -1 && target !== stepIndex) navigateTo(target);
  };

  // Styles and Paths use the project view's show/hide bar, so the two look and work the same.
  const elementsComponent = createShowHideBar({
    getMode: () => vs.elementsMode,
    onModeChange: (mode) => goToAppearanceTab(mode === "path" ? "paths" : "styles"),
    getSelectedCount: () => getSelectedStyleIds().size + vs.selectedElementIds.size,
    getHiddenCount: () => getHiddenStyleGroupCount() + (settings.deletedElementIds || []).length,
    onHide: hideSelection,
    onShowOnly: keepSelection,
    onClear: clearSelection,
    onShowAll: showAllHidden,
    canUndo: () => elementsHistory.canUndo,
    onUndo,
    canRedo: () => elementsHistory.canRedo,
    onRedo,
    hasLayers: hasLayersNow,
    onSelectLayers: () => goToAppearanceTab("layers"),
    getMergeConnected: () => vs.mergeConnectedPaths,
    onToggleMergeConnected: () => {
      vs.mergeConnectedPaths = !vs.mergeConnectedPaths;
      elementsComponent.update();
    },
    getSelectionDetails: () => renderSelectionDetails({
      getMode: () => vs.elementsMode,
      getSelectedCount: () => vs.selectedElementIds.size,
      getSelectedElementDetails,
      onUpdateElementFontSize: updateElementFontSize,
      onResetElementOverrides: resetElementOverrides,
      getStyles: () => Engine.cachedPrepData?.lineStyles || [],
      getSelectedStyleGroupId: () => vs.selectedStyleGroupId,
      onStyleChange: handleStyleChange,
      onLiveUpdateStyle: liveUpdateStyle,
    }, () => elementsComponent.update()),
  });

  const pathListComponent = elementsComponent;
  
  const preview = el("div", { class: "output-preview import-preview-area" }, [zoomWrapper]);

  const webglPatternLayer = el("div", { class: "webgl-pattern-source", style: "display: none;" });
  const webglRenderer = new WebGLPatternRenderer(preview, webglPatternLayer, () => {
    preview.classList.toggle("webgl-ready", webglRenderer.hasTexture());
    updateTransform(false);
  });
  preview.insertBefore(webglRenderer.canvas, zoomWrapper);

  let lastAppliedPageChipScale = "";
  let lastAppliedZoomScale = -1;

  const updateWebglStitchedSvg = () => {
    if (!webglRenderer.isSupported()) return;
    if (Engine.currentPageSVGs.length === 0 || Engine.currentPageSVGs.some((s) => s.includes("Loading..."))) {
      webglPatternLayer.innerHTML = "";
      webglRenderer.invalidateTexture();
      return;
    }
    let pageWidth = Engine.cachedPrepData?.dimensions?.width || settings.pageWidth || 1000;
    let pageHeight = Engine.cachedPrepData?.dimensions?.height || settings.pageHeight || 1000;
    if (settings.pageRotation === 90 || settings.pageRotation === 270) {
      [pageWidth, pageHeight] = [pageHeight, pageWidth];
    }
    const pageWidthPt = pageWidth * (72 / 96);
    const pageHeightPt = pageHeight * (72 / 96);
    const stitched = Engine.stitchSVGs(
      Engine.currentPageSVGs,
      settings.currentLineCount || 1,
      pageWidthPt,
      pageHeightPt,
      settings.currentHorizontalMargin || 0,
      settings.currentVerticalMargin || 0,
      settings.currentLineDirection || "column",
      settings.currentVerticalAlignment || "top",
      true,
      settings.lineOffsets || {}
    );
    webglPatternLayer.innerHTML = stitched;
    webglRenderer.invalidateTexture();
    updateTransform(false);
  };

  const updateTransform = (saveToCache: boolean = true) => {
    zoomWrapper.style.transform = `translate(${vs.panX}px, ${vs.panY}px) scale(${vs.zoomScale})`;
    if (vs.zoomScale !== lastAppliedZoomScale) {
      lastAppliedZoomScale = vs.zoomScale;
      zoomWrapper.style.setProperty("--zoom-scale", `${vs.zoomScale}`);
    }
    // The page numbers: their full size on screen, smaller once the pages are small, and hidden
    // (tap the page instead) when they'd be too small to use. See pageChipSize.
    {
      const pageSide = Math.min(
        settings.pageWidth || Engine.cachedPrepData?.dimensions?.width || 1000,
        settings.pageHeight || Engine.cachedPrepData?.dimensions?.height || 1000,
      );
      const chip = pageChipSize(pageSide * vs.zoomScale);
      const scale = String(chip.px / PAGE_CHIP_PX / vs.zoomScale);
      if (scale !== lastAppliedPageChipScale) {
        lastAppliedPageChipScale = scale;
        zoomWrapper.style.setProperty("--page-btn-scale", scale);
      }
      preview.classList.toggle("page-numbers-hidden", chip.hidden);
    }
    if (Engine.cachedPrepData && saveToCache) {
      Engine.cachedPrepData.viewTransform = { zoom: vs.zoomScale, x: vs.panX, y: vs.panY };
    }

    const isStitchTab = vs.activeTab === "stitch";
    const webglActive = isStitchTab && webglRenderer.isSupported();
    preview.classList.toggle("active-tab-stitch", isStitchTab);

    if (webglActive) {
      let pageWidth = Engine.cachedPrepData?.dimensions?.width || settings.pageWidth || 1000;
      let pageHeight = Engine.cachedPrepData?.dimensions?.height || settings.pageHeight || 1000;
      if (settings.pageRotation === 90 || settings.pageRotation === 270) {
        [pageWidth, pageHeight] = [pageHeight, pageWidth];
      }
      const pageWidthPt = pageWidth * (72 / 96);
      const pageHeightPt = pageHeight * (72 / 96);
      const isCol = settings.currentLineDirection === "column";
      const cols = isCol ? (settings.currentLineCount || 1) : Math.ceil(Engine.currentPageSVGs.length / (settings.currentLineCount || 1));
      const rows = isCol ? Math.ceil(Engine.currentPageSVGs.length / (settings.currentLineCount || 1)) : (settings.currentLineCount || 1);
      const totalWPt = cols * pageWidthPt - (cols - 1) * (settings.currentHorizontalMargin || 0);
      const totalHPt = rows * pageHeightPt - (rows - 1) * (settings.currentVerticalMargin || 0);
      const patternWidthPx = totalWPt * (96 / 72);
      const patternHeightPx = totalHPt * (96 / 72);

      webglRenderer.render({
        workspaceWidth: preview.clientWidth || 1000,
        workspaceHeight: preview.clientHeight || 1000,
        patternWidth: patternWidthPx,
        patternHeight: patternHeightPx,
        matrix: [
          vs.zoomScale, 0, vs.panX,
          0, vs.zoomScale, vs.panY,
          0, 0, 1
        ],
        mirroredMatrix: null,
        clipLine: null,
        theme: "light",
        lineWeight: 1,
        visible: isStitchTab && !settings.isDraggingOverlap && webglRenderer.hasTexture(),
      });
    } else if (webglRenderer.isSupported()) {
      webglRenderer.render({
        workspaceWidth: preview.clientWidth || 1000,
        workspaceHeight: preview.clientHeight || 1000,
        patternWidth: 1,
        patternHeight: 1,
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        mirroredMatrix: null,
        clipLine: null,
        theme: "light",
        lineWeight: 1,
        visible: false,
      });
    }

    if (pageGridComponent.updateVirtualization?.()) {
      applyHighlightToSVGs();
    }
  };

  // Hover only toggles the highlight class on the elements that actually
  // changed. Restyling every element on every mouseover invalidates the whole
  // composited zoom layer, and WebKit then drops tiles (chunks of the pattern
  // vanish until a pan forces a full re-raster).
  let hoverKey: string | null = null;
  let hoveredEls: Element[] = [];
  const applyHoverHighlight = (mode: "path" | "style", id: string | null) => {
    const key = id ? `${mode}:${id}` : null;
    if (key === hoverKey && hoveredEls.every((el) => el.isConnected)) return;
    hoverKey = key;
    hoveredEls.forEach((el) => el.classList.remove("highlighted-line"));
    hoveredEls = [];
    if (!id) {
      if (pageGrid.querySelector(".hovered-image-rect")) applyHighlightToSVGs();
      return;
    }
    let selector: string;
    if (mode === "path") {
      const ids = vs.mergeConnectedPaths ? vs.connectedPathGroups.get(id) || [id] : [id];
      selector = ids.map((i) => `[data-element-id="${CSS.escape(i)}"]`).join(",");
    } else {
      const g = CSS.escape(id.replace("#", ""));
      selector = `[data-style-group-id="${g}"],[data-style-group-id="#${g}"]`;
    }
    const matches = Array.from(pageGrid.querySelectorAll(selector)).filter(
      (el) => !el.closest(".hit-targets-group")
    );
    if (matches.some((el) => el.tagName.toLowerCase() === "image")) {
      // Images use a separate highlight rect; let the full pass handle them.
      applyHighlightToSVGs();
      hoveredEls = matches;
      return;
    }
    matches.forEach((el) => el.classList.add("highlighted-line"));
    hoveredEls = matches;
  };

  const applyHighlightToSVGs = () => {
    const hasLayersForStyles = (Engine.cachedPrepData?.layers?.length || 0) > 0;
    const currentStepsForStyles = getWizardSteps(hasLayersForStyles);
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
    // The Styles and Paths selections are shared, so both show while either tab is open.
    const isSelectionStep = isStylesStep || isPathsStep;
    const bookmarkedGroupIds = isSelectionStep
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

    if (isSelectionStep) {
      if (!vs.selectedElementId && vs.selectedElementIds.size > 0) {
        vs.selectedElementId = Array.from(vs.selectedElementIds)[0];
      } else if (vs.selectedElementIds.size === 0) {
        vs.selectedElementId = null;
      }
    }
    if (isSelectionStep) {
      if (!vs.selectedStyleGroupId && bookmarkedGroupIds.size > 0) {
        vs.selectedStyleGroupId = Array.from(bookmarkedGroupIds)[0];
      } else if (bookmarkedGroupIds.size === 0) {
        vs.selectedStyleGroupId = null;
      }
    }

    const selectedElementGroup = new Set(
      isSelectionStep && vs.selectedElementId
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

        let isHovered = false;
        let isSelected = false;
        let isCurrentlySelected = false;

        if (isPathsStep) {
          isHovered = Boolean(elementId && hoveredElementGroup.has(elementId));
        } else {
          isHovered = Boolean(vs.highlightedStyleGroupId && elementStyleGroupId === vs.highlightedStyleGroupId);
        }
        const isPathSelected = Boolean(isSelectionStep && elementId && vs.selectedElementIds.has(elementId));
        const isStyleSelected = Boolean(elementStyleGroupId && bookmarkedGroupIds.has(elementStyleGroupId));
        isSelected = isPathSelected || isStyleSelected;
        isCurrentlySelected =
          Boolean(isSelectionStep && elementId && selectedElementGroup.has(elementId)) ||
          Boolean(isSelectionStep && vs.selectedStyleGroupId && elementStyleGroupId === vs.selectedStyleGroupId);
        el.classList.toggle("highlighted-line", isHovered);
        el.classList.toggle("bookmarked-line", isSelected);
        el.classList.toggle("currently-selected-line", isCurrentlySelected);

        if (el.tagName.toLowerCase() === "image") {
          const nextSibling = el.nextElementSibling;
          const isHighlightRect = nextSibling?.classList.contains("image-highlight-rect");
          const shouldHighlight = (isSelected || isCurrentlySelected || isHovered) && !isHidden;
          if (shouldHighlight) {
            let rect = isHighlightRect ? (nextSibling as SVGRectElement) : null;
            if (!rect) {
              rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
              rect.setAttribute("class", "image-highlight-rect");
              rect.setAttribute("pointer-events", "none");
              el.parentNode?.insertBefore(rect, el.nextSibling);
            }
            rect.setAttribute("x", el.getAttribute("x") || "0");
            rect.setAttribute("y", el.getAttribute("y") || "0");
            rect.setAttribute("width", el.getAttribute("width") || "0");
            rect.setAttribute("height", el.getAttribute("height") || "0");
            const transform = el.getAttribute("transform");
            if (transform) rect.setAttribute("transform", transform);
            else rect.removeAttribute("transform");
            rect.classList.toggle("bookmarked-image-rect", isSelected || isCurrentlySelected);
            rect.classList.toggle("hovered-image-rect", isHovered && !isSelected);
          } else if (isHighlightRect) {
            nextSibling?.remove();
          }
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
    preview.classList.toggle("is-dragging-overlap", Boolean(settings.isDraggingOverlap));
    Engine.updateRangeDimensions();
    const _hasLayers = (Engine.cachedPrepData?.layers?.length || 0) > 0;
    const _steps = getWizardSteps(_hasLayers);
    const currentStepName = _steps[stepIndex];
    vs.activeTab = currentStepName === "Layout" ? "stitch" : currentStepName === "Elements" ? (vs.elementsMode === "path" ? "paths" : "styles") : currentStepName === "Paths" ? "paths" : "styles";
    pageGridComponent.update({
      settings: Engine.settings as any,
      activePrepTab: vs.activeTab,
      svgs: Engine.currentPageSVGs
    }, refreshContent);
    // The stitched picture follows the layout, except while pages are being dragged (it's hidden then).
    if (vs.activeTab === "stitch" && (refreshContent || !settings.isDraggingOverlap)) {
      updateWebglStitchedSvg();
    }
  };

  const updateLayerList = layerListComponent.update;
  const updateLineStyleList = styleListComponent.update;

  const triggerRender = () => {
    vs.highlightedStyleGroupId = null;
    vs.highlightedElementId = null;
    applyHighlightToSVGs();

    Engine.updateRangeDimensions();
    updateGridLayout(false);

    const expectedPages = Engine.cachedPrepData?.pageCount
      ? getPageNumbers(settings.currentPageRange, Engine.cachedPrepData.pageCount, settings.currentLineCount).length
      : 0;
    const hasExistingContent = Engine.currentPageSVGs.length > 0 &&
      Engine.currentPageSVGs.length === expectedPages &&
      !Engine.currentPageSVGs.some(s => s.includes("Loading..."));

    if (!hasExistingContent) {
      status.style.display = "flex";
      loadingText.textContent = t("Common.loading");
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
    if (stepIndex >= 0 && currentSetStatus) currentSetStatus(t("Import.pagesLoaded").replace("{n}", String(data.pageCount)));
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.pageCount = data.pageCount;
      Engine.cachedPrepData.dimensions = data.dimensions;
      Engine.cachedPrepData.pageSizes = data.pageSizes;
    }
    Engine.updateRangeDimensions();
    let stepChanged = false;
    const currentSteps = getWizardSteps((Engine.cachedPrepData?.layers?.length || 0) > 0);
    if (currentSteps[stepIndex] === "Layout" && data.pageCount === 1) {
      const layersIdx = currentSteps.indexOf("Layers");
      const nextStep = layersIdx !== -1 ? layersIdx : (currentSteps.indexOf("Styles") !== -1 ? currentSteps.indexOf("Styles") : 0);
      if (nextStep !== stepIndex) {
        stepIndex = nextStep;
        stepChanged = true;
      }
    }
    if (stepChanged) refreshView();
    triggerRender();
  };

  const handleLayers = (data: any) => {
    if (stepIndex >= 0 && currentSetStatus) currentSetStatus(t("Import.layersLoaded").replace("{n}", String(data.layers.length)));
    if (currentUpdateLayerList) currentUpdateLayerList();
    let stepChanged = false;
    const currentSteps = getWizardSteps(data.layers.length > 0);
    if (currentSteps[stepIndex] === "Layout" && Engine.cachedPrepData?.pageCount === 1) {
      const layersIdx = currentSteps.indexOf("Layers");
      const nextStep = layersIdx !== -1 ? layersIdx : (currentSteps.indexOf("Styles") !== -1 ? currentSteps.indexOf("Styles") : 0);
      if (nextStep !== stepIndex) {
        stepIndex = nextStep;
        stepChanged = true;
      }
    }
    if (stepChanged || (data.layers?.length || 0) > 0) {
      refreshView();
    }
    triggerRender();
  };

  const handleStyles = (data: any) => {
    if (currentUpdateLineStyleList) currentUpdateLineStyleList();
    elementsHistory.reset(getSnapshot());
    triggerRender();
    Engine.debouncedPersist();
  };

  const handleResult = (data: any) => {
    if (data.dimensions) {
      if (Engine.cachedPrepData) Engine.cachedPrepData.dimensions = data.dimensions;
      settings.pageWidth = data.dimensions.width;
      settings.pageHeight = data.dimensions.height;
    }
    const isFirst = !Engine.cachedPrepData?.viewTransform || (vs.panX === 0 && vs.panY === 0 && vs.zoomScale === 1);
    Engine.updateCurrentSVGs(data.svgs || [data.svg]);
    if (Engine.cachedPrepData) Engine.cachedPrepData.svgs = [...Engine.currentPageSVGs];
    
    if (currentUpdateGridLayout) {
      currentUpdateGridLayout(true);
    } else {
      updateGridLayout(true);
    }
    if (currentApplyHighlight) currentApplyHighlight();

    if (isFirst || (vs.panX === 0 && vs.panY === 0)) {
      if (currentFitToScreen) currentFitToScreen();
    } else {
      if (currentUpdateTransform) currentUpdateTransform();
    }
    
    const steps = getWizardSteps((Engine.cachedPrepData?.layers?.length || 0) > 0);
    const isStitchStep = steps[stepIndex] === "Layout";
    const isElementsOrStyles = steps[stepIndex] === "Styles" || steps[stepIndex] === "Paths";
    if (Engine.cachedPrepData && (!Engine.cachedPrepData.lineStyles || Engine.cachedPrepData.lineStyles.length === 0)) {
      Engine.populateStylesFromCurrentSVGs();
    }
    const editBtn = state.headerToolbar?.querySelector<HTMLButtonElement>(".import-rail-edit");
    if (editBtn) {
      const editLabel = Engine.isImagePdf() ? t("Import.tracePieces") : t("Import.editPieces");
      editBtn.title = editLabel;
      editBtn.setAttribute("aria-label", editLabel);
      const span = editBtn.querySelector("span:not(.import-rail-icon)");
      if (span) span.textContent = editLabel;
    }
    if ((isStitchStep || isElementsOrStyles) && Engine.cachedPrepData && (!Engine.cachedPrepData.lineStyles || Engine.cachedPrepData.lineStyles.length === 0)) {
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

    if (data.format === "svg" && exportData) {
      decodedSvgString = new TextDecoder().decode(exportData);
      if (hasStyleOverride || hasElementOverride) {
        decodedSvgString = adjustSvgTextSpacingOnMainThread(decodedSvgString, lineStyles, "svg", elementOverrides);
      }
      const hiddenLayerNames = (Engine.cachedPrepData?.layers || [])
        .filter((l: any) => l.visible === false)
        .map((l: any) => String(l.name || ""));
      decodedSvgString = tagLayersInSvg(decodedSvgString, hiddenLayerNames);
      // Styles and paths hidden here stay in the file, hidden, so the project view can show them.
      decodedSvgString = embedImportEdits(
        decodedSvgString,
        lineStyles.filter((s: any) => s.type !== "image"),
        settings.deletedElementIds || []
      );
      exportData = new TextEncoder().encode(decodedSvgString ?? "");
    } else if (data.isSvgIntermediate) {
      status.style.display = "flex";
      loadingText.textContent = t("Import.finalizing");
      let svgInput = data.svgs || data.svg;
      // Take hidden styles and paths out for real: svg2pdf.js ignores the CSS that hides them.
      const hiddenStyleIds = lineStyles.filter((s: any) => s.visible === false).map((s: any) => String(s.id));
      const hiddenPathIds = settings.deletedElementIds || [];
      const stripHidden = (svg: string) => removeHiddenSvgElements(svg, hiddenStyleIds, hiddenPathIds);
      svgInput = Array.isArray(svgInput) ? svgInput.map(stripHidden) : stripHidden(svgInput);
      if (Array.isArray(svgInput)) {
        svgInput = svgInput.map((s: string) => adjustSvgTextSpacingOnMainThread(s, lineStyles, "pdf", elementOverrides));
      } else if (typeof svgInput === "string") {
        svgInput = adjustSvgTextSpacingOnMainThread(svgInput, lineStyles, "pdf", elementOverrides);
      }
      exportData = await convertSvgsToPdf(svgInput, data.dimensions.width, data.dimensions.height, data.fileName);
    }
    const fileName = `${data.fileName || "pattern"}.${data.format}`;

    if (data.format === "pdf") {
      const blob = new Blob([exportData], { type: "application/pdf" });
      const { downloadBlob } = await import("@/lib/pdf-export");
      await downloadBlob(blob, fileName);
      vs.afterSaveTarget = null;
      status.style.display = "none";
      showToast(t("Files.downloaded").replace("{name}", fileName));
      return;
    }

    const svgText = decodedSvgString ?? new TextDecoder().decode(exportData);
    // Save writes the pattern's file: it asks where the first time, then saves there. Without a
    // file picker (Safari, Firefox) it downloads a copy.
    const res = await savePattern({
      projectId: savedProjectId,
      svg: svgText,
      name: fileName,
      silent: false,
    });
    if (!res.workingCopySaved || !res.fileSaved) {
      if (res.workingCopySaved && !savedProjectId) {
        await deleteProject(res.projectId);
        invalidateLoadViewCache();
      }
      vs.afterSaveTarget = null;
      status.style.display = "none";
      return;
    }

    const savedName = res.record?.name || fileName;
    savedProjectId = res.projectId;
    savedProjectSource = savedName;
    state.currentProjectId = res.projectId;
    state.currentSvg = svgText;
    state.fileData = new File([exportData], savedName, { type: "image/svg+xml" });
    state.currentFileName = savedName;
    state.thumbnail = res.record?.thumbnail || "";
    invalidateLoadViewCache();

    const target = vs.afterSaveTarget ?? "load";
    vs.afterSaveTarget = null;
    const imagePdf = Engine.isImagePdf();
    state.onNavigateRequest = null;
    Engine.setPdfBuffer(undefined as any);
    Engine.updateCurrentSVGs([]);
    status.style.display = "none";

    if (target === "project") {
      await openPatternMode("project", { replace: true });
    } else if (target === "edit") {
      await openPatternMode("edit", { replace: true, tool: imagePdf ? "trace" : "split" });
    } else {
      state.view = "load";
      state.triggerNotify();
    }
  };

  const handleError = (data: any) => {
    const msg = data.message || data.error || t("Import.unknownError");
    console.error("[ImportView] Worker reported error:", msg);
    status.style.display = "none";
    if (vs.loadPendingExport || data.requestType === "EXPORT") {
      vs.loadPendingExport = false;
      alert(t("Import.exportFailed").replace("{error}", msg));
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

  let autoStitching = false;
  const actions: ToolbarActions = {
    triggerRender: () => { triggerRender(); Engine.debouncedPersist(); }, 
    updateGridLayout: (refresh) => { updateGridLayout(refresh); Engine.debouncedPersist(); },
    fitToScreen: () => Interaction.fitToScreen(deps), 
    refreshView: () => {
      refreshView();
      Engine.debouncedPersist();
    },
    resetStitch: () => {
      Engine.resetStitch();
      refreshView();
      triggerRender();
      Engine.debouncedPersist();
      Interaction.fitToScreen(deps);
    },
    autoStitch: async () => {
      if (autoStitching || !Engine.currentPdfBuffer) return;
      autoStitching = true;
      const fileName = Engine.cachedPrepData?.fileName;
      status.style.display = "flex";
      loadingText.textContent = t("StitchMenu.autoWorking");
      const guess = await Engine.detectStitch(sniffMimeType(Engine.currentPdfBuffer) || vs.mime);
      autoStitching = false;
      // Another file was opened meanwhile.
      if (Engine.cachedPrepData?.fileName !== fileName) return;
      status.style.display = "none";
      if (!guess) {
        showToast(t("StitchMenu.autoFailed"));
        return;
      }
      Engine.applyStitchGuess(guess);
      refreshView();
      triggerRender();
      Engine.debouncedPersist();
      Interaction.fitToScreen(deps);
    },
  };

  deps = {
    vs, preview, pageGrid, lineStyleList: styleListComponent.list, 
    actions: actions, updateTransform, updateLineStyleList: styleListComponent.update,
    updatePathList: pathListComponent.update,
    applyHighlight: applyHighlightToSVGs,
    onStyleChange: handleStyleChange,
  };
  const cleanupGestures = Interaction.setupPrepInteractions(deps);

  // Keys: which key does what lives in @/lib/shortcuts, shared with the project view.
  const handleKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
    if (document.querySelector(".modal-overlay, .sidebar-overlay")) return;

    const id = findShortcut(e, "import");
    if (!id) return;

    const hasLayersSteps = (Engine.cachedPrepData?.layers?.length || 0) > 0;
    const currentSteps = getWizardSteps(hasLayersSteps);
    const currentStepName = currentSteps[stepIndex];
    const isElementsOrPaths =
      currentStepName === "Elements" ||
      currentStepName === "Styles" ||
      currentStepName === "Paths" ||
      vs.activeTab === "styles" ||
      vs.activeTab === "paths";
    const zoomAtCenter = (factor: number) => {
      const rect = preview.getBoundingClientRect();
      applyWorkspaceZoom({ workspace: preview, getState: () => vs, updateTransform }, factor, rect.width / 2, rect.height / 2);
    };

    let handled = true;
    switch (id) {
      case "delete":
        if (isElementsOrPaths && vs.selectedElementIds.size > 0 && (vs.elementsMode === "path" || currentStepName === "Paths")) deleteSelectedPaths();
        else handled = false;
        break;
      case "cancel":
        if (isElementsOrPaths && vs.selectedElementIds.size > 0) clearSelectedPaths();
        else handled = false;
        break;
      case "undo":
        if (isElementsOrPaths) onUndo();
        else handled = false;
        break;
      case "redo":
        if (isElementsOrPaths) onRedo();
        else handled = false;
        break;
      case "zoomIn":
        zoomAtCenter(1.25);
        break;
      case "zoomOut":
        zoomAtCenter(0.8);
        break;
      case "fit":
        Interaction.fitToScreen(deps);
        break;
      case "actualSize":
        zoomAtCenter(1 / vs.zoomScale);
        break;
      case "show": {
        // Opens show/hide at the last tab used. It can't be closed here, so when it's open
        // there's nothing to do.
        if (isElementsOrPaths || currentStepName === "Layers") break;
        const target = stepIndexForTab(currentSteps, resolveAppearanceTab(hasLayersSteps));
        if (target !== -1) navigateTo(target);
        else handled = false;
        break;
      }
      case "layers":
      case "styles":
      case "paths": {
        const target = stepIndexForTab(currentSteps, id);
        if (target !== -1 && target !== stepIndex) navigateTo(target);
        else handled = target !== -1;
        break;
      }
      default:
        handled = false;
    }
    if (handled) e.preventDefault();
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
       loadingText.textContent = t("Common.loading");
    } else {
      isReadingFile = true;
      if (state.fileData) {
        const fileToProcess = state.fileData instanceof File ? state.fileData : new File([state.fileData], state.currentFileName, { type: state.fileData.type });
        Engine.resetSession(state.currentFileName);
        Engine.setCachedPrepData({
          fileName: state.currentFileName,
          pdfBuffer: null,
          layers: null,
          pageCount: 0,
          lineStyles: null,
          dimensions: null,
          svgs: null,
          viewTransform: null,
        });
        
        const reader = new FileReader();
        reader.onerror = () => { isReadingFile = false; };
        reader.onload = () => { 
          isReadingFile = false;
          const buf = reader.result as ArrayBuffer;
          let actualMime = sniffMimeType(buf) || "application/pdf";
          vs.mime = actualMime;

          if (actualMime === "image/svg+xml") {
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
            Interaction.fitToScreen(deps);
            Engine.setPdfBuffer(buf);
            startWorkerTasks(buf);
          } else {
            Engine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: buf, layers: null, pageCount: 0, lineStyles: null, dimensions: null, svgs: null, viewTransform: null });
            Engine.setPdfBuffer(buf); 
            startWorkerTasks(buf);
          }
          // The settings this file had last time it was imported.
          void Engine.restoreImportSettings(state.currentFileName);
        };
        reader.readAsArrayBuffer(fileToProcess);
        status.style.display = "flex";
        loadingText.textContent = t("Common.loading");
      } else {
        isReadingFile = false;
      }
    }
  } else if (Engine.currentPdfBuffer) {
    updateLayerList(); 
    updateLineStyleList();
    pathListComponent.update();
    if (!Engine.cachedPrepData?.pageCount || !Engine.cachedPrepData?.layers) {
      startWorkerTasks(Engine.currentPdfBuffer);
    }
    const expectedPages = getPageNumbers(settings.currentPageRange, Engine.cachedPrepData?.pageCount || 1, settings.currentLineCount).length;
    if (Engine.currentPageSVGs.length !== expectedPages && Engine.cachedPrepData?.pageCount) {
      triggerRender();
    }
  }


  const hasLayers = (Engine.cachedPrepData?.layers?.length || 0) > 0;
  const navigateTo = (index: number) => {
      const steps = getWizardSteps(hasLayers);
      if (index >= steps.length) return;
      stepIndex = index;
      const currentStepName = steps[stepIndex];
      if (currentStepName === "Layers") setLastAppearanceTab("layers");
      if (currentStepName === "Styles" || currentStepName === "Paths") {
        setLastAppearanceTab(currentStepName === "Paths" ? "paths" : "styles");
        vs.elementsMode = currentStepName === "Paths" ? "path" : "style";
        if (!Engine.cachedPrepData?.lineStyles || Engine.cachedPrepData.lineStyles.length === 0) {
          Engine.populateStylesFromCurrentSVGs();
          Engine.fetchStyles(refreshView);
        }
      }
      refreshView();
  };
  // Print: download a PDF of the original pages, leaving out the layers, styles and paths hidden
  // here. It's a one-off download: the import isn't changed and nothing is added to the library.
  const printPdf = () => {
      const layers = Engine.cachedPrepData?.layers || [];
      const enabledLayers = layers.length > 0 ? layers.filter((l: any) => l.visible !== false).flatMap((l: any) => Array.isArray(l.indices) ? l.indices : [l.id]) : null;
      const disabledStyleIds = (Engine.cachedPrepData?.lineStyles || []).filter((s: any) => s.visible === false).map((s: any) => s.id);
      vs.afterSaveTarget = null;
      status.style.display = "flex";
      loadingText.textContent = t("Import.preparing");
      const baseName = state.currentFileName.replace(/\.[^/.]+$/, "") || "pattern";
      Engine.triggerExport(enabledLayers, disabledStyleIds, "pdf", false, `${baseName}-print`);
  };
  const doImport = async (target: "project" | "edit" | "load") => {
      vs.afterSaveTarget = target;

      // Render every layer and style into the project SVG. Ones hidden here are marked
      // hidden in the file (see handleExportResult) so they can be toggled when projecting.
      const layers = Engine.cachedPrepData?.layers || [];
      const enabledLayers = layers.length > 0 ? layers.flatMap((l: any) => Array.isArray(l.indices) ? l.indices : [l.id]) : null;
      // Hidden embedded images are still dropped: they can be very large.
      const disabledStyleIds = (Engine.cachedPrepData?.lineStyles || []).filter((s: any) => s.visible === false && s.type === "image").map((s: any) => s.id);
      vs.loadPendingExport = true;
      status.style.display = "flex";
      loadingText.textContent = t("Common.saving");
      // Hidden paths are kept in the file too (marked hidden by handleExportResult).
      Engine.triggerExport(enabledLayers, disabledStyleIds, "svg", true, undefined, []);
  };
  // Leaving with a pattern that isn't in a file yet: offer to save it first.
  const askBeforeLeaving = (_newView: unknown, proceed: () => void) => {
    void (async () => {
      const hasPattern = Engine.currentPageSVGs.length > 0 && !isReadingFile;
      const record = savedProjectId ? await getProject(savedProjectId) : undefined;
      if (!hasPattern || isProjectInFile(record)) {
        proceed();
        return;
      }
      const choice = await askSaveBeforeExit();
      if (choice === "discard") proceed();
      else if (choice === "save") void doImport("load");
    })();
  };
  state.onNavigateRequest = askBeforeLeaving;

  const toolbar = renderImportToolbar(
    settings as any,
    actions,
    stepIndex,
    Engine.isImagePdf(),
    layerList,
    elementsComponent.container,
    hasLayers,
    navigateTo,
    // Project (main button): saves the pattern to the library and opens Project.
    () => doImport("project"),
    // Edit pieces / Trace pieces: saves the pattern to the library and opens Edit.
    () => doImport("edit"),
    printPdf,
  );

  const body = el("div", { class: "import-wizard-body" }, []);
  const hasLayersBody = (Engine.cachedPrepData?.layers?.length || 0) > 0;
  const bodySteps = getWizardSteps(hasLayersBody);
  const stepName = bodySteps[stepIndex];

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

  const viewChildren: HTMLElement[] = [body, status];
  const importStrip = el("div", { class: "import-panel-strip" }, [toolbar]);
  makeFloatingDraggable(importStrip, { id: "import-toolbar", orientation: "horizontal" });
  viewChildren.unshift(importStrip);

  const viewContainer = el("div", { 
    class: `view-import view-prep ${
      stepName === "Layout" ? "active-tab-stitch" : 
      stepName === "Elements" ? `active-tab-elements ${vs.elementsMode === "path" ? "active-tab-paths" : "active-tab-styles"}` :
      stepName === "Styles" ? "active-tab-styles" : 
      stepName === "Paths" ? "active-tab-paths" :
      stepName === "Layers" ? "active-tab-layers" : ""
    }` 
  }, viewChildren.filter(Boolean) as HTMLElement[]) as HTMLElement;

  return {
    element: viewContainer,
    destroy: () => {
      if (state.onNavigateRequest === askBeforeLeaving) state.onNavigateRequest = null;
      cleanupGestures();
      webglRenderer.destroy();
      webglPatternLayer.remove();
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
      document.querySelector(".app-rail")?.classList.remove("is-calibrating");
      // Do not reset stepIndex here so that reloading the same file resumes where the user left off.
    }
  };
}

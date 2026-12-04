/**
 * The import view: puts the preview, the toolbar and what they do together, and shows what the
 * worker sends back.
 */
import { getPageNumbers } from "@/lib/pagination";
import { afterPaint, openingText } from "@/lib/opening";
import { state, type ViewResult } from "@/state";
import { t, tCount } from "@/lib/i18n";
import { el, showToast } from "@/lib/dom";
import * as Engine from "@/views/import/engine";
import "@/views/import/style.css";
import { renderImportToolbar, getImportTabs, type ImportTab, type ToolbarActions } from "@/views/import/toolbar";
import { createUnusedPages } from "./hidden-pages";
import { setLastAppearanceTab } from "@/components/appearance-tabs";
import { createShowHideBar } from "@/components/show-hide-bar";
import { sniffMimeType } from "@/lib/file-utils";
import { consumePendingImportTarget, defaultOpenMode } from "@/lib/navigation";
import { createLayerList } from "@/components/layer-list";
import { createPageGrid } from "@/components/page-grid";
import * as Interaction from "@/views/import/interaction";
import { computeConnectedPathGroups } from "./path-connectivity";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { renderToolbarStrip } from "@/components/toolbar";
import { spinner } from "@/lib/icons";
import { createViewState } from "./view-state";
import { createSelectionActions } from "./selection";
import { createHighlighter } from "./highlight";
import { createStitchPreview, layoutPageSizePt } from "./stitch-preview";
import { createSaveActions, trackSavedProject } from "./save";
import { isFileBeingRead, openImportFile } from "./open-file";
import { createKeyHandler } from "./keyboard";

/** Which of the import tabs is open. Kept so that showing the same file again carries on there. */
let tabIndex = 0;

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
    tabIndex = 0;
  }
});

/** The view now on screen. The worker and the file reader can answer after it's been drawn again. */
let current: {
  updateGridLayout: (refresh?: boolean) => void;
  applyHighlight: () => void;
  updateTransform: () => void;
  fitToScreen: () => void;
  setStatus: (text: string) => void;
  updateLayerList: () => void;
} | null = null;

const currentTab = (): ImportTab | undefined => getImportTabs(Engine.hasLayers())[tabIndex];

/** A single page has nothing to stitch: Stitch gives way to the next tab. Returns whether it did. */
function skipStitchForOnePage(): boolean {
  const tabs = getImportTabs(Engine.hasLayers());
  if (Engine.cachedPrepData?.pageCount !== 1 || tabs[tabIndex] !== "Layout") return false;
  tabIndex = tabs.indexOf(Engine.hasLayers() ? "Layers" : "Styles");
  return true;
}

/** The file already taken straight to its pattern, so it isn't done twice as the view redraws. */
let skippedImportFor = "";

export function renderImportView(): ViewResult {
  trackSavedProject();
  const vs = createViewState();

  skipStitchForOnePage();
  vs.elementsMode = currentTab() === "Paths" ? "path" : "style";
  if (currentTab() === "Styles" || currentTab() === "Paths") {
    if (Engine.cachedPrepData && (!Engine.cachedPrepData.lineStyles || Engine.cachedPrepData.lineStyles.length === 0)) {
      Engine.populateStylesFromCurrentSVGs();
    }
  }

  const { settings } = Engine;

  const refreshView = () => state.triggerNotify();
  const loader = spinner({ class: "spinner" });
  // Until there's something to show, it says what the library said, so the hand-over doesn't show.
  const loadingText = el("div", { class: "loading-text" }, [openingText(state.currentFileName)]);
  const status = el("div", { class: "full-page-loader", role: "status", "aria-live": "polite" }, [loader, loadingText]);
  const showStatus = (text: string) => {
    status.style.display = "flex";
    loadingText.textContent = text;
  };
  const hideStatus = () => { status.style.display = "none"; };

  const layerListComponent = createLayerList(
    Engine.listedLayers,
    () => { actions.triggerRender(); }
  );

  let deps: Interaction.PrepInteractionDeps;
  const pageGridComponent = createPageGrid({
    onShowPageMenu: (pageIdx, e) => Interaction.showPageMenu(deps, pageIdx, e),
    onHighlightStyle: (styleGroupId) => {
      if (vs.activeTab !== "styles") return;
      vs.highlightedStyleGroupId = styleGroupId;
      highlighter.applyHoverHighlight("style", styleGroupId);
    },
    onHighlightElement: (elementId) => {
      if (vs.activeTab !== "paths") return;
      vs.highlightedElementId = elementId;
      highlighter.applyHoverHighlight("path", elementId);
    },
    onReapplyHighlight: () => {
      if (
        (vs.activeTab === "paths" || vs.elementsMode === "path") &&
        vs.connectedPathGroups.size === 0
      ) {
        vs.connectedPathGroups = computeConnectedPathGroups(pageGrid, Engine.settings as any);
      }
      highlighter.applyHighlight();
    },
    onUpdateTransform: () => preview.updateTransform()
  });
  const pageGrid = pageGridComponent.element;
  const highlighter = createHighlighter(vs, pageGrid, currentTab);
  const { applyHighlight } = highlighter;
  const unusedPages = createUnusedPages(() => {
    triggerRender();
    refreshView();
  });
  const zoomWrapper = el("div", { class: "zoom-wrapper" }, [pageGrid, unusedPages.element]);
  const preview = createStitchPreview({ vs, pageGridComponent, zoomWrapper, onPagesDrawn: applyHighlight });
  const { updateTransform } = preview;
  const fitToScreen = (isFullyLoaded?: boolean) => Interaction.fitToScreen(deps, isFullyLoaded);

  const selection = createSelectionActions({
    vs, pageGrid, applyHighlight,
    updateBar: () => showHideBar.update(),
  });
  // What the Styles and Paths tabs do with the selection.
  const showHideBar = createShowHideBar({
    getSelectedCount: selection.getSelectedCount,
    getHiddenCount: selection.getHiddenCount,
    onHide: selection.hideSelection,
    onShowOnly: selection.keepSelection,
    onClear: selection.clearSelection,
    onShowAll: selection.showAllHidden,
    canUndo: selection.canUndo,
    onUndo: selection.onUndo,
    canRedo: selection.canRedo,
    onRedo: selection.onRedo,
  });

  const updateGridLayout = (refreshContent = true) => {
    preview.element.classList.toggle("is-dragging-overlap", Boolean(settings.isDraggingOverlap));
    Engine.updateRangeDimensions();
    const tab = currentTab();
    vs.activeTab = tab === "Layout" ? "stitch" : tab === "Paths" ? "paths" : "styles";
    pageGridComponent.update({
      settings: Engine.settings as any,
      activePrepTab: vs.activeTab,
      svgs: Engine.currentPageSVGs
    }, refreshContent);
    const { pageWidthPt, pageHeightPt } = layoutPageSizePt();
    unusedPages.update(vs.activeTab === "stitch", pageWidthPt, pageHeightPt);
    // The stitched picture follows the layout, except while pages are being dragged (it's hidden then).
    if (vs.activeTab === "stitch" && (refreshContent || !settings.isDraggingOverlap)) {
      preview.updateStitchedPicture();
    }
  };

  const triggerRender = () => {
    vs.highlightedStyleGroupId = null;
    vs.highlightedElementId = null;
    applyHighlight();

    Engine.updateRangeDimensions();
    updateGridLayout(false);

    const expectedPages = Engine.cachedPrepData?.pageCount
      ? getPageNumbers(settings.currentPageRange, Engine.cachedPrepData.pageCount, settings.currentLineCount).length
      : 0;
    const hasExistingContent = Engine.currentPageSVGs.length > 0 &&
      Engine.currentPageSVGs.length === expectedPages &&
      !Engine.currentPageSVGs.some(s => s.includes("Loading..."));

    if (!hasExistingContent) showStatus(openingText(state.currentFileName));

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

  const saving = createSaveActions({ vs, showStatus, hideStatus, isReadingFile: isFileBeingRead });

  // A PDF of one page has nothing to stitch or tidy: once its pages and layers are known, it's
  // turned into the pattern and opened, as Done would.
  const skipImportForOnePage = () => {
    const prep = Engine.cachedPrepData;
    if (!prep || prep.pageCount !== 1 || !prep.layers || vs.mime !== "application/pdf") return;
    if (skippedImportFor === prep.fileName) return;
    skippedImportFor = prep.fileName;
    void saving.doImport(consumePendingImportTarget() ?? defaultOpenMode(state.currentFileName));
  };

  const handleMetadata = (data: any) => {
    current?.setStatus(tCount("Import.pagesLoaded", data.pageCount));
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.pageCount = data.pageCount;
      Engine.cachedPrepData.dimensions = data.dimensions;
      Engine.cachedPrepData.pageSizes = data.pageSizes;
    }
    Engine.updateRangeDimensions();
    const tabChanged = skipStitchForOnePage();
    // The toolbar shows the page range and the Auto stitch button, which need the page count. The
    // rail also drops the Stitch button for a single page.
    if (tabChanged || data.pageCount >= 1) refreshView();
    triggerRender();
    skipImportForOnePage();
  };

  const handleLayers = (data: any) => {
    current?.setStatus(tCount("Import.layersLoaded", data.layers.length));
    current?.updateLayerList();
    const tabChanged = skipStitchForOnePage();
    if (tabChanged || (data.layers?.length || 0) > 0) {
      refreshView();
    }
    triggerRender();
    skipImportForOnePage();
  };

  const handleStyles = () => {
    selection.resetHistory();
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

    (current?.updateGridLayout ?? updateGridLayout)(true);
    current?.applyHighlight();
    // Page matter is listed with the layers, so the Layers tab appears once it's found.
    if (Engine.detectPageMatter()) refreshView();

    if (isFirst || (vs.panX === 0 && vs.panY === 0)) {
      current?.fitToScreen();
    } else {
      current?.updateTransform();
    }

    const tab = currentTab();
    const needsStyles = tab === "Layout" || tab === "Styles" || tab === "Paths";
    if (Engine.cachedPrepData && (!Engine.cachedPrepData.lineStyles || Engine.cachedPrepData.lineStyles.length === 0)) {
      Engine.populateStylesFromCurrentSVGs();
    }
    if (needsStyles && Engine.cachedPrepData && (!Engine.cachedPrepData.lineStyles || Engine.cachedPrepData.lineStyles.length === 0)) {
      setTimeout(() => {
        Engine.fetchStyles(refreshView);
      }, 500);
    } else {
      hideStatus();
    }
  };

  const handleError = (data: any) => {
    const msg = data.message || data.error || t("Import.unknownError");
    console.error("[ImportView] Worker reported error:", msg);
    hideStatus();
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
      case "STYLES": handleStyles(); break;
      case "RESULT": handleResult(data); break;
      case "EXPORT_RESULT": await saving.handleExportResult(data); break;
      case "ERROR": handleError(data); break;
    }
  }

  let autoStitching = false;
  const actions: ToolbarActions = {
    triggerRender: () => { triggerRender(); Engine.debouncedPersist(); },
    updateGridLayout: (refresh) => { updateGridLayout(refresh); Engine.debouncedPersist(); },
    fitToScreen: () => fitToScreen(),
    refreshView: () => {
      refreshView();
      Engine.debouncedPersist();
    },
    resetStitch: () => {
      Engine.resetStitch();
      refreshView();
      triggerRender();
      Engine.debouncedPersist();
      fitToScreen();
    },
    autoStitch: async () => {
      if (autoStitching || !Engine.currentPdfBuffer) return;
      autoStitching = true;
      const fileName = Engine.cachedPrepData?.fileName;
      showStatus(t("StitchMenu.autoWorking"));
      await afterPaint();
      const guess = await Engine.detectStitch(sniffMimeType(Engine.currentPdfBuffer) || vs.mime);
      autoStitching = false;
      // Another file was opened meanwhile.
      if (Engine.cachedPrepData?.fileName !== fileName) return;
      hideStatus();
      if (!guess) {
        showToast(t("StitchMenu.autoFailed"));
        return;
      }
      Engine.applyStitchGuess(guess);
      refreshView();
      triggerRender();
      Engine.debouncedPersist();
      fitToScreen();
    },
  };

  deps = {
    vs, preview: preview.element, pageGrid,
    actions, updateTransform,
    updatePathList: showHideBar.update,
    applyHighlight,
    onStyleChange: selection.onStyleChange,
  };
  const cleanupGestures = Interaction.setupPrepInteractions(deps);

  const hasLayers = Engine.hasLayers();
  const navigateTo = (index: number) => {
    const tabs = getImportTabs(hasLayers);
    if (index >= tabs.length) return;
    tabIndex = index;
    const tab = tabs[index];
    if (tab === "Layers") setLastAppearanceTab("layers");
    if (tab === "Styles" || tab === "Paths") {
      setLastAppearanceTab(tab === "Paths" ? "paths" : "styles");
      vs.elementsMode = tab === "Paths" ? "path" : "style";
      if (!Engine.cachedPrepData?.lineStyles || Engine.cachedPrepData.lineStyles.length === 0) {
        Engine.populateStylesFromCurrentSVGs();
        Engine.fetchStyles(refreshView);
      }
    }
    refreshView();
  };

  const handleKeyDown = createKeyHandler({
    vs, preview: preview.element, updateTransform, fitToScreen, selection, currentTab, navigateTo,
  });
  window.addEventListener("keydown", handleKeyDown);

  Engine.initEngine(handleWorkerData);

  current = {
    updateGridLayout,
    applyHighlight,
    updateTransform,
    fitToScreen,
    setStatus: showStatus,
    updateLayerList: layerListComponent.update,
  };

  openImportFile({
    vs,
    showStatus,
    triggerRender,
    showSvg: () => {
      updateGridLayout(true);
      fitToScreen();
    },
    onReopen: () => {
      layerListComponent.update();
      showHideBar.update();
    },
    onNewFile: () => { tabIndex = 0; },
  });

  state.onNavigateRequest = saving.askBeforeLeaving;

  const toolbar = renderImportToolbar(
    settings as any,
    actions,
    tabIndex,
    layerListComponent.container,
    showHideBar.container,
    hasLayers,
    navigateTo,
    // Done: opens in the mode chosen when the file was opened (Edit or Project); photos default to
    // Edit and everything else to Project. It never drops back to the library.
    () => saving.doImport(consumePendingImportTarget() ?? defaultOpenMode(state.currentFileName)),
    saving.printPdf,
    Engine.cachedPrepData?.pageCount === 1,
  );

  const body = el("div", { class: "import-body" }, []);
  const tab = currentTab();

  if (Engine.currentPageSVGs.length > 0) {
    updateGridLayout();
    const isFullyLoaded = !Engine.currentPageSVGs.some(svg => svg.includes("Loading..."));
    if (!Engine.cachedPrepData?.viewTransform) {
      fitToScreen(isFullyLoaded);
    } else {
      updateTransform();
    }
    if (isFullyLoaded && !vs.loadPendingExport && !isFileBeingRead()) {
      hideStatus();
    }
  }
  body.appendChild(preview.element);

  const viewChildren: HTMLElement[] = [body, status];
  const importStrip = renderToolbarStrip([toolbar], { className: "import-panel-strip" });
  makeFloatingDraggable(importStrip, { id: "import-toolbar", orientation: "horizontal" });
  viewChildren.unshift(importStrip);

  const tabClass = tab === "Layout" ? "active-tab-stitch" : tab ? `active-tab-${tab.toLowerCase()}` : "";
  const viewContainer = el("div", { class: `view-import view-prep ${tabClass}` }, viewChildren) as HTMLElement;

  return {
    element: viewContainer,
    destroy: () => {
      if (state.onNavigateRequest === saving.askBeforeLeaving) state.onNavigateRequest = null;
      cleanupGestures();
      preview.destroy();
      window.removeEventListener("keydown", handleKeyDown);
      current = null;
      state.headerActions = null;
      state.headerToolbar = null;
      document.querySelector(".app-rail")?.classList.remove("is-calibrating");
      // The open tab isn't reset here, so that reloading the same file resumes where the user left off.
    }
  };
}

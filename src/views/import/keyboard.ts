/** The import view's keys. Which key does what lives in @/lib/shortcuts, shared with the project view. */
import * as Engine from "@/views/import/engine";
import { findShortcut } from "@/lib/shortcuts";
import { applyWorkspaceZoom } from "@/lib/workspace";
import { resolveAppearanceTab } from "@/components/appearance-tabs";
import { getImportTabs, tabIndexFor, type ImportTab } from "./toolbar";
import type { createSelectionActions } from "./selection";
import type { ImportViewState } from "./view-state";

interface KeyContext {
  vs: ImportViewState;
  preview: HTMLElement;
  updateTransform: (saveToCache?: boolean) => void;
  fitToScreen: () => void;
  selection: ReturnType<typeof createSelectionActions>;
  currentTab: () => ImportTab | undefined;
  navigateTo: (index: number) => void;
}

export function createKeyHandler({ vs, preview, updateTransform, fitToScreen, selection, currentTab, navigateTo }: KeyContext) {
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
    if (document.querySelector(".modal-overlay, .sidebar-overlay")) return;

    const id = findShortcut(e, "import");
    if (!id) return;

    const hasLayers = Engine.hasLayers();
    const tabs = getImportTabs(hasLayers);
    const tab = currentTab();
    const isElementsOrPaths = tab === "Styles" || tab === "Paths" || vs.activeTab === "styles" || vs.activeTab === "paths";
    const zoomAtCenter = (factor: number) => {
      const rect = preview.getBoundingClientRect();
      applyWorkspaceZoom({ workspace: preview, getState: () => vs, updateTransform }, factor, rect.width / 2, rect.height / 2);
    };

    let handled = true;
    switch (id) {
      case "delete":
        if (isElementsOrPaths && vs.selectedElementIds.size > 0 && (vs.elementsMode === "path" || tab === "Paths")) selection.deleteSelectedPaths();
        else handled = false;
        break;
      case "cancel":
        if (isElementsOrPaths && vs.selectedElementIds.size > 0) selection.clearSelectedPaths();
        else handled = false;
        break;
      case "undo":
        if (isElementsOrPaths) selection.onUndo();
        else handled = false;
        break;
      case "redo":
        if (isElementsOrPaths) selection.onRedo();
        else handled = false;
        break;
      case "zoomIn":
        zoomAtCenter(1.25);
        break;
      case "zoomOut":
        zoomAtCenter(0.8);
        break;
      case "fit":
        fitToScreen();
        break;
      case "actualSize":
        zoomAtCenter(1 / vs.zoomScale);
        break;
      case "show": {
        // Opens show/hide at the last tab used. It can't be closed here, so when it's open
        // there's nothing to do.
        if (isElementsOrPaths || tab === "Layers") break;
        const target = tabIndexFor(tabs, resolveAppearanceTab(hasLayers));
        if (target !== -1) navigateTo(target);
        else handled = false;
        break;
      }
      case "layers":
      case "styles":
      case "paths": {
        const target = tabIndexFor(tabs, id);
        if (target !== -1 && tabs[target] !== tab) navigateTo(target);
        else handled = target !== -1;
        break;
      }
      default:
        handled = false;
    }
    if (handled) e.preventDefault();
  };

  return handleKeyDown;
}

/**
 * The Styles and Paths selection: hiding, showing only and showing all, with undo. The two tabs
 * share one selection and one history.
 */
import { state } from "@/state";
import * as Engine from "@/views/import/engine";
import { planKeep } from "@/components/selection-bar";
import { ElementsHistory, type ElementsHistoryEntry } from "./history";
import type { ImportViewState } from "./view-state";

// Kept between renders, so undo still works after the view is drawn again.
const elementsHistory = new ElementsHistory();
let historyFileName = "";

interface SelectionContext {
  vs: ImportViewState;
  pageGrid: HTMLElement;
  updateBar: () => void;
  applyHighlight: () => void;
}

export function createSelectionActions({ vs, pageGrid, updateBar, applyHighlight }: SelectionContext) {
  const { settings } = Engine;

  const syncPathCache = () => {
    if (Engine.cachedPrepData) {
      Engine.cachedPrepData.selectedElementIds = Array.from(vs.selectedElementIds);
      Engine.cachedPrepData.deletedElementHistory = vs.deletedElementHistory;
    }
  };

  const getSnapshot = (): ElementsHistoryEntry => ({
    deletedElementIds: [...(settings.deletedElementIds || [])],
    selectedStyleGroupId: vs.selectedStyleGroupId,
    lineStyles: (Engine.cachedPrepData?.lineStyles || []).map((s: any) => ({
      id: s.id,
      visible: s.visible,
      bookmarked: s.bookmarked,
    })),
  });

  /** Shows the bar and the pattern as they now are. */
  const redraw = () => {
    updateBar();
    applyHighlight();
  };

  /** A finished change: one undo step, drawn and saved. */
  const commit = () => {
    elementsHistory.push(getSnapshot());
    redraw();
    Engine.debouncedPersist();
  };

  const applySnapshot = (entry: ElementsHistoryEntry) => {
    settings.deletedElementIds = [...(entry.deletedElementIds || [])];
    vs.selectedStyleGroupId = entry.selectedStyleGroupId ?? null;
    if (Engine.cachedPrepData?.lineStyles) {
      const map = new Map(entry.lineStyles.map((s) => [s.id, s]));
      Engine.cachedPrepData.lineStyles.forEach((s: any) => {
        const match = map.get(s.id);
        if (match) {
          s.visible = match.visible;
          s.bookmarked = match.bookmarked;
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
    redraw();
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

  const addHiddenPaths = (ids: string[]) => {
    vs.deletedElementHistory.push(ids);
    settings.deletedElementIds = Array.from(new Set([...(settings.deletedElementIds || []), ...ids]));
  };

  const deleteSelectedPaths = () => {
    if (vs.selectedElementIds.size === 0) return;
    const batch = Array.from(vs.selectedElementIds);
    addHiddenPaths(batch);
    vs.selectedElementIds.clear();
    vs.selectedElementId = null;
    vs.highlightedElementId = null;
    syncPathCache();
    commit();
  };

  const clearSelectedPaths = () => {
    if (vs.selectedElementIds.size === 0) return;
    vs.selectedElementIds.clear();
    vs.selectedElementId = null;
    syncPathCache();
    redraw();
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
      addHiddenPaths(batch);
      vs.selectedElementIds.clear();
      vs.selectedElementId = null;
      vs.highlightedElementId = null;
      syncPathCache();
    }
    // One snapshot covers both, so a single undo brings everything back.
    commit();
  };

  const clearSelection = () => {
    (Engine.cachedPrepData?.lineStyles || []).forEach((s: any) => (s.bookmarked = false));
    vs.selectedStyleGroupId = null;
    vs.selectedElementIds.clear();
    vs.selectedElementId = null;
    syncPathCache();
    redraw();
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
      addHiddenPaths(hidePathIds);
    }
    // The selection stays: what you kept is still selected afterwards.
    vs.highlightedStyleGroupId = null;
    vs.highlightedElementId = null;
    syncPathCache();
    commit();
  };

  const showAllHidden = () => {
    (Engine.cachedPrepData?.lineStyles || []).forEach((s: any) => (s.visible = true));
    settings.deletedElementIds = [];
    vs.deletedElementHistory = [];
    vs.highlightedStyleGroupId = null;
    syncPathCache();
    commit();
  };

  return {
    onStyleChange: commit,
    onUndo,
    onRedo,
    canUndo: () => elementsHistory.canUndo,
    canRedo: () => elementsHistory.canRedo,
    /** Starts the history again from how things are now. */
    resetHistory: () => elementsHistory.reset(getSnapshot()),
    getSelectedCount: () => getSelectedStyleIds().size + vs.selectedElementIds.size,
    getHiddenCount: () => getHiddenStyleGroupCount() + (settings.deletedElementIds || []).length,
    deleteSelectedPaths,
    clearSelectedPaths,
    hideSelection,
    clearSelection,
    keepSelection,
    showAllHidden,
  };
}

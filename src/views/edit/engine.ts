import { state } from "@/state";
import { t } from "@/lib/i18n";
import { updateFileMetadata, getFileById, getFileMetadata, getAllRecentFiles } from "@/lib/storage";

export * from "./engine/state";
export * from "./engine/history";
export * from "./engine/seam";
export * from "./engine/layout";
export * from "./engine/transforms";
export * from "./engine/io";
export * from "./engine/layers";
export * from "./engine/piece-detect";
export * from "./engine/layout-copies";
export * from "./engine/tools";

import {
  paperScope,
  defaultSettings,
  settings,
  getTopLevelItems,
  snapshotProject,
  setBeforeSnapshot,
  isLayoutCopy,
  activeTracePath,
  EDIT_ANNOTATION_COLOR,
  DRAWN_LINE_WIDTH,
} from "./engine/state";
import { getCutChoice, getFoldEdge, recordLayoutCopyPlacements, syncLayoutCopies } from "./engine/layout-copies";
import {
  pushHistory,
  resetHistory,
  purgeHelperAndBackgroundItems,
  setHistoryHooks,
} from "./engine/history";
import {
  clearSeamSegmentHighlight,
  setActiveSeamAllowancePath,
  setSeamHooks,
} from "./engine/seam";
import {
  getLayerContentBounds,
  setLayoutHooks,
} from "./engine/layout";
import {
  syncGrainlineDataInItem,
  setTransformHooks,
} from "./engine/transforms";
import {
  nextPieceName,
  paperSafeName,
  setIOHooks,
} from "./engine/io";
import { showPatternLayers } from "./engine/layers";
import {
  clearTraceNodeMarkers,
  updateTraceNodeMarkers,
  selectedPathForHandles,
  clearPathHandles,
  updatePathHandles,
  clearLayoutSelectionBoxes,
  setPickedPath,
  setPiecePicked,
  updateLayoutSelectionBoxes,
  setHandlesHooks,
  setGuidelineHooks,
  setRectangleHooks,
  setActiveGrainlineItem,
  setGrainlineHooks,
  setActiveStampItem,
  setStampHooks,
  setTraceHooks,
  getSelectedStampItem,
  getSelectedTextItem,
  lassoContains,
} from "./engine/tools";


function getWorkspaceCenter(): paper.Point {
  const w = settings.fabricDimensions.width;
  const l = settings.fabricDimensions.length;
  if (w > 0 && l > 0) {
    const wPx = settings.fabricDimensions.unit === "in" ? w * 96 : (w / 2.54) * 96;
    const lPx = settings.fabricDimensions.unit === "in" ? l * 96 : (l / 2.54) * 96;
    return new paperScope!.Point(wPx / 2, lPx / 2);
  }
  if (paperScope && paperScope.project) {
    const active = getActiveLayer();
    const activeBounds = active ? getLayerContentBounds(active) : null;
    if (activeBounds && activeBounds.width > 0 && activeBounds.height > 0) {
      return activeBounds.center;
    }
  }
  return new paperScope!.Point(0, 0);
}

export function getActiveLayer(): paper.Layer | null {
  if (!paperScope || !paperScope.project) return null;
  if (settings.activeLayerName) {
    const match = paperScope.project.layers.find(l => l.name === settings.activeLayerName);
    if (match && match.name !== 'Background') return match;
  }
  const active = paperScope.project.activeLayer;
  if (active && active.name !== 'Background') return active;
  return paperScope.project.layers.find(l => l.name !== 'Background') || null;
}

export function isLayerLocked(layer: paper.Layer | null | undefined): boolean {
  return false;
}

export function isLayerVisible(layer: paper.Layer | null | undefined): boolean {
  if (!layer) return false;
  if (layer.visible === false) return false;
  if (settings.hiddenPieceNames?.includes(layer.name)) return false;
  return true;
}

export function setLayerVisible(layer: paper.Layer, visible: boolean) {
  setLayersVisible([layer], visible);
}

/**
 * Shows or hides pieces, as one step in the history. One snapshot and one save for them all:
 * a snapshot each made hiding or showing every piece of a big pattern slow, and ran out of memory.
 */
export function setLayersVisible(layers: paper.Layer[], visible: boolean) {
  if (layers.length === 0) return;
  pushHistory();
  if (!settings.hiddenPieceNames) {
    settings.hiddenPieceNames = [];
  }
  for (const layer of layers) {
    if (!layer.name) {
      layer.name = `Layer ${layer.id ?? "1"}`;
    }
    layer.visible = visible;
    if (!visible) {
      if (!settings.hiddenPieceNames.includes(layer.name)) {
        settings.hiddenPieceNames.push(layer.name);
      }
      for (const item of layer.children) {
        item.selected = false;
      }
    } else {
      settings.hiddenPieceNames = settings.hiddenPieceNames.filter(n => n !== layer.name);
    }
  }
  if (!visible) clearPathHandles();
  // A hidden piece isn't laid out: nor are its copies.
  if (settings.activeTool === "layout") syncLayoutCopies();
  saveSettings();
}

/** Lets go of everything picked: lines, a whole piece, a grainline or stamp. */
export function deselectEverything() {
  if (!paperScope?.project) return;
  paperScope.project.deselectAll();
  setPickedPath(null);
  setPiecePicked(false);
  setActiveGrainlineItem(null);
  setActiveStampItem(null);
  clearPathHandles();
  clearLayoutSelectionBoxes();
}

export function getSelectedLayers(): paper.Layer[] {
  if (!paperScope || !paperScope.project) return [];
  const active = getActiveLayer();
  return (active && isLayerVisible(active)) ? [active] : [];
}

export function getPatternLayers(): paper.Layer[] {
  if (!paperScope || !paperScope.project) return [];
  return paperScope.project.layers.filter(l => l.name !== "Background" && !isLayoutCopy(l));
}

export function setAllLayersVisible(visible: boolean) {
  if (!paperScope || !paperScope.project) return;
  setLayersVisible(getPatternLayers(), visible);
}


/**
 * Moves what's picked to another piece: one there is, by its name, or "new" for a new piece,
 * called `newName` (or the next "Piece n").
 */
export function moveSelectionToGroup(targetGroupName: string, newName?: string): paper.Layer | null {
  if (!paperScope || !paperScope.project) return null;

  const selectedItems = paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper
  );
  if (selectedItems.length === 0) return null;

  pushHistory();

  let targetLayer: paper.Layer | undefined;
  if (targetGroupName === "new") {
    // A name another piece has gets a number after it.
    const base = paperSafeName(newName?.trim() || "") || nextPieceName();
    const taken = new Set(paperScope.project.layers.map((l) => l.name));
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    targetLayer = new paperScope.Layer();
    targetLayer.name = name;
  } else {
    targetLayer = paperScope.project.layers.find(l => l.name === targetGroupName && l.name !== "Background");
    if (!targetLayer) {
      targetLayer = new paperScope.Layer();
      targetLayer.name = targetGroupName;
    }
  }

  // Get top-level items among selection so we move whole hierarchies without breaking children
  getTopLevelItems(selectedItems).forEach(item => {
    targetLayer!.addChild(item);
  });

  targetLayer.activate();
  settings.activeLayerName = targetLayer.name;

  clearPathHandles();
  updatePathHandles();
  saveSettings();
  return targetLayer;
}

setHistoryHooks({
  onPreSnapshot: () => {
    clearSeamSegmentHighlight();
    clearTraceNodeMarkers();
    clearPathHandles(false);
    clearLayoutSelectionBoxes();
  },
  onPostRestore: () => {
    clearTraceNodeMarkers();
    // Only the points drawn: the line whose points they are stays picked (saving draws them
    // again), so a press on a point that doesn't move it doesn't lose them.
    clearPathHandles(false);
    if (settings.activeTool === "layout") {
      updateLayoutSelectionBoxes();
    } else {
      clearLayoutSelectionBoxes();
    }
  },
  onRestored: () => {
    // Going back or forward replaces the pattern: the line that was picked isn't in it now.
    clearPathHandles();
    // Layers shown or hidden since then stay as they are now.
    showPatternLayers();
    syncLayoutCopies();
  },
  saveSettings: () => {
    saveSettings();
  },
  isLayerLocked,
  isLayerVisible,
});

setBeforeSnapshot(recordLayoutCopyPlacements);

setSeamHooks({
  saveSettings,
  getActiveLayer,
});

setLayoutHooks({
  getCutChoice,
  getFoldEdge,
  saveSettings,
  getSelectedLayers,
  isLayerLocked,
  isLayerVisible,
  syncGrainlineDataInItem,
});

setTransformHooks({
  getActiveLayer,
  getSelectedLayers,
  isLayerLocked,
  updateLayoutSelectionBoxes,
  clearPathHandles,
  updatePathHandles,
  saveSettings,
});

setIOHooks({
  clearTraceNodeMarkers,
  // Only the points drawn: the line stays picked through an autosave.
  clearPathHandles: () => clearPathHandles(false),
  clearSeamSegmentHighlight,
  clearLayoutSelectionBoxes,
  redrawSelection: () => {
    if (selectedPathForHandles) updatePathHandles(selectedPathForHandles);
    if (activeTracePath) updateTraceNodeMarkers();
    updateLayoutSelectionBoxes();
  },
});

setHandlesHooks({
  isLayerLocked,
  isLassoLayerEligible,
  getSelectedStampItem,
  getSelectedTextItem,
  syncGrainlineDataInItem,
  saveSettings,
  pushHistory,
});

setGuidelineHooks({
  saveSettings,
});

setRectangleHooks({
  getActiveLayer,
  getWorkspaceCenter,
  updateLayoutSelectionBoxes,
  saveSettings,
});

setGrainlineHooks({
  saveSettings,
});

setStampHooks({
  saveSettings,
});

setTraceHooks({
  saveSettings,
});



export function deleteSelected() {
  if (!paperScope || !paperScope.project) return;
  const itemsToDelete = paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper && !isLayerLocked(item.layer)
  );
  if (itemsToDelete.length === 0) return;

  pushHistory();
  getTopLevelItems(itemsToDelete).forEach((item) => {
    item.remove();
  });

  clearPathHandles();
  clearSeamSegmentHighlight();
  setActiveGrainlineItem(null);
  setActiveStampItem(null);
  setActiveSeamAllowancePath(null, -1);
  saveSettings();
}

export async function saveSettings() {
  const fileName = state.currentFileName || (state.fileData as File)?.name;
  if (!fileName) return;
  if (paperScope && paperScope.project) {
    const prevHandlesPath = selectedPathForHandles;
    clearTraceNodeMarkers();
    clearPathHandles();
    clearSeamSegmentHighlight();
    clearLayoutSelectionBoxes();
    snapshotProject();
    if (prevHandlesPath && !prevHandlesPath.isDestroyed) {
      updatePathHandles(prevHandlesPath);
    }
    // What's picked keeps its box after a change (turning or resizing text, say).
    updateLayoutSelectionBoxes();
  }

  // Ensure file is present in IndexedDB so metadata updates persist reliably
  const recents = await getAllRecentFiles();
  const exists = recents.some(f => f.name.trim() === fileName.trim() || f.id === fileName.trim());
  if (!exists && state.fileData) {
    const { saveFileToIDB } = await import("@/lib/storage");
    const fileObj = state.fileData instanceof File ? state.fileData : new File([state.fileData], fileName, { type: state.fileData.type || "image/svg+xml" });
    await saveFileToIDB(fileObj);
  }

  const persistedSettings = JSON.parse(JSON.stringify(settings));
  delete persistedSettings.selectTool;
  delete persistedSettings.nodeSelectTool;
  delete persistedSettings.linesMode;

  await updateFileMetadata(fileName, {
    editSettings: persistedSettings
  });
}

export async function loadSettings(fileName: string) {
  console.log("[loadSettings] Loading settings for file:", fileName);
  let file = await getFileById(fileName);
  if (!file) {
    const recents = await getAllRecentFiles();
    const match = recents.find(f => f.name.trim() === fileName.trim() || f.id === fileName);
    if (match) {
      file = await getFileById(match.id);
    }
  }
  const metadata = file?.metadata || (await getFileMetadata(fileName));
  if (metadata && metadata.editSettings) {
    const editSettings = metadata.editSettings;
    const parsed = typeof editSettings === "string" ? JSON.parse(editSettings) : editSettings;
    Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
    Object.assign(settings, parsed);
    // A pattern always opens with Select (Pick) and never restores lasso or lines sub-mode.
    settings.activeTool = "select";
    settings.selectTool = "pointer";
    settings.nodeSelectTool = "pointer";
    delete (settings as any).linesMode;
    if (paperScope && settings.paperJSON) {
      console.log("[loadSettings] Found paperJSON. Clearing project and importing length:", settings.paperJSON.length);
      paperScope.project.clear();
      paperScope.project.importJSON(settings.paperJSON);
      purgeHelperAndBackgroundItems();
      
      // Retroactively fix missing strokes from older saves
      let pathCount = 0;
      let fixedCount = 0;
      paperScope.project.getItems({ match: (i: paper.Item) => true }).forEach((p: paper.Item) => {
        if (p.name !== 'fabricBoundary' && (p.className === 'Path' || p.className === 'CompoundPath' || p.className === 'Shape')) {
          pathCount++;
          if (!p.strokeColor && !p.fillColor) {
            p.strokeColor = new paperScope!.Color('black');
            fixedCount++;
          }
          if (p.strokeColor && p.strokeColor.toCSS?.(true)?.toLowerCase() === "#7341a8") {
            p.strokeColor = new paperScope!.Color(EDIT_ANNOTATION_COLOR);
            p.strokeWidth = DRAWN_LINE_WIDTH;
          } else if (p.strokeColor && !p.strokeWidth) {
            p.strokeWidth = 1;
          }
          p.strokeScaling = false;
        }
      });
      console.log(`[loadSettings] Restored project. Total paths: ${pathCount}, Fixed strokes: ${fixedCount}`);

      if (settings.activeLayerName) {
         const layer = paperScope.project.layers.find(l => l.name === settings.activeLayerName);
         if (layer) layer.activate();
      }
      for (const l of paperScope.project.layers) {
        l.locked = isLayerLocked(l);
        l.visible = isLayerVisible(l);
      }
    } else {
      console.warn("[loadSettings] Missing paperScope or paperJSON in settings.");
    }
  } else {
    console.log("[loadSettings] No saved editSettings found, using defaults.");
    Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
    if (paperScope) paperScope.project.clear();
  }
  resetHistory("Initial");
}

export function isPatternPieceLayer(layer: paper.Layer): boolean {
  const name = layer.name;
  if (!name) return false;
  if (name === "Base Pattern" || name === "Pattern" || name === t("Edit.pattern")) return true;
  if (typeof layer.data?.splitFrom === "string" && name === paperSafeName(t("Edit.leftovers"))) return true;
  return false;
}

export function isLassoLayerEligible(layer: paper.Layer | null | undefined): boolean {
  if (!layer || layer.name === "Background") return false;
  if (isLayoutCopy(layer) || layer.data?.isLayoutFabric) return false;
  if (isLayerLocked(layer) || !isLayerVisible(layer)) return false;
  const activeLayer = getActiveLayer();
  if (isPatternPieceLayer(layer) && layer !== activeLayer) return false;
  return true;
}

export function selectItemsInPath(selectionPath: paper.Path): paper.Item[] {
  if (!paperScope || !paperScope.project) return [];

  const inLasso = lassoContains(selectionPath);
  const lassoBounds = selectionPath.bounds;

  const isItemEligible = (item: paper.Item): boolean => {
    if (item === selectionPath) return false;

    let curr: paper.Item | null = item;
    while (curr) {
      if (curr.data?.isHelper || curr.name === 'fabricBoundary') return false;
      curr = curr.parent;
    }

    return isLassoLayerEligible(item.layer);
  };

  const isItemWithinSelection = (item: paper.Item): boolean => {
    if (item.className === 'Layer' || item.className === 'Group') {
      return false;
    }

    if (item.parent && item.parent.className === 'CompoundPath') {
      return false;
    }

    // Nowhere near the lasso: skips the slow checks below for most of the pattern.
    if (!item.bounds.intersects(lassoBounds, 1)) return false;

    if (item.className === 'Path' || item.className === 'CompoundPath') {
      const pathItem = item as paper.PathItem;
      if (selectionPath.intersects(pathItem) || inLasso(pathItem.bounds.center)) {
        return true;
      }
      if (item.className === 'Path') {
        const p = item as paper.Path;
        if (p.segments && p.segments.some((s) => inLasso(s.point))) {
          return true;
        }
        if (p.closed && selectionPath.firstSegment && p.contains(selectionPath.firstSegment.point)) {
          return true;
        }
      } else if (item.className === 'CompoundPath') {
        const cp = item as paper.CompoundPath;
        if (cp.children && cp.children.some((c) => (c as paper.Path).segments?.some((s) => inLasso(s.point)))) {
          return true;
        }
        if (selectionPath.firstSegment && cp.contains(selectionPath.firstSegment.point)) {
          return true;
        }
      }
      return false;
    }

    if (
      item.className === 'PointText' ||
      item.className === 'Raster' ||
      item.className === 'Shape'
    ) {
      const b = item.bounds;
      if (!b || (b.width === 0 && b.height === 0)) {
        if (item.className === 'PointText') {
          const pt = (item as paper.PointText).point;
          return pt ? inLasso(pt) : false;
        }
        return false;
      }

      if (
        inLasso(b.center) ||
        inLasso(b.topLeft) ||
        inLasso(b.topRight) ||
        inLasso(b.bottomLeft) ||
        inLasso(b.bottomRight) ||
        (selectionPath.firstSegment && b.contains(selectionPath.firstSegment.point))
      ) {
        return true;
      }

      if (item.className === 'PointText') {
        const pt = (item as paper.PointText).point;
        if (pt && inLasso(pt)) return true;
      }

      const tempRect = new paperScope!.Path.Rectangle(b);
      const intersects = selectionPath.intersects(tempRect);
      tempRect.remove();
      return intersects;
    }

    return false;
  };

  const matchedItems = paperScope.project.getItems({
    match: (item: paper.Item) => isItemEligible(item) && isItemWithinSelection(item)
  });

  matchedItems.forEach((item) => {
    let target = item;
    if (item.parent && (item.parent.data?.isGrainline || item.parent.data?.isStamp)) {
      target = item.parent;
    }
    target.selected = true;
  });

  updatePathHandles();
  return matchedItems;
}


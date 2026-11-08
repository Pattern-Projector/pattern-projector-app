import { state } from "@/state";
import { updateFileMetadata, getFileById, getFileMetadata, getAllRecentFiles } from "@/lib/storage";
import paper from "paper";

export * from "./engine/state";
export * from "./engine/history";
export * from "./engine/seam";
export * from "./engine/layout";
export * from "./engine/transforms";
export * from "./engine/io";
export * from "./engine/piece-detect";
export * from "./engine/tools";

import {
  paperScope,
  defaultSettings,
  settings,
} from "./engine/state";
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
  syncLinkedPaths,
  setTransformHooks,
} from "./engine/transforms";
import {
  setIOHooks,
} from "./engine/io";
import {
  clearTraceNodeMarkers,
  selectedPathForHandles,
  clearPathHandles,
  updatePathHandles,
  clearLayoutSelectionBoxes,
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
} from "./engine/tools";


export function getWorkspaceCenter(): paper.Point {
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
  if (settings.hiddenLayerNames?.includes(layer.name)) return false;
  return true;
}

export function setLayerVisible(layer: paper.Layer, visible: boolean) {
  pushHistory();
  if (!layer.name) {
    layer.name = `Layer ${layer.id ?? "1"}`;
  }
  layer.visible = visible;
  if (!settings.hiddenLayerNames) {
    settings.hiddenLayerNames = [];
  }
  if (!visible) {
    if (!settings.hiddenLayerNames.includes(layer.name)) {
      settings.hiddenLayerNames.push(layer.name);
    }
    for (const item of layer.children) {
      item.selected = false;
    }
    clearPathHandles();
  } else {
    settings.hiddenLayerNames = settings.hiddenLayerNames.filter(n => n !== layer.name);
  }
  saveSettings();
}

export function getSelectedLayers(): paper.Layer[] {
  if (!paperScope || !paperScope.project) return [];
  const active = getActiveLayer();
  return (active && isLayerVisible(active)) ? [active] : [];
}

export function getPatternLayers(): paper.Layer[] {
  if (!paperScope || !paperScope.project) return [];
  return paperScope.project.layers.filter(l => l.name !== "Background");
}

export function setAllLayersVisible(visible: boolean) {
  if (!paperScope || !paperScope.project) return;
  pushHistory();
  const layers = getPatternLayers();
  if (!settings.hiddenLayerNames) {
    settings.hiddenLayerNames = [];
  }
  if (!visible) {
    layers.forEach((layer, idx) => {
      if (!layer.name) {
        layer.name = `Layer ${layer.id ?? idx + 1}`;
      }
      layer.visible = false;
      if (!settings.hiddenLayerNames!.includes(layer.name)) {
        settings.hiddenLayerNames!.push(layer.name);
      }
      for (const item of layer.children) {
        item.selected = false;
      }
    });
    clearPathHandles();
  } else {
    layers.forEach(layer => {
      layer.visible = true;
    });
    settings.hiddenLayerNames = [];
  }
  saveSettings();
}


export function moveSelectionToGroup(targetGroupName: string): paper.Layer | null {
  if (!paperScope || !paperScope.project) return null;

  const selectedItems = paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper
  );
  if (selectedItems.length === 0) return null;

  pushHistory();

  let targetLayer: paper.Layer | undefined;
  if (targetGroupName === "new") {
    const existingGroups = paperScope.project.layers.filter(l => l.name !== "Background");
    targetLayer = new paperScope.Layer();
    targetLayer.name = `Group ${existingGroups.length + 1}`;
  } else {
    targetLayer = paperScope.project.layers.find(l => l.name === targetGroupName && l.name !== "Background");
    if (!targetLayer) {
      targetLayer = new paperScope.Layer();
      targetLayer.name = targetGroupName;
    }
  }

  // Get top-level items among selection so we move whole hierarchies without breaking children
  const selectedSet = new Set(selectedItems);
  const topItems = new Set<paper.Item>();
  for (const item of selectedItems) {
    let top: paper.Item = item;
    let curr: paper.Item | null = item.parent;
    while (curr && curr.className !== 'Layer' && curr.className !== 'Project') {
      if (selectedSet.has(curr)) {
        top = curr;
      }
      curr = curr.parent;
    }
    topItems.add(top);
  }

  topItems.forEach(item => {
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
    clearPathHandles();
    if (settings.activeTool === "layout") {
      updateLayoutSelectionBoxes();
    } else {
      clearLayoutSelectionBoxes();
    }
  },
  saveSettings: () => {
    saveSettings();
  },
  isLayerLocked,
  isLayerVisible,
});

setSeamHooks({
  saveSettings,
  getActiveLayer,
});

setLayoutHooks({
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
  clearPathHandles,
  clearSeamSegmentHighlight,
  clearLayoutSelectionBoxes,
});

setHandlesHooks({
  isLayerLocked,
  getSelectedStampItem,
  getSelectedTextItem,
  syncGrainlineDataInItem,
  syncLinkedPaths,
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
  const selectedSet = new Set(itemsToDelete);
  const topItems = new Set<paper.Item>();
  for (const item of itemsToDelete) {
    let top: paper.Item = item;
    let curr: paper.Item | null = item.parent;
    while (curr && curr.className !== 'Layer' && curr.className !== 'Project') {
      if (selectedSet.has(curr)) {
        top = curr;
      }
      curr = curr.parent;
    }
    topItems.add(top);
  }

  topItems.forEach((item) => {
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
    const activeLayer = paperScope.project.activeLayer;
    if (activeLayer && activeLayer.name !== 'Background') {
      settings.activeLayerName = activeLayer.name;
    }
    const bgLayers = paperScope.project.layers.filter(l => l.name === 'Background');
    bgLayers.forEach(l => l.remove());
    settings.paperJSON = paperScope.project.exportJSON({ asString: true });
    bgLayers.forEach(l => {
      paperScope!.project.insertLayer(0, l);
    });
    if (prevHandlesPath && !prevHandlesPath.isDestroyed) {
      updatePathHandles(prevHandlesPath);
    }
    if (settings.activeTool === "layout") {
      updateLayoutSelectionBoxes();
    }
  }

  // Ensure file is present in IndexedDB so metadata updates persist reliably
  const recents = await getAllRecentFiles();
  const exists = recents.some(f => f.name.trim() === fileName.trim() || f.id === fileName.trim());
  if (!exists && state.fileData) {
    const { saveFileToIDB } = await import("@/lib/storage");
    const fileObj = state.fileData instanceof File ? state.fileData : new File([state.fileData], fileName, { type: state.fileData.type || "image/svg+xml" });
    await saveFileToIDB(fileObj);
  }

  await updateFileMetadata(fileName, {
    editSettings: JSON.parse(JSON.stringify(settings))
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
          if (p.strokeColor) {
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

export function selectItemsInPath(selectionPath: paper.Path): paper.Item[] {
  if (!paperScope || !paperScope.project) return [];

  const targetLayers = getSelectedLayers();
  const activeLayer = getActiveLayer();

  const isItemEligible = (item: paper.Item): boolean => {
    if (item === selectionPath) return false;

    let curr: paper.Item | null = item;
    while (curr) {
      if (curr.data?.isHelper || curr.name === 'fabricBoundary') return false;
      curr = curr.parent;
    }

    if (!item.layer || isLayerLocked(item.layer) || !isLayerVisible(item.layer) || item.layer.name === 'Background') {
      return false;
    }

    if (targetLayers.length > 0) {
      if (!targetLayers.includes(item.layer)) return false;
    } else if (activeLayer && item.layer !== activeLayer) {
      return false;
    }

    return true;
  };

  const isItemWithinSelection = (item: paper.Item): boolean => {
    if (item.className === 'Layer' || item.className === 'Group') {
      return false;
    }

    if (item.parent && item.parent.className === 'CompoundPath') {
      return false;
    }

    if (item.className === 'Path' || item.className === 'CompoundPath') {
      const pathItem = item as paper.PathItem;
      if (selectionPath.intersects(pathItem) || selectionPath.contains(pathItem.bounds.center)) {
        return true;
      }
      if (item.className === 'Path') {
        const p = item as paper.Path;
        if (p.segments && p.segments.some((s) => selectionPath.contains(s.point))) {
          return true;
        }
        if (p.closed && selectionPath.firstSegment && p.contains(selectionPath.firstSegment.point)) {
          return true;
        }
      } else if (item.className === 'CompoundPath') {
        const cp = item as paper.CompoundPath;
        if (cp.children && cp.children.some((c) => (c as paper.Path).segments?.some((s) => selectionPath.contains(s.point)))) {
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
          return pt ? selectionPath.contains(pt) : false;
        }
        return false;
      }

      if (
        selectionPath.contains(b.center) ||
        selectionPath.contains(b.topLeft) ||
        selectionPath.contains(b.topRight) ||
        selectionPath.contains(b.bottomLeft) ||
        selectionPath.contains(b.bottomRight) ||
        (selectionPath.firstSegment && b.contains(selectionPath.firstSegment.point))
      ) {
        return true;
      }

      if (item.className === 'PointText') {
        const pt = (item as paper.PointText).point;
        if (pt && selectionPath.contains(pt)) return true;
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


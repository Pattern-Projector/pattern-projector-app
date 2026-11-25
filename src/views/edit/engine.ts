import { state } from "@/state";
import { fabricsFromSaved } from "@/lib/cutting";
import { t } from "@/lib/i18n";
import { getProject, getProjectWithContent, updateProjectView } from "@/lib/storage";
import { readPatternBlock } from "@/lib/pattern-block";

export * from "./engine/state";
export * from "./engine/history";
export * from "./engine/seam";
export * from "./engine/layout";
export * from "./engine/transforms";
export * from "./engine/io";
export * from "./engine/layers";
export * from "./engine/piece-detect";
export * from "./engine/style-select";
export * from "./engine/layout-copies";
export * from "./engine/piece-lines";
export * from "./engine/focus";
export * from "./engine/fabrics";
export * from "./engine/join";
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
  activeFabric,
} from "./engine/state";
import { getCutRow, getFoldEdge, recordLayoutCopyPlacements, setAfterLayoutSync, startLayingOut, syncLayoutCopies } from "./engine/layout-copies";
import { syncFocus } from "./engine/focus";
import {
  pushHistory,
  resetHistory,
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
  markMadeByHand,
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
  setSelectMore,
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
  const w = activeFabric().width;
  const l = activeFabric().length;
  if (w > 0 && l > 0) {
    const wPx = activeFabric().unit === "in" ? w * 96 : (w / 2.54) * 96;
    const lPx = activeFabric().unit === "in" ? l * 96 : (l / 2.54) * 96;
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
  if (selectedPathForHandles && isLayerVisible(selectedPathForHandles.layer)) {
    updatePathHandles(selectedPathForHandles);
  } else if (!visible) {
    clearPathHandles();
  }
  if (activeTracePath) updateTraceNodeMarkers();
  // A hidden piece isn't laid out: nor are its copies.
  if (settings.activeTool === "layout") syncLayoutCopies();
  updateLayoutSelectionBoxes();
  saveSettings();
}

/** Lets go of everything picked: lines, a whole piece, a grainline or stamp. */
export function deselectEverything() {
  if (!paperScope?.project) return;
  paperScope.project.deselectAll();
  setPickedPath(null);
  setPiecePicked(false);
  setSelectMore(false);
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

  let selectedItems = paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper
  );
  if (selectedItems.length === 0 && settings.activeTool === "trace" && selectedPathForHandles && selectedPathForHandles.isInserted()) {
    selectedItems = [selectedPathForHandles];
  }
  if (selectedItems.length === 0) return null;

  pushHistory();
  const sourceLayers = new Set(selectedItems.map((i) => i.layer).filter((l): l is paper.Layer => !!l));

  let targetLayer: paper.Layer | undefined;
  if (targetGroupName === "new") {
    // A name another piece has gets a number after it.
    const base = paperSafeName(newName?.trim() || "") || nextPieceName();
    const taken = new Set(paperScope.project.layers.map((l) => l.name));
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    targetLayer = new paperScope.Layer();
    targetLayer.name = name;
    markMadeByHand(targetLayer);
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

  // Remove Markings if its last item was moved to a real piece.
  sourceLayers.forEach((src) => {
    if (src !== targetLayer && (src.data?.isMarkings || src.name === "Markings")) {
      const remaining = src.children.filter((c) => c.name !== "fabricBoundary" && !c.data?.isHelper);
      if (remaining.length === 0) src.remove();
    }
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
  saveSettings: (alreadySnapshotted?: boolean) => {
    saveSettings(alreadySnapshotted);
  },
  isLayerLocked,
  isLayerVisible,
});

setBeforeSnapshot(recordLayoutCopyPlacements);
setAfterLayoutSync(syncFocus);

setSeamHooks({
  saveSettings,
  getActiveLayer,
});

setLayoutHooks({
  getCutRow,
  getFoldEdge,
  saveSettings,
  getSelectedLayers,
  isLayerLocked,
  isLayerVisible,
  syncGrainlineDataInItem,
  startLayingOut,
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

export async function saveSettings(alreadySnapshotted = false) {
  const fileName = state.currentFileName || (state.fileData as File)?.name;
  if (!fileName) return;
  if (paperScope && paperScope.project) {
    const prevHandlesPath = selectedPathForHandles;
    if (!alreadySnapshotted) {
      clearTraceNodeMarkers();
      clearPathHandles();
      clearSeamSegmentHighlight();
      clearLayoutSelectionBoxes();
      snapshotProject();
    }
    if (prevHandlesPath && !prevHandlesPath.isDestroyed) {
      updatePathHandles(prevHandlesPath);
    }
    // What's picked keeps its box after a change (turning or resizing text, say).
    updateLayoutSelectionBoxes();
  }

  if (state.currentProjectId) {
    await updateProjectView(state.currentProjectId, {
      editZoom: settings.zoom,
      editPanX: settings.panX,
      editPanY: settings.panY,
    });
  }
}

export async function loadSettings(fileName: string) {
  Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
  delete (settings as any).linesMode;
  let svgText = state.currentSvg || "";
  if (state.currentProjectId) {
    const project = await getProject(state.currentProjectId);
    if (project?.view) {
      if (typeof project.view.editZoom === "number") settings.zoom = project.view.editZoom;
      if (typeof project.view.editPanX === "number") settings.panX = project.view.editPanX;
      if (typeof project.view.editPanY === "number") settings.panY = project.view.editPanY;
      const { hydrateDrawerViewState } = await import("@/views/edit/drawer");
      hydrateDrawerViewState(fileName, project.view);
      const { hydrateDismissedCards } = await import("@/views/edit/find-pieces");
      hydrateDismissedCards(fileName, project.view.dismissed);
    }
    if (!svgText) {
      const loaded = await getProjectWithContent(state.currentProjectId);
      if (loaded) {
        svgText = new TextDecoder().decode(loaded.data);
      }
    }
  }
  const block = svgText ? readPatternBlock(svgText) : null;
  if (block) {
    if (Array.isArray(block.layers)) settings.patternLayers = block.layers;
    if (block.edit) {
      if (block.edit.fabrics || block.edit.fabricDimensions) settings.fabrics = fabricsFromSaved(block.edit);
      if (Array.isArray(block.edit.hiddenPieceNames)) settings.hiddenPieceNames = block.edit.hiddenPieceNames;
      if (block.edit.activeLayerName !== undefined) settings.activeLayerName = block.edit.activeLayerName;
      if (block.edit.svgBackgroundColor !== undefined) settings.svgBackgroundColor = block.edit.svgBackgroundColor;
      if (Array.isArray(block.edit.guidelines)) settings.guidelines = block.edit.guidelines;
      if (block.edit.seamAllowanceDistance !== undefined) settings.seamAllowanceDistance = block.edit.seamAllowanceDistance;
      if (block.edit.seamAllowanceUnit !== undefined) settings.seamAllowanceUnit = block.edit.seamAllowanceUnit;
      if (block.edit.rectangleWidth !== undefined) settings.rectangleWidth = block.edit.rectangleWidth;
      if (block.edit.rectangleHeight !== undefined) settings.rectangleHeight = block.edit.rectangleHeight;
      if (block.edit.rectangleUnit !== undefined) settings.rectangleUnit = block.edit.rectangleUnit;
      if (typeof block.edit.textSize === "number") settings.textSize = block.edit.textSize;
      if (typeof block.edit.notchType === "number") settings.notchType = block.edit.notchType;
      if (block.edit.grainlineArrows !== undefined) settings.grainlineArrows = block.edit.grainlineArrows;
      if (block.edit.traceArrowMode !== undefined) settings.traceArrowMode = block.edit.traceArrowMode;
    }
  }
  if (paperScope) paperScope.project.clear();
  resetHistory("Initial");
}

function isPatternPieceLayer(layer: paper.Layer): boolean {
  const name = layer.name;
  if (!name) return false;
  if (name === "Base Pattern" || name === "Pattern" || name === t("Edit.pattern")) return true;
  if (typeof layer.data?.splitFrom === "string" && name === paperSafeName(t("Edit.leftovers"))) return true;
  return false;
}

function isLassoLayerEligible(layer: paper.Layer | null | undefined): boolean {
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


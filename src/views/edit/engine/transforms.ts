import { paperScope, settings, getTopLevelItems } from "./state";
import { pushHistory } from "./history";
import { isPiecePicked, setPiecePicked } from "./tools/handles";
import { markMadeByHand, renamePiece } from "./io";

interface TransformHooks {
  getActiveLayer?: () => paper.Layer | null;
  getSelectedLayers?: () => paper.Layer[];
  isLayerLocked?: (layer: paper.Layer | null | undefined) => boolean;
  updateLayoutSelectionBoxes?: () => void;
  clearPathHandles?: () => void;
  updatePathHandles?: (targetPath?: paper.Path | null) => void;
  saveSettings?: () => void;
}

let transformHooks: TransformHooks = {};

export function setTransformHooks(hooks: TransformHooks) {
  transformHooks = { ...transformHooks, ...hooks };
}

export function syncGrainlineDataInItem(rootItem: paper.Item) {
  if (!paperScope) return;
  const check = (i: paper.Item) => {
    if (i.data?.isGrainline && i instanceof paperScope!.Group) {
      const line = i.children.find(c => c.className === 'Path') as paper.Path;
      if (line && line.segments.length >= 2) {
        i.data.startPt = line.firstSegment.point.clone();
        i.data.endPt = line.lastSegment.point.clone();
      }
    }
  };
  check(rootItem);
  rootItem.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline }).forEach(check);
}

function getItemsAndCenterToTransform(): { items: paper.Item[]; center: paper.Point } | null {
  if (!paperScope || !paperScope.project) return null;
  const targetLayers = transformHooks.getSelectedLayers ? transformHooks.getSelectedLayers() : [];

  const allSelectedItems = paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper && !(transformHooks.isLayerLocked ? transformHooks.isLayerLocked(item.layer) : item.layer.locked)
  );

  const selectedInActive = allSelectedItems.filter((item) => targetLayers.includes(item.layer));
  const effectiveSelected = selectedInActive.length > 0 ? selectedInActive : allSelectedItems;

  if (effectiveSelected.length > 0) {
    const items = getTopLevelItems(effectiveSelected);
    let bounds: paper.Rectangle | null = null;
    for (const item of items) {
      bounds = bounds ? bounds.unite(item.bounds) : item.bounds.clone();
    }
    if (bounds) {
      return { items, center: bounds.center };
    }
  }

  if (targetLayers.length === 0) return null;
  const items: paper.Item[] = [];
  targetLayers.forEach((layer) => {
    layer.children.forEach((child) => {
      if (child.name !== 'fabricBoundary' && !child.data?.isHelper) {
        items.push(child);
      }
    });
  });

  if (items.length > 0) {
    let bounds: paper.Rectangle | null = null;
    for (const item of items) {
      bounds = bounds ? bounds.unite(item.bounds) : item.bounds.clone();
    }
    if (bounds) {
      return { items, center: bounds.center };
    }
  }

  return null;
}

export function flipHorizontal() {
  if (!paperScope || !paperScope.project) return;
  const target = getItemsAndCenterToTransform();
  if (!target || target.items.length === 0) return;
  pushHistory();
  target.items.forEach((item) => {
    item.scale(-1, 1, target.center);
    syncGrainlineDataInItem(item);
  });
  if (settings.activeTool === "layout" || settings.activeTool === "select") {
    transformHooks.updateLayoutSelectionBoxes?.();
  }
  transformHooks.saveSettings?.();
}

export function flipVertical() {
  if (!paperScope || !paperScope.project) return;
  const target = getItemsAndCenterToTransform();
  if (!target || target.items.length === 0) return;
  pushHistory();
  target.items.forEach((item) => {
    item.scale(1, -1, target.center);
    syncGrainlineDataInItem(item);
  });
  if (settings.activeTool === "layout" || settings.activeTool === "select") {
    transformHooks.updateLayoutSelectionBoxes?.();
  }
  transformHooks.saveSettings?.();
}

export function rotate90() {
  if (!paperScope || !paperScope.project) return;
  const target = getItemsAndCenterToTransform();
  if (!target || target.items.length === 0) return;
  pushHistory();
  target.items.forEach((item) => {
    item.rotate(90, target.center);
    syncGrainlineDataInItem(item);
  });
  if (settings.activeTool === "layout" || settings.activeTool === "select") {
    transformHooks.updateLayoutSelectionBoxes?.();
  }
  transformHooks.saveSettings?.();
}

function getSelectedOrActiveItems(): paper.Item[] {
  if (!paperScope || !paperScope.project) return [];
  const selected = paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper
  );
  if (selected.length > 0) {
    return getTopLevelItems(selected);
  }

  const activeLayer = transformHooks.getActiveLayer ? transformHooks.getActiveLayer() : null;
  if (activeLayer) {
    const layerItems = activeLayer.children.filter(
      (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper
    );
    if (layerItems.length > 0) {
      return layerItems;
    }
  }

  for (const layer of paperScope.project.layers) {
    if (layer.name === 'Background') continue;
    const items = layer.children.filter(
      (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper
    );
    if (items.length > 0) {
      return items;
    }
  }

  return [];
}

let internalClipboard: string[] = [];

export function copySelection(): boolean {
  if (!paperScope || !paperScope.project) return false;
  const items = getSelectedOrActiveItems();
  if (items.length === 0) return false;

  internalClipboard = items.map(item => item.exportJSON({ asString: true }));
  return true;
}

export function pasteClipboard(): paper.Item[] {
  if (!paperScope || !paperScope.project || internalClipboard.length === 0) return [];

  pushHistory();
  const targetLayer = (transformHooks.getActiveLayer ? transformHooks.getActiveLayer() : null) || paperScope.project.activeLayer;
  paperScope.project.deselectAll();

  const pastedItems: paper.Item[] = [];
  internalClipboard.forEach(jsonStr => {
    try {
      const item = paperScope!.project.importJSON(jsonStr);
      if (item) {
        targetLayer.addChild(item);
        item.translate(new paperScope!.Point(20, 20));
        item.selected = true;
        pastedItems.push(item);
      }
    } catch (e) {
      console.warn("Failed to paste item from clipboard:", e);
    }
  });

  transformHooks.clearPathHandles?.();
  transformHooks.updatePathHandles?.();
  transformHooks.saveSettings?.();
  return pastedItems;
}

/** How far a duplicate is put from what it copies, so both can be seen. */
const DUPLICATE_OFFSET = 24;

/** Duplicates what's selected (either a whole picked piece into a new piece, or selected items
 * in the same piece), a little below and to the right, and selects the copies. */
export function duplicateSelection(): paper.Item[] {
  if (!paperScope || !paperScope.project) return [];
  if (isPiecePicked()) {
    const activeLayer = (transformHooks.getActiveLayer ? transformHooks.getActiveLayer() : null) || paperScope.project.activeLayer;
    if (!activeLayer || activeLayer.name === "Background") return [];
    const items = activeLayer.children.filter((item) => item.name !== "fabricBoundary" && !item.data?.isHelper);
    if (items.length === 0) return [];
    const taken = new Set(paperScope.project.layers.map((l) => l.name));
    let n = 2;
    let copyName = `${activeLayer.name} ${n}`;
    while (taken.has(copyName)) {
      n++;
      copyName = `${activeLayer.name} ${n}`;
    }
    pushHistory();
    paperScope.project.deselectAll();
    const newLayer = new paperScope.Layer({ name: copyName });
    markMadeByHand(newLayer);
    const duplicated = items.map((item) => {
      const clone = item.clone();
      clone.translate(new paperScope!.Point(DUPLICATE_OFFSET, DUPLICATE_OFFSET));
      syncGrainlineDataInItem(clone);
      newLayer.addChild(clone);
      return clone;
    });
    newLayer.activate();
    settings.activeLayerName = newLayer.name;
    renamePiece(newLayer, copyName);
    setPiecePicked(true);
    transformHooks.clearPathHandles?.();
    transformHooks.updatePathHandles?.();
    transformHooks.saveSettings?.();
    return duplicated;
  }
  const items = getTopLevelItems(paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper && !(transformHooks.isLayerLocked ? transformHooks.isLayerLocked(item.layer) : item.layer.locked)
  ));
  if (items.length === 0) return [];

  pushHistory();
  paperScope.project.deselectAll();
  const duplicated = items.map((item) => {
    const clone = item.clone();
    clone.translate(new paperScope!.Point(DUPLICATE_OFFSET, DUPLICATE_OFFSET));
    syncGrainlineDataInItem(clone);
    clone.selected = true;
    return clone;
  });

  transformHooks.clearPathHandles?.();
  transformHooks.updatePathHandles?.();
  transformHooks.saveSettings?.();
  return duplicated;
}

/** Bends a line between two points so it goes through `pt` halfway along it. */
export function bendCurveThrough(curve: paper.Curve, pt: paper.Point) {
  const p1 = curve.segment1.point;
  const p2 = curve.segment2.point;
  const q = pt.multiply(2).subtract(p1.add(p2).divide(2));
  curve.segment1.handleOut = q.subtract(p1).multiply(2 / 3);
  curve.segment2.handleIn = q.subtract(p2).multiply(2 / 3);
}

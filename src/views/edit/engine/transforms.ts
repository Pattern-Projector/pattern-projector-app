import paper from "paper";
import { paperScope, settings, EDIT_ANNOTATION_COLOR } from "./state";
import { pushHistory } from "./history";
import { getLayerContentBounds } from "./layout";
import { setActiveSeamAllowancePath } from "./seam";

export interface TransformHooks {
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

export function getItemsAndCenterToTransform(): { items: paper.Item[]; center: paper.Point } | null {
  if (!paperScope || !paperScope.project) return null;
  const targetLayers = transformHooks.getSelectedLayers ? transformHooks.getSelectedLayers() : [];

  const allSelectedItems = paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper && !(transformHooks.isLayerLocked ? transformHooks.isLayerLocked(item.layer) : item.layer.locked)
  );

  const selectedInActive = allSelectedItems.filter((item) => targetLayers.includes(item.layer));
  const effectiveSelected = selectedInActive.length > 0 ? selectedInActive : allSelectedItems;

  if (effectiveSelected.length > 0) {
    const selectedSet = new Set(effectiveSelected);
    const topItems = new Set<paper.Item>();
    for (const item of effectiveSelected) {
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
    const items = Array.from(topItems);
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

export function mirrorGroupAlongLine(p1: paper.Point, p2: paper.Point, layer?: paper.Layer): boolean {
  if (!paperScope || !paperScope.project) return false;
  const targetLayer = layer || (transformHooks.getActiveLayer ? transformHooks.getActiveLayer() : paperScope.project.activeLayer);
  if (!targetLayer) return false;

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  if (Math.hypot(dx, dy) < 0.001) return false;

  pushHistory();

  // Remove existing seam allowances in targetLayer before mirroring
  const existingSAs = targetLayer.getItems({ match: (i: paper.Item) => !!i.data?.isSeamAllowance });
  existingSAs.forEach(sa => sa.remove());

  const initialItemsToMirror = targetLayer.children.filter(child => child.name !== 'fabricBoundary' && !child.data?.isHelper);
  if (initialItemsToMirror.length === 0) return false;

  const angleRad = Math.atan2(dy, dx);
  const angleDeg = (angleRad * 180) / Math.PI;

  const reflectItem = (item: paper.Item) => {
    item.translate(new paperScope!.Point(-p1.x, -p1.y));
    item.rotate(-angleDeg, new paperScope!.Point(0, 0));
    item.scale(1, -1, new paperScope!.Point(0, 0));
    item.rotate(angleDeg, new paperScope!.Point(0, 0));
    item.translate(new paperScope!.Point(p1.x, p1.y));
  };

  // Find candidate perimeter paths across targetLayer (including inside groups)
  const candidatePaths = targetLayer.getItems({
    match: (item: paper.Item) =>
      (item.className === 'Path' || item.className === 'CompoundPath') &&
      item.name !== 'fabricBoundary' &&
      !item.data?.isHelper &&
      !item.data?.isGrainline &&
      !item.data?.isNotch &&
      !item.data?.isCenterLine &&
      !item.data?.isMirrorLine &&
      !item.data?.isSeamAllowance
  }) as (paper.Path | paper.CompoundPath)[];

  // Auto-close open paths whose endpoints meet
  candidatePaths.forEach(p => {
    if (p instanceof paperScope!.Path && !p.closed && p.segments.length > 2) {
      if (p.firstSegment.point.getDistance(p.lastSegment.point) < 5) {
        p.closed = true;
      }
    }
  });

  const mirrorSeg = new paperScope.Path.Line(p1, p2);
  let unitedPiece: paper.Item | null = null;
  const handledPathIds = new Set<number>();

  candidatePaths.forEach(path => {
    const isClosed = path instanceof paperScope!.Path ? path.closed : true;
    const touchesMirror =
      path.intersects(mirrorSeg) ||
      mirrorSeg.getIntersections(path).length > 0 ||
      path.bounds.intersects(mirrorSeg.bounds.expand(2));

    const clone = path.clone();
    reflectItem(clone);

    let united: paper.Item | null = null;
    if (touchesMirror && isClosed) {
      try {
        united = path.unite(clone, { insert: false });
      } catch (e) {
        // fallback to separate clone
      }
    }

    const unitedArea = united ? Math.abs((united as any).area || 0) : 0;
    if (united && (united instanceof paperScope!.Path || united instanceof paperScope!.CompoundPath) && unitedArea > 0) {
      let finalPath: paper.Item = united;
      if (united instanceof paperScope!.CompoundPath && (united as paper.CompoundPath).children.length === 1) {
        finalPath = (united as paper.CompoundPath).children[0];
      }

      const parent = path.parent || targetLayer;
      parent.addChild(finalPath);
      finalPath.strokeColor = path.strokeColor || new paperScope!.Color('#000000');
      finalPath.strokeWidth = path.strokeWidth || 1;
      finalPath.fillColor = path.fillColor;
      finalPath.data = { ...(path.data || {}), isMirrored: true };
      delete finalPath.data.seamAllowancePathId;
      delete finalPath.data.segmentOverrides;

      path.remove();
      clone.remove();
      unitedPiece = finalPath;
      handledPathIds.add(finalPath.id);
    } else {
      const parent = path.parent || targetLayer;
      parent.addChild(clone);
      clone.strokeColor = path.strokeColor || new paperScope!.Color('#000000');
      clone.strokeWidth = path.strokeWidth || 1;
      clone.fillColor = path.fillColor;
      clone.data = { ...(path.data || {}), isMirrored: true };
      handledPathIds.add(clone.id);
      if (!unitedPiece) unitedPiece = path;
    }
    handledPathIds.add(path.id);
  });

  mirrorSeg.remove();

  // Mirror any initial top-level items that were not candidate paths (e.g. grainlines, notches)
  initialItemsToMirror.forEach(child => {
    if (!handledPathIds.has(child.id) && !child.data?.isCenterLine && !child.data?.isMirrorLine) {
      const clone = child.clone();
      targetLayer.addChild(clone);
      reflectItem(clone);
    }
  });

  // Keep the mirror / fold line in the center so the user can see where the centre is
  const centerLine = new paperScope.Path.Line(p1, p2);
  centerLine.strokeColor = new paperScope.Color(EDIT_ANNOTATION_COLOR);
  centerLine.strokeWidth = 1;
  centerLine.strokeScaling = false;
  centerLine.dashArray = [6, 4];
  centerLine.data = { isCenterLine: true, isMirrorLine: true, isHelper: false };
  targetLayer.addChild(centerLine);

  transformHooks.clearPathHandles?.();
  // (Set inside callbacks, which TypeScript doesn't follow: it's an item or null here.)
  const united = unitedPiece as paper.Item | null;
  if (united) {
    paperScope.project.deselectAll();
    united.selected = true;
    if (united instanceof paperScope.Path) {
      setActiveSeamAllowancePath(united as paper.Path, -1);
    } else if (united instanceof paperScope.CompoundPath && (united as paper.CompoundPath).children.length > 0) {
      setActiveSeamAllowancePath((united as paper.CompoundPath).children[0] as paper.Path, -1);
    }
  }
  transformHooks.updatePathHandles?.();
  transformHooks.saveSettings?.();
  return true;
}

export function getSelectedOrActiveItems(): paper.Item[] {
  if (!paperScope || !paperScope.project) return [];
  const selected = paperScope.project.selectedItems.filter(
    (item) => item.name !== 'fabricBoundary' && !item.data?.isHelper
  );
  if (selected.length > 0) {
    const selectedSet = new Set(selected);
    const topItems = new Set<paper.Item>();
    for (const item of selected) {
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
    return Array.from(topItems);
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

export let internalClipboard: string[] = [];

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

function getUniqueLayerName(baseName: string): string {
  if (!paperScope || !paperScope.project) return baseName;
  const existing = new Set(paperScope.project.layers.map(l => l.name));
  if (!existing.has(baseName)) return baseName;
  let idx = 2;
  while (existing.has(`${baseName} (${idx})`)) {
    idx++;
  }
  return `${baseName} (${idx})`;
}

export function duplicateSelection(item?: paper.Item): paper.Item[] {
  if (!paperScope || !paperScope.project) return [];

  let sourceLayer: paper.Layer | null = null;
  if (item) {
    sourceLayer = item instanceof paperScope.Layer ? item : item.layer;
  }
  if (!sourceLayer || sourceLayer.name === 'Background') {
    const selectedLayers = transformHooks.getSelectedLayers ? transformHooks.getSelectedLayers() : [];
    sourceLayer = selectedLayers[0] || (transformHooks.getActiveLayer ? transformHooks.getActiveLayer() : null);
  }
  if (!sourceLayer || sourceLayer.name === 'Background') return [];

  const sourceItems = sourceLayer.children.filter(
    c => c.name !== 'fabricBoundary' && !c.data?.isHelper
  );
  if (sourceItems.length === 0) return [];

  const sourceBounds = getLayerContentBounds(sourceLayer);
  if (!sourceBounds) return [];

  pushHistory();
  paperScope.project.deselectAll();

  const newLayer = new paperScope.Layer();
  newLayer.name = getUniqueLayerName(`${sourceLayer.name || "Group"} Copy`);
  newLayer.activate();
  settings.activeLayerName = newLayer.name;

  const offsetDistance = 24;
  const pivot = sourceBounds.center;
  const shiftX = sourceBounds.width + offsetDistance;

  const duplicated: paper.Item[] = [];
  sourceItems.forEach(it => {
    const clone = it.clone({ insert: false });
    newLayer.addChild(clone);
    clone.scale(-1, 1, pivot);
    clone.translate(new paperScope!.Point(shiftX, 0));
    syncGrainlineDataInItem(clone);
    clone.selected = true;
    duplicated.push(clone);
  });

  transformHooks.clearPathHandles?.();
  transformHooks.updatePathHandles?.();
  transformHooks.saveSettings?.();
  return duplicated;
}

export function createLinkedMirror(item?: paper.Item): paper.Item | null {
  if (!paperScope || !paperScope.project) return null;

  let sourceLayer: paper.Layer | null = null;
  if (item) {
    sourceLayer = item instanceof paperScope.Layer ? item : item.layer;
  }
  if (!sourceLayer || sourceLayer.name === 'Background') {
    const selectedLayers = transformHooks.getSelectedLayers ? transformHooks.getSelectedLayers() : [];
    sourceLayer = selectedLayers[0] || (transformHooks.getActiveLayer ? transformHooks.getActiveLayer() : null);
  }
  if (!sourceLayer || sourceLayer.name === 'Background') return null;

  const sourceItems = sourceLayer.children.filter(
    c => c.name !== 'fabricBoundary' && !c.data?.isHelper
  );
  if (sourceItems.length === 0) return null;

  const sourceBounds = getLayerContentBounds(sourceLayer);
  if (!sourceBounds) return null;

  pushHistory();

  const newLayer = new paperScope.Layer();
  newLayer.name = getUniqueLayerName(`${sourceLayer.name || "Group"} Mirror`);
  newLayer.activate();
  settings.activeLayerName = newLayer.name;

  const offsetDistance = 24;
  const pivot = sourceBounds.center;
  const shiftX = sourceBounds.width + offsetDistance;

  let firstClone: paper.Item | null = null;

  sourceItems.forEach(target => {
    const linkedGroupId = 'link_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const clone = target.clone({ insert: false });
    newLayer.addChild(clone);

    clone.scale(-1, 1, pivot);
    clone.translate(new paperScope!.Point(shiftX, 0));
    syncGrainlineDataInItem(clone);

    target.data = { ...(target.data || {}), linkedGroupId, linkedPartnerId: clone.id, isLinkedOriginal: true };
    clone.data = { ...(clone.data || {}), linkedGroupId, linkedPartnerId: target.id, isLinkedClone: true };

    const isPath = (i: paper.Item) => i.className === 'Path' || i.className === 'CompoundPath';
    const targetPaths = isPath(target) ? [target as paper.Path] : (target.getItems({ match: isPath }) as paper.Path[]);
    const clonePaths = isPath(clone) ? [clone as paper.Path] : (clone.getItems({ match: isPath }) as paper.Path[]);
    for (let i = 0; i < Math.min(targetPaths.length, clonePaths.length); i++) {
      const p1 = targetPaths[i];
      const p2 = clonePaths[i];
      p1.data = { ...(p1.data || {}), linkedGroupId, linkedPartnerId: p2.id, isLinkedOriginal: true };
      p2.data = { ...(p2.data || {}), linkedGroupId, linkedPartnerId: p1.id, isLinkedClone: true };
    }

    if (!firstClone) firstClone = clone;
  });

  paperScope.project.deselectAll();
  if (firstClone) (firstClone as paper.Item).selected = true;

  transformHooks.clearPathHandles?.();
  transformHooks.updatePathHandles?.();
  transformHooks.saveSettings?.();
  return firstClone;
}

let isSyncingLinked = false;

export function syncLinkedPaths(sourcePath: paper.Path): boolean {
  if (isSyncingLinked || !paperScope || !sourcePath || !sourcePath.data?.linkedGroupId || !sourcePath.data?.linkedPartnerId) {
    return false;
  }

  const partner = paperScope.project.getItem({
    match: (i: paper.Item) => i.id === sourcePath.data.linkedPartnerId
  }) as paper.Path;

  if (!partner || (partner.className !== 'Path' && partner.className !== 'CompoundPath')) return false;

  isSyncingLinked = true;
  try {
    const partnerCenter = partner.bounds.center.clone();
    partner.segments = sourcePath.segments.map(seg => seg.clone());
    partner.closed = sourcePath.closed;
    partner.scale(-1, 1, partner.bounds.center);
    partner.position = partnerCenter;
    return true;
  } finally {
    isSyncingLinked = false;
  }
}

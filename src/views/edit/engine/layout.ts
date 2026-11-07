import paper from "paper";
import { paperScope, settings, type GrainlineArrowMode } from "./state";
import { pushHistory } from "./history";

export interface LayoutHooks {
  saveSettings?: () => void;
  getSelectedLayers?: () => paper.Layer[];
  isLayerLocked?: (layer: paper.Layer | null | undefined) => boolean;
  isLayerVisible?: (layer: paper.Layer | null | undefined) => boolean;
  syncGrainlineDataInItem?: (item: paper.Item) => void;
}

let layoutHooks: LayoutHooks = {};

export function setLayoutHooks(hooks: LayoutHooks) {
  layoutHooks = { ...layoutHooks, ...hooks };
}

export interface LayerGrainInfo {
  glGroup: paper.Group | null;
  arrows: GrainlineArrowMode;
  oneWayVector: paper.Point | null;
  axisAngle: number | null;
}

export function getLayerGrainInfo(layer: paper.Layer): LayerGrainInfo {
  if (!paperScope) return { glGroup: null, arrows: "both", oneWayVector: null, axisAngle: null };

  const gls = layer.getItems({
    match: (i: paper.Item) => !!i.data?.isGrainline
  }) as paper.Group[];

  const singleArrowItems = layer.getItems({
    match: (i: paper.Item) => i.data?.grainlineArrows === "start" || i.data?.grainlineArrows === "end"
  }) as paper.Group[];

  if (gls.length === 0 && singleArrowItems.length === 0) {
    return { glGroup: null, arrows: "both", oneWayVector: null, axisAngle: null };
  }

  const primaryGl = gls.find(g => g.data?.grainlineArrows === "start" || g.data?.grainlineArrows === "end") || gls[0] || singleArrowItems[0];
  const line = primaryGl.children.find(c => c.className === 'Path') as paper.Path;
  const startPt: paper.Point | undefined = (line && line.segments.length >= 2) ? line.firstSegment.point : primaryGl.data?.startPt;
  const endPt: paper.Point | undefined = (line && line.segments.length >= 2) ? line.lastSegment.point : primaryGl.data?.endPt;

  if (!startPt || !endPt) {
    return { glGroup: primaryGl, arrows: "both", oneWayVector: null, axisAngle: null };
  }

  primaryGl.data.startPt = startPt.clone();
  primaryGl.data.endPt = endPt.clone();

  const arrows: GrainlineArrowMode = primaryGl.data?.grainlineArrows || "both";
  const dir = endPt.subtract(startPt);

  let oneWayVector: paper.Point | null = null;
  const oneWayItem = singleArrowItems[0] || ((arrows === "start" || arrows === "end") ? primaryGl : null);
  if (oneWayItem) {
    const owLine = oneWayItem.children.find(c => c.className === 'Path') as paper.Path;
    const sPt: paper.Point | undefined = (owLine && owLine.segments.length >= 2) ? owLine.firstSegment.point : oneWayItem.data?.startPt;
    const ePt: paper.Point | undefined = (owLine && owLine.segments.length >= 2) ? owLine.lastSegment.point : oneWayItem.data?.endPt;
    if (sPt && ePt) {
      oneWayVector = oneWayItem.data?.grainlineArrows === "start" ? sPt.subtract(ePt) : ePt.subtract(sPt);
    }
  }

  return {
    glGroup: primaryGl,
    arrows: oneWayVector ? (oneWayItem?.data?.grainlineArrows || arrows) : arrows,
    oneWayVector,
    axisAngle: dir.angle
  };
}

export function rotateLayerItems(layer: paper.Layer, angleDeg: number, pivot?: paper.Point) {
  if (!paperScope || Math.abs(angleDeg) < 1e-4) return;
  const realChildren = layer.children.filter(c => c.name !== 'fabricBoundary' && !c.data?.isHelper);
  if (realChildren.length === 0) return;

  let center = pivot;
  if (!center) {
    let bounds = realChildren[0].bounds.clone();
    for (let i = 1; i < realChildren.length; i++) {
      bounds = bounds.unite(realChildren[i].bounds);
    }
    center = bounds.center;
  }

  realChildren.forEach(child => {
    child.rotate(angleDeg, center!);
    layoutHooks.syncGrainlineDataInItem?.(child);
  });
}

export function translateLayerItems(layer: paper.Layer, delta: paper.Point) {
  if (!paperScope || (Math.abs(delta.x) < 1e-4 && Math.abs(delta.y) < 1e-4)) return;
  const realChildren = layer.children.filter(c => c.name !== 'fabricBoundary' && !c.data?.isHelper);
  realChildren.forEach(child => {
    child.translate(delta);
    layoutHooks.syncGrainlineDataInItem?.(child);
  });
}

export function getLayerContentBounds(layer: paper.Layer): paper.Rectangle | null {
  if (!paperScope || layer.visible === false) return null;
  const realChildren = layer.children.filter(c => c.name !== 'fabricBoundary' && !c.data?.isHelper && c.visible !== false);
  if (realChildren.length === 0) return null;
  let bounds: paper.Rectangle | null = null;
  for (let i = 0; i < realChildren.length; i++) {
    const b = realChildren[i].bounds;
    if (b && isFinite(b.x) && isFinite(b.y) && isFinite(b.width) && isFinite(b.height) && (b.width > 0 || b.height > 0)) {
      bounds = bounds ? bounds.unite(b) : b.clone();
    }
  }
  return bounds;
}

export function snapLayerToGrain(layer: paper.Layer): { hasOneWayArrow: boolean } {
  const info = getLayerGrainInfo(layer);
  if (info.axisAngle === null) return { hasOneWayArrow: false };

  const crossAxis = settings.fabricDimensions.crossGrainAxis || "width";
  if (info.oneWayVector) {
    const currentArrowAngle = info.oneWayVector.angle;
    const targetAngle = 90;
    let delta = targetAngle - currentArrowAngle;
    while (delta > 180) delta -= 360;
    while (delta < -180) delta += 360;
    rotateLayerItems(layer, delta);
    return { hasOneWayArrow: true };
  }

  const targetAxisAngle = crossAxis === "width" ? 90 : 0;
  let delta = targetAxisAngle - info.axisAngle;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;

  if (!settings.fabricDimensions.directional) {
    if (delta > 90) delta -= 180;
    if (delta < -90) delta += 180;
  }

  rotateLayerItems(layer, delta);
  return { hasOneWayArrow: false };
}

export function snapSelectedPiecesToGrain() {
  if (!paperScope || !paperScope.project) return;
  const targetLayers = layoutHooks.getSelectedLayers ? layoutHooks.getSelectedLayers() : [];
  if (targetLayers.length === 0) return;
  pushHistory();
  targetLayers.forEach(layer => snapLayerToGrain(layer));
  layoutHooks.saveSettings?.();
}

export interface AutofitResult {
  placedCount: number;
  unplacedNames: string[];
  usedWidthPx: number;
  usedLengthPx: number;
}

export function autofitPieces(): AutofitResult {
  if (!paperScope || !paperScope.project) {
    return { placedCount: 0, unplacedNames: [], usedWidthPx: 0, usedLengthPx: 0 };
  }

  const layers = paperScope.project.layers.filter(
    l => l.name !== 'Background' &&
    (layoutHooks.isLayerVisible ? layoutHooks.isLayerVisible(l) : l.visible !== false) &&
    !(layoutHooks.isLayerLocked ? layoutHooks.isLayerLocked(l) : l.locked) &&
    l.children.some(c => c.name !== 'fabricBoundary' && !c.data?.isHelper && c.visible !== false)
  );

  if (layers.length === 0 || settings.fabricDimensions.width <= 0 || settings.fabricDimensions.length <= 0) {
    return { placedCount: 0, unplacedNames: layers.map(l => l.name), usedWidthPx: 0, usedLengthPx: 0 };
  }

  pushHistory();

  const unit = settings.fabricDimensions.unit || "in";
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const fabricW = Math.max(1, settings.fabricDimensions.width * ppi);
  const fabricH = Math.max(1, settings.fabricDimensions.length * ppi);
  const gapVal = settings.fabricDimensions.gap ?? (unit === "in" ? 0.25 : 0.6);
  const gapPx = Math.max(0, gapVal * ppi);
  const isDirectional = !!settings.fabricDimensions.directional;

  interface PieceCandidate {
    layer: paper.Layer;
    allow180: boolean;
    area: number;
  }

  const pieces: PieceCandidate[] = [];
  for (const layer of layers) {
    const { hasOneWayArrow } = snapLayerToGrain(layer);
    const bounds = getLayerContentBounds(layer);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) continue;

    const allow180 = !hasOneWayArrow && !isDirectional;
    pieces.push({
      layer,
      allow180,
      area: bounds.width * bounds.height
    });
  }

  pieces.sort((a, b) => b.area - a.area);

  const maxDim = Math.max(fabricW, fabricH, 960);
  const cellPx = Math.max(4, Math.ceil(maxDim / 260));
  const gridW = Math.max(1, Math.floor(fabricW / cellPx));
  const gridH = Math.max(1, Math.floor(fabricH / cellPx));
  const padCells = Math.ceil((gapPx / 2) / cellPx);

  const fabricGrid = new Uint8Array(gridW * gridH);

  const buildMask = (layer: paper.Layer): {
    mask: Uint8Array;
    mw: number;
    mh: number;
    bounds: paper.Rectangle;
  } => {
    const bounds = getLayerContentBounds(layer)!;
    const rawW = Math.max(1, Math.ceil(bounds.width / cellPx));
    const rawH = Math.max(1, Math.ceil(bounds.height / cellPx));
    const mw = rawW + padCells * 2;
    const mh = rawH + padCells * 2;
    const mask = new Uint8Array(mw * mh);

    const closedPaths = layer.getItems({
      match: (item: paper.Item) =>
        (item.className === 'Path' || item.className === 'CompoundPath') &&
        item.name !== 'fabricBoundary' &&
        !item.data?.isHelper &&
        !item.data?.isGrainline &&
        !item.data?.isNotch &&
        !item.data?.isCenterLine &&
        !item.data?.isMirrorLine &&
        ((item as paper.Path).closed || Math.abs((item as any).area || 0) > 100)
    }) as paper.PathItem[];

    if (closedPaths.length === 0) {
      mask.fill(1);
      return { mask, mw, mh, bounds };
    }

    for (let r = 0; r < rawH; r++) {
      const py = bounds.top + (r + 0.5) * cellPx;
      for (let c = 0; c < rawW; c++) {
        const px = bounds.left + (c + 0.5) * cellPx;
        const pt = new paperScope!.Point(px, py);
        let occupied = false;
        for (const p of closedPaths) {
          if (p.bounds.contains(pt) && p.contains(pt)) {
            occupied = true;
            break;
          }
        }
        if (occupied) {
          const dilate = padCells + 1;
          const rMin = Math.max(0, r + padCells - dilate);
          const rMax = Math.min(mh - 1, r + padCells + dilate);
          const cMin = Math.max(0, c + padCells - dilate);
          const cMax = Math.min(mw - 1, c + padCells + dilate);
          for (let dr = rMin; dr <= rMax; dr++) {
            const rowOff = dr * mw;
            for (let dc = cMin; dc <= cMax; dc++) {
              mask[rowOff + dc] = 1;
            }
          }
        }
      }
    }

    let anyMarked = false;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) { anyMarked = true; break; }
    }
    if (!anyMarked) {
      mask.fill(1);
    }

    return { mask, mw, mh, bounds };
  };

  const rotateMask180 = (mask: Uint8Array, mw: number, mh: number): Uint8Array => {
    const rotated = new Uint8Array(mw * mh);
    const len = mw * mh;
    for (let i = 0; i < len; i++) {
      rotated[len - 1 - i] = mask[i];
    }
    return rotated;
  };

  const findBestSpot = (mask: Uint8Array, mw: number, mh: number): { gx: number; gy: number; score: number } | null => {
    if (mw > gridW || mh > gridH) return null;
    const maxGx = gridW - mw;
    const maxGy = gridH - mh;

    for (let gy = 0; gy <= maxGy; gy++) {
      for (let gx = 0; gx <= maxGx; gx++) {
        let collision = false;
        for (let r = 0; r < mh && !collision; r++) {
          const mOff = r * mw;
          const fOff = (gy + r) * gridW + gx;
          for (let c = 0; c < mw; c++) {
            if (mask[mOff + c] && fabricGrid[fOff + c]) {
              collision = true;
              break;
            }
          }
        }
        if (!collision) {
          return { gx, gy, score: gy * gridW + gx };
        }
      }
    }
    return null;
  };

  const stampMask = (mask: Uint8Array, mw: number, mh: number, gx: number, gy: number) => {
    for (let r = 0; r < mh; r++) {
      const mOff = r * mw;
      const fOff = (gy + r) * gridW + gx;
      for (let c = 0; c < mw; c++) {
        if (mask[mOff + c]) {
          fabricGrid[fOff + c] = 1;
        }
      }
    }
  };

  let placedCount = 0;
  const unplacedNames: string[] = [];
  let maxRightPx = 0;
  let maxBottomPx = 0;
  let overflowCursorY = gapPx;

  for (const piece of pieces) {
    const { mask: mask0, mw, mh, bounds } = buildMask(piece.layer);
    const spot0 = findBestSpot(mask0, mw, mh);

    let chosenSpot = spot0;
    let chosenMask = mask0;
    let rotated180 = false;

    if (piece.allow180) {
      const mask180 = rotateMask180(mask0, mw, mh);
      const spot180 = findBestSpot(mask180, mw, mh);
      if (spot180 && (!chosenSpot || spot180.score < chosenSpot.score)) {
        chosenSpot = spot180;
        chosenMask = mask180;
        rotated180 = true;
      }
    }

    if (chosenSpot) {
      if (rotated180) {
        rotateLayerItems(piece.layer, 180, bounds.center);
      }
      const newBounds = getLayerContentBounds(piece.layer)!;
      const targetX = (chosenSpot.gx + padCells) * cellPx;
      const targetY = (chosenSpot.gy + padCells) * cellPx;
      translateLayerItems(piece.layer, new paperScope.Point(targetX - newBounds.left, targetY - newBounds.top));
      stampMask(chosenMask, mw, mh, chosenSpot.gx, chosenSpot.gy);
      placedCount++;
      maxRightPx = Math.max(maxRightPx, targetX + newBounds.width);
      maxBottomPx = Math.max(maxBottomPx, targetY + newBounds.height);
    } else {
      unplacedNames.push(piece.layer.name || "Piece");
      const newBounds = getLayerContentBounds(piece.layer)!;
      const targetX = fabricW + gapPx + 24;
      const targetY = overflowCursorY;
      translateLayerItems(piece.layer, new paperScope.Point(targetX - newBounds.left, targetY - newBounds.top));
      overflowCursorY += newBounds.height + gapPx + 16;
    }
  }

  layoutHooks.saveSettings?.();
  return {
    placedCount,
    unplacedNames,
    usedWidthPx: maxRightPx,
    usedLengthPx: maxBottomPx
  };
}

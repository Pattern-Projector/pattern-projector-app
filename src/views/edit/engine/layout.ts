import { paperScope, settings, isLayoutCopy, type GrainlineArrowMode } from "./state";
import { pushHistory } from "./history";
import type { CutChoice } from "./layout-copies";

interface LayoutHooks {
  /** How a piece is cut, and its fold line (layout-copies.ts, which uses this module). */
  getCutChoice?: (layer: paper.Layer) => CutChoice;
  getFoldEdge?: (layer: paper.Layer) => { a: paper.Point; b: paper.Point } | null;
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

interface LayerGrainInfo {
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

function isInGrainline(item: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur.className !== "Layer"; cur = cur.parent) {
    if (cur.data?.isGrainline) return true;
  }
  return false;
}

/**
 * A piece's shapes, as paths: its paths, and its shapes (an SVG <rect> or <ellipse> comes in as
 * a Shape: `path` is a stand-in for it, not in the project). Not the lines of a grainline (its
 * arrowheads aren't the piece's shape) or what's only on screen.
 */
export function getPieceShapes(root: paper.Item): { item: paper.Item; path: paper.PathItem }[] {
  const items = root.getItems({
    match: (item: paper.Item) =>
      (item.className === "Path" || item.className === "CompoundPath" || item.className === "Shape") &&
      item.name !== "fabricBoundary" &&
      !item.data?.isHelper &&
      !isInGrainline(item),
  });
  return items.map((item) => ({ item, path: item.className === "Shape" ? shapeAsPath(item as paper.Shape) : (item as paper.PathItem) }));
}

/** A Shape as a path where it is (a Shape keeps its position in its matrix). */
function shapeAsPath(shape: paper.Shape): paper.Path {
  const path = shape.toPath(false);
  path.applyMatrix = true;
  return path;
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

/**
 * The fabric, in pattern units from its top left: the part pieces go on (folded along the grain,
 * the half next to the fold, which is the left side with the grain down the length, or the top
 * with it across), its full width, and the space between pieces. Null with no fabric size.
 */
export function getFabricArea(): { width: number; length: number; fullWidth: number; fullLength: number; foldSide: "left" | "top" | null; gap: number; ppi: number } | null {
  const fab = settings.fabricDimensions;
  if (!(fab.width > 0 && fab.length > 0)) return null;
  const ppi = fab.unit === "cm" ? 96 / 2.54 : 96;
  const fullWidth = fab.width * ppi;
  const fullLength = fab.length * ppi;
  const foldSide = fab.folded ? ((fab.crossGrainAxis || "width") === "width" ? "left" : "top") : null;
  return {
    width: foldSide === "left" ? fullWidth / 2 : fullWidth,
    length: foldSide === "top" ? fullLength / 2 : fullLength,
    fullWidth,
    fullLength,
    foldSide,
    gap: Math.max(0, (fab.gap ?? (fab.unit === "cm" ? 0.6 : 0.25)) * ppi),
    ppi,
  };
}

/** The layers laid out: the pieces shown and not locked, and Lay out's copies. */
function layoutLayers(): paper.Layer[] {
  return paperScope?.project?.layers.filter(
    l => l.name !== 'Background' &&
    (layoutHooks.isLayerVisible ? layoutHooks.isLayerVisible(l) : l.visible !== false) &&
    !(layoutHooks.isLayerLocked ? layoutHooks.isLayerLocked(l) : l.locked) &&
    l.children.some(c => c.name !== 'fabricBoundary' && !c.data?.isHelper && c.visible !== false)
  ) ?? [];
}

function cutChoiceOf(layer: paper.Layer): CutChoice {
  const piece = isLayoutCopy(layer)
    ? paperScope!.project.layers.find((l) => l.name === layer.data.layoutCopyOf && !isLayoutCopy(l))
    : layer;
  return piece && layoutHooks.getCutChoice ? layoutHooks.getCutChoice(piece) : "one";
}

/**
 * How the layout uses the fabric, from where the pieces are now: the length used (to the bottom
 * of the lowest piece on it) and left, in the fabric's unit, and the pieces to cut that aren't
 * all on it. Null with no fabric size, or no piece on it yet.
 */
export function getLayoutSummary(): { usedLength: number; leftLength: number; offNames: string[] } | null {
  const area = getFabricArea();
  if (!area) return null;
  const fabric = new paperScope!.Rectangle(0, 0, area.width, area.length).expand(1);
  let usedPx = 0;
  let anyOn = false;
  const offNames: string[] = [];
  for (const layer of layoutLayers()) {
    if (cutChoiceOf(layer) === "skip") continue;
    const b = getLayerContentBounds(layer);
    if (!b) continue;
    if (fabric.contains(b)) {
      anyOn = true;
      usedPx = Math.max(usedPx, b.bottom);
    } else {
      offNames.push(layer.name);
    }
  }
  if (!anyOn) return null;
  const round = (px: number) => Math.round((px / area.ppi) * 10) / 10;
  return { usedLength: round(usedPx), leftLength: round(Math.max(0, area.length - usedPx)), offNames };
}

/** Moves a piece beside the fabric, below anything already there (a piece left out). */
export function moveOffFabric(layer: paper.Layer) {
  const area = getFabricArea();
  const b = getLayerContentBounds(layer);
  if (!area || !b || !paperScope) return;
  const besideX = area.fullWidth + area.gap + 24;
  let y = area.gap;
  for (const other of layoutLayers()) {
    if (other === layer) continue;
    const ob = getLayerContentBounds(other);
    if (ob && ob.left >= area.fullWidth) y = Math.max(y, ob.bottom + area.gap + 16);
  }
  translateLayerItems(layer, new paperScope.Point(besideX - b.left, y - b.top));
}

interface AutofitResult {
  placedCount: number;
  unplacedNames: string[];
  /** Pieces cut on the fold that couldn't be turned to lie against the fabric's fold. */
  notOnFoldNames?: string[];
  usedWidthPx: number;
  usedLengthPx: number;
}

/**
 * Turns a piece cut on the fold so its fold line lies along the fabric's fold (the left side or
 * the top) with the piece beside it. A quarter turn at most to line it up, and a half turn to
 * bring the piece to the right side if `allow180`. Returns false when it can't.
 */
function turnFoldToSide(layer: paper.Layer, side: "left" | "top", allow180: boolean): boolean {
  const fold = () => layoutHooks.getFoldEdge?.(layer) ?? null;
  const edge = fold();
  if (!edge) return false;
  let delta = (side === "left" ? 90 : 0) - edge.b.subtract(edge.a).angle;
  delta = ((delta % 180) + 180) % 180;
  if (delta > 90) delta -= 180;
  // A fold is usually along the grain, so this is usually nothing once the piece is on grain.
  if (Math.abs(delta) > 0.01) rotateLayerItems(layer, delta);
  const lined = fold();
  const bounds = getLayerContentBounds(layer);
  if (!lined || !bounds) return false;
  const pieceIsBeside = side === "left" ? bounds.center.x >= lined.a.x : bounds.center.y >= lined.a.y;
  if (!pieceIsBeside) {
    if (!allow180) return false;
    rotateLayerItems(layer, 180, bounds.center);
  }
  return true;
}

export function autofitPieces(): AutofitResult {
  if (!paperScope || !paperScope.project) {
    return { placedCount: 0, unplacedNames: [], usedWidthPx: 0, usedLengthPx: 0 };
  }

  const layers = layoutLayers();
  const area = getFabricArea();
  if (layers.length === 0 || !area) {
    return { placedCount: 0, unplacedNames: layers.map(l => l.name), usedWidthPx: 0, usedLengthPx: 0 };
  }

  pushHistory();

  const fabricW = Math.max(1, area.fullWidth);
  const fabricH = Math.max(1, area.fullLength);
  const gapPx = area.gap;
  const isDirectional = !!settings.fabricDimensions.directional;

  interface PieceCandidate {
    layer: paper.Layer;
    allow180: boolean;
    /** Against the fabric's fold (folded fabric), its fold line on the fold. */
    onFold: boolean;
    area: number;
  }

  // Folded fabric: the pieces go on the half next to the fold.
  const folded = area.foldSide !== null;
  const foldSide = area.foldSide ?? "left";
  const usableW = Math.max(1, area.width);
  const usableH = Math.max(1, area.length);

  const pieces: PieceCandidate[] = [];
  const skipped: paper.Layer[] = [];
  const notOnFoldNames: string[] = [];
  for (const layer of layers) {
    const cut = cutChoiceOf(layer);
    if (cut === "skip") {
      skipped.push(layer);
      continue;
    }
    const { hasOneWayArrow } = snapLayerToGrain(layer);
    const allow180 = !hasOneWayArrow && !isDirectional;
    const wantsFold = folded && (cut === "fold" || cut === "pairFold");
    const onFold = wantsFold && turnFoldToSide(layer, foldSide, allow180);
    if (wantsFold && !onFold) notOnFoldNames.push(layer.name);
    const bounds = getLayerContentBounds(layer);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) continue;

    pieces.push({
      layer,
      allow180: allow180 && !onFold,
      onFold,
      area: bounds.width * bounds.height
    });
  }

  // Pieces on the fold first: they can only go along it.
  pieces.sort((a, b) => Number(b.onFold) - Number(a.onFold) || b.area - a.area);

  const maxDim = Math.max(fabricW, fabricH, 960);
  const cellPx = Math.max(4, Math.ceil(maxDim / 260));
  const gridW = Math.max(1, Math.floor(usableW / cellPx));
  const gridH = Math.max(1, Math.floor(usableH / cellPx));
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

    const closedPaths = getPieceShapes(layer)
      .filter(({ item, path }) =>
        !item.data?.isNotch &&
        !item.data?.isCenterLine &&
        !item.data?.isMirrorLine &&
        ((path as paper.Path).closed || Math.abs((path as paper.Path).area || 0) > 100))
      .map(({ path }) => path);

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

  /** The first free spot, top to bottom; a piece on the fold only along the fold. */
  const findBestSpot = (mask: Uint8Array, mw: number, mh: number, onFold = false): { gx: number; gy: number; score: number } | null => {
    if (mw > gridW || mh > gridH) return null;
    const maxGx = onFold && foldSide === "left" ? 0 : gridW - mw;
    const maxGy = onFold && foldSide === "top" ? 0 : gridH - mh;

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
    const spot0 = findBestSpot(mask0, mw, mh, piece.onFold);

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
      // On the fold, the piece's fold line goes right on the fabric's fold, with no gap.
      const targetX = piece.onFold && foldSide === "left" ? 0 : (chosenSpot.gx + padCells) * cellPx;
      const targetY = piece.onFold && foldSide === "top" ? 0 : (chosenSpot.gy + padCells) * cellPx;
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

  // Pieces left out go beside the fabric, out of the way.
  for (const layer of skipped) {
    const b = getLayerContentBounds(layer);
    if (!b) continue;
    translateLayerItems(layer, new paperScope.Point(fabricW + gapPx + 24 - b.left, overflowCursorY - b.top));
    overflowCursorY += b.height + gapPx + 16;
  }

  layoutHooks.saveSettings?.();
  return {
    placedCount,
    unplacedNames,
    notOnFoldNames,
    usedWidthPx: maxRightPx,
    usedLengthPx: maxBottomPx
  };
}

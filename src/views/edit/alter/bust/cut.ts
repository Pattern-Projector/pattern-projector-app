import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { alterState } from "../state";
import { getUpperOutlines, joinBoundaryPaths, resetAlteredLayer, splitPathAtCrossings, isGrainPart } from "../utils";
import { drawSlashHelpers } from "../slash-spread";
import { bustFrame, getBustVariant } from "./variants";

function isOutlinePath(p: paper.Path, mainPath: paper.Path | undefined): boolean {
  if (!mainPath) return false;
  if (p === mainPath) return true;
  const pData = p.data || {};
  const mData = mainPath.data || {};
  if (
    (mData.seamLinkId && pData.seamLinkId === mData.seamLinkId) ||
    pData.seamAllowancePathId === mainPath.id ||
    mData.seamAllowancePathId === p.id ||
    pData.sourcePathId === mainPath.id ||
    mData.sourcePathId === p.id
  ) {
    return true;
  }
  return (
    p.closed &&
    mainPath.bounds.width > 0 &&
    mainPath.bounds.height > 0 &&
    p.bounds.width >= mainPath.bounds.width * 0.55 &&
    p.bounds.height >= mainPath.bounds.height * 0.55
  );
}

function tagSplitPiece(
  piece: paper.Path,
  origData: Record<string, unknown>,
  origDash: number[],
  outlineIdx: number | undefined,
  isWaistHem = false
) {
  piece.data = {
    ...origData,
    ...(piece.data || {}),
    bustOrigDash: origDash,
    ...(outlineIdx !== undefined ? { bustOutlineIdx: outlineIdx } : {}),
    ...(isWaistHem ? { isWaistHem: true } : {}),
  };
}

function splitPathBetweenLocations(
  scope: paper.PaperScope,
  path: paper.Path,
  offset1: number,
  pt2: paper.Point
): paper.Path[] {
  path.splitAt(offset1);
  const loc2OnOpen = path.getNearestLocation(pt2);
  let part2: paper.Path | null = null;
  if (loc2OnOpen && loc2OnOpen.offset > 0.01 && loc2OnOpen.offset < path.length - 0.01) {
    part2 = path.splitAt(loc2OnOpen.offset);
  }
  const pieces = [path, part2].filter((p): p is paper.Path => Boolean(p));
  for (const piece of pieces) {
    if (piece.firstSegment) piece.firstSegment.handleIn = new scope.Point(0, 0);
    if (piece.lastSegment) piece.lastSegment.handleOut = new scope.Point(0, 0);
  }
  return pieces;
}

export function performWaistCut(p1: paper.Point, p2: paper.Point, drawHelpers = false) {
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;

  alterState.waistCutStart = p1.clone();
  alterState.waistCutEnd = p2.clone();
  if (alterState.bustTemplate) {
    alterState.bustTemplate.waistSlashStart = p1.clone();
    alterState.bustTemplate.waistSlashEnd = p2.clone();
  }

  const vLine = p2.subtract(p1);
  if (vLine.length < 1e-4) return;

  // Below the waist: away from the bust point (the template can be on its side), or down.
  let normal = new paper.Point(vLine.y, -vLine.x).normalize();
  const apex = alterState.bustTemplate?.apex;
  if (apex ? normal.dot(apex.subtract(p1)) > 0 : normal.y < 0) normal = normal.multiply(-1);

  const { origLayer, alteredLayer } = resetAlteredLayer();
  if (origLayer && alteredLayer) joinBoundaryPaths(alteredLayer);

  const layer = alteredLayer || Engine.paperScope.project.activeLayer;

  const pathsToProcess: paper.Path[] = [];
  const rawItems = layer.getItems({
    match: (i: paper.Item) =>
      !i.data?.isHelper &&
      i.name !== "fabricBoundary" &&
      i.className !== "Layer" &&
      !isGrainPart(i) &&
      (i.className === "Path" || i.className === "Shape" || i.className === "CompoundPath"),
  });

  for (const item of rawItems) {
    if (item.className === "Shape") {
      const converted = (item as paper.Shape).toPath(false);
      item.remove();
      layer.addChild(converted);
      pathsToProcess.push(converted);
    } else if (item.className === "CompoundPath") {
      const strokeColor = item.strokeColor;
      const strokeWidth = item.strokeWidth;
      const strokeScaling = item.strokeScaling;
      const fillColor = item.fillColor;
      const children = [...(item as paper.CompoundPath).children];
      item.remove();
      for (const ch of children) {
        if (ch.className === "Path") {
          if (!ch.strokeColor && strokeColor) ch.strokeColor = strokeColor.clone();
          if (ch.strokeWidth === undefined && strokeWidth !== undefined) ch.strokeWidth = strokeWidth;
          if (ch.strokeScaling === undefined && strokeScaling !== undefined) ch.strokeScaling = strokeScaling;
          if (!ch.fillColor && fillColor) ch.fillColor = fillColor.clone();
          layer.addChild(ch);
          pathsToProcess.push(ch as paper.Path);
        }
      }
    } else if (item.className === "Path") {
      pathsToProcess.push(item as paper.Path);
    }
  }

  for (const p of pathsToProcess) {
    p.visible = true;
    p.data = {
      ...(p.data || {}),
      bustOrigDash: Array.isArray(p.dashArray) ? [...p.dashArray] : [],
    };
    if (!p.strokeColor) {
      p.strokeColor = new scope.Color("#000000");
      p.strokeWidth = 1;
    }
  }

  const upperItems: paper.Item[] = [];
  const lowerItems: paper.Item[] = [];

  const isLower = (center: paper.Point) => {
    return center.subtract(p1).dot(normal) > 0;
  };

  // One set as the cutting line comes first (without a seam allowance added round it).
  const setLine = pathsToProcess.some((p) => p.data?.isSeamAllowance) ? null : pathsToProcess.find((p) => p.data?.isCuttingLine);
  const sortedByArea = [...pathsToProcess].sort(
    (a, b) => Number(b === setLine) - Number(a === setLine) || b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height
  );
  const mainPath = sortedByArea[0];
  const outlinePaths = sortedByArea.filter((p) => isOutlinePath(p, mainPath));
  const outlineIndexByPath = new Map<paper.Path, number>();
  outlinePaths.forEach((p, idx) => {
    outlineIndexByPath.set(p, idx);
    p.data = { ...(p.data || {}), bustOutlineIdx: idx };
  });

  // Skip groups that already contain processed paths so their children aren't moved twice.
  const processedAncestors = new Set<paper.Item>();
  for (const p of pathsToProcess) {
    let cur = p.parent;
    while (cur && cur !== layer) {
      processedAncestors.add(cur);
      cur = cur.parent;
    }
  }

  const otherItems = layer.getItems({
    match: (i: paper.Item) =>
      !i.data?.isHelper &&
      i.name !== "fabricBoundary" &&
      i.className !== "Layer" &&
      // The grainline goes with the marks, in one piece.
      (i.data?.isGrainline || (!isGrainPart(i) && i.className !== "Path" && i.className !== "Shape" && i.className !== "CompoundPath")) &&
      !processedAncestors.has(i) &&
      (i.parent === layer || (!!i.parent && processedAncestors.has(i.parent))),
  });

  if (alterState.bustEndsAtWaist) {
    const splitPaths = new Set<paper.Path>();
    const cfDown = alterState.bustTemplate ? bustFrame(alterState.bustTemplate).cfDown : new scope.Point(0, 1);
    const minAlongCf = (path: paper.Path) =>
      Math.min(...path.segments.map((s) => s.point.dot(cfDown)));
    const secReach = Math.max(SNAP_REACH_PX / (Engine.settings?.zoom || 1), 90);

    for (const outline of outlinePaths) {
      const outlineIdx = outlineIndexByPath.get(outline)!;
      const origData = { ...(outline.data || {}) };
      const origDash = Array.isArray(origData.bustOrigDash) ? [...(origData.bustOrigDash as number[])] : [];
      const maxReach = outlineIdx === 0 ? SNAP_REACH_PX / (Engine.settings?.zoom || 1) : secReach;
      const loc1 = outline.getNearestLocation(p1);
      const loc2 = outline.getNearestLocation(p2);
      if (
        outline.closed &&
        loc1 &&
        loc2 &&
        loc1.point.getDistance(p1) <= maxReach &&
        loc2.point.getDistance(p2) <= maxReach &&
        loc1.point.getDistance(loc2.point) > 1
      ) {
        const pieces = splitPathBetweenLocations(scope, outline, loc1.offset, loc2.point.clone());
        for (const piece of pieces) {
          tagSplitPiece(piece, origData, origDash, outlineIdx);
        }
        if (pieces.length === 2) {
          const [upperArc, waistArc] =
            minAlongCf(pieces[0]) <= minAlongCf(pieces[1]) ? [pieces[0], pieces[1]] : [pieces[1], pieces[0]];
          waistArc.data = { ...(waistArc.data || {}), isWaistHem: true };
          upperItems.push(upperArc);
          lowerItems.push(waistArc);
          splitPaths.add(outline);
        } else {
          upperItems.push(...pieces);
          splitPaths.add(outline);
        }
      }
    }
    for (const path of pathsToProcess) {
      if (splitPaths.has(path)) continue;
      upperItems.push(path);
    }
    for (const item of otherItems) {
      upperItems.push(item);
    }
  } else {
    const extendedLine = new scope.Path.Line(
      p1.subtract(vLine.normalize(10000)),
      p2.add(vLine.normalize(10000))
    );

    for (const path of pathsToProcess) {
      const outlineIdx = outlineIndexByPath.get(path);
      const origData = { ...(path.data || {}) };
      const origDash = Array.isArray(origData.bustOrigDash) ? [...(origData.bustOrigDash as number[])] : [];

      let intersections = path.getIntersections(extendedLine);
      if (intersections.length === 0) {
        if (isLower(path.bounds.center)) lowerItems.push(path);
        else upperItems.push(path);
        continue;
      }

      if (path.closed) {
        const distinctIx: paper.CurveLocation[] = [];
        for (const ix of intersections) {
          if (!distinctIx.some((d) => d.point.getDistance(ix.point) < 1)) {
            distinctIx.push(ix);
          }
        }

        if (distinctIx.length >= 2) {
          const pieces = splitPathBetweenLocations(scope, path, distinctIx[0].offset, distinctIx[1].point.clone());
          for (const piece of pieces) {
            tagSplitPiece(piece, origData, origDash, outlineIdx);
            if (isLower(piece.bounds.center)) {
              lowerItems.push(piece);
            } else {
              upperItems.push(piece);
            }
          }
          continue;
        } else {
          path.splitAt(intersections[0].offset);
          intersections = path.getIntersections(extendedLine);
        }
      }

      for (const piece of splitPathAtCrossings(path, intersections)) {
        if (piece.firstSegment) piece.firstSegment.handleIn = new scope.Point(0, 0);
        if (piece.lastSegment) piece.lastSegment.handleOut = new scope.Point(0, 0);
        tagSplitPiece(piece, origData, origDash, outlineIdx);
        if (isLower(piece.bounds.center)) {
          lowerItems.push(piece);
        } else {
          upperItems.push(piece);
        }
      }
    }

    extendedLine.remove();

    for (const item of otherItems) {
      if (isLower(item.bounds.center)) {
        lowerItems.push(item);
      } else {
        upperItems.push(item);
      }
    }
  }

  const restoreOrigDash = (item: paper.Item) => {
    if (item instanceof scope.Path) {
      item.dashArray = Array.isArray(item.data?.bustOrigDash) ? [...(item.data.bustOrigDash as number[])] : [];
    }
  };

  for (const item of lowerItems) {
    if (item.data?.isWaistHem) {
      item.visible = true;
      item.opacity = 1.0;
      restoreOrigDash(item);
    } else {
      item.opacity = 0.35;
      if (item instanceof scope.Path) {
        item.dashArray = [4, 4];
      }
    }
  }

  for (const item of upperItems) {
    item.visible = true;
    item.opacity = 1.0;
    restoreOrigDash(item);
  }

  // Cutting right at a corner can leave a scrap with no length: it isn't part of the piece.
  const isScrap = (item: paper.Item) =>
    item instanceof scope.Path && (item.segments.length < 2 || item.length < 0.5);
  for (const item of [...upperItems, ...lowerItems]) if (isScrap(item)) item.remove();

  alterState.upperSectionItems = upperItems.filter((i) => !isScrap(i));
  alterState.lowerSectionItems = lowerItems.filter((i) => !isScrap(i));
  // Lines on a layer of the pattern that's hidden (another size, say) stay hidden.
  Engine.showPatternLayers();

  if (drawHelpers) {
    drawSlashHelpers([p1, p2]);
  }
}

/** How near the outline (on screen) a template point has to be to snap onto it. */
const SNAP_REACH_PX = 40;

/**
 * Whether a template point has been put on the outline (is near it). The template starts away
 * from the piece, as big as the screen, and the piece isn't changed for points that aren't on it.
 */
export function isOnOutline(outline: paper.Path, pt: paper.Point): boolean {
  const near = outline.getNearestPoint(pt);
  return !!near && near.getDistance(pt) <= SNAP_REACH_PX / (Engine.settings?.zoom || 1);
}

function insertLandmarkNode(
  outline: paper.Path,
  lm: { key: string; pt: paper.Point; isCut: boolean }
): paper.Point | null {
  if (!Engine.paperScope) return null;
  const loc = outline.getNearestLocation(lm.pt);
  if (!loc) return null;

  let seg1: paper.Segment | null = null;
  if (loc.segment && loc.point.getDistance(loc.segment.point) < 8) {
    seg1 = loc.segment;
  } else if (outline.firstSegment.point.getDistance(loc.point) < 8) {
    seg1 = outline.firstSegment;
  } else if (outline.lastSegment.point.getDistance(loc.point) < 8) {
    seg1 = outline.lastSegment;
  } else {
    seg1 = outline.divideAt(loc);
  }
  if (!seg1) {
    seg1 = loc.segment || outline.segments[loc.index];
  }

  if (seg1) {
    if (lm.isCut) {
      const seg2 = outline.insert(seg1.index + 1, new Engine.paperScope.Segment(seg1.point.clone()));
      seg2.handleOut = seg1.handleOut.clone();
      seg1.handleOut = new Engine.paperScope.Point(0, 0);
      seg2.handleIn = new Engine.paperScope.Point(0, 0);

      seg1.data = { ...(seg1.data || {}), bustCut: `${lm.key}_end` };
      seg2.data = { ...(seg2.data || {}), bustCut: `${lm.key}_start` };
    } else {
      seg1.data = { ...(seg1.data || {}), bustCut: lm.key };
    }
  }
  return loc.point.clone();
}

/** How near a line has to be to the marked dart to count as the pattern's own dart. */
const DART_MATCH_REACH = 30;

/**
 * Whether a loose line is the pattern's own dart (or a piece of it): it lies along the dart's
 * legs, running on a little past where they end, since the waist cut can leave the legs' ends
 * as stubs below it.
 */
export function liesAlongDart(path: paper.Path, apexPt: paper.Point, legs: paper.Point[]): boolean {
  if (path.segments.length < 2) return false;
  const nearLeg = (pt: paper.Point) =>
    legs.some((leg) => {
      const dir = leg.subtract(apexPt);
      const len = dir.length;
      if (len < 1e-3) return false;
      const along = pt.subtract(apexPt).dot(dir) / len;
      if (along < -DART_MATCH_REACH || along > len * 1.5) return false;
      return Math.abs(pt.subtract(apexPt).cross(dir) / len) <= DART_MATCH_REACH;
    });
  return path.segments.every((s) => nearLeg(s.point)) && nearLeg(path.getPointAt(path.length / 2));
}

/** Takes the pattern's own dart lines off the piece: the adjusted dart is drawn in their place. */
function removeOriginalDartPaths(
  apexPt: paper.Point | undefined,
  legA: paper.Point | undefined,
  legB: paper.Point | undefined,
  outlineSet: Set<paper.Item>
) {
  if (!apexPt || (!legA && !legB) || !Engine.paperScope) return;
  const legs = [legA, legB].filter((p): p is paper.Point => Boolean(p));
  const scope = Engine.paperScope;
  const isOriginalDart = (item: paper.Item) =>
    !outlineSet.has(item) &&
    item instanceof scope.Path &&
    !item.closed &&
    typeof item.data?.bustOutlineIdx !== "number" &&
    !item.data?.isWaistHem &&
    liesAlongDart(item, apexPt, legs);
  for (const items of [alterState.upperSectionItems, alterState.lowerSectionItems]) {
    for (let i = items.length - 1; i >= 0; i--) {
      if (!isOriginalDart(items[i])) continue;
      items[i].remove();
      items.splice(i, 1);
    }
  }
}

/**
 * Whether the waist dart is part of the outline (a notch in a piece that ends at the waist), so
 * the outline already shows it and no loose legs are drawn.
 */
export function outlineHasWaistDart(paths: paper.Path[], dartPoint: paper.Point): boolean {
  return paths.some((p) => p.segments.some((s) => s.point.getDistance(dartPoint) <= DART_MATCH_REACH));
}

/**
 * A waist dart that's a notch in the outline (a piece that ends at the waist) takes the adjusted
 * dart's shape, so the outline shows the dart once, where the template has it.
 */
export function moveWaistDartNotch(base: Record<string, paper.Point | undefined>, moved: Record<string, paper.Point>) {
  if (!Engine.paperScope) return;
  const keys = ["waistDartPoint", "waistDartLeft", "waistDartRight"];
  for (const backup of alterState.lowerItemBackups) {
    if (!backup.segments || !backup.item.data?.isWaistHem || !(backup.item instanceof Engine.paperScope.Path)) continue;
    const path = backup.item;
    const basePts = backup.segments.map((s) => s.point);
    // The cutting line and the stitching line each have the notch: the stitching line's sits a
    // seam allowance in, so it's found by how far its point is from the mark, not by an exact match.
    const reach = Math.max(DART_MATCH_REACH, (path.data?.bustOutlineIdx ?? 0) > 0 ? 90 : 0);
    const tipBase = base.waistDartPoint;
    if (!tipBase || !basePts.some((p) => p.getDistance(tipBase) <= reach)) continue;
    for (const key of keys) {
      const from = base[key];
      const to = moved[key];
      if (!from || !to) continue;
      let best = -1;
      let bestDist = reach;
      basePts.forEach((p, i) => {
        const d = p.getDistance(from);
        if (d <= bestDist) {
          bestDist = d;
          best = i;
        }
      });
      if (best >= 0) path.segments[best].point = basePts[best].add(to.subtract(from));
    }
  }
}

export function insertLandmarkNodesIntoPath() {
  if (!alterState.bustTemplate || !Engine.paperScope) return;
  const t = alterState.bustTemplate;
  const variant = getBustVariant(alterState.bustPatternType);
  const landmarks: Array<{ key: string; pt: paper.Point; isCut: boolean }> = [
    ...variant.cuts.map((c) => ({ key: c.key as string, pt: (t as any)[c.key], isCut: true })),
    { key: "armholePoint1", pt: t.armholePoint1, isCut: false },
  ];
  for (const def of variant.extras) {
    if (def.rides === "side" && t.extraPoints?.[def.key]) {
      const isCut = def.key === "sideSeamCut";
      landmarks.push({ key: def.key, pt: t.extraPoints[def.key], isCut });
    }
  }

  const outlines = getUpperOutlines();
  if (outlines.length === 0) return;
  const mainOutline = outlines[0];
  const placedLandmarks: Array<{ key: string; pt: paper.Point; isCut: boolean }> = [];

  // A point snaps to the outline only once it's been put on it.
  for (const lm of landmarks) {
    if (!isOnOutline(mainOutline, lm.pt)) continue;
    const snapped = insertLandmarkNode(mainOutline, lm);
    if (!snapped) continue;

    if (t.extraPoints && lm.key in t.extraPoints) {
      t.extraPoints[lm.key] = snapped;
    } else {
      (t as any)[lm.key] = snapped;
    }
    placedLandmarks.push({ key: lm.key, pt: snapped.clone(), isCut: lm.isCut });
  }

  const secReach = Math.max(SNAP_REACH_PX / (Engine.settings?.zoom || 1), 90);
  for (const sec of outlines.slice(1)) {
    for (const lm of placedLandmarks) {
      const near = sec.getNearestPoint(lm.pt);
      if (near && near.getDistance(lm.pt) <= secReach) {
        insertLandmarkNode(sec, lm);
      }
    }
  }
}

export function backupUpperNodes() {
  alterState.movedNodes = [];
  alterState.internalItemBackups = [];
  alterState.lowerItemBackups = [];
  if (!alterState.bustTemplate || alterState.upperSectionItems.length === 0) return;
  const t = alterState.bustTemplate;

  const outlines = getUpperOutlines();
  if (outlines.length === 0) return;
  const outlineSet = new Set<paper.Item>(outlines);
  const mainOutline = outlines[0];

  const variant = getBustVariant(alterState.bustPatternType);
  const armOnMain = isOnOutline(mainOutline, t.armholePoint1);
  const hasSideDartVariant = variant.extras.some((e) => e.key === "sideDartCentre");
  const hasWaistDartVariant = variant.extras.some((e) => e.key === "waistDartCentre");
  const baseT = alterState.baseBustTemplate || t;

  if (armOnMain && hasSideDartVariant) {
    removeOriginalDartPaths(
      baseT.extraPoints?.sideDartPoint,
      baseT.extraPoints?.sideDartUpper,
      baseT.extraPoints?.sideDartLower,
      outlineSet
    );
  }
  // The waist dart's legs are always drawn when it's applied, so the pattern's own go either way.
  if (hasWaistDartVariant) {
    removeOriginalDartPaths(
      baseT.extraPoints?.waistDartPoint,
      baseT.extraPoints?.waistDartLeft,
      baseT.extraPoints?.waistDartRight,
      outlineSet
    );
  }

  const cuts = variant.cuts;
  const sideCuts = variant.extras.filter((e) => e.rides === "side" && e.key === "sideSeamCut");
  const mainArmPt = t.armholePoint1.clone();
  const mainWaistSidePt = mainOutline.lastSegment ? mainOutline.lastSegment.point.clone() : t.waistSide.clone();
  const secReach = Math.max(SNAP_REACH_PX / (Engine.settings?.zoom || 1), 100);

  let cfWaistPt = new Engine.paperScope!.Point(0, 0);
  let sideWaistPt = new Engine.paperScope!.Point(0, 0);

  for (let outlineIdx = 0; outlineIdx < outlines.length; outlineIdx++) {
    const outline = outlines[outlineIdx];
    const segs = outline.segments;
    const n = segs.length;
    if (n === 0) continue;

    let rawArm1 = 0;
    let bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      const d = segs[i].point.getDistance(t.armholePoint1);
      if (d < bestDist) {
        bestDist = d;
        rawArm1 = i;
      }
    }

    if (outlineIdx === 0) {
      cfWaistPt = segs[0].point.clone();
      sideWaistPt = segs[n - 1].point.clone();
    }

    // The side seam is redrawn (with its dart) only once the template's underarm is on the piece.
    const armOnPiece = armOnMain && (outlineIdx === 0 || bestDist <= secReach);
    const hasSideDart = armOnPiece && hasSideDartVariant;

    if (armOnPiece && variant.id === "dartless" && Math.abs(alterState.spreadAmount) > 1e-4 && rawArm1 >= Math.floor(n / 2) && n - 2 >= rawArm1 + 1) {
      outline.removeSegments(rawArm1 + 1, n - 2);
    } else if (hasSideDart) {
      let armIdx = rawArm1;
      if (outline.segments[armIdx].point.getDistance(t.armholePoint1) > 2) {
        const loc = outline.getNearestLocation(t.armholePoint1);
        if (loc) {
          const seg = outline.divideAt(loc);
          if (seg) armIdx = seg.index;
        }
      }
      outline.segments[armIdx].data = { ...(outline.segments[armIdx].data || {}), bustCut: "armscyeSide" };
      outline.lastSegment.data = { ...(outline.lastSegment.data || {}), bustCut: "waistSide" };

      if (outline.segments.length - 1 > armIdx + 1) {
        outline.removeSegments(armIdx + 1, outline.segments.length - 1);
      }

      const armPt = outline.segments[armIdx].point;
      const wSidePt = outline.lastSegment.point;
      const sideInset = outlineIdx === 0
        ? new Engine.paperScope!.Point(0, 0)
        : armPt.subtract(mainArmPt).add(wSidePt.subtract(mainWaistSidePt)).multiply(0.5);

      const extras = t.extraPoints || {};
      const uPt = extras.sideDartUpper ? extras.sideDartUpper.add(sideInset) : armPt;
      const cPt = extras.sideDartCentre ? extras.sideDartCentre.add(sideInset) : armPt;
      const lPt = extras.sideDartLower ? extras.sideDartLower.add(sideInset) : wSidePt;

      const segUpper = outline.insert(armIdx + 1, new Engine.paperScope!.Segment(uPt));
      segUpper.data = { bustCut: "sideDartUpper" };

      const segCap = outline.insert(armIdx + 2, new Engine.paperScope!.Segment(cPt));
      segCap.data = { bustCut: "sideDartCap" };

      const segLower = outline.insert(armIdx + 3, new Engine.paperScope!.Segment(lPt));
      segLower.data = { bustCut: "sideDartLower" };
    }

    let span = 0;
    for (let i = 0; i < outline.segments.length; i++) {
      const seg = outline.segments[i];
      const isDartRedraw = hasSideDart && (
        seg.data?.bustCut === "sideDartUpper" ||
        seg.data?.bustCut === "sideDartCap" ||
        seg.data?.bustCut === "sideDartLower" ||
        seg.data?.bustCut === "waistSide"
      );

      alterState.movedNodes.push({
        segment: seg,
        point: seg.point.clone(),
        handleIn: seg.handleIn.clone(),
        handleOut: seg.handleOut.clone(),
        spanIndex: isDartRedraw ? -1 : span,
        outlineIndex: outlineIdx,
      });

      const cutIdx = cuts.findIndex((c) => seg.data?.bustCut === `${c.key}_end`);
      if (cutIdx >= 0) {
        span = cutIdx + 1;
      } else {
        const sideCutIdx = sideCuts.findIndex((c) => seg.data?.bustCut === `${c.key}_end`);
        if (sideCutIdx >= 0) {
          span = cuts.length + 1 + sideCutIdx;
        } else if (variant.id === "dartless" && (seg.data?.bustCut === "armholePoint1" || i === rawArm1)) {
          span = cuts.length + 1;
        }
      }
    }
  }

  alterState.cfWaistPoint = cfWaistPt;
  alterState.sideWaistPoint = sideWaistPt;

  const cfX = cfWaistPt.x;
  const sideX = sideWaistPt.x;
  for (const item of alterState.upperSectionItems) {
    // The grainline above the cut stays where it is; labels and marks move with what's round them.
    if (!outlineSet.has(item) && !item.data?.isGrainline && item.position) {
      const relX = sideX !== cfX ? (item.bounds.center.x - cfX) / (sideX - cfX) : 0;
      alterState.internalItemBackups.push({
        item,
        basePosition: item.position.clone(),
        relX: Math.max(0, Math.min(1, relX)),
      });
    }
  }

  alterState.lowerItemBackups = alterState.lowerSectionItems.map((item) => {
    if (item instanceof Engine.paperScope!.Path) {
      if (item.firstSegment) item.firstSegment.handleIn = new Engine.paperScope!.Point(0, 0);
      if (item.lastSegment) item.lastSegment.handleOut = new Engine.paperScope!.Point(0, 0);
      return {
        item,
        basePosition: item.position.clone(),
        segments: item.segments.map((s) => ({
          point: s.point.clone(),
          handleIn: s.handleIn.clone(),
          handleOut: s.handleOut.clone(),
        })),
      };
    } else {
      return {
        item,
        basePosition: item.position.clone(),
        segments: null,
      };
    }
  });
}

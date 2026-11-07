import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { alterState } from "../state";
import { joinBoundaryPaths } from "../utils";
import { drawSlashHelpers } from "../slash-spread";
import { getBustVariant } from "./variants";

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

  const extendedLine = new scope.Path.Line(
    p1.subtract(vLine.normalize(10000)),
    p2.add(vLine.normalize(10000))
  );

  let normal = new paper.Point(vLine.y, -vLine.x).normalize();
  if (normal.y < 0) normal = normal.multiply(-1);

  const origLayer = alterState.originalLayerName
    ? Engine.paperScope.project.layers.find((l) => l.name === alterState.originalLayerName)
    : null;
  const alteredLayer = alterState.alteredLayerName
    ? Engine.paperScope.project.layers.find((l) => l.name === alterState.alteredLayerName)
    : null;

  if (origLayer && alteredLayer) {
    alteredLayer.removeChildren();
    for (const item of origLayer.children) {
      if (!item.data?.isHelper && item.name !== "fabricBoundary") {
        const cloned = item.clone({ insert: false, deep: true });
        alteredLayer.addChild(cloned);
      }
    }
    joinBoundaryPaths(alteredLayer);
  }

  const layer = alteredLayer || Engine.paperScope.project.activeLayer;

  const pathsToProcess: paper.Path[] = [];
  const rawItems = layer.getItems({
    match: (i: paper.Item) =>
      !i.data?.isHelper &&
      i.name !== "fabricBoundary" &&
      i.className !== "Layer" &&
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

  for (const path of pathsToProcess) {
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
        const pt2 = distinctIx[1].point.clone();

        path.splitAt(distinctIx[0].offset);

        const loc2OnOpen = path.getNearestLocation(pt2);
        let part2: paper.Path | null = null;
        if (loc2OnOpen && loc2OnOpen.offset > 0.01 && loc2OnOpen.offset < path.length - 0.01) {
          part2 = path.splitAt(loc2OnOpen.offset);
        }

        const pieces = [path, part2].filter((p): p is paper.Path => Boolean(p));
        for (const piece of pieces) {
          if (piece.firstSegment) piece.firstSegment.handleIn = new scope.Point(0, 0);
          if (piece.lastSegment) piece.lastSegment.handleOut = new scope.Point(0, 0);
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

    intersections.sort((a, b) => b.offset - a.offset);
    let remaining: paper.Path = path;
    const splitPairs: Array<{ p1: paper.Path; p2: paper.Path }> = [];

    for (const ix of intersections) {
      const split = remaining.splitAt(ix.offset);
      if (split) {
        splitPairs.push({ p1: remaining, p2: split });
      }
    }

    const pieces = [remaining, ...splitPairs.map((s) => s.p2)];
    for (const piece of pieces) {
      if (piece.firstSegment) piece.firstSegment.handleIn = new scope.Point(0, 0);
      if (piece.lastSegment) piece.lastSegment.handleOut = new scope.Point(0, 0);
      if (isLower(piece.bounds.center)) {
        lowerItems.push(piece);
      } else {
        upperItems.push(piece);
      }
    }
  }

  extendedLine.remove();

  const otherItems = layer.getItems({
    match: (i: paper.Item) =>
      !i.data?.isHelper &&
      i.name !== "fabricBoundary" &&
      i.className !== "Layer" &&
      i.className !== "Path" &&
      i.className !== "Shape" &&
      i.className !== "CompoundPath" &&
      i.parent === layer,
  });

  for (const item of otherItems) {
    if (isLower(item.bounds.center)) {
      lowerItems.push(item);
    } else {
      upperItems.push(item);
    }
  }

  for (const item of lowerItems) {
    item.opacity = 0.35;
    if (item instanceof scope.Path) {
      item.dashArray = [4, 4];
    }
  }

  for (const item of upperItems) {
    item.visible = true;
    item.opacity = 1.0;
    if (item instanceof scope.Path) {
      item.dashArray = [];
    }
  }

  alterState.upperSectionItems = upperItems;
  alterState.lowerSectionItems = lowerItems;

  if (drawHelpers) {
    drawSlashHelpers(p1, p2);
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

  const paths = alterState.upperSectionItems.filter((i): i is paper.Path => i instanceof Engine.paperScope!.Path);
  if (paths.length === 0) return;
  paths.sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height));
  const mainOutline = paths[0];

  if (!mainOutline.closed && mainOutline.segments.length > 1) {
    const wCenter = t.waistCenter || t.waistSlashStart;
    const d0 = mainOutline.firstSegment.point.getDistance(wCenter);
    const dn = mainOutline.lastSegment.point.getDistance(wCenter);
    if (d0 > dn) {
      mainOutline.reverse();
    }
  }

  for (const lm of landmarks) {
    const loc = mainOutline.getNearestLocation(lm.pt);
    if (!loc) continue;

    let seg1: paper.Segment | null = null;
    if (loc.segment && loc.point.getDistance(loc.segment.point) < 8) {
      seg1 = loc.segment;
    } else if (mainOutline.firstSegment.point.getDistance(loc.point) < 8) {
      seg1 = mainOutline.firstSegment;
    } else if (mainOutline.lastSegment.point.getDistance(loc.point) < 8) {
      seg1 = mainOutline.lastSegment;
    } else {
      seg1 = mainOutline.divideAt(loc);
    }
    if (!seg1) {
      seg1 = loc.segment || mainOutline.segments[loc.index];
    }

    if (seg1) {
      if (lm.isCut) {
        const seg2 = mainOutline.insert(seg1.index + 1, new Engine.paperScope.Segment(seg1.point.clone()));
        seg2.handleOut = seg1.handleOut.clone();
        seg1.handleOut = new Engine.paperScope.Point(0, 0);
        seg2.handleIn = new Engine.paperScope.Point(0, 0);

        seg1.data = { ...(seg1.data || {}), bustCut: `${lm.key}_end` };
        seg2.data = { ...(seg2.data || {}), bustCut: `${lm.key}_start` };
      } else {
        seg1.data = { ...(seg1.data || {}), bustCut: lm.key };
      }
    }

    if (t.extraPoints && lm.key in t.extraPoints) {
      t.extraPoints[lm.key] = loc.point.clone();
    } else {
      (t as any)[lm.key] = loc.point.clone();
    }
  }
}

export function backupUpperNodes() {
  alterState.movedNodes = [];
  alterState.internalItemBackups = [];
  alterState.lowerItemBackups = [];
  if (!alterState.bustTemplate || alterState.upperSectionItems.length === 0) return;
  const t = alterState.bustTemplate;

  const paths = alterState.upperSectionItems.filter((i): i is paper.Path => i instanceof Engine.paperScope!.Path);
  if (paths.length === 0) return;
  paths.sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height));
  const mainOutline = paths[0];

  if (!mainOutline.closed && mainOutline.segments.length > 1) {
    const wCenter = t.waistCenter || t.waistSlashStart;
    const d0 = mainOutline.firstSegment.point.getDistance(wCenter);
    const dn = mainOutline.lastSegment.point.getDistance(wCenter);
    if (d0 > dn) {
      mainOutline.reverse();
    }
  }

  const segs = mainOutline.segments;
  const n = segs.length;
  if (n === 0) return;

  const getNearestIndex = (pt: paper.Point) => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      const d = segs[i].point.getDistance(pt);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const rawArm1 = getNearestIndex(t.armholePoint1);
  const cfWaistPt = segs[0].point.clone();
  const sideWaistPt = segs[n - 1].point.clone();

  const variant = getBustVariant(alterState.bustPatternType);
  const hasSideDart = variant.extras.some((e) => e.key === "sideDartCentre");

  if (variant.id === "dartless" && Math.abs(alterState.spreadAmount) > 1e-4 && rawArm1 >= Math.floor(n / 2) && n - 2 >= rawArm1 + 1) {
    mainOutline.removeSegments(rawArm1 + 1, n - 2);
  } else if (hasSideDart) {
    let armIdx = rawArm1;
    if (mainOutline.segments[armIdx].point.getDistance(t.armholePoint1) > 2) {
      const loc = mainOutline.getNearestLocation(t.armholePoint1);
      if (loc) {
        const seg = mainOutline.divideAt(loc);
        if (seg) armIdx = seg.index;
      }
    }
    mainOutline.segments[armIdx].data = { ...(mainOutline.segments[armIdx].data || {}), bustCut: "armscyeSide" };
    mainOutline.lastSegment.data = { ...(mainOutline.lastSegment.data || {}), bustCut: "waistSide" };

    if (mainOutline.segments.length - 1 > armIdx + 1) {
      mainOutline.removeSegments(armIdx + 1, mainOutline.segments.length - 1);
    }

    const extras = t.extraPoints || {};
    const uPt = extras.sideDartUpper || mainOutline.segments[armIdx].point;
    const cPt = extras.sideDartCentre || mainOutline.segments[armIdx].point;
    const lPt = extras.sideDartLower || mainOutline.lastSegment.point;

    const segUpper = mainOutline.insert(armIdx + 1, new Engine.paperScope!.Segment(uPt));
    segUpper.data = { bustCut: "sideDartUpper" };

    const segCap = mainOutline.insert(armIdx + 2, new Engine.paperScope!.Segment(cPt));
    segCap.data = { bustCut: "sideDartCap" };

    const segLower = mainOutline.insert(armIdx + 3, new Engine.paperScope!.Segment(lPt));
    segLower.data = { bustCut: "sideDartLower" };

    const baseT = alterState.baseBustTemplate || t;
    const baseDPt = baseT.extraPoints?.sideDartPoint;
    const baseDUpper = baseT.extraPoints?.sideDartUpper;
    const baseDLower = baseT.extraPoints?.sideDartLower;

    if (baseDPt && (baseDUpper || baseDLower)) {
      for (let i = alterState.upperSectionItems.length - 1; i >= 0; i--) {
        const item = alterState.upperSectionItems[i];
        if (item === mainOutline || !(item instanceof Engine.paperScope!.Path)) continue;
        const isOriginalDart = item.segments.some((s) => s.point.getDistance(baseDPt) < 30) &&
          item.segments.some((s) => (baseDUpper && s.point.getDistance(baseDUpper) < 30) || (baseDLower && s.point.getDistance(baseDLower) < 30));
        if (isOriginalDart) {
          item.remove();
          alterState.upperSectionItems.splice(i, 1);
        }
      }
    }

    const baseWDPt = baseT.extraPoints?.waistDartPoint;
    const baseWDLeft = baseT.extraPoints?.waistDartLeft;
    const baseWDRight = baseT.extraPoints?.waistDartRight;

    if (baseWDPt && (baseWDLeft || baseWDRight)) {
      for (let i = alterState.upperSectionItems.length - 1; i >= 0; i--) {
        const item = alterState.upperSectionItems[i];
        if (item === mainOutline || !(item instanceof Engine.paperScope!.Path)) continue;
        const isOriginalWaistDart = item.segments.some((s) => s.point.getDistance(baseWDPt) < 30) &&
          item.segments.some((s) => (baseWDLeft && s.point.getDistance(baseWDLeft) < 30) || (baseWDRight && s.point.getDistance(baseWDRight) < 30));
        if (isOriginalWaistDart) {
          item.remove();
          alterState.upperSectionItems.splice(i, 1);
        }
      }
    }
  }

  const cuts = variant.cuts;
  const sideCuts = variant.extras.filter((e) => e.rides === "side" && e.key === "sideSeamCut");
  let span = 0;
  for (let i = 0; i < mainOutline.segments.length; i++) {
    const seg = mainOutline.segments[i];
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

  alterState.cfWaistPoint = cfWaistPt;
  alterState.sideWaistPoint = sideWaistPt;

  const cfX = cfWaistPt.x;
  const sideX = sideWaistPt.x;
  for (const item of alterState.upperSectionItems) {
    if (item !== mainOutline && item.position) {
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

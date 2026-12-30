import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { BustPatternType, BustTemplate, ReconnectMethod, SpreadDirection, SpreadUnit } from "../types";
import { alterState } from "../state";
import { getUpperOutlines } from "../utils";
import { insetHinge } from "../draw";
import { BustCutKey, bustFrame, cloneBustTemplate, ensureBustExtras, getBustVariant, isPrincess, lerpAlong, outwardNormal, trueDart, trueWaistDart } from "./variants";
import { backupUpperNodes, insertLandmarkNodesIntoPath, moveWaistDartNotch, performWaistCut } from "./cut";
import { bustLandmarkBounds, drawBustTemplateHelpers, logBustLandmarkLocations } from "./helpers";
import { computeWaistPointFromCf, reinitBustTemplate } from "./init";
import { applyPrincessAdjust } from "./princess";
import { putBackPiece } from "./in-parts";
import { moveForSideDart } from "./side-dart";
import { moveForWaistDart } from "./waist-dart";
import { clearPrincessCentreFront } from "../centre-front";
import { isPrincessMark, movePrincessMark } from "./princess-template";

function updateSideDartSeamSegments(
  targetOutline: paper.Path,
  arm1Pt: paper.Point,
  actualSideWaist: paper.Point,
  trued: { upperLeg: paper.Point; capPoint: paper.Point; lowerLeg: paper.Point },
  currUpperCtrl: paper.Point | null,
  currLowerCtrl: paper.Point | null
) {
  const arm1Seg = targetOutline.segments.find((s) => s.data?.bustCut === "armscyeSide");
  const upperLegSeg = targetOutline.segments.find((s) => s.data?.bustCut === "sideDartUpper");
  const capPointSeg = targetOutline.segments.find((s) => s.data?.bustCut === "sideDartCap");
  const lowerLegSeg = targetOutline.segments.find((s) => s.data?.bustCut === "sideDartLower");
  const waistSeg = targetOutline.segments.find((s) => s.data?.bustCut === "waistSide") || targetOutline.lastSegment;

  if (arm1Seg && upperLegSeg && capPointSeg && lowerLegSeg && waistSeg) {
    arm1Seg.point = arm1Pt.clone();
    if (currUpperCtrl) {
      arm1Seg.handleOut = currUpperCtrl.subtract(arm1Pt).multiply(2 / 3);
      upperLegSeg.handleIn = currUpperCtrl.subtract(trued.upperLeg).multiply(2 / 3);
    } else {
      arm1Seg.handleOut = new paper.Point(0, 0);
      upperLegSeg.handleIn = new paper.Point(0, 0);
    }
    upperLegSeg.point = trued.upperLeg.clone();
    upperLegSeg.handleOut = new paper.Point(0, 0);

    capPointSeg.point = trued.capPoint.clone();
    capPointSeg.handleIn = new paper.Point(0, 0);
    capPointSeg.handleOut = new paper.Point(0, 0);

    lowerLegSeg.point = trued.lowerLeg.clone();
    lowerLegSeg.handleIn = new paper.Point(0, 0);
    if (currLowerCtrl) {
      lowerLegSeg.handleOut = currLowerCtrl.subtract(trued.lowerLeg).multiply(2 / 3);
      waistSeg.handleIn = currLowerCtrl.subtract(actualSideWaist).multiply(2 / 3);
    } else {
      lowerLegSeg.handleOut = new paper.Point(0, 0);
      waistSeg.handleIn = new paper.Point(0, 0);
    }
    waistSeg.point = actualSideWaist.clone();
    waistSeg.handleOut = new paper.Point(0, 0);
  }
}

function updateSideDartOutlines(
  arm1Pt: paper.Point,
  actualSideWaist: paper.Point,
  trued: { upperLeg: paper.Point; capPoint: paper.Point; lowerLeg: paper.Point },
  currUpperCtrl: paper.Point | null,
  currLowerCtrl: paper.Point | null,
  waistSideDisp: paper.Point
) {
  const outlines = getUpperOutlines();
  if (outlines.length === 0) return;
  updateSideDartSeamSegments(outlines[0], arm1Pt, actualSideWaist, trued, currUpperCtrl, currLowerCtrl);

  for (const sec of outlines.slice(1)) {
    const arm1Seg = sec.segments.find((s) => s.data?.bustCut === "armscyeSide");
    const waistSeg = sec.segments.find((s) => s.data?.bustCut === "waistSide") || sec.lastSegment;
    const waistBackup = alterState.movedNodes.find((b) => b.segment === waistSeg);
    const secArm1Pt = arm1Seg ? arm1Seg.point.clone() : arm1Pt;
    const secWaistPt = waistBackup ? waistBackup.point.add(waistSideDisp) : (waistSeg ? waistSeg.point.clone() : actualSideWaist);
    const sideInset = secArm1Pt.subtract(arm1Pt).add(secWaistPt.subtract(actualSideWaist)).multiply(0.5);
    const secTrued = {
      upperLeg: trued.upperLeg.add(sideInset),
      capPoint: trued.capPoint.add(sideInset),
      lowerLeg: trued.lowerLeg.add(sideInset),
    };
    const secUpperCtrl = currUpperCtrl ? currUpperCtrl.add(secArm1Pt.subtract(arm1Pt).add(sideInset).multiply(0.5)) : null;
    const secLowerCtrl = currLowerCtrl ? currLowerCtrl.add(secWaistPt.subtract(actualSideWaist).add(sideInset).multiply(0.5)) : null;
    updateSideDartSeamSegments(sec, secArm1Pt, secWaistPt, secTrued, secUpperCtrl, secLowerCtrl);
  }
}

function redrawDartlessSideSeam(
  lastCutBackups: Array<{ segment: paper.Segment }>,
  span5Backups: Array<{ segment: paper.Segment }>,
  arm1Pt: paper.Point,
  currCtrl: paper.Point,
  actualSideWaist: paper.Point,
  curved: boolean
) {
  if (lastCutBackups.length > 0) {
    const arm1Seg = lastCutBackups[lastCutBackups.length - 1].segment;
    arm1Seg.point = arm1Pt.clone();
    arm1Seg.handleOut = curved ? currCtrl.subtract(arm1Pt).multiply(2 / 3) : new paper.Point(0, 0);
  }

  if (span5Backups.length > 0) {
    const m = span5Backups.length;
    for (let k = 0; k < m; k++) {
      const waistSeg = span5Backups[k].segment;
      if (k === m - 1) {
        waistSeg.point = actualSideWaist.clone();
        waistSeg.handleIn = curved ? currCtrl.subtract(actualSideWaist).multiply(2 / 3) : new paper.Point(0, 0);
        waistSeg.handleOut = new paper.Point(0, 0);
      } else {
        const tParam = (k + 1) / m;
        if (curved) {
          const pt = arm1Pt.multiply((1 - tParam) * (1 - tParam))
            .add(currCtrl.multiply(2 * (1 - tParam) * tParam))
            .add(actualSideWaist.multiply(tParam * tParam));
          waistSeg.point = pt;
          const tan = currCtrl.subtract(arm1Pt).multiply(2 * (1 - tParam))
            .add(actualSideWaist.subtract(currCtrl).multiply(2 * tParam));
          const segDist = actualSideWaist.subtract(arm1Pt).length / m;
          waistSeg.handleIn = tan.normalize().multiply(-segDist / 3);
          waistSeg.handleOut = tan.normalize().multiply(segDist / 3);
        } else {
          waistSeg.point = arm1Pt.multiply(1 - tParam).add(actualSideWaist.multiply(tParam));
          waistSeg.handleIn = new paper.Point(0, 0);
          waistSeg.handleOut = new paper.Point(0, 0);
        }
      }
    }
  }
}

/**
 * A mark's been let go: the piece is cut again where the marks are now, so what's shown once the
 * amount's set is what it makes, and what it shows when opened again.
 */
export function settleBustMarks() {
  if (!isPrincess(alterState.bustPatternType)) refreshBustWorkflow();
}

export function refreshBustWorkflow() {
  if (!alterState.bustTemplate) return;
  for (const backup of alterState.movedNodes) {
    backup.segment.point = backup.point.clone();
    backup.segment.handleIn = backup.handleIn.clone();
    backup.segment.handleOut = backup.handleOut.clone();
  }
  for (const backup of alterState.lowerItemBackups) {
    if (backup.segments && backup.item instanceof Engine.paperScope!.Path) {
      for (let i = 0; i < backup.segments.length; i++) {
        backup.item.segments[i].point = backup.segments[i].point.clone();
        backup.item.segments[i].handleIn = backup.segments[i].handleIn.clone();
        backup.item.segments[i].handleOut = backup.segments[i].handleOut.clone();
      }
    } else if (backup.item) {
      backup.item.position = backup.basePosition.clone();
      Engine.syncGrainlineDataInItem(backup.item);
    }
  }
  for (const backup of alterState.internalItemBackups) {
    if (backup.item) {
      backup.item.position = backup.basePosition.clone();
    }
  }
  const t = alterState.bustTemplate;
  const baseT = alterState.baseBustTemplate;
  const wCenter = baseT ? (baseT.waistCenter || baseT.waistSlashStart) : (t.waistCenter || t.waistSlashStart);
  const wSide = baseT ? (baseT.waistSide || baseT.waistSlashEnd) : (t.waistSide || t.waistSlashEnd);
  const armscye = baseT ? (baseT.armscyeSide || baseT.armholePoint1) : (t.armscyeSide || t.armholePoint1);

  ensureBustExtras(getBustVariant(alterState.bustPatternType), t);
  const inParts = getBustVariant(alterState.bustPatternType).inParts;
  if (inParts) {
    // Nothing's cut ahead of time: applyBustAdjust starts from a fresh copy of the piece.
    alterState.waistCutStart = wCenter.clone();
    alterState.waistCutEnd = wSide.clone();
    alterState.upperSectionItems = [];
    alterState.lowerSectionItems = [];
    alterState.cfWaistPoint = null;
    alterState.sideWaistPoint = null;
  } else {
    performWaistCut(wCenter, wSide, false);
    insertLandmarkNodesIntoPath();
  }

  if (!alterState.baseBustTemplate) {
    alterState.baseBustTemplate = {
      apex: t.apex.clone(),
      cfNeck: bustFrame(t).cfNeck.clone(),
      waistPoint: t.waistPoint.clone(),
      armscyeSide: armscye.clone(),
      armholePoint1: armscye.clone(),
      shoulderPoint: t.shoulderPoint.clone(),
      neckPoint: t.neckPoint.clone(),
      armholePoint4: t.armholePoint4.clone(),
      armholePoint5: t.armholePoint5.clone(),
      waistSide: wSide.clone(),
      waistCenter: wCenter.clone(),
      waistSlashStart: wCenter.clone(),
      waistSlashEnd: wSide.clone(),
      sideSeamControl: t.sideSeamControl ? t.sideSeamControl.clone() : armscye.add(wSide).multiply(0.5),
      extraPoints: cloneBustTemplate(t).extraPoints,
    };
  } else if (!alterState.baseBustTemplate.extraPoints) {
    alterState.baseBustTemplate.extraPoints = cloneBustTemplate(t).extraPoints;
  }

  backupUpperNodes();
  applyBustAdjust(alterState.spreadAmount);
}

export function setBustPatternType(type: BustPatternType) {
  if (!alterState.bustTemplate || alterState.bustPatternType === type) return;
  // Only a princess seam has a centre front to alter with it.
  if (!isPrincess(type)) clearPrincessCentreFront();
  // Not moved yet: the new style's own template (a princess seam's is the side front).
  if (!alterState.bustTemplateMoved && Math.abs(alterState.spreadAmount) < 1e-4) {
    alterState.bustPatternType = type;
    alterState.customSideSeamControl = null;
    alterState.customSideSeamControlUpper = null;
    alterState.customSideSeamControlLower = null;
    reinitBustTemplate();
    return;
  }
  if (alterState.baseBustTemplate) {
    alterState.bustTemplate = cloneBustTemplate(alterState.baseBustTemplate);
  }
  alterState.bustPatternType = type;
  alterState.customSideSeamControl = null;
  alterState.customSideSeamControlUpper = null;
  alterState.customSideSeamControlLower = null;
  ensureBustExtras(getBustVariant(type), alterState.bustTemplate);
  alterState.baseBustTemplate = null;
  refreshBustWorkflow();
}

export function setBustEndsAtWaist(endsAtWaist: boolean) {
  alterState.bustEndsAtWaist = endsAtWaist;
  refreshBustWorkflow();
}

const placedBustHandles = new Set<string>();

export function resetPlacedBustHandles() {
  placedBustHandles.clear();
}

const BUST_LANDMARK_KEYS = [
  "apex",
  "cfNeck",
  "neckPoint",
  "shoulderPoint",
  "armholePoint1",
  "armholePoint2",
  "armholePoint3",
  "armholePoint4",
  "armholePoint5",
  "waistCenter",
  "waistSide",
] as const;

function canonicalBustHandle(name: string): string {
  if (name === "armscyeUpper") return "armholePoint4";
  if (name === "armscyeMid" || name === "armscyeCentre") return "armholePoint5";
  if (name === "armscyeSide") return "armholePoint1";
  if (name === "waistSlashStart") return "waistCenter";
  if (name === "waistSlashEnd") return "waistSide";
  return name;
}

function getBustLandmark(t: BustTemplate, canonical: string): paper.Point | null {
  if (t.extraPoints && canonical in t.extraPoints) return t.extraPoints[canonical] || null;
  const val = (t as any)[canonical];
  return val instanceof paper.Point || (val && typeof val.x === "number" && typeof val.y === "number") ? val : null;
}

function setBustLandmark(t: BustTemplate, canonical: string, pt: paper.Point) {
  const clone = pt.clone();
  if (t.extraPoints && canonical in t.extraPoints) {
    t.extraPoints[canonical] = clone;
    return;
  }
  const anyT = t as any;
  if (anyT[canonical] !== undefined) anyT[canonical] = clone;
  if (canonical === "armholePoint1") anyT.armscyeSide = clone.clone();
  if (canonical === "waistCenter") anyT.waistSlashStart = clone.clone();
  if (canonical === "waistSide") anyT.waistSlashEnd = clone.clone();
}

function fitAffineThrough(
  from: [paper.Point, paper.Point, paper.Point],
  to: [paper.Point, paper.Point, paper.Point],
): paper.Matrix | null {
  const scope = Engine.paperScope;
  if (!scope) return null;
  const a = from[1].subtract(from[0]);
  const b = from[2].subtract(from[0]);
  const den = a.x * b.y - a.y * b.x;
  if (Math.abs(den) < 1e-3) return null;
  const c = to[1].subtract(to[0]);
  const d = to[2].subtract(to[0]);
  const inv = [b.y / den, -b.x / den, -a.y / den, a.x / den];
  const m = new scope.Matrix(
    c.x * inv[0] + d.x * inv[2],
    c.y * inv[0] + d.y * inv[2],
    c.x * inv[1] + d.x * inv[3],
    c.y * inv[1] + d.y * inv[3],
    0,
    0,
  );
  const det = m.a * m.d - m.b * m.c;
  const sx = Math.hypot(m.a, m.b);
  const sy = Math.hypot(m.c, m.d);
  // Stop transforming the rest when the shape would flip, collapse, or stretch past reason.
  if (det <= 0.15 || det >= 6 || sx < 0.25 || sx > 3.5 || sy < 0.25 || sy > 3.5) return null;
  const shift = to[0].subtract(m.transform(from[0]));
  return new scope.Matrix(m.a, m.b, m.c, m.d, shift.x, shift.y);
}

/** Keeps a dart's centre halfway between its legs' marks, once one of them (`moved`) is put on the pattern's own dart. */
function centreDart(extras: Record<string, paper.Point> | undefined, moved: string) {
  for (const [centre, one, other] of [["waistDartCentre", "waistDartLeft", "waistDartRight"], ["sideDartCentre", "sideDartUpper", "sideDartLower"]]) {
    if ((moved === one || moved === other) && extras?.[one] && extras[other]) extras[centre] = extras[one].add(extras[other]).multiply(0.5);
  }
}

function transformUnplacedLandmarks(
  t: BustTemplate,
  skip: Set<string>,
  mapPoint: (p: paper.Point) => paper.Point,
) {
  for (const key of BUST_LANDMARK_KEYS) {
    if (skip.has(key)) continue;
    const cur = getBustLandmark(t, key);
    if (cur) setBustLandmark(t, key, mapPoint(cur));
  }
  if (t.extraPoints) {
    for (const key of Object.keys(t.extraPoints)) {
      if (skip.has(key)) continue;
      const cur = t.extraPoints[key];
      if (cur) t.extraPoints[key] = mapPoint(cur);
    }
  }
}

export function updateBustHandle(handleName: string, pt: paper.Point) {
  if (!alterState.bustTemplate) return;
  // A princess seam has only its own marks, on both pieces.
  if (isPrincess(alterState.bustPatternType)) {
    if (!isPrincessMark(handleName)) return;
    alterState.bustTemplateMoved = true;
    movePrincessMark(handleName, pt);
    applyBustAdjust(alterState.spreadAmount);
    return;
  }
  alterState.bustTemplateMoved = true;
  if (handleName === "sideSeamControl") {
    alterState.customSideSeamControl = pt.clone();
    alterState.bustTemplate.sideSeamControl = pt.clone();
    applyBustAdjust(alterState.spreadAmount);
    return;
  }
  if (handleName === "sideSeamControlUpper") {
    alterState.customSideSeamControlUpper = pt.clone();
    alterState.bustTemplate.sideSeamControlUpper = pt.clone();
    applyBustAdjust(alterState.spreadAmount);
    return;
  }
  if (handleName === "sideSeamControlLower") {
    alterState.customSideSeamControlLower = pt.clone();
    alterState.bustTemplate.sideSeamControlLower = pt.clone();
    applyBustAdjust(alterState.spreadAmount);
    return;
  }

  const canonical = canonicalBustHandle(handleName);
  const t = alterState.bustTemplate;
  const oldPt = getBustLandmark(t, canonical);
  if (!oldPt) return;

  // Keep already-placed nodes pinned and transform the unplaced ones to preserve the template's
  // shape while it still makes sense (0 placed -> translate, 1 -> rotate+scale, 2 -> affine).
  const others = [...placedBustHandles].filter((k) => k !== canonical && getBustLandmark(t, k) !== null);
  placedBustHandles.add(canonical);

  let mapUnplaced: ((p: paper.Point) => paper.Point) | null = null;
  // A dart's marks are details inside the piece: once a mark is placed, they only move themselves.
  // (Swung about a mark placed near them, they'd throw the far marks off.)
  const isDartMark = !!(t.extraPoints && canonical in t.extraPoints);
  if (isDartMark && others.length > 0) {
    mapUnplaced = null;
  } else if (others.length === 0) {
    const delta = pt.subtract(oldPt);
    mapUnplaced = (p) => p.add(delta);
  } else if (others.length === 1) {
    const anchor = getBustLandmark(t, others[0])!;
    const before = oldPt.subtract(anchor);
    const after = pt.subtract(anchor);
    const scale = before.length > 1e-3 ? after.length / before.length : 0;
    if (before.length > 1e-3 && after.length > 12 && scale >= 0.2 && scale <= 5) {
      const turn = after.angle - before.angle;
      const origin = new Engine.paperScope!.Point(0, 0);
      mapUnplaced = (p) => anchor.add(p.subtract(anchor).rotate(turn, origin).multiply(scale));
    }
  } else if (others.length === 2) {
    const a = getBustLandmark(t, others[0])!;
    const b = getBustLandmark(t, others[1])!;
    const m = fitAffineThrough([a, b, oldPt], [a, b, pt]);
    if (m) mapUnplaced = (p) => m.transform(p);
  }

  const pinned = new Set<string>(placedBustHandles);
  const keepCfAngle = others.length === 2 && canonical !== "cfNeck" && !others.includes("cfNeck");
  const prevCfVec = t.cfNeck ? t.cfNeck.subtract(t.waistCenter || t.waistSlashStart) : null;
  const btPrevCfVec = alterState.baseBustTemplate?.cfNeck
    ? alterState.baseBustTemplate.cfNeck.subtract(
        alterState.baseBustTemplate.waistCenter || alterState.baseBustTemplate.waistSlashStart
      )
    : null;
  const projectCfNeck = (tpl: BustTemplate, vec: paper.Point | null) => {
    if (!keepCfAngle || !vec || vec.length <= 1e-3 || !tpl.cfNeck) return;
    const wcNow = tpl.waistCenter || tpl.waistSlashStart;
    const dist = Math.max(12, tpl.cfNeck.getDistance(wcNow));
    tpl.cfNeck = wcNow.add(vec.normalize(dist));
  };

  if (mapUnplaced) {
    transformUnplacedLandmarks(t, pinned, mapUnplaced);
    projectCfNeck(t, prevCfVec);
  }
  setBustLandmark(t, canonical, pt);

  const isExtra = !!(t.extraPoints && canonical in t.extraPoints);
  if (!isExtra) {
    alterState.customSideSeamControl = null;
  }
  alterState.waistCutStart = (t.waistCenter || t.waistSlashStart).clone();
  alterState.waistCutEnd = (t.waistSide || t.waistSlashEnd).clone();

  const wc = t.waistCenter || t.waistSlashStart;
  const ws = t.waistSide || t.waistSlashEnd;
  t.waistPoint = computeWaistPointFromCf(t.apex, bustFrame(t).cfNeck, wc, ws);

  if (Math.abs(alterState.spreadAmount) < 1e-4) centreDart(t.extraPoints, canonical);

  if (alterState.baseBustTemplate) {
    const bt = alterState.baseBustTemplate;
    if (mapUnplaced) {
      transformUnplacedLandmarks(bt, pinned, mapUnplaced);
      projectCfNeck(bt, btPrevCfVec);
    }
    if (isExtra && bt.extraPoints) {
      const def = getBustVariant(alterState.bustPatternType).extras.find((e) => e.key === canonical);
      if (def && alterState.spreadAmount > 1e-4) {
        const [a1, b1, a0, b0] = def.rides === "side"
          ? [t.armscyeSide || t.armholePoint1, t.waistSide, bt.armscyeSide || bt.armholePoint1, bt.waistSide]
          : [t.waistCenter, t.waistSide, bt.waistCenter, bt.waistSide];
        const edge = b1.subtract(a1);
        const r = edge.length > 1e-3 ? pt.subtract(a1).dot(edge) / (edge.length * edge.length) : 0;
        if (canonical === "sideDartLower") {
          // Below the side dart the side only moves, so the mark moves straight back.
          // (The bust point moves out by the amount, and the centre front drops.)
          const shift = t.apex.subtract(bt.apex).add(t.waistCenter.subtract(bt.waistCenter));
          bt.extraPoints[canonical] = pt.subtract(shift);
        } else if (def.rides === "waist") {
          const n1 = outwardNormal(edge, t.apex, a1);
          const n0 = outwardNormal(b0.subtract(a0), bt.apex, a0);
          const perp = pt.subtract(a1).dot(n1);
          bt.extraPoints[canonical] = lerpAlong(a0, b0, r).add(n0.multiply(perp));
        } else {
          bt.extraPoints[canonical] = lerpAlong(a0, b0, r);
        }
      } else {
        bt.extraPoints[canonical] = pt.clone();
      }
      if (Math.abs(alterState.spreadAmount) < 1e-4) centreDart(bt.extraPoints, canonical);
    } else {
      setBustLandmark(bt, canonical, pt);
    }
    bt.waistPoint = t.waistPoint.clone();
  }

  // With no spread yet, only the template moves while a mark's dragged; the piece is cut again
  // where it's let go (settleBustMarks).
  if (!isExtra && Math.abs(alterState.spreadAmount) < 1e-4) {
    drawBustTemplateHelpers();
    logBustLandmarkLocations();
    return;
  }
  if (isExtra) {
    applyBustAdjust(alterState.spreadAmount);
    return;
  }
  refreshBustWorkflow();
  logBustLandmarkLocations();
}

/**
 * Puts the template's marks back where `getBustLandmarkLocations()` found them, one by one as if
 * dragged there. The store screenshots (marketing/shots) use it to set up the same adjustment.
 */
function setBustLandmarkLocations(locations: Record<string, unknown>): boolean {
  const bounds = bustLandmarkBounds();
  const scope = Engine.paperScope;
  if (!alterState.bustTemplate || !bounds || !scope) return false;
  for (const [name, loc] of Object.entries(locations)) {
    const rel = loc as { relX?: unknown; relY?: unknown } | null;
    if (typeof rel?.relX !== "number" || typeof rel.relY !== "number") continue;
    updateBustHandle(name, new scope.Point(bounds.left + rel.relX * bounds.width, bounds.top + rel.relY * bounds.height));
  }
  return true;
}

if (typeof window !== "undefined") {
  (window as any).setBustLandmarkLocations = setBustLandmarkLocations;
}

/**
 * The waist dart when the side seam has moved out and made the waist longer: each leg stays as
 * far from its end of the waist as it was, so the dart takes up what was added and the waist
 * sews up the same size.
 */
function waistDartOnLongerWaist(
  baseT: BustTemplate,
  baseCf: paper.Point,
  baseWSide: paper.Point,
  cfShift: paper.Point,
  rotateSide: (p: paper.Point) => paper.Point,
  uSide: paper.Point,
  apex: paper.Point,
): Record<string, paper.Point> {
  const ep = baseT.extraPoints;
  const left = ep?.waistDartLeft;
  const right = ep?.waistDartRight;
  const point = ep?.waistDartPoint;
  const baseVec = baseWSide.subtract(baseCf);
  if (!left || !right || !point || baseVec.length < 1e-3) return {};
  const baseDir = baseVec.normalize();
  const along = (p: paper.Point) => p.subtract(baseCf).dot(baseDir);
  const leftIsCentre = along(left) <= along(right);
  const baseCentreLeg = leftIsCentre ? left : right;
  const baseSideLeg = leftIsCentre ? right : left;
  let centreLeg = baseCentreLeg.add(cfShift);
  let sideLeg = rotateSide(baseSideLeg);
  // Taken out (SBA) past nothing, the legs meet.
  if (sideLeg.subtract(centreLeg).dot(uSide) < 0) {
    const meet = centreLeg.add(sideLeg).multiply(0.5);
    centreLeg = meet;
    sideLeg = meet.clone();
  }
  const centre = centreLeg.add(sideLeg).multiply(0.5);
  const toCentre = centre.subtract(apex);
  const reach = point.getDistance(baseT.apex);
  return {
    waistDartLeft: leftIsCentre ? centreLeg : sideLeg,
    waistDartRight: leftIsCentre ? sideLeg : centreLeg,
    waistDartCentre: centre,
    waistDartPoint: toCentre.length > 1e-3 ? apex.add(toCentre.normalize(Math.min(reach, toCentre.length * 0.95))) : point.clone(),
  };
}

export function applyBustAdjust(
  amount: number = alterState.spreadAmount,
  unit: SpreadUnit = alterState.spreadUnit,
  direction: SpreadDirection = alterState.spreadDirection,
  reconnect: ReconnectMethod = alterState.reconnectMethod
) {
  if (!alterState.bustTemplate || !alterState.baseBustTemplate) return;
  // A princess seam is adjusted its own way (see princess.ts).
  if (isPrincess(alterState.bustPatternType)) {
    alterState.spreadAmount = amount;
    alterState.spreadUnit = unit;
    alterState.spreadDirection = direction;
    alterState.reconnectMethod = reconnect;
    const px = unit === "cm" ? (amount / 2.54) * 96 : amount * 96;
    applyPrincessAdjust(px, direction === "remove");
    return;
  }
  // Nothing of the piece above the template's waist yet (it's away from the piece): there's
  // nothing to adjust, but the template still shows, to be put on it.
  const inParts = !!getBustVariant(alterState.bustPatternType).inParts;
  if (inParts ? !putBackPiece(alterState.baseBustTemplate) : alterState.upperSectionItems.length === 0) {
    drawBustTemplateHelpers();
    return;
  }

  alterState.spreadAmount = amount;
  alterState.spreadUnit = unit;
  alterState.spreadDirection = direction;
  alterState.reconnectMethod = reconnect;

  const baseT = alterState.baseBustTemplate;
  const t = alterState.bustTemplate;
  const amountPx = unit === "cm" ? (amount / 2.54) * 96 : amount * 96;

  for (const backup of alterState.movedNodes) {
    backup.segment.point = backup.point.clone();
    backup.segment.handleIn = backup.handleIn.clone();
    backup.segment.handleOut = backup.handleOut.clone();
  }

  for (const backup of alterState.internalItemBackups) {
    backup.item.position = backup.basePosition.clone();
  }

  for (const backup of alterState.lowerItemBackups) {
    if (backup.segments && backup.item instanceof Engine.paperScope!.Path) {
      for (let i = 0; i < backup.segments.length; i++) {
        backup.item.segments[i].point = backup.segments[i].point.clone();
        backup.item.segments[i].handleIn = backup.segments[i].handleIn.clone();
        backup.item.segments[i].handleOut = backup.segments[i].handleOut.clone();
      }
    } else {
      backup.item.position = backup.basePosition.clone();
      Engine.syncGrainlineDataInItem(backup.item);
    }
  }

  if (Math.abs(amount) < 1e-4) {
    alterState.customSideSeamControl = null;
    t.waistPoint = baseT.waistPoint.clone();
    t.apex = baseT.apex.clone();
    t.cfNeck = bustFrame(baseT).cfNeck.clone();
    t.waistSide = (baseT.waistSide || baseT.waistSlashEnd).clone();
    t.waistSlashEnd = (baseT.waistSide || baseT.waistSlashEnd).clone();
    t.neckPoint = baseT.neckPoint.clone();
    t.shoulderPoint = baseT.shoulderPoint.clone();
    t.armholePoint4 = baseT.armholePoint4.clone();
    t.armholePoint5 = baseT.armholePoint5.clone();
    t.waistCenter = (baseT.waistCenter || baseT.waistSlashStart).clone();
    t.waistSlashStart = t.waistCenter.clone();
    if (baseT.extraPoints) t.extraPoints = cloneBustTemplate(baseT).extraPoints;

    const variant = getBustVariant(alterState.bustPatternType);
    const hasSideDart = variant.extras.some((e) => e.key === "sideDartCentre");
    if (hasSideDart && t.extraPoints?.sideDartPoint && t.extraPoints?.sideDartUpper && t.extraPoints?.sideDartLower) {
      const baseArmscye = baseT.armscyeSide || baseT.armholePoint1;
      const baseWSide = baseT.waistSide || baseT.waistSlashEnd;
      const defaultUpperCtrl = t.extraPoints.sideDartUpper ? baseArmscye.add(t.extraPoints.sideDartUpper).multiply(0.5) : null;
      const currUpperCtrl = alterState.customSideSeamControlUpper || defaultUpperCtrl;
      const defaultLowerCtrl = t.extraPoints.sideDartLower ? t.extraPoints.sideDartLower.add(baseWSide).multiply(0.5) : null;
      const currLowerCtrl = alterState.customSideSeamControlLower || defaultLowerCtrl;
      const upperSeamDir = currUpperCtrl
        ? currUpperCtrl.subtract(t.extraPoints.sideDartUpper)
        : baseArmscye.subtract(t.extraPoints.sideDartUpper);
      const lowerSeamDir = currLowerCtrl
        ? currLowerCtrl.subtract(t.extraPoints.sideDartLower)
        : baseWSide.subtract(t.extraPoints.sideDartLower);
      const pressDir = alterState.spreadDirection === "remove" ? "down" : "up";
      const trued = trueDart(
        t.extraPoints.sideDartPoint,
        t.extraPoints.sideDartUpper,
        t.extraPoints.sideDartLower,
        pressDir,
        upperSeamDir,
        lowerSeamDir
      );
      updateSideDartOutlines(baseArmscye, baseWSide, trued, currUpperCtrl, currLowerCtrl, new paper.Point(0, 0));
    }

    drawBustTemplateHelpers();
    return;
  }

  const { cfNeck: baseCfNeck, cfDown, uSide } = bustFrame(baseT);
  const sideWaistPt = alterState.sideWaistPoint || baseT.waistSide || baseT.waistSlashEnd;

  const waistDelta = direction === "remove"
    ? uSide.multiply(-amountPx)
    : uSide.multiply(amountPx);

  const variant = getBustVariant(alterState.bustPatternType);
  const cuts = variant.cuts;
  const vHingeToWaist = sideWaistPt.subtract(baseT[variant.lengthRef]);
  const cross = vHingeToWaist.x * waistDelta.y - vHingeToWaist.y * waistDelta.x;
  const rotSign = cross >= 0 ? 1 : -1;

  // A side that turns as one piece: turned so its waist end moves out by the amount.
  const rigidReach = Math.abs(sideWaistPt.subtract(insetHinge(baseT[variant.lengthRef], baseT.apex, alterState.seamAllowancePx)).cross(uSide));
  const armLength = Math.max(variant.rigidSide ? rigidReach : vHingeToWaist.length, 50);
  const totalAngleDeg = (amountPx / armLength) * (180 / Math.PI) * rotSign;

  const thetas = cuts.map(() => totalAngleDeg / cuts.length);

  const saPx = alterState.seamAllowancePx;
  const getHinge = (edgePt: paper.Point, targetPt: paper.Point) => insetHinge(edgePt, targetPt, saPx);

  const baseSlice4Start = baseT.apex.add(baseT.shoulderPoint).multiply(0.5);
  const H: paper.Point[] = [];
  const rotateChain = (pt: paper.Point, count: number) => {
    let p = pt.clone();
    for (let i = 0; i < count; i++) p = p.rotate(thetas[i], H[i]);
    return p;
  };
  cuts.forEach((c, k) => {
    const target = c.hingeToward === "slice4" ? baseSlice4Start : baseT.apex;
    H.push(rotateChain(getHinge(baseT[c.key], target), k));
  });

  const landmarkPt = (key: BustCutKey) => {
    const k = cuts.findIndex((c) => c.key === key);
    return k < 0 ? baseT[key].clone() : rotateChain(baseT[key], k);
  };
  const neckPt = landmarkPt("neckPoint");
  const shoulderPt = landmarkPt("shoulderPoint");
  const arm4Pt = landmarkPt("armholePoint4");
  const arm5Pt = landmarkPt("armholePoint5");
  const arm1Pt = rotateChain(baseT.armscyeSide || baseT.armholePoint1, cuts.length);

  t.neckPoint = neckPt.clone();
  t.shoulderPoint = shoulderPt.clone();
  t.armholePoint4 = arm4Pt.clone();
  t.armholePoint5 = arm5Pt.clone();
  t.armholePoint1 = arm1Pt.clone();
  if (t.armscyeSide) t.armscyeSide = arm1Pt.clone();

  const baseArmscye = baseT.armscyeSide || baseT.armholePoint1;
  const baseWSide = baseT.waistSide || baseT.waistSlashEnd;
  const baseCtrl = baseT.sideSeamControl || baseArmscye.add(baseWSide).multiply(0.5);
  const origSideLen = baseArmscye.getDistance(baseWSide);

  const arm1Disp = arm1Pt.subtract(baseArmscye);

  let expectedDeltaCf = (amountPx * 0.5) * (direction === "remove" ? -1 : 1);
  if (variant.rigidSide) {
    // No side dart to make the side longer: the centre front drops only as far as the waist
    // dart's side leg does, turning with the side, so the dart sews up even.
    const sideLeg = [baseT.extraPoints?.waistDartLeft, baseT.extraPoints?.waistDartRight]
      .filter((p): p is paper.Point => Boolean(p))
      .sort((a, b) => a.getDistance(baseT.waistSide || baseT.waistSlashEnd) - b.getDistance(baseT.waistSide || baseT.waistSlashEnd))[0];
    if (sideLeg) expectedDeltaCf = rotateChain(sideLeg, cuts.length).subtract(sideLeg).dot(cfDown);
  }
  const cfShift = cfDown.multiply(expectedDeltaCf);

  // With no side dart, the side seam turns out with the armhole, its waist end too. With one, the
  // side below the dart moves out by the amount and drops with the centre front.
  const hasSideDart = variant.extras.some((e) => e.key === "sideDartCentre");
  const hasWaistDart = variant.extras.some((e) => e.key === "waistDartCentre");
  const moveSide = (p: paper.Point) => {
    if (variant.rigidSide) return rotateChain(p, cuts.length);
    return hasSideDart ? p.add(waistDelta).add(cfShift) : p.clone();
  };
  // With only a side dart nothing would take up extra width at the waist, so the side's waist end
  // drops with the centre front without moving out.
  const actualSideWaist = hasSideDart && !hasWaistDart ? baseWSide.add(cfShift) : moveSide(baseWSide);
  const sideShift = moveSide(baseWSide).subtract(baseWSide);
  t.waistSide = actualSideWaist.clone();
  t.waistSlashEnd = actualSideWaist.clone();

  const defaultCtrl = arm1Pt.add(actualSideWaist).multiply(0.5);
  const currCtrl = alterState.customSideSeamControl
    ? alterState.customSideSeamControl.clone()
    : defaultCtrl;

  const baseCf = baseT.waistCenter || baseT.waistSlashStart;
  const cfWaist = baseCf.add(cfShift);
  t.waistCenter = cfWaist.clone();
  t.waistSlashStart = cfWaist.clone();

  const apexPt = baseT.apex.clone().add(waistDelta);
  const waistPt = baseT.waistPoint.clone().add(waistDelta);

  t.waistPoint = waistPt.clone();
  t.apex = apexPt.clone();

  let currSideLen: number;
  if (alterState.customSideSeamControl) {
    const currCurve = new Engine.paperScope!.Path({ insert: false });
    currCurve.add(arm1Pt);
    currCurve.quadraticCurveTo(currCtrl, actualSideWaist);
    currSideLen = currCurve.length;
    currCurve.remove();
  } else {
    currSideLen = arm1Pt.getDistance(actualSideWaist);
  }

  const deltaSideLen = currSideLen - origSideLen;

  let sideTan = alterState.customSideSeamControl
    ? actualSideWaist.subtract(currCtrl)
    : actualSideWaist.subtract(arm1Pt);
  if (sideTan.length < 1e-3) {
    sideTan = actualSideWaist.subtract(arm1Pt);
  }
  const sideDir = sideTan.length > 1e-3 ? sideTan.normalize() : new paper.Point(0, 1);
  // A side dart takes up the difference in length, so what's below stays joined to the side.
  const sTarget = alterState.bustEndsAtWaist || hasSideDart ? actualSideWaist : actualSideWaist.subtract(sideDir.multiply(deltaSideLen));
  const cTarget = cfWaist;

  const cfDisp = cTarget.subtract(baseCf);
  const sideDisp = sTarget.subtract(baseWSide);
  const cfU = baseCf.dot(uSide);
  const sideU = baseWSide.dot(uSide);
  const wDistU = sideU - cfU;

  const getTetherDisp = (pt: paper.Point, minU = cfU, spanU = wDistU) => {
    let proj = 0;
    if (Math.abs(spanU) > 1e-4) {
      proj = (pt.dot(uSide) - minU) / spanU;
      proj = Math.max(0, Math.min(1, proj));
    }
    return cfDisp.multiply(1 - proj).add(sideDisp.multiply(proj));
  };

  const baseDartLeft = baseT.extraPoints?.waistDartLeft;
  const baseDartRight = baseT.extraPoints?.waistDartRight;

  for (const backup of alterState.lowerItemBackups) {
    if (backup.segments && backup.item instanceof Engine.paperScope!.Path) {
      if (alterState.bustEndsAtWaist && backup.item.data?.isWaistHem && (variant.rigidSide || hasSideDart) && baseDartLeft && baseDartRight) {
        const uLeft = baseDartLeft.dot(uSide);
        const uRight = baseDartRight.dot(uSide);
        const centreLegU = Math.min(uLeft, uRight);
        const sideLegU = Math.max(uLeft, uRight);
        const dartSpanU = sideLegU - centreLegU;
        for (let i = 0; i < backup.segments.length; i++) {
          const baseP = backup.segments[i].point;
          const pU = baseP.dot(uSide);
          if (pU <= centreLegU + 1e-3) {
            backup.item.segments[i].point = baseP.add(cfShift);
            backup.item.segments[i].handleIn = backup.segments[i].handleIn.clone();
            backup.item.segments[i].handleOut = backup.segments[i].handleOut.clone();
          } else if (pU >= sideLegU - 1e-3) {
            const turn = variant.rigidSide ? totalAngleDeg : 0;
            backup.item.segments[i].point = moveSide(baseP);
            backup.item.segments[i].handleIn = backup.segments[i].handleIn.rotate(turn);
            backup.item.segments[i].handleOut = backup.segments[i].handleOut.rotate(turn);
          } else {
            const frac = dartSpanU > 1e-4 ? (pU - centreLegU) / dartSpanU : 0.5;
            const sideDispAtP = moveSide(baseP).subtract(baseP);
            backup.item.segments[i].point = baseP.add(cfShift.multiply(1 - frac).add(sideDispAtP.multiply(frac)));
            backup.item.segments[i].handleIn = backup.segments[i].handleIn.clone();
            backup.item.segments[i].handleOut = backup.segments[i].handleOut.clone();
          }
        }
      } else {
        let minU = cfU;
        let spanU = wDistU;
        if (
          alterState.bustEndsAtWaist &&
          backup.item.data?.isWaistHem &&
          typeof backup.item.data?.bustOutlineIdx === "number" &&
          backup.item.data.bustOutlineIdx > 0 &&
          backup.segments.length > 0
        ) {
          const us = backup.segments.map((s) => s.point.dot(uSide));
          minU = Math.min(...us);
          spanU = Math.max(...us) - minU;
        }
        for (let i = 0; i < backup.segments.length; i++) {
          const baseP = backup.segments[i].point;
          const disp = getTetherDisp(baseP, minU, spanU);
          backup.item.segments[i].point = baseP.add(disp);
          backup.item.segments[i].handleIn = backup.segments[i].handleIn.clone();
          backup.item.segments[i].handleOut = backup.segments[i].handleOut.clone();
        }
      }
      if (backup.item.firstSegment) backup.item.firstSegment.handleIn = new Engine.paperScope!.Point(0, 0);
      if (backup.item.lastSegment) backup.item.lastSegment.handleOut = new Engine.paperScope!.Point(0, 0);
    } else {
      const disp = getTetherDisp(backup.basePosition);
      backup.item.position = backup.basePosition.add(disp);
      Engine.syncGrainlineDataInItem(backup.item);
    }
  }

  for (const backup of alterState.movedNodes) {
    if (backup.spanIndex === -1) continue;
    const span = backup.spanIndex ?? 0;
    const seg = backup.segment;
    const baseP = backup.point.clone();
    const baseHIn = backup.handleIn.clone();
    const baseHOut = backup.handleOut.clone();

    if (span === 0) {
      if (baseP.subtract(baseT.apex).dot(cfDown) >= -1 || baseP.getDistance(baseCf) < 40) {
        seg.point = baseP.add(cfShift);
      } else {
        seg.point = baseP;
      }
    } else if (span <= cuts.length) {
      seg.point = rotateChain(baseP, span);
      const totalR = thetas.slice(0, span).reduce((a, b) => a + b, 0);
      if (!baseHIn.isZero()) seg.handleIn = baseHIn.rotate(totalR);
      if (!baseHOut.isZero()) seg.handleOut = baseHOut.rotate(totalR);
    } else if (variant.id !== "dartless") {
      seg.point = baseP.add(waistDelta);
    }
  }

  if (variant.id === "dartless") {
    const outlines = getUpperOutlines();
    const outlineCount = Math.max(1, outlines.length);
    const curved = Boolean(alterState.customSideSeamControl);
    const waistSideDisp = actualSideWaist.subtract(baseWSide);
    for (let idx = 0; idx < outlineCount; idx++) {
      const lastCutBackups = alterState.movedNodes.filter((b) => (b.outlineIndex ?? 0) === idx && b.spanIndex === cuts.length);
      const span5Backups = alterState.movedNodes.filter((b) => (b.outlineIndex ?? 0) === idx && b.spanIndex === cuts.length + 1);
      if (idx === 0) {
        redrawDartlessSideSeam(lastCutBackups, span5Backups, arm1Pt, currCtrl, actualSideWaist, curved);
      } else {
        const secArm = lastCutBackups.length > 0 ? lastCutBackups[lastCutBackups.length - 1].segment.point.clone() : arm1Pt;
        const secWaist = span5Backups.length > 0 ? span5Backups[span5Backups.length - 1].point.add(waistSideDisp) : actualSideWaist;
        const secCtrl = currCtrl.add(secArm.subtract(arm1Pt).add(secWaist.subtract(actualSideWaist)).multiply(0.5));
        redrawDartlessSideSeam(lastCutBackups, span5Backups, secArm, secCtrl, secWaist, curved);
      }
    }
  }

  const cfApexBase = baseCfNeck.add(cfDown.multiply(baseT.apex.subtract(baseCfNeck).dot(cfDown)));
  const getUpperDisp = (pt: paper.Point): paper.Point => {
    const cps: Array<{ p: paper.Point; d: paper.Point }> = [
      { p: baseT.neckPoint, d: neckPt.subtract(baseT.neckPoint) },
      { p: baseT.shoulderPoint, d: shoulderPt.subtract(baseT.shoulderPoint) },
      { p: baseT.armholePoint4, d: arm4Pt.subtract(baseT.armholePoint4) },
      { p: baseT.armholePoint5, d: arm5Pt.subtract(baseT.armholePoint5) },
      { p: baseArmscye, d: arm1Disp },
      { p: baseCtrl, d: currCtrl.subtract(baseCtrl) },
      { p: baseWSide, d: actualSideWaist.subtract(baseWSide) },
      { p: baseCf, d: cfShift },
      { p: baseCfNeck.add(cfApexBase).multiply(0.5), d: new paper.Point(0, 0) },
      { p: baseT.apex, d: waistDelta },
      { p: baseT.waistPoint, d: waistDelta },
    ];

    let wSum = 0;
    let dispX = 0;
    let dispY = 0;

    for (const cp of cps) {
      const dx = pt.x - cp.p.x;
      const dy = pt.y - cp.p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < 1e-4) {
        return cp.d.clone();
      }
      const w = 1 / d2;
      wSum += w;
      dispX += cp.d.x * w;
      dispY += cp.d.y * w;
    }

    return wSum > 0 ? new paper.Point(dispX / wSum, dispY / wSum) : new paper.Point(0, 0);
  };

  for (const backup of alterState.internalItemBackups) {
    const disp = getUpperDisp(backup.basePosition);
    backup.item.position = backup.basePosition.add(disp);
  }

  const displayExtras: Record<string, paper.Point> = {};
  for (const def of variant.extras) {
    const basePt = baseT.extraPoints?.[def.key];
    if (!basePt) continue;
    if (def.key === "sideDartUpper") {
      displayExtras[def.key] = basePt.rotate(thetas[cuts.length - 1] || totalAngleDeg, H[cuts.length - 1] || arm5Pt);
    } else if (def.key === "sideDartPoint") {
      const baseCentre = baseT.extraPoints?.sideDartCentre || baseArmscye.add(baseWSide).multiply(0.4);
      const upperCut = baseCentre.rotate(thetas[cuts.length - 1] || totalAngleDeg, H[cuts.length - 1] || arm5Pt);
      const lowerCut = baseCentre.add(sideShift);
      const midCut = upperCut.add(lowerCut).multiply(0.5);
      const d = basePt.subtract(baseT.apex).length;
      displayExtras[def.key] = apexPt.add(midCut.subtract(apexPt).normalize(Math.min(d, midCut.subtract(apexPt).length * 0.95)));
    } else if (def.key === "sideDartCentre") {
      const baseCentre = basePt;
      const upperCut = baseCentre.rotate(thetas[cuts.length - 1] || totalAngleDeg, H[cuts.length - 1] || arm5Pt);
      const lowerCut = baseCentre.add(sideShift);
      displayExtras[def.key] = upperCut.add(lowerCut).multiply(0.5);
    } else if (def.rides === "side") {
      displayExtras[def.key] = basePt.add(sideShift);
    } else if (def.rides === "centreline_waist") {
      const baseCentre = baseT.extraPoints?.waistDartCentre || baseCf.add(baseWSide).multiply(0.35);
      const midCut = baseCentre.add(waistDelta);
      const d = basePt.subtract(baseT.apex).length;
      displayExtras[def.key] = apexPt.add(midCut.subtract(apexPt).normalize(Math.min(d, midCut.subtract(apexPt).length * 0.95)));
    } else {
      const [a0, b0, a1, b1] = [baseCf, baseWSide, cfWaist, actualSideWaist];
      const edge0 = b0.subtract(a0);
      const edge1 = b1.subtract(a1);
      const r = edge0.length > 1e-3 ? basePt.subtract(a0).dot(edge0) / (edge0.length * edge0.length) : 0;
      const n0 = outwardNormal(edge0, baseT.apex, a0);
      const n1 = outwardNormal(edge1, apexPt, a1);
      const perp = basePt.subtract(a0).dot(n0);
      displayExtras[def.key] = lerpAlong(a1, b1, r).add(n1.multiply(perp));
    }
  }

  // The waist dart takes up what the side added at the waist.
  if (variant.rigidSide || (hasSideDart && hasWaistDart)) {
    Object.assign(displayExtras, waistDartOnLongerWaist(baseT, baseCf, baseWSide, cfShift, moveSide, uSide, apexPt));
  }

  const defaultUpperCtrl = displayExtras.sideDartUpper ? arm1Pt.add(displayExtras.sideDartUpper).multiply(0.5) : null;
  const currUpperCtrl = alterState.customSideSeamControlUpper
    ? alterState.customSideSeamControlUpper.clone()
    : defaultUpperCtrl;

  const defaultLowerCtrl = displayExtras.sideDartLower ? displayExtras.sideDartLower.add(actualSideWaist).multiply(0.5) : null;
  const currLowerCtrl = alterState.customSideSeamControlLower
    ? alterState.customSideSeamControlLower.clone()
    : defaultLowerCtrl;

  if (currUpperCtrl) t.sideSeamControlUpper = currUpperCtrl.clone();
  if (currLowerCtrl) t.sideSeamControlLower = currLowerCtrl.clone();
  t.cfNeck = baseCfNeck.clone();
  t.extraPoints = displayExtras;

  const displayTemplate: BustTemplate = {
    apex: apexPt.clone(),
    cfNeck: baseCfNeck.clone(),
    shoulderPoint: shoulderPt.clone(),
    armholePoint4: arm4Pt.clone(),
    armholePoint5: arm5Pt.clone(),
    armholePoint1: arm1Pt.clone(),
    armscyeSide: arm1Pt.clone(),
    waistPoint: waistPt.clone(),
    waistSide: actualSideWaist.clone(),
    waistCenter: cfWaist.clone(),
    waistSlashStart: cfWaist.clone(),
    waistSlashEnd: actualSideWaist.clone(),
    neckPoint: baseT.neckPoint.clone(),
    sideSeamControl: currCtrl.clone(),
    sideSeamControlUpper: currUpperCtrl ? currUpperCtrl.clone() : undefined,
    sideSeamControlLower: currLowerCtrl ? currLowerCtrl.clone() : undefined,
    extraPoints: displayExtras,
  };

  if (hasSideDart && displayExtras.sideDartPoint && displayExtras.sideDartUpper && displayExtras.sideDartLower) {
    const upperSeamDir = currUpperCtrl
      ? currUpperCtrl.subtract(displayExtras.sideDartUpper)
      : arm1Pt.subtract(displayExtras.sideDartUpper);
    const lowerSeamDir = currLowerCtrl
      ? currLowerCtrl.subtract(displayExtras.sideDartLower)
      : actualSideWaist.subtract(displayExtras.sideDartLower);
    const pressDir = alterState.spreadDirection === "remove" ? "down" : "up";
    const trued = trueDart(
      displayExtras.sideDartPoint,
      displayExtras.sideDartUpper,
      displayExtras.sideDartLower,
      pressDir,
      upperSeamDir,
      lowerSeamDir
    );
    let legs = { upperLeg: trued.upperLeg, lowerLeg: trued.lowerLeg };
    if (inParts) {
      legs = moveForSideDart({
        base: baseT,
        hinge: H[0],
        turn: thetas[0],
        out: waistDelta,
        drop: cfShift,
        tip: displayExtras.sideDartPoint,
        press: pressDir,
        upperCurve: alterState.customSideSeamControlUpper,
        lowerCurve: alterState.customSideSeamControlLower,
      }) ?? legs;
    } else updateSideDartOutlines(arm1Pt, actualSideWaist, trued, currUpperCtrl, currLowerCtrl, actualSideWaist.subtract(baseWSide));
    displayExtras.sideDartUpper = legs.upperLeg.clone();
    displayExtras.sideDartLower = legs.lowerLeg.clone();
    if (t.extraPoints) {
      t.extraPoints.sideDartUpper = legs.upperLeg.clone();
      t.extraPoints.sideDartLower = legs.lowerLeg.clone();
    }
  }

  if (hasWaistDart && displayExtras.waistDartPoint && displayExtras.waistDartLeft && displayExtras.waistDartRight) {
    const truedW = trueWaistDart(
      displayExtras.waistDartPoint,
      displayExtras.waistDartLeft,
      displayExtras.waistDartRight,
      cfWaist,
      actualSideWaist
    );
    displayExtras.waistDartLeft = truedW.leftLeg.clone();
    displayExtras.waistDartRight = truedW.rightLeg.clone();
    displayExtras.waistDartCentre = truedW.leftLeg.add(truedW.rightLeg).multiply(0.5);
    if (t.extraPoints) {
      t.extraPoints.waistDartLeft = truedW.leftLeg.clone();
      t.extraPoints.waistDartRight = truedW.rightLeg.clone();
      t.extraPoints.waistDartCentre = displayExtras.waistDartCentre.clone();
    }
    if (inParts) moveForWaistDart({ base: baseT, hinge: H[0], turn: thetas[0], drop: cfShift, tip: displayExtras.waistDartPoint, endsAtWaist: alterState.bustEndsAtWaist });
    else if (alterState.bustEndsAtWaist) moveWaistDartNotch(baseT.extraPoints || {}, displayExtras);
  }

  drawBustTemplateHelpers(displayTemplate);
}

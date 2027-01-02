import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { BustPatternType, BustTemplate, SpreadDirection, SpreadUnit } from "../types";
import { alterState } from "../state";
import { insetHinge } from "../draw";
import { BustCutKey, bustFrame, cloneBustTemplate, ensureBustExtras, getBustVariant, isPrincess, lerpAlong, outwardNormal, trueDart, trueWaistDart } from "./variants";
import { bustLandmarkBounds, drawBustTemplateHelpers, logBustLandmarkLocations } from "./helpers";
import { computeWaistPointFromCf, reinitBustTemplate } from "./init";
import { applyPrincessAdjust } from "./princess";
import { armholeTurn, putBackPiece, SHUT, turnToMove } from "./in-parts";
import { moveForSideDart } from "./side-dart";
import { moveForWaistDart, withOwnLegs } from "./waist-dart";
import { moveForNoDart, sideOverBust, sideAtBust, sideShiftKeepingLength } from "./no-dart";
import { clearPrincessCentreFront } from "../centre-front";
import { isPrincessMark, movePrincessMark } from "./princess-template";

/**
 * A mark's been let go: the piece is cut again where the marks are now, so what's shown once the
 * amount's set is what it makes, and what it shows when opened again.
 */
export function settleBustMarks() {
  if (!isPrincess(alterState.bustPatternType)) refreshBustWorkflow();
}

export function refreshBustWorkflow() {
  if (!alterState.bustTemplate) return;
  const t = alterState.bustTemplate;
  const baseT = alterState.baseBustTemplate;
  const wCenter = baseT ? (baseT.waistCenter || baseT.waistSlashStart) : (t.waistCenter || t.waistSlashStart);
  const wSide = baseT ? (baseT.waistSide || baseT.waistSlashEnd) : (t.waistSide || t.waistSlashEnd);
  const armscye = baseT ? (baseT.armscyeSide || baseT.armholePoint1) : (t.armscyeSide || t.armholePoint1);

  ensureBustExtras(getBustVariant(alterState.bustPatternType), t);
  // Nothing's cut ahead of time: applyBustAdjust starts from a fresh copy of the piece.
  alterState.waistCutStart = wCenter.clone();
  alterState.waistCutEnd = wSide.clone();

  if (!alterState.baseBustTemplate) {
    alterState.baseBustTemplate = {
      apex: t.apex.clone(),
      cfNeck: bustFrame(t).cfNeck.clone(),
      waistPoint: t.waistPoint.clone(),
      armscyeSide: armscye.clone(),
      armholePoint1: armscye.clone(),
      shoulderPoint: t.shoulderPoint.clone(),
      neckPoint: t.neckPoint.clone(),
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
  "armholePoint5",
  "waistCenter",
  "waistSide",
] as const;

function canonicalBustHandle(name: string): string {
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
          // (It goes with the bust point.)
          bt.extraPoints[canonical] = pt.subtract(t.apex.subtract(bt.apex));
        } else if (canonical === "sideDartUpper") {
          // Above it, it turns with the armhole.
          const hinge = insetHinge(bt.armholePoint5, bt.apex, alterState.seamAllowancePx);
          bt.extraPoints[canonical] = pt.rotate(-armholeTurn(bt, t, hinge), hinge);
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
 * Where the side seam comes to the waist with no dart, once the rest has turned: where it was, if the piece
 * ends there. If it goes on below, it moves along the seam by what that changed in length, so the whole
 * side seam still matches the back's. A seam shaped by hand is measured as it's drawn.
 */
function sideWaistWithNoDart(move: Parameters<typeof sideShiftKeepingLength>[0], baseUnderarm: paper.Point, waist: paper.Point, underarm: paper.Point): paper.Point {
  if (alterState.bustEndsAtWaist) return waist.clone();
  const by = alterState.customSideSeamControl;
  if (!by) return waist.add(sideShiftKeepingLength(move));
  const seam = new paper.Path({ segments: [underarm], insert: false });
  seam.quadraticCurveTo(by, waist);
  const way = waist.subtract(by.getDistance(waist) > 1e-3 ? by : underarm);
  return waist.subtract(way.normalize(seam.length - baseUnderarm.getDistance(waist)));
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
  // Taken in by all the dart was, the legs meet.
  if (sideLeg.subtract(centreLeg).dot(uSide) <= SHUT) {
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
  direction: SpreadDirection = alterState.spreadDirection
) {
  if (!alterState.bustTemplate || !alterState.baseBustTemplate) return;
  // A princess seam is adjusted its own way (see princess.ts).
  if (isPrincess(alterState.bustPatternType)) {
    alterState.spreadAmount = amount;
    alterState.spreadUnit = unit;
    alterState.spreadDirection = direction;
    const px = unit === "cm" ? (amount / 2.54) * 96 : amount * 96;
    applyPrincessAdjust(px, direction === "remove");
    return;
  }
  // The template's away from the piece: there's nothing to adjust, but it still shows, to be put on it.
  if (!putBackPiece(alterState.baseBustTemplate)) {
    drawBustTemplateHelpers();
    return;
  }

  alterState.spreadAmount = amount;
  alterState.spreadUnit = unit;
  alterState.spreadDirection = direction;

  const marks = alterState.baseBustTemplate;
  const t = alterState.bustTemplate;
  const amountPx = unit === "cm" ? (amount / 2.54) * 96 : amount * 96;

  if (Math.abs(amount) < 1e-4) {
    alterState.customSideSeamControl = null;
    t.waistPoint = marks.waistPoint.clone();
    t.apex = marks.apex.clone();
    t.cfNeck = bustFrame(marks).cfNeck.clone();
    t.waistSide = (marks.waistSide || marks.waistSlashEnd).clone();
    t.waistSlashEnd = (marks.waistSide || marks.waistSlashEnd).clone();
    t.neckPoint = marks.neckPoint.clone();
    t.shoulderPoint = marks.shoulderPoint.clone();
    t.armholePoint5 = marks.armholePoint5.clone();
    t.armholePoint1 = (marks.armscyeSide || marks.armholePoint1).clone();
    t.armscyeSide = t.armholePoint1.clone();
    t.waistCenter = (marks.waistCenter || marks.waistSlashStart).clone();
    t.waistSlashStart = t.waistCenter.clone();
    if (marks.extraPoints) t.extraPoints = cloneBustTemplate(marks).extraPoints;

    drawBustTemplateHelpers();
    return;
  }

  const baseT = withOwnLegs(marks);
  const { cfNeck: baseCfNeck, cfDown, uSide } = bustFrame(baseT);

  const waistDelta = direction === "remove"
    ? uSide.multiply(-amountPx)
    : uSide.multiply(amountPx);

  const variant = getBustVariant(alterState.bustPatternType);
  const cuts = variant.cuts;
  const baseH = cuts.map((key) => insetHinge(baseT[key], baseT.apex, alterState.seamAllowancePx));
  // Turned so the bust moves out by the amount, where it's needed: the bust point or, with no dart, the side seam level with it.
  const isDartless = variant.id === "dartless";
  const turn = turnToMove(isDartless ? sideAtBust(baseT) : baseT.apex, baseH, waistDelta);
  const thetas = cuts.map(() => turn);

  const H: paper.Point[] = [];
  const rotateChain = (pt: paper.Point, count: number) => {
    let p = pt.clone();
    for (let i = 0; i < count; i++) p = p.rotate(thetas[i], H[i]);
    return p;
  };
  baseH.forEach((hinge, k) => H.push(rotateChain(hinge, k)));

  const landmarkPt = (key: BustCutKey) => {
    const k = cuts.indexOf(key);
    return k < 0 ? baseT[key].clone() : rotateChain(baseT[key], k);
  };
  const neckPt = landmarkPt("neckPoint");
  const shoulderPt = landmarkPt("shoulderPoint");
  const arm5Pt = landmarkPt("armholePoint5");
  const arm1Pt = rotateChain(baseT.armscyeSide || baseT.armholePoint1, cuts.length);

  t.neckPoint = neckPt.clone();
  t.shoulderPoint = shoulderPt.clone();
  t.armholePoint5 = arm5Pt.clone();
  t.armholePoint1 = arm1Pt.clone();
  if (t.armscyeSide) t.armscyeSide = arm1Pt.clone();

  const baseArmscye = baseT.armscyeSide || baseT.armholePoint1;
  const baseWSide = baseT.waistSide || baseT.waistSlashEnd;

  // Taken in by more than the waist dart was, the waist turns only until the dart's shut, and keeps its size.
  const dartLegs = [baseT.extraPoints?.waistDartLeft, baseT.extraPoints?.waistDartRight].filter((p): p is paper.Point => Boolean(p)).sort((a, b) => a.dot(uSide) - b.dot(uSide));
  const shutTurn = variant.rigidSide && direction === "remove" && dartLegs.length === 2
    ? turnToMove(dartLegs[1], baseH, uSide.multiply(Math.min(-1e-3, dartLegs[0].subtract(dartLegs[1]).dot(uSide))))
    : null;
  const waistTurn = shutTurn !== null && Math.abs(shutTurn) < Math.abs(thetas[0]) ? shutTurn : undefined;
  const turnAtWaist = (p: paper.Point) => (waistTurn === undefined ? rotateChain(p, cuts.length) : p.rotate(waistTurn, baseH[0]));

  const hasSideDart = variant.extras.some((e) => e.key === "sideDartCentre");
  const hasWaistDart = variant.extras.some((e) => e.key === "waistDartCentre");
  let expectedDeltaCf = (amountPx * 0.5) * (direction === "remove" ? -1 : 1);
  // With a side dart, what's below the bust stays level with the bust point, which comes down as the armhole's part turns.
  // Taken in by more than the dart was, it goes up no further than it takes to shut it.
  if (hasSideDart) {
    const [upper, lower] = [baseT.extraPoints?.sideDartUpper, baseT.extraPoints?.sideDartLower].map((p) => p?.subtract(baseT.apex));
    const most = direction === "remove" && upper && lower ? Math.abs(upper.getDirectedAngle(lower)) : Infinity;
    expectedDeltaCf = baseT.apex.rotate(Math.sign(turn) * Math.min(Math.abs(turn), most), baseH[0]).subtract(baseT.apex).dot(cfDown);
  }
  if (variant.rigidSide) {
    // No side dart to make the side longer: the centre front drops only as far as the waist
    // dart's side leg does, turning with the side, so the dart sews up even.
    const sideLeg = [baseT.extraPoints?.waistDartLeft, baseT.extraPoints?.waistDartRight]
      .filter((p): p is paper.Point => Boolean(p))
      .sort((a, b) => a.getDistance(baseT.waistSide || baseT.waistSlashEnd) - b.getDistance(baseT.waistSide || baseT.waistSlashEnd))[0];
    if (sideLeg) expectedDeltaCf = turnAtWaist(sideLeg).subtract(sideLeg).dot(cfDown);
  }
  const cfShift = cfDown.multiply(expectedDeltaCf);

  // With no side dart, the side seam turns out with the armhole, its waist end too. With one, the
  // side below the dart moves out by the amount and drops with the centre front.
  // Taken in by more than the waist dart was, its waist goes in only until that's shut.
  const waistDartWidth = dartLegs.length === 2 ? dartLegs[1].subtract(dartLegs[0]).dot(uSide) : 0;
  const waistOut = hasSideDart && hasWaistDart && direction === "remove" && amountPx > waistDartWidth ? uSide.multiply(-waistDartWidth) : waistDelta;
  /** Where something on the waist by the side goes. */
  const moveSide = (p: paper.Point) => {
    if (variant.rigidSide) return turnAtWaist(p);
    return hasSideDart ? p.add(waistOut).add(cfShift) : p.clone();
  };
  // With no dart the side stays where it is at the waist, or comes up to keep the side seam's length.
  // With only a side dart nothing would take up extra width at the waist, so the side's waist end
  // drops with the centre front without moving out.
  const noDartMove = { base: baseT, cuts: cuts.map((to, k) => ({ to, hinge: baseH[k] })), turn: thetas[0], drop: cfShift };
  const actualSideWaist = isDartless
    ? sideWaistWithNoDart(noDartMove, baseArmscye, baseWSide, arm1Pt)
    : hasSideDart && !hasWaistDart ? baseWSide.add(cfShift) : moveSide(baseWSide);
  /** How far the side moves just below its dart. */
  const sideShift = waistDelta.add(cfShift);
  t.waistSide = actualSideWaist.clone();
  t.waistSlashEnd = actualSideWaist.clone();

  const middle = arm1Pt.add(actualSideWaist).multiply(0.5);
  // With no dart the seam curves out over the bust: the mark starts where a curve drawn toward it does too.
  const defaultCtrl = isDartless ? sideOverBust({ ...noDartMove, side: actualSideWaist.subtract(baseWSide) }).multiply(2).subtract(middle) : middle;
  const currCtrl = alterState.customSideSeamControl
    ? alterState.customSideSeamControl.clone()
    : defaultCtrl;

  const baseCf = baseT.waistCenter || baseT.waistSlashStart;
  const cfWaist = baseCf.add(cfShift);
  t.waistCenter = cfWaist.clone();
  t.waistSlashStart = cfWaist.clone();

  const bustShift = hasSideDart ? sideShift : waistDelta;
  const apexPt = baseT.apex.add(bustShift);
  const waistPt = baseT.waistPoint.add(bustShift);

  t.waistPoint = waistPt.clone();
  t.apex = apexPt.clone();

  const displayExtras: Record<string, paper.Point> = {};
  for (const def of variant.extras) {
    const basePt = baseT.extraPoints?.[def.key];
    if (!basePt) continue;
    if (def.key === "sideDartUpper") {
      displayExtras[def.key] = basePt.rotate(turn, H[cuts.length - 1]);
    } else if (def.key === "sideDartPoint") {
      const baseCentre = baseT.extraPoints?.sideDartCentre || baseArmscye.add(baseWSide).multiply(0.4);
      const upperCut = baseCentre.rotate(turn, H[cuts.length - 1]);
      const lowerCut = baseCentre.add(sideShift);
      const midCut = upperCut.add(lowerCut).multiply(0.5);
      const d = basePt.subtract(baseT.apex).length;
      displayExtras[def.key] = apexPt.add(midCut.subtract(apexPt).normalize(Math.min(d, midCut.subtract(apexPt).length * 0.95)));
    } else if (def.key === "sideDartCentre") {
      const baseCentre = basePt;
      const upperCut = baseCentre.rotate(turn, H[cuts.length - 1]);
      const lowerCut = baseCentre.add(sideShift);
      displayExtras[def.key] = upperCut.add(lowerCut).multiply(0.5);
    } else if (def.rides === "side") {
      displayExtras[def.key] = basePt.add(sideShift);
    } else if (def.rides === "centreline_waist") {
      const baseCentre = baseT.extraPoints?.waistDartCentre || baseCf.add(baseWSide).multiply(0.35);
      const midCut = baseCentre.add(bustShift);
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

  const move = { base: baseT, hinge: H[0], turn: thetas[0], drop: cfShift };
  const atWaist = waistTurn !== undefined ? new paper.Matrix().rotate(waistTurn, H[0]) : waistOut !== waistDelta ? new paper.Matrix().translate(waistOut.add(cfShift)) : undefined;
  const waistDartMove = () => ({ ...move, tip: displayExtras.waistDartPoint, endsAtWaist: alterState.bustEndsAtWaist, atWaist });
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
    const look = { tip: displayExtras.sideDartPoint, press: pressDir, upperCurve: alterState.customSideSeamControlUpper, lowerCurve: alterState.customSideSeamControlLower } as const;
    const moved = hasWaistDart ? moveForWaistDart({ ...waistDartMove(), sideDart: { ...look, out: waistDelta } }) : moveForSideDart({ ...look, ...move, out: waistDelta });
    const legs = moved ?? trued;
    displayExtras.sideDartUpper = legs.upperLeg.clone();
    displayExtras.sideDartLower = legs.lowerLeg.clone();
    if (t.extraPoints) {
      t.extraPoints.sideDartUpper = legs.upperLeg.clone();
      t.extraPoints.sideDartLower = legs.lowerLeg.clone();
    }
    // The part above a shut dart eases over to meet the part below, and its marks go with it.
    if (moved?.shut) {
      const { underarm, seamMiddle } = moved.shut;
      displayExtras.sideDartCentre = legs.upperLeg.clone();
      for (const to of [t, displayTemplate]) {
        to.armholePoint1 = underarm.clone();
        to.armscyeSide = underarm.clone();
        if (!alterState.customSideSeamControlUpper) to.sideSeamControlUpper = seamMiddle.clone();
      }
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
    if (!hasSideDart) moveForWaistDart(waistDartMove());
  }

  if (!hasSideDart && !hasWaistDart) {
    moveForNoDart({
      ...noDartMove,
      side: actualSideWaist.subtract(baseWSide),
      sideCurve: alterState.customSideSeamControl,
    });
  }

  drawBustTemplateHelpers(displayTemplate);
}

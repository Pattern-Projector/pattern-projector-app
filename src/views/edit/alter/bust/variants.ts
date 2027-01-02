import paper from "paper";
import { BustPatternType, BustTemplate } from "../types";

export type BustCutKey = "neckPoint" | "shoulderPoint" | "armholePoint5";

type BustExtraRide = "side" | "waist" | "centreline" | "centreline_waist";

/** A user-placed point on the template (dart centres, dart points, dart legs, side seam cut); its name is Bust.marks.<key>. */
interface BustExtraDef {
  key: string;
  /** Where the point rides after the adjustment: along the side seam, waist line, or dart centreline. */
  rides: BustExtraRide;
  /** Draw dart geometry once adjusted. */
  dart: boolean;
  defaultRatio: number;
}

/** A kind of bodice; its name is Bust.variants.<id>. */
interface BustVariantDef {
  id: BustPatternType;
  /** The marks its cuts from the bust point go to, from the centre front round. Each is hinged inside the seam allowance. */
  cuts: BustCutKey[];
  extras: BustExtraDef[];
  /**
   * The side seam turns with the armhole as one piece, so it keeps its length and has no dart: the
   * waist dart takes the extra width.
   */
  rigidSide?: boolean;
}

const SIDE_DART_CENTRE: BustExtraDef = { key: "sideDartCentre", rides: "side", dart: true, defaultRatio: 0.4 };
const SIDE_DART_POINT: BustExtraDef = { key: "sideDartPoint", rides: "centreline", dart: true, defaultRatio: 0.35 };
const SIDE_DART_UPPER: BustExtraDef = { key: "sideDartUpper", rides: "side", dart: true, defaultRatio: 0.33 };
const SIDE_DART_LOWER: BustExtraDef = { key: "sideDartLower", rides: "side", dart: true, defaultRatio: 0.47 };
const WAIST_DART: BustExtraDef[] = [
  { key: "waistDartCentre", rides: "waist", dart: true, defaultRatio: 0.35 },
  { key: "waistDartPoint", rides: "centreline_waist", dart: true, defaultRatio: 0.4 },
  { key: "waistDartLeft", rides: "waist", dart: true, defaultRatio: 0.30 },
  { key: "waistDartRight", rides: "waist", dart: true, defaultRatio: 0.40 },
];

export const BUST_VARIANTS: Record<BustPatternType, BustVariantDef> = {
  dartless: {
    id: "dartless",
    cuts: ["neckPoint", "shoulderPoint", "armholePoint5"],
    extras: [],
  },
  darted: {
    id: "darted",
    cuts: ["armholePoint5"],
    extras: [SIDE_DART_CENTRE, SIDE_DART_POINT, SIDE_DART_UPPER, SIDE_DART_LOWER],
  },
  // The side front turns out from the armhole, side seam and all, and the waist dart gets wider.
  waist_dart: {
    id: "waist_dart",
    cuts: ["armholePoint5"],
    extras: WAIST_DART,
    rigidSide: true,
  },
  waist_darted: {
    id: "waist_darted",
    cuts: ["armholePoint5"],
    extras: [SIDE_DART_CENTRE, SIDE_DART_POINT, SIDE_DART_UPPER, SIDE_DART_LOWER, ...WAIST_DART],
  },
  princess: {
    id: "princess",
    cuts: ["armholePoint5"],
    // Cut at the armhole corner, down to the waist and across to the panel seam (princess.ts).
    extras: [],
  },
  // The panel seam runs to the shoulder; the top of it is where the template's armhole corner is.
  princess_shoulder: {
    id: "princess_shoulder",
    cuts: ["armholePoint5"],
    extras: [],
  },
};

/** Whether a style is a princess seam (to the armhole or the shoulder), altered with its centre front. */
export function isPrincess(type: BustPatternType | undefined): boolean {
  return type === "princess" || type === "princess_shoulder";
}

interface TruedDartResult {
  dartPoint: paper.Point;
  upperLeg: paper.Point;
  lowerLeg: paper.Point;
  truedLength: number;
  capPoint: paper.Point;
}

/** Fallback Centre Front neck (square to the waist), used only when `t.cfNeck` is missing or degenerate. */
function fallbackCfNeck(t: BustTemplate): paper.Point {
  const wCenter = t.waistCenter || t.waistSlashStart;
  const wSide = t.waistSide || t.waistSlashEnd;
  const waistVec = wSide.subtract(wCenter);
  const waistDir = waistVec.length > 1e-4 ? waistVec.normalize() : new paper.Point(1, 0);
  let upDir = new paper.Point(-waistDir.y, waistDir.x);
  if (upDir.dot(t.apex.subtract(wCenter)) < 0) upDir = upDir.multiply(-1);
  const heightOf = (p: paper.Point) => p.subtract(wCenter).dot(upDir);
  const cfNeckDrop = Math.max(
    8,
    0.35 * Math.max(0, heightOf(t.shoulderPoint) - heightOf(t.neckPoint)) +
      0.06 * Math.max(0, heightOf(t.neckPoint) - heightOf(t.apex)),
  );
  return wCenter.add(upDir.multiply(Math.max(0, heightOf(t.neckPoint) - cfNeckDrop)));
}

/**
 * Orientation frame of the bust template derived from its Centre Front line (`cfNeck -> waistCenter`),
 * rather than assuming the waist is square to Centre Front.
 */
export function bustFrame(t: BustTemplate): { cfNeck: paper.Point; cfDown: paper.Point; uSide: paper.Point } {
  const wCenter = t.waistCenter || t.waistSlashStart;
  const wSide = t.waistSide || t.waistSlashEnd;
  const cfNeck = t.cfNeck && wCenter.getDistance(t.cfNeck) > 1e-4 ? t.cfNeck.clone() : fallbackCfNeck(t);
  const cfVec = wCenter.subtract(cfNeck);
  const cfDown = cfVec.length > 1e-4 ? cfVec.normalize() : new paper.Point(0, 1);
  const rawSide = wSide.subtract(wCenter);
  const sideRef = rawSide.length > 1e-4 ? rawSide : t.apex.subtract(wCenter);
  let uSide = new paper.Point(-cfDown.y, cfDown.x);
  if (uSide.dot(sideRef) < 0) uSide = uSide.multiply(-1);
  return { cfNeck, cfDown, uSide };
}

/** Unit normal to `edge` pointing away from `awayFrom` (dot with `origin.subtract(awayFrom) >= 0`). */
export function outwardNormal(edge: paper.Point, awayFrom: paper.Point, origin: paper.Point): paper.Point {
  const dir = edge.length > 1e-4 ? edge.normalize() : new paper.Point(1, 0);
  let norm = new paper.Point(-dir.y, dir.x);
  if (norm.dot(origin.subtract(awayFrom)) < 0) norm = norm.multiply(-1);
  return norm;
}

export function trueDart(
  dartPoint: paper.Point,
  upperLeg: paper.Point,
  lowerLeg: paper.Point,
  pressDirection: "down" | "up" = "down",
  upperSeamDir?: paper.Point,
  lowerSeamDir?: paper.Point
): TruedDartResult {
  const vu = upperLeg.subtract(dartPoint);
  const vl = lowerLeg.subtract(dartPoint);
  const lu = vu.length;
  const ll = vl.length;
  const truedLength = Math.max(lu, ll, 10);

  const uNorm = lu > 1e-4 ? vu.normalize() : new paper.Point(1, 0);
  const lNorm = ll > 1e-4 ? vl.normalize() : new paper.Point(1, 0);

  const truedUpper = dartPoint.add(uNorm.multiply(truedLength));
  const truedLower = dartPoint.add(lNorm.multiply(truedLength));

  const rawBisect = uNorm.add(lNorm);
  const bisect = rawBisect.length > 1e-4 ? rawBisect.normalize() : uNorm;
  const cosHalf = Math.max(bisect.dot(uNorm), 0.2);
  const baseCapDist = (truedLength / cosHalf) * 1.03;

  let capPoint: paper.Point | null = null;
  const seamDir = pressDirection === "up" ? upperSeamDir : lowerSeamDir;
  if (seamDir && seamDir.length > 1e-4) {
    const pressNorm = pressDirection === "up" ? uNorm : lNorm;
    const uCrease = pressNorm.multiply(2 * pressNorm.dot(bisect)).subtract(bisect);
    const denom = uCrease.x * seamDir.y - uCrease.y * seamDir.x;
    const num = pressNorm.x * seamDir.y - pressNorm.y * seamDir.x;
    if (Math.abs(denom) > 1e-4 && num / denom > 0) {
      const r = Math.min(Math.max(truedLength * (num / denom), truedLength * 0.96), truedLength * 1.35);
      capPoint = dartPoint.add(bisect.multiply(r));
    }
  }

  if (!capPoint) {
    capPoint = dartPoint.add(bisect.multiply(baseCapDist));
    const midLegs = truedUpper.add(truedLower).multiply(0.5);
    const outwardDist = capPoint.subtract(midLegs).dot(bisect);
    const minOutward = Math.max((baseCapDist - truedLength * cosHalf) * 1.2, 10);
    if (outwardDist < minOutward) {
      capPoint = capPoint.add(bisect.multiply(minOutward - outwardDist));
    }
  }

  return {
    dartPoint: dartPoint.clone(),
    upperLeg: truedUpper,
    lowerLeg: truedLower,
    truedLength,
    capPoint,
  };
}

/**
 * Where a waist dart's leg ends once it's `length` long: swung about its end of the waist, so the waist between
 * them stays the same length. Made longer straight on, it would leave the waist longer or shorter.
 */
function swungLeg(tip: paper.Point, leg: paper.Point, waistEnd: paper.Point, length: number): paper.Point {
  const toEnd = waistEnd.subtract(tip);
  const apart = toEnd.length;
  const straightOn = tip.add(leg.subtract(tip).normalize(length));
  if (apart < 1e-3) return straightOn;
  const along = (length ** 2 - leg.getDistance(waistEnd) ** 2 + apart ** 2) / (2 * apart);
  const off = length ** 2 - along ** 2;
  if (off < 0) return straightOn;
  const way = toEnd.normalize();
  const side = Math.sign(way.cross(leg.subtract(tip))) || 1;
  return tip.add(way.multiply(along)).add(new paper.Point(-way.y, way.x).multiply(side * Math.sqrt(off)));
}

/** Trues a waist dart pressed toward Centre Front using the waist seam angle on either side: the shorter leg's made as long as the other. */
export function trueWaistDart(
  dartPoint: paper.Point,
  leftLeg: paper.Point,
  rightLeg: paper.Point,
  wCenter: paper.Point,
  wSide: paper.Point,
): {
  dartPoint: paper.Point;
  leftLeg: paper.Point;
  rightLeg: paper.Point;
  capPoint: paper.Point;
  truedLength: number;
} {
  const waistVec = wSide.subtract(wCenter);
  const waistDir = waistVec.length > 1e-4 ? waistVec.normalize() : new paper.Point(1, 0);
  const leftIsCf = leftLeg.subtract(wCenter).dot(waistDir) <= rightLeg.subtract(wCenter).dot(waistDir);
  const [cfWas, sideWas] = leftIsCf ? [leftLeg, rightLeg] : [rightLeg, leftLeg];
  const [cfLength, sideLength] = [cfWas, sideWas].map((leg) => leg.getDistance(dartPoint));
  const cfLeg = cfLength < sideLength - 1e-6 ? swungLeg(dartPoint, cfWas, wCenter, sideLength) : cfWas;
  const sideLeg = sideLength < cfLength - 1e-6 ? swungLeg(dartPoint, sideWas, wSide, cfLength) : sideWas;
  const cfSeamDir = wCenter.subtract(cfLeg);
  const sideSeamDir = wSide.subtract(sideLeg);
  const trued = trueDart(dartPoint, cfLeg, sideLeg, "up", cfSeamDir, sideSeamDir);
  return {
    dartPoint: trued.dartPoint,
    leftLeg: leftIsCf ? trued.upperLeg : trued.lowerLeg,
    rightLeg: leftIsCf ? trued.lowerLeg : trued.upperLeg,
    capPoint: trued.capPoint,
    truedLength: trued.truedLength,
  };
}

export function getBustVariant(type: BustPatternType | undefined): BustVariantDef {
  return BUST_VARIANTS[type || "dartless"] || BUST_VARIANTS.dartless;
}

export function hasBustCut(variant: BustVariantDef, key: BustCutKey): boolean {
  return variant.cuts.includes(key);
}

/** Position of an extra point from its ratio along the edge it rides. */
export function lerpAlong(a: paper.Point, b: paper.Point, r: number): paper.Point {
  return a.add(b.subtract(a).multiply(r));
}

/** Ensure every extra defined by the variant exists on the template; drop the rest. */
export function ensureBustExtras(variant: BustVariantDef, t: BustTemplate) {
  const next: Record<string, paper.Point> = {};
  const wCenter = t.waistCenter || t.waistSlashStart;
  const wSide = t.waistSide || t.waistSlashEnd;
  const arm = t.armscyeSide || t.armholePoint1;

  for (const def of variant.extras) {
    const existing = t.extraPoints?.[def.key];
    if (existing) {
      next[def.key] = existing;
    } else if (def.rides === "side") {
      next[def.key] = lerpAlong(arm, wSide, def.defaultRatio);
    } else if (def.rides === "waist") {
      next[def.key] = lerpAlong(wCenter, wSide, def.defaultRatio);
    } else if (def.rides === "centreline") {
      const centre = next.sideDartCentre || t.extraPoints?.sideDartCentre || lerpAlong(arm, wSide, 0.4);
      next[def.key] = lerpAlong(t.apex, centre, def.defaultRatio);
    } else if (def.rides === "centreline_waist") {
      const centre = next.waistDartCentre || t.extraPoints?.waistDartCentre || lerpAlong(wCenter, wSide, 0.35);
      next[def.key] = lerpAlong(t.apex, centre, def.defaultRatio);
    }
  }
  t.extraPoints = next;
}

export function cloneBustTemplate(t: BustTemplate): BustTemplate {
  const out: any = {};
  for (const k of Object.keys(t)) {
    const v = (t as any)[k];
    if (k === "extraPoints") continue;
    out[k] = v && typeof v.clone === "function" ? v.clone() : v;
  }
  if (t.extraPoints) {
    out.extraPoints = {};
    for (const k of Object.keys(t.extraPoints)) out.extraPoints[k] = t.extraPoints[k].clone();
  }
  return out as BustTemplate;
}

import paper from "paper";
import { BustPatternType, BustTemplate } from "../types";

export type BustCutKey = "neckPoint" | "shoulderPoint" | "armholePoint4" | "armholePoint5";

/** A cut radiating from the bust point to the outline; hinged inside the seam allowance. */
interface BustCutDef {
  key: BustCutKey;
  /** Hinge sits on the edge→target line, inset by the seam allowance. */
  hingeToward: "apex" | "slice4";
}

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
  cuts: BustCutDef[];
  /** Landmark the hinge-to-waist lever arm is measured from. */
  lengthRef: BustCutKey;
  extras: BustExtraDef[];
  /**
   * The side seam turns with the armhole as one piece, so it keeps its length and has no dart: the
   * waist dart takes the extra width.
   */
  rigidSide?: boolean;
}

const ARMSCYE_CUT: BustCutDef = { key: "armholePoint5", hingeToward: "apex" };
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
    cuts: [
      { key: "neckPoint", hingeToward: "apex" },
      { key: "shoulderPoint", hingeToward: "apex" },
      { key: "armholePoint4", hingeToward: "slice4" },
      ARMSCYE_CUT,
    ],
    lengthRef: "shoulderPoint",
    extras: [],
  },
  darted: {
    id: "darted",
    cuts: [ARMSCYE_CUT],
    lengthRef: "armholePoint5",
    extras: [SIDE_DART_CENTRE, SIDE_DART_POINT, SIDE_DART_UPPER, SIDE_DART_LOWER],
  },
  // The side front turns out from the armhole, side seam and all, and the waist dart gets wider.
  waist_dart: {
    id: "waist_dart",
    cuts: [ARMSCYE_CUT],
    lengthRef: "armholePoint5",
    extras: WAIST_DART,
    rigidSide: true,
  },
  waist_darted: {
    id: "waist_darted",
    cuts: [ARMSCYE_CUT],
    lengthRef: "armholePoint5",
    extras: [SIDE_DART_CENTRE, SIDE_DART_POINT, SIDE_DART_UPPER, SIDE_DART_LOWER, ...WAIST_DART],
  },
  princess: {
    id: "princess",
    cuts: [ARMSCYE_CUT],
    lengthRef: "armholePoint5",
    // Cut at the armhole corner, down to the waist and across to the panel seam (princess.ts).
    extras: [],
  },
  // The panel seam runs to the shoulder; the top of it is where the template's armhole corner is.
  princess_shoulder: {
    id: "princess_shoulder",
    cuts: [ARMSCYE_CUT],
    lengthRef: "armholePoint5",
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

  const bisect = uNorm.add(lNorm).normalize();
  const cosHalf = Math.max(bisect.dot(uNorm), 0.2);
  const baseCapDist = (truedLength / cosHalf) * 1.03;

  let capPoint = dartPoint.add(bisect.multiply(baseCapDist));

  const midLegs = truedUpper.add(truedLower).multiply(0.5);
  const outwardDist = capPoint.subtract(midLegs).dot(bisect);
  const minOutward = Math.max((baseCapDist - truedLength * cosHalf) * 1.2, 10);
  if (outwardDist < minOutward) {
    capPoint = capPoint.add(bisect.multiply(minOutward - outwardDist));
  }

  return {
    dartPoint: dartPoint.clone(),
    upperLeg: truedUpper,
    lowerLeg: truedLower,
    truedLength,
    capPoint,
  };
}

export function getBustVariant(type: BustPatternType | undefined): BustVariantDef {
  return BUST_VARIANTS[type || "dartless"] || BUST_VARIANTS.dartless;
}

export function hasBustCut(variant: BustVariantDef, key: string): boolean {
  return variant.cuts.some((c) => c.key === key);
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

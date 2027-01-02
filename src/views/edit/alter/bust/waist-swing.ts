/**
 * How the parts of a front with only a waist dart move, as it's done by hand:
 *
 * - It's cut from the armhole through the bust point to the centre front, and up through the dart to the bust point.
 * - The part by the centre moves out by the amount and down, hinged to the side at the bust point, and the
 *   centre front's filled in beside it. The side turns about the armhole.
 * - At the waist, further from the armhole, the side would go out by many times the amount. Its dart leg only
 *   goes as far as opens the dart by the amount.
 * - The side's cut from its seam, level with the bust point, to the waist, and its outer part turned in about there
 *   until the waist sews up as it did. By hand it's cut from the underarm, but the bust would lose some of the amount.
 *
 * Taken in, each goes the other way.
 */
import paper from "paper";
import type { BustTemplate } from "../types";
import { turnToMove } from "./in-parts";
import { bustFrame } from "./variants";

/** How far from the side seam the side's cut is at the waist: two inches. */
const SIDE_CUT = 192;
/** How much of the way to the centre front the centre's dart leg can be taken in. */
const MOST_IN = 0.8;
/** How near the underarm, and the furthest down the side seam, it can turn in from. */
const HIGHEST_PIVOT = 144;
const LOWEST_PIVOT = 0.6;
/** The most the side turns in, in degrees. */
const MOST_SIDE_TURN = 45;

export interface WaistSwing {
  /** How far the part by the centre moves out, and how far down. */
  out: paper.Point;
  drop: paper.Point;
  /** How far the side turns at the waist, in degrees, where it's by less than at the bust: until the dart's changed by the amount, or shut. */
  waistTurn?: number;
  /** Whether the dart's shut. */
  isShut: boolean;
  /** How the side seam moves: with the side, then in about `pivot`. */
  seam: paper.Matrix;
  /** How much further out the side seam goes at `pivot` than turning takes it, so the bust changes by the whole amount: none of it at the underarm. */
  widen: paper.Point;
  /** Where the side's turned in about, the far end of the cut from it, before anything's moved, and how far down the side seam it is (0 to 1). */
  pivot: paper.Point;
  pivotDown: number;
  sideCut: paper.Point;
}

/** How far to turn `side` about `pivot`, in degrees, to be `length` from `leg`, or as near as turning gets it. */
function turnToLength(side: paper.Point, pivot: paper.Point, leg: paper.Point, length: number): number {
  const lengthAt = (by: number) => side.rotate(by, pivot).getDistance(leg);
  // The way that brings it nearer, and no further than where it's nearest.
  const nearest = side.subtract(pivot).getDirectedAngle(leg.subtract(pivot));
  const inward = Math.sign(nearest) || 1;
  let [less, more] = [-MOST_SIDE_TURN, Math.abs(nearest)];
  for (let i = 0; i < 40; i++) {
    const by = (less + more) / 2;
    if (lengthAt(inward * by) > length) less = by;
    else more = by;
  }
  return inward * less;
}

/** Turns `side` about `pivot` to be `length` from `leg`. Where turning can't bring it near enough, the seam to it is made longer or shorter too. */
export function swingToLength(side: paper.Point, pivot: paper.Point, leg: paper.Point, length: number): paper.Matrix {
  const turned = side.rotate(turnToLength(side, pivot, leg, length), pivot);
  const to = leg.add(turned.subtract(leg).normalize(length));
  const [from, now] = [side.subtract(pivot), to.subtract(pivot)];
  return new paper.Matrix().rotate(from.getDirectedAngle(now), pivot).scale(now.length / from.length, pivot);
}

/** The dart's legs, the one by the centre first. */
export function waistDartLegs(base: BustTemplate): [paper.Point, paper.Point] | null {
  const { waistDartLeft, waistDartRight } = base.extraPoints ?? {};
  if (!waistDartLeft || !waistDartRight) return null;
  const { uSide } = bustFrame(base);
  return waistDartLeft.dot(uSide) <= waistDartRight.dot(uSide) ? [waistDartLeft, waistDartRight] : [waistDartRight, waistDartLeft];
}

/** Works out the moves, for the bust to go out by `amount` (in, if it's less than 0) as the side turns by `turn` degrees about `hinge`. */
export function waistSwing(base: BustTemplate, hinge: paper.Point, turn: number, amount: number): WaistSwing | null {
  const legs = waistDartLegs(base);
  if (!legs) return null;
  const { uSide, cfDown } = bustFrame(base);
  const [centreLeg, sideLeg] = legs;
  const { waistCenter, waistSide } = base;
  const out = uSide.multiply(Math.max(amount, -MOST_IN * Math.max(0, centreLeg.subtract(waistCenter).dot(uSide))));

  const toShut = centreLeg.add(out).subtract(sideLeg).dot(uSide);
  // The centre's leg goes out by the amount and the side's by twice that, so the dart changes by the amount.
  const legOut = out.dot(uSide) * 2;
  const isShut = amount < 0 && toShut >= legOut;
  const legTurn = turnToMove(sideLeg, [hinge], uSide.multiply(amount < 0 ? Math.min(-1e-3, Math.max(toShut, legOut)) : legOut));
  const waistTurn = Math.abs(legTurn) < Math.abs(turn) ? legTurn : undefined;
  const turnAtWaist = waistTurn ?? turn;
  const drop = cfDown.multiply(base.apex.rotate(turnAtWaist, hinge).subtract(base.apex).dot(cfDown));

  // What the side's part of the waist has to be, for the two to sew up as they did.
  const newCentre = centreLeg.add(out).getDistance(waistCenter);
  const sewn = centreLeg.getDistance(waistCenter) + sideLeg.getDistance(waistSide) - newCentre;
  const underarm = base.armscyeSide || base.armholePoint1;
  const seamDown = waistSide.subtract(underarm);
  const pivotDown = Math.min(LOWEST_PIVOT, Math.max(HIGHEST_PIVOT, base.apex.subtract(underarm).dot(cfDown)) / Math.max(1, seamDown.dot(cfDown)));
  const pivot = underarm.add(seamDown.multiply(pivotDown));
  const widen = uSide.multiply(amount - pivot.rotate(turn, hinge).subtract(pivot).dot(uSide));
  const withSide = new paper.Matrix().rotate(turn, hinge).prepend(new paper.Matrix().translate(widen));
  const [leg, about, side] = [sideLeg.rotate(turnAtWaist, hinge), withSide.transform(pivot), withSide.transform(waistSide)];
  const seam = withSide.prepend(swingToLength(side, about, leg, sewn));
  const along = sideLeg.subtract(waistSide);
  const sideCut = waistSide.add(along.normalize(Math.min(SIDE_CUT, along.length / 2)));
  return { out, drop, waistTurn, isShut, seam, widen, pivot, pivotDown, sideCut };
}

/** Where the cut from the armhole comes to the centre front: straight on through the bust point, but well above the waist. */
export function throughToCentre(base: BustTemplate): paper.Point {
  const { apex, armholePoint5, waistCenter } = base;
  const { cfDown, uSide } = bustFrame(base);
  const way = apex.subtract(armholePoint5);
  const [toCentre, toWaist] = [apex.subtract(waistCenter).dot(uSide), waistCenter.subtract(apex).dot(cfDown)];
  const across = -way.dot(uSide);
  const down = across > 1e-3 ? (way.dot(cfDown) / across) * toCentre : 0;
  return apex.subtract(uSide.multiply(toCentre)).add(cfDown.multiply(Math.min(Math.max(0, down), toWaist / 2)));
}

/**
 * A bust adjustment with no dart, as cuts and moves (parts.ts):
 *
 * - Three cuts run from the bust point to the neck, the shoulder and the armhole, and one across to the
 *   centre front. The adjustment is shared out between the first three, so no one seam changes much.
 * - The top by the centre front stays. Each part after it turns about its hinge, inside the seam
 *   allowance, on top of what the ones before it turned.
 * - They turn as far as it takes for the side to move out by the whole amount level with the bust point.
 * - Below the bust the centre front moves down. Nothing takes up extra width at the waist, so the side
 *   curves back in to about where it was by there, on every size.
 */
import paper from "paper";
import { alterState } from "../state";
import type { BustTemplate } from "../types";
import { joinOutline, layerNamed } from "../dart-geometry";
import { type Cut, moveParts, moverOf, type PartsPlan } from "../parts";
import { isGrainPart } from "../utils";
import { placesAlong } from "../true-up";
import { curveByOn, curveSeam, easeInOut, frontCuts, linesLikeIt, readySides, SEAM_STEP, sideSeamOn, sidesAtWaist, turnedBy } from "./in-parts";
import type { BustCutKey } from "./variants";

interface NoDartMove {
  /** The marks as they were put on the piece. */
  base: BustTemplate;
  /** The cuts up from the bust point, from the centre front round: which mark each goes to, and where it turns. */
  cuts: { to: BustCutKey; hinge: paper.Point }[];
  /** How far each turns, in degrees. */
  turn: number;
  /** How far the centre front moves down. */
  drop: paper.Point;
  /** How far the side moves at the waist. */
  side: paper.Point;
  /** What the side seam curves toward, if the person has shaped it. */
  sideCurve?: paper.Point | null;
}

/** The part each move is for: the top by the centre front, below the bust, and then the one after each cut. */
const [TOP, BELOW, AFTER] = [0, 1, 2];

/** Where the side seam is on the template, level with the bust point (or at an end, if that's past it). */
export function sideAtBust(base: BustTemplate): paper.Point {
  const { aboveWaist } = frontCuts(base, 1);
  const [underarm, waist] = [base.armscyeSide || base.armholePoint1, base.waistSide];
  const up = aboveWaist(underarm);
  return waist.add(underarm.subtract(waist).multiply(up > 1 ? Math.min(1, Math.max(0, aboveWaist(base.apex) / up)) : 1));
}

/** The cuts, and how the parts between them move. `underarm` is where the side seam starts on the cutting line, and `narrowest` how far from the centre front it is at the waist on the narrowest size. */
function noDartPlan({ base, cuts, turn, drop, side }: NoDartMove, reach: number, underarm: paper.Point, narrowest: number): PartsPlan {
  const { apex, waistCenter, waistSide } = base;
  const { centre, waistLine, past, aboveWaist, fromCentre, round } = frontCuts(base, reach);
  const moves = [new paper.Matrix(), new paper.Matrix().translate(drop)];
  const hinges = cuts.map(({ hinge }) => hinge);
  hinges.forEach((_, i) => moves.push(turnedBy(hinges.slice(0, i + 1), turn)));
  const turned = moves[moves.length - 1];
  const [toApex, underarmUp] = [fromCentre(apex), Math.max(1, aboveWaist(underarm))];
  const bustUp = Math.min(underarmUp, Math.max(1, aboveWaist(apex)));
  const alongWaist = waistSide.subtract(waistCenter).normalize();
  const toWaist = waistCenter.subtract(apex);
  const down = toWaist.subtract(alongWaist.multiply(toWaist.dot(alongWaist))).normalize();
  // The half by the centre front only moves down: the fold and grainline are there.
  const still = toApex / 2;
  const share = (from: number, at: number, to: number) => Math.min(1, Math.max(0, (at - from) / (to - from)));
  /** How far turning with the armhole moves a point, were it `up` above the waist. */
  const turnsBy = (pt: paper.Point, up: number) => {
    const from = pt.add(down.multiply(aboveWaist(pt) - up));
    return turned.transform(from).subtract(from);
  };
  // Level with the bust the side goes straight out, not up with the armhole, which would leave the fullness above
  // the bust. It only goes up or down by its share of what the waist does, or to leave at least half the seam above it.
  const aboveBust = underarmUp - bustUp;
  const level = Math.max(side.dot(down) * (aboveBust / underarmUp), turnsBy(underarm, underarmUp).dot(down) - aboveBust / 2);
  /** How far the side moves level with the bust: the same on every size. */
  const atBust = alongWaist.multiply(turnsBy(sideAtBust(base), bustUp).dot(alongWaist)).add(down.multiply(level));
  /**
   * How far the side by a point moves: with the armhole at the underarm, out by the whole amount level with
   * the bust, and back in by the waist. It eases in and out at the bust and the waist, so the seam has no corner there.
   */
  const sideMoves = (pt: paper.Point) => {
    const up = aboveWaist(pt);
    if (up >= underarmUp) return turnsBy(pt, up);
    if (up > bustUp) {
      const f = (underarmUp - up) / (underarmUp - bustUp);
      const atUnderarm = turnsBy(pt, underarmUp);
      return atUnderarm.add(atBust.subtract(atUnderarm).multiply(f + f ** 2 - f ** 3));
    }
    const f = share(0, up, bustUp);
    return atBust.multiply(easeInOut(f));
  };
  const stretch = (pt: paper.Point) => {
    const [out, up] = [fromCentre(pt), aboveWaist(pt)];
    if (out <= still) return pt.add(drop);
    const f = share(0, up, bustUp);
    const withSide = easeInOut(f);
    const upper = sideMoves(pt).multiply(share(still, out, toApex)).add(drop.multiply((1 - share(still, out, toApex)) * withSide));
    const atWaist = drop.add(side.subtract(drop).multiply(share(still, out, narrowest)));
    return pt.add(upper).add(atWaist.multiply(1 - withSide));
  };
  const ends = cuts.map(({ to }) => round(base[to]));
  // Lines bend at the underarm, and often enough below it to follow the side as it curves.
  const levels = [underarmUp, bustUp, ...[0.75, 0.5, 0.25].map((f) => bustUp * f)].map((up) => underarm.add(down.multiply(underarmUp - up)));
  // With a point where the centre front stops going straight down, so the two sides meet halfway there.
  const centreCut: Cut = [centre[0], centre[0].subtract(alongWaist.multiply(toApex - still)), centre[1]];
  return {
    cuts: [...cuts.map(({ to, hinge }): Cut => [past(base[to]), hinge, apex]), centreCut],
    bends: [waistLine, ...levels.map((pt): Cut => [pt.subtract(alongWaist.multiply(fromCentre(pt) - toApex)), pt.add(alongWaist.multiply(reach))])],
    partAt: (pt) => {
      const at = round(pt);
      const last = ends.length - 1;
      // By the armhole it turns without changing shape, as far down as the underarm.
      if (at < ends[last]) return fromCentre(pt) >= toApex && aboveWaist(pt) >= underarmUp ? AFTER + last : BELOW;
      const next = ends.findIndex((end) => at >= end);
      return next === 0 ? TOP : AFTER + next - 1;
    },
    moves,
    stretches: { [BELOW]: stretch },
    stays: isGrainPart,
    trues: true,
  };
}

/**
 * How far the side moves at the waist, once the piece has turned. Where the piece ends there it stays. Where it
 * goes on below, it moves along the seam by what curving out over the bust adds to its length, so the whole side
 * seam still matches the back's.
 */
export function sideShiftKeepingLength(move: Omit<NoDartMove, "side" | "sideCurve">): paper.Point {
  const { base } = move;
  const [underarm, waist] = [base.armscyeSide || base.armholePoint1, base.waistSide];
  const seam = new paper.Path({ segments: [underarm, waist], insert: false });
  const places = placesAlong(seam, underarm, seam.getPointAt(seam.length / 2), waist, SEAM_STEP) ?? [underarm, waist];
  const { fromCentre } = frontCuts(base, 1);
  let side = new paper.Point(0, 0);
  // Moving the waist changes the curve a little too, so it's worked out a few times over.
  for (let i = 0; i < 6; i++) {
    const plan = noDartPlan({ ...move, side }, seam.length, underarm, fromCentre(waist));
    const length = new paper.Path({ segments: places.map(plan.stretches![BELOW]), insert: false }).length;
    side = side.subtract(waist.subtract(underarm).normalize(length - seam.length));
  }
  return side;
}

/** Where the side seam is furthest out over the bust once it's moved. */
export function sideOverBust(move: NoDartMove): paper.Point {
  const { base } = move;
  const plan = noDartPlan(move, 1, base.armscyeSide || base.armholePoint1, frontCuts(base, 1).fromCentre(base.waistSide));
  return plan.stretches![BELOW](sideAtBust(base));
}

/** Moves the piece (put back by putBackPiece). */
export function moveForNoDart(move: NoDartMove) {
  const layer = layerNamed(alterState.alteredLayerName);
  const outline = layer && joinOutline(layer);
  if (!layer || !outline) return;
  const { base, sideCurve } = move;
  const sizes = [outline, ...linesLikeIt(layer, outline)];
  const reach = outline.bounds.width + outline.bounds.height;
  const seams = sizes.map((line) => sideSeamOn(line, base));
  const plan = noDartPlan(move, reach, seams[0].underarm, sidesAtWaist(sizes, base, reach)[0]);
  const drawSides = sideCurve ? null : readySides(sizes, seams, plan.stretches![BELOW]);

  moveParts(layer, plan);

  drawSides?.();
  if (!sideCurve) return;
  const ends = seams.map(({ underarm, waist }) => [underarm, waist].map((pt) => moverOf(plan, BELOW)!(pt)));
  for (const [i, line] of sizes.entries()) curveSeam(line, ends[i][0], ends[i][1], curveByOn(sideCurve, ends[i], ends[0]));
}

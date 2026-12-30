/**
 * A bust adjustment with no dart, as cuts and moves (parts.ts):
 *
 * - Three cuts run from the bust point to the neck, the shoulder and the armhole, and one across to the
 *   centre front. The adjustment is shared out between the first three, so no one seam changes much.
 * - The top by the centre front stays. Each part after it turns about its hinge, inside the seam
 *   allowance, on top of what the ones before it turned.
 * - Below the bust the centre front moves down, and the side goes with the armhole at the underarm. Nothing
 *   takes up extra width at the waist, so it stretches back in to about where it was by there, on every size.
 */
import paper from "paper";
import { alterState } from "../state";
import type { BustTemplate } from "../types";
import { joinOutline, layerNamed } from "../dart-geometry";
import { type Cut, moveParts, moverOf, type PartsPlan } from "../parts";
import { isGrainPart } from "../utils";
import { curveByOn, curveSeam, frontCuts, linesLikeIt, sideSeamOn, sidesAtWaist } from "./in-parts";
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

/** The cuts, and how the parts between them move. `underarm` is where the side seam starts on the cutting line, and `narrowest` how far from the centre front it is at the waist on the narrowest size. */
function noDartPlan({ base, cuts, turn, drop, side }: NoDartMove, reach: number, underarm: paper.Point, narrowest: number): PartsPlan {
  const { apex, waistCenter, waistSide } = base;
  const { centre, waistLine, past, aboveWaist, fromCentre, round } = frontCuts(base, reach);
  const moves = [new paper.Matrix(), new paper.Matrix().translate(drop)];
  const turned = new paper.Matrix();
  for (const { hinge } of cuts) {
    turned.prepend(new paper.Matrix().rotate(turn, turned.transform(hinge)));
    moves.push(turned.clone());
  }
  const [toApex, underarmUp] = [fromCentre(apex), Math.max(1, aboveWaist(underarm))];
  // The half by the centre front only moves down: the fold and grainline are there.
  const still = toApex / 2;
  const share = (from: number, at: number, to: number) => Math.min(1, Math.max(0, (at - from) / (to - from)));
  /** With the armhole at the underarm, and in between the centre front and the side at the waist and below it. */
  const stretch = (pt: paper.Point) => {
    const out = fromCentre(pt);
    const withSide = share(0, aboveWaist(pt), underarmUp);
    const atUnderarm = drop.add(turned.transform(pt).subtract(pt).subtract(drop).multiply(share(still, out, toApex)));
    const atWaist = drop.add(side.subtract(drop).multiply(share(still, out, narrowest)));
    return pt.add(atUnderarm.multiply(withSide)).add(atWaist.multiply(1 - withSide));
  };
  const ends = cuts.map(({ to }) => round(base[to]));
  const alongWaist = waistSide.subtract(waistCenter).normalize();
  return {
    cuts: [...cuts.map(({ to, hinge }): Cut => [past(base[to]), hinge, apex]), centre],
    bends: [waistLine, [underarm.subtract(alongWaist.multiply(fromCentre(underarm) - toApex)), underarm.add(alongWaist.multiply(reach))]],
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

  moveParts(layer, plan);

  if (!sideCurve) return;
  const ends = seams.map(({ underarm, waist }) => [underarm, waist].map((pt) => moverOf(plan, plan.partAt(pt))!(pt)));
  for (const [i, line] of sizes.entries()) curveSeam(line, ends[i][0], ends[i][1], curveByOn(sideCurve, ends[i], ends[0]));
}

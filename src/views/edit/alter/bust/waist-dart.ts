/**
 * A bust adjustment with a waist dart, on its own or with a side dart, as cuts and moves (parts.ts):
 *
 * - One cut runs from the armhole to the bust point, one from there down through the waist dart, and one
 *   across to the centre front.
 * - The top of the front stays. The side turns about the armhole's hinge, side seam and all, and the
 *   centre moves straight down. The dart between them takes up what the side adds at the waist.
 * - With a side dart too, one more cut runs out through it. The part above it turns with the armhole, and
 *   the part between the darts moves straight out and down. The side dart's drawn as it is on its own (side-dart.ts).
 * - On a piece that ends at the waist, the cut opens its waist seam and the dart is drawn there on every
 *   size that has one. On one that goes on past it, everything below stretches from the centre to the side.
 */
import paper from "paper";
import { alterState } from "../state";
import type { BustTemplate } from "../types";
import { joinOutline, layerNamed } from "../dart-geometry";
import { type Cut, moveParts, type PartsPlan } from "../parts";
import { pointAt, replaceStretch } from "../true-up";
import { isGrainPart } from "../utils";
import { cornersOf, frontCuts, LEG_REACH, legOn, linesLikeIt, nearest, removeOwnDart, SIZE_REACH } from "./in-parts";
import { readySideDart, type SideDartLegs, type SideDartLook, takeOffSideDart } from "./side-dart";
import { bustFrame, trueWaistDart } from "./variants";

interface WaistDartMove {
  /** The marks as they were put on the piece. */
  base: BustTemplate;
  /** Where the side turns, and how far, in degrees. */
  hinge: paper.Point;
  turn: number;
  /** How far the centre front moves down. */
  drop: paper.Point;
  /** The dart's point, where it is once it's moved. */
  tip: paper.Point;
  endsAtWaist: boolean;
  /** Its side dart, if it has one too, and how far the side moves out below it. */
  sideDart?: SideDartLook & { out: paper.Point };
}

/** The part each move is for: the top, the side (below its dart, if it has one), the centre from the bust down, below the waist, and the side above its dart. */
const [TOP, SIDE, CENTRE, BELOW, ARM] = [0, 1, 2, 3, 4];

/**
 * The cuts, and how the parts between them move. `sides` is how far from the centre front the side is, on
 * the narrowest size and the widest, and `sideCut` the cut through the side dart, if there is one.
 */
function waistDartPlan({ base, hinge, turn, drop, endsAtWaist, sideDart }: WaistDartMove, reach: number, sides: [number, number], sideCut: Cut | null): PartsPlan {
  const { apex, waistCenter, waistSide } = base;
  const { waistDartLeft, waistDartRight } = base.extraPoints!;
  const { cfDown, uSide } = bustFrame(base);
  const { armhole, centre, waistLine, past, aboveWaist, fromCentre } = frontCuts(base, hinge, reach);
  /** How far round the bust point a place is, from the centre front, through the waist and up the side. */
  const round = (pt: paper.Point) => {
    const from = pt.subtract(apex);
    return (Math.atan2(from.dot(cfDown), -from.dot(uSide)) + 2 * Math.PI) % (2 * Math.PI);
  };
  const middle = waistDartLeft.add(waistDartRight).multiply(0.5);
  const [atDart, atArmhole] = [round(middle), round(base.armholePoint5)];
  const atSideDart = sideCut ? round(sideCut[1]) : atArmhole;
  const withArmhole = new paper.Matrix().rotate(turn, hinge);
  const side = sideDart ? new paper.Matrix().translate(sideDart.out.add(drop)) : withArmhole;
  const moves = [new paper.Matrix(), side, new paper.Matrix().translate(drop), new paper.Matrix(), withArmhole];
  // The half by the centre front only moves down: the fold and grainline are there.
  const still = fromCentre(apex) / 2;
  const dart: [paper.Point, paper.Point] = [apex, endsAtWaist ? past(middle) : middle];
  const cuts = [armhole, ...(sideCut ? [sideCut] : []), dart, centre];
  const [narrowest, widest] = sides;
  /** Below the waist: with the side where it joins it, on every size, and less and less from there to the centre. */
  const stretch = (pt: paper.Point) => {
    const out = fromCentre(pt);
    const onWaist = waistCenter.add(waistSide.subtract(waistCenter).multiply(Math.min(out, widest) / fromCentre(waistSide)));
    const withSide = moves[SIDE].transform(onWaist).subtract(onWaist);
    return pt.add(drop).add(withSide.subtract(drop).multiply(Math.min(1, Math.max(0, (out - still) / (narrowest - still)))));
  };
  return {
    cuts,
    bends: endsAtWaist ? [] : [waistLine],
    partAt: (pt) => {
      // A place on the waist goes with what's above it, where the dart is.
      if (!endsAtWaist && aboveWaist(pt) < -0.01) return BELOW;
      const at = round(pt);
      return at < atDart ? CENTRE : at < atSideDart ? SIDE : at < atArmhole ? ARM : TOP;
    },
    moves,
    stretches: { [BELOW]: stretch },
    stays: isGrainPart,
    // The darts stay open.
    trues: (cut) => cut !== dart && cut !== sideCut,
  };
}

/** Where the dart is on a line's waist seam: its leg by the centre, and the one by the side. */
interface DartOn {
  line: paper.Path;
  centreLeg: paper.Point;
  sideLeg: paper.Point;
  /** How far its point is from the mark's, if it's a notch in the line and not only marked inside it. */
  notch: paper.Point | null;
}

/** Takes out the points between two on the same line, where the cut between them opened it. Returns whether they're next to each other now. */
function clearBetween(one: paper.Segment, other: paper.Segment): boolean {
  for (const way of ["next", "previous"] as const) {
    const between: paper.Segment[] = [];
    // The cut leaves two at most, and what's on a leg already can add one.
    for (let seg = one[way]; seg && between.length <= 3; seg = seg[way]) {
      if (seg === other) {
        for (const extra of between) extra.remove();
        return true;
      }
      between.push(seg);
    }
  }
  return false;
}

/**
 * Moves the piece (put back by putBackPiece), and draws the dart in its waist seam if it ends there, and its
 * side dart if it has one. Returns where the side dart's legs end on the cutting line.
 */
export function moveForWaistDart(move: WaistDartMove): SideDartLegs | null {
  const layer = layerNamed(alterState.alteredLayerName);
  const outline = layer && joinOutline(layer);
  const { base, endsAtWaist, sideDart } = move;
  const marks = base.extraPoints;
  if (!layer || !outline || !marks) return null;

  const { uSide } = bustFrame(base);
  removeOwnDart(layer, outline, marks.waistDartPoint, [marks.waistDartLeft, marks.waistDartRight]);
  const [centreMark, sideMark] = [marks.waistDartLeft, marks.waistDartRight].sort((a, b) => a.dot(uSide) - b.dot(uSide));
  const sideOn = sideDart ? takeOffSideDart(layer, outline, base) : null;
  const sizes = [outline, ...linesLikeIt(layer, outline)];
  const reach = outline.bounds.width + outline.bounds.height;
  const { waistLine, fromCentre, past } = frontCuts(base, move.hinge, reach);
  const across = new paper.Path({ segments: waistLine, insert: false });
  const sides = sizes.map((line) => fromCentre(nearest(line.getIntersections(across).map((hit) => hit.point), base.waistSide) ?? base.waistSide));
  const sideCut: Cut | null = sideOn && [base.apex, past(sideOn.upper.add(sideOn.lower).multiply(0.5))];
  const plan = waistDartPlan(move, reach, [Math.max(fromCentre(sideMark), Math.min(...sides)), Math.max(...sides)], sideCut);

  const darts = endsAtWaist ? sizes.flatMap((line): DartOn[] => {
    const isMain = line === outline;
    const within = Math.min(isMain ? LEG_REACH : SIZE_REACH, centreMark.getDistance(sideMark) / 2);
    const corners = cornersOf(line);
    const [centreLeg, sideLeg] = [centreMark, sideMark].map((mark) => {
      const near = legOn(line, corners, mark, within);
      if (near.getDistance(mark) < within) return near;
      // The seam's further on than the mark: where the leg would come to it.
      const along = mark.subtract(marks.waistDartPoint);
      const leg = new paper.Path({ segments: [marks.waistDartPoint, mark.add(along.normalize(reach))], insert: false });
      return nearest(line.getIntersections(leg).map((hit) => hit.point), mark) ?? near;
    });
    if (plan.partAt(centreLeg) !== CENTRE || plan.partAt(sideLeg) !== SIDE) return [];
    const point = nearest(corners, marks.waistDartPoint);
    const offBy = isMain ? new paper.Point(0, 0) : point?.subtract(marks.waistDartPoint);
    return [{ line, centreLeg, sideLeg, notch: point && offBy && point.getDistance(marks.waistDartPoint) < SIZE_REACH ? offBy : null }];
  }) : [];
  // Straight across from leg to leg, for the cut to open.
  const straight = darts.filter(({ line, centreLeg, sideLeg }) =>
    replaceStretch(line, centreLeg, line.getNearestPoint(centreLeg.add(sideLeg).multiply(0.5)), sideLeg, new paper.Path({ segments: [centreLeg, sideLeg], insert: false })));

  const drawSideDart = sideOn && sideCut && readySideDart(layer, sideOn, base, plan, { cut: sideCut, above: ARM, below: SIDE });
  // The legs' own points, held on to: once it's moved, a point the cut made can be in the same place as one.
  const opened = straight.map((dart) => ({ dart, legs: [dart.centreLeg, dart.sideLeg].map((pt) => pointAt(dart.line, pt)) }));

  moveParts(layer, plan);

  const [turned, lowered] = [plan.moves[SIDE], plan.moves[CENTRE]].map((m) => (pt: paper.Point) => m.transform(pt));
  const [waistCenter, waistSide] = [lowered(base.waistCenter), turned(base.waistSide)];
  for (const { dart, legs } of opened) {
    const [from, to] = [lowered(dart.centreLeg), turned(dart.sideLeg)];
    if (!legs[0] || !legs[1] || !clearBetween(legs[0], legs[1])) continue;
    const middle = from.add(to).multiply(0.5);
    if (to.subtract(from).dot(uSide) <= 0) {
      // Taken in by more than the dart was: it's shut, and the seam's joined halfway.
      legs[0].point = middle;
      legs[1].remove();
    } else if (dart.notch) {
      const trued = trueWaistDart(move.tip.add(dart.notch), from, to, waistCenter, waistSide);
      [legs[0].point, legs[1].point] = [trued.leftLeg, trued.rightLeg];
      dart.line.insert(legs[0].next === legs[1] ? legs[1].index : legs[0].index, trued.dartPoint);
    }
  }
  return sideDart && drawSideDart ? drawSideDart(sideDart) : null;
}

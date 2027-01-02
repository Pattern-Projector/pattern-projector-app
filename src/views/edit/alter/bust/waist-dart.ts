/**
 * A bust adjustment with a waist dart, on its own or with a side dart, as cuts and moves (parts.ts):
 *
 * - One cut runs from the armhole to the bust point, one from there down through the waist dart, and one
 *   across to the centre front.
 * - The top of the front stays. The side turns about the armhole's hinge, side seam and all, and the
 *   centre moves straight down. The dart between them takes up what the side adds at the waist. Taken in by
 *   more than the dart was, the waist only turns until the dart's shut, so it isn't made smaller, and the side
 *   curves in to the bust from there.
 * - With a side dart too, one more cut runs out through it. The part above it turns with the armhole, and
 *   the part between the darts moves straight out and down. The side dart's drawn as it is on its own (side-dart.ts).
 * - On a piece that ends at the waist, the cut opens its waist seam and the dart is drawn there on every
 *   size that has one. On one that goes on past it, everything below stretches from the centre to the side.
 */
import paper from "paper";
import { alterState } from "../state";
import type { BustTemplate } from "../types";
import { joinOutline, layerNamed } from "../dart-geometry";
import { type Cut, moveParts, moverOf, type PartsPlan } from "../parts";
import { pointAt, replaceStretch } from "../true-up";
import { isGrainPart } from "../utils";
import { clearBetween, cornersOf, easeInOut, frontCuts, LEG_REACH, legOn, linesLikeIt, nearest, readySides, removeOwnDart, SHUT, sideSeamOn, sidesAtWaist, SIZE_REACH } from "./in-parts";
import { closesSideDart, readySideDart, type SideDartLegs, type SideDartOn, type SideDartLook, takeOffSideDart } from "./side-dart";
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
  /** How the side moves at the waist, where it's by less than at the bust: until the dart's shut. */
  atWaist?: paper.Matrix;
  /** Its side dart, if it has one too, and how far the side moves out below it. */
  sideDart?: SideDartLook & { out: paper.Point };
}

/** The part each move is for: the top, the side (below its dart, if it has one), the centre from the bust down, below the waist, and the side above its dart. */
const [TOP, SIDE, CENTRE, BELOW, ARM] = [0, 1, 2, 3, 4];

/**
 * The cuts, and how the parts between them move. `sides` is how far from the centre front the side is, on
 * the narrowest size and the widest, `sideOn` where the side dart is, if there is one, and `sideCut` the cut through it.
 */
function waistDartPlan({ base, hinge, turn, drop, endsAtWaist, atWaist, sideDart }: WaistDartMove, reach: number, sides: [number, number], sideOn: SideDartOn | null, sideCut: Cut | null): PartsPlan {
  const { apex, waistCenter, waistSide } = base;
  const { waistDartLeft, waistDartRight } = base.extraPoints!;
  const { armhole, centre, waistLine, past, aboveWaist, fromCentre, round } = frontCuts(base, reach, hinge);
  const middle = waistDartLeft.add(waistDartRight).multiply(0.5);
  const [atDart, atArmhole] = [round(middle), round(base.armholePoint5)];
  const atSideDart = sideCut ? round(sideCut[1]) : atArmhole;
  const withArmhole = new paper.Matrix().rotate(turn, hinge);
  const side = sideDart ? new paper.Matrix().translate(sideDart.out.add(drop)) : withArmhole;
  const moves = [new paper.Matrix(), side, new paper.Matrix().translate(drop), new paper.Matrix(), withArmhole];
  // The half by the centre front only moves down: the fold and grainline are there.
  const still = fromCentre(apex) / 2;
  const dart: [paper.Point, paper.Point] = [apex, endsAtWaist ? past(middle) : middle];
  const easesFrom = Math.max(1, aboveWaist(sideOn?.lower ?? apex));
  /** With the side, and less and less from the bust (or its dart) to the waist if the waist dart shuts first. */
  const withSide = (pt: paper.Point) => {
    const to = moves[SIDE].transform(pt);
    return atWaist ? to.add(atWaist.transform(pt).subtract(to).multiply(easeInOut(Math.min(1, Math.max(0, 1 - aboveWaist(pt) / easesFrom))))) : to;
  };
  const closes = sideOn && closesSideDart(base, sideOn, withArmhole, withSide);
  const cuts = [armhole, ...(sideCut ? [sideCut] : []), dart, centre];
  const [narrowest, widest] = sides;
  /** Below the waist: with the side where it joins it, on every size, and less and less from there to the centre. */
  const stretch = (pt: paper.Point) => {
    const out = fromCentre(pt);
    const onWaist = waistCenter.add(waistSide.subtract(waistCenter).multiply(Math.min(out, widest) / fromCentre(waistSide)));
    const sideMoves = withSide(onWaist).subtract(onWaist);
    return pt.add(drop).add(sideMoves.subtract(drop).multiply(Math.min(1, Math.max(0, (out - still) / (narrowest - still)))));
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
    stretches: { [BELOW]: stretch, ...(atWaist ? { [SIDE]: withSide } : {}), ...(closes ? { [ARM]: closes } : {}) },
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

/** Swings the waist from `leg` to its end about that end, so the leg ends at `to` and the waist keeps its shape and length. */
function swingWaist(leg: paper.Segment, end: paper.Segment | null, way: "next" | "previous", to: paper.Point) {
  const waist: paper.Segment[] = [];
  let seg: paper.Segment | null = leg;
  while (seg && seg !== end && waist.length < leg.path.segments.length / 2) {
    waist.push(seg);
    seg = seg[way];
  }
  if (end && seg === end) {
    const turn = leg.point.subtract(end.point).getDirectedAngle(to.subtract(end.point));
    const swing = new paper.Matrix().rotate(turn, end.point);
    for (const each of waist) each.transform(swing);
    const handle = way === "next" ? "handleIn" : "handleOut";
    end[handle] = end[handle].rotate(turn, new paper.Point(0, 0));
  }
  leg.point = to;
}

/**
 * The marks with the waist dart's legs where they end on the piece (put back by putBackPiece): placed by hand they're
 * a little off, and a dart shut by the width between them would be left open by a sliver.
 */
export function withOwnLegs(base: BustTemplate): BustTemplate {
  const layer = layerNamed(alterState.alteredLayerName);
  const outline = layer && joinOutline(layer);
  const marks = base.extraPoints;
  if (!outline || !alterState.bustEndsAtWaist || !marks?.waistDartLeft || !marks.waistDartRight || !marks.waistDartPoint) return base;
  const within = Math.min(LEG_REACH, marks.waistDartLeft.getDistance(marks.waistDartRight) / 2);
  const corners = cornersOf(outline);
  const [waistDartLeft, waistDartRight] = [marks.waistDartLeft, marks.waistDartRight].map((mark) => {
    const corner = nearest(corners, mark);
    return corner && corner.getDistance(mark) < within ? corner : mark;
  });
  return { ...base, extraPoints: { ...marks, waistDartLeft, waistDartRight } };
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
  const { fromCentre, past } = frontCuts(base, reach);
  const [narrowest, widest] = sidesAtWaist(sizes, base, reach);
  const sideCut: Cut | null = sideOn && [base.apex, past(sideOn.upper.add(sideOn.lower).multiply(0.5))];
  const plan = waistDartPlan(move, reach, [Math.max(fromCentre(sideMark), narrowest), widest], sideOn, sideCut);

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
  const opened = straight.map((dart) => {
    const corners = cornersOf(dart.line).filter((pt) => Math.min(pt.getDistance(dart.centreLeg), pt.getDistance(dart.sideLeg)) > SHUT);
    const [legs, ends] = [[dart.centreLeg, dart.sideLeg], [nearest(corners, base.waistCenter), nearest(corners, base.waistSide)]]
      .map((places) => places.map((pt) => pt ? pointAt(dart.line, pt) : null));
    return { dart, legs, ends };
  });

  const [turned, lowered] = [SIDE, CENTRE].map((part) => moverOf(plan, part)!);
  const drawSides = move.atWaist && !sideOn ? readySides(sizes, sizes.map((line) => sideSeamOn(line, base)), turned) : null;
  moveParts(layer, plan);
  drawSides?.();

  const [waistCenter, waistSide] = [lowered(base.waistCenter), turned(base.waistSide)];
  for (const { dart, legs, ends } of opened) {
    const [from, to] = [lowered(dart.centreLeg), turned(dart.sideLeg)];
    if (!legs[0] || !legs[1] || !clearBetween(legs[0], legs[1])) continue;
    const middle = from.add(to).multiply(0.5);
    const [centreWay, sideWay] = legs[0].next === legs[1] ? ["previous", "next"] as const : ["next", "previous"] as const;
    if (to.subtract(from).dot(uSide) <= SHUT) {
      // Taken in by as much as the dart was, or more: it's shut, and the seam's joined halfway.
      swingWaist(legs[0], ends[0], centreWay, middle);
      swingWaist(legs[1], ends[1], sideWay, middle);
      // What's left of the two is one point, with the seam's shape on each side of it.
      const facing = sideWay === "next" ? "handleOut" : "handleIn";
      legs[0][facing] = legs[1][facing];
      legs[1].remove();
    } else {
      const trued = trueWaistDart(dart.notch ? move.tip.add(dart.notch) : move.tip, from, to, ends[0]?.point ?? waistCenter, ends[1]?.point ?? waistSide);
      swingWaist(legs[0], ends[0], centreWay, trued.leftLeg);
      swingWaist(legs[1], ends[1], sideWay, trued.rightLeg);
      if (dart.notch) dart.line.insert(sideWay === "next" ? legs[1].index : legs[0].index, trued.dartPoint);
    }
  }
  return sideDart && drawSideDart ? drawSideDart(sideDart) : null;
}

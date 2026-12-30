/**
 * A bust adjustment with a side dart, as cuts and moves (parts.ts):
 *
 * - One cut runs from the armhole to the bust point, one from there out through the side dart, and one
 *   across to the centre front.
 * - The top of the front stays. The part between the armhole and the dart turns about its hinge, inside
 *   the seam allowance. Everything below the bust point moves straight down.
 * - Below the dart it moves out by the amount too. Nothing takes up extra width at the waist, so it
 *   stretches back in to where it was by there, and it does the same toward the centre front.
 * - The dart that opens is drawn on the side seam of every size, with its cap.
 */
import paper from "paper";
import { alterState } from "../state";
import type { BustTemplate } from "../types";
import { freshCopy, isCorner, joinOutline, layerNamed, linesOf } from "../dart-geometry";
import { moveParts, type PartsPlan } from "../parts";
import { pointAt, replaceStretch } from "../true-up";
import { isGrainPart } from "../utils";
import { liesAlongDart } from "./cut";
import { bustFrame, trueDart } from "./variants";

interface SideDartMove {
  /** The marks as they were put on the piece. */
  base: BustTemplate;
  /** Where the armhole's part turns, and how far, in degrees. */
  hinge: paper.Point;
  turn: number;
  /** How far the bust point moves out, and the centre front down. */
  out: paper.Point;
  drop: paper.Point;
  /** The dart's point, where it is once it's moved. */
  tip: paper.Point;
  /** Which way the dart's pressed, for its cap. */
  press: "up" | "down";
  /** What the seam above and below the dart curves toward, if the person has shaped it. */
  upperCurve?: paper.Point | null;
  lowerCurve?: paper.Point | null;
}

/** The part each move is for: the top, the part by the armhole, from the bust to the waist, and below the waist. */
const [TOP, ARM, MIDRIFF, BELOW] = [0, 1, 2, 3];

/** Which of the plan's cuts is the dart's. */
const DART = 1;

/** How near the cutting line the armhole's marks have to be for the template to be on the piece, in pattern units. */
const ON_PIECE = 144;
/** How near a corner of the outline a dart mark goes to that corner: the piece's own dart has one at each leg. */
const LEG_REACH = 30;
/** The same for another size, where the mark is only worked out. */
const SIZE_REACH = 48;
/** A line at least this much of the cutting line's size each way is another size, or its stitching line. */
const LIKE_OUTLINE = 0.55;

/** Whether the template's on the piece, which is put back as it was, to be worked out again. */
export function putBackPiece(base: BustTemplate): boolean {
  const { alteredLayer } = freshCopy();
  const outline = alteredLayer && joinOutline(alteredLayer);
  return !!outline && [base.armholePoint5, base.armholePoint1].every((mark) => outline.getNearestPoint(mark).getDistance(mark) < ON_PIECE);
}

/** The cuts, and how the parts between them move. */
function sideDartPlan({ base, hinge, turn, out, drop }: SideDartMove, reach: number): PartsPlan {
  const { apex, waistCenter, waistSide } = base;
  const { sideDartUpper, sideDartLower } = base.extraPoints!;
  const { cfDown: down, uSide } = bustFrame(base);
  const past = (to: paper.Point) => to.add(to.subtract(apex).normalize(reach));
  const across = (from: paper.Point, to: paper.Point, pt: paper.Point) => to.subtract(from).normalize().cross(pt.subtract(from));
  const dartMiddle = sideDartUpper.add(sideDartLower).multiply(0.5);
  /** Which side of a line from the bust point a point is on, more than nothing for the side `like` is on. */
  const sideOf = (to: paper.Point, like: paper.Point) => {
    const way = Math.sign(across(apex, to, like));
    return (pt: paper.Point) => way * across(apex, to, pt);
  };
  const belowDart = sideOf(dartMiddle, waistSide);
  const belowArmhole = sideOf(base.armholePoint5, base.armholePoint1);
  /** How far above the waist, and below the dart's lower leg, a point is. */
  const waistWay = Math.sign(across(waistCenter, waistSide, apex));
  const aboveWaist = (pt: paper.Point) => waistWay * across(waistCenter, waistSide, pt);
  const belowLeg = sideOf(sideDartLower, waistSide);
  const [legHeight, waistDepth] = [aboveWaist(sideDartLower), belowLeg(waistSide)];

  const partAt = (pt: paper.Point) => {
    const from = pt.subtract(apex);
    if (from.dot(uSide) > 0 ? belowDart(pt) > 0 : from.dot(down) > 0) return aboveWaist(pt) > 0 ? MIDRIFF : BELOW;
    return belowArmhole(pt) > 0 ? ARM : TOP;
  };
  const fromCentre = (pt: paper.Point) => pt.subtract(waistCenter).dot(uSide);
  /** Below the bust: all the way out from the bust point to the dart, and none of the way at the waist, or in the half by the centre front, where the fold and grainline are. */
  const stretch = (pt: paper.Point) => {
    const [up, below] = [Math.max(0, aboveWaist(pt) / legHeight), Math.max(0, belowLeg(pt) / waistDepth)];
    const over = Math.min(1, Math.max(0, (2 * fromCentre(pt)) / fromCentre(apex) - 1));
    return pt.add(drop).add(out.multiply(up + below > 1e-6 ? (over * up) / (up + below) : 0));
  };
  const dart = [apex, past(dartMiddle)];
  const moveDown = new paper.Matrix().translate(drop);
  return {
    // The dart's is at DART.
    cuts: [[past(base.armholePoint5), hinge, apex], dart, [apex, apex.subtract(uSide.multiply(reach))]],
    bends: [[waistCenter.add(waistCenter.subtract(waistSide).normalize(reach)), waistSide.add(waistSide.subtract(waistCenter).normalize(reach))]],
    partAt,
    moves: [new paper.Matrix(), new paper.Matrix().rotate(turn, hinge), moveDown, moveDown],
    stretches: { [MIDRIFF]: stretch },
    stays: isGrainPart,
    // The dart stays open.
    trues: (cut) => cut !== dart,
  };
}

/** Where the dart is on a line's side seam: its two legs, and the ends of the seam. */
interface DartOn {
  line: paper.Path;
  upper: paper.Point;
  lower: paper.Point;
  underarm: paper.Point;
  waist: paper.Point;
}

const nearest = (points: paper.Point[], to: paper.Point): paper.Point | undefined =>
  points.reduce<paper.Point | undefined>((best, p) => (best && best.getDistance(to) <= p.getDistance(to) ? best : p), undefined);

/** Where the dart is on `line`, the cutting line (without `main`) or another size, given where it is on the cutting line. Null if it isn't there. */
function findDartOn(line: paper.Path, base: BustTemplate, main?: DartOn): DartOn | null {
  const corners = line.segments.filter((seg) => isCorner(line, seg)).map((seg) => seg.point.clone());
  const underarm = nearest(corners, base.armholePoint1) ?? line.getNearestPoint(base.armholePoint1);
  const waistLine = new paper.Path.Line({ from: base.waistCenter, to: base.waistSide.add(base.waistSide.subtract(base.waistCenter)), insert: false });
  const waist = nearest(line.getIntersections(waistLine).map((hit) => hit.point), base.waistSide) ?? line.getNearestPoint(base.waistSide);
  // On another size it's as far along the side seam, so moved over by as much as the seam's ends are.
  const shift = main ? underarm.subtract(main.underarm).add(waist.subtract(main.waist)).multiply(0.5) : new paper.Point(0, 0);
  const marks = main ?? { upper: base.extraPoints!.sideDartUpper, lower: base.extraPoints!.sideDartLower };
  // On a small piece, not so far that both legs go to one corner.
  const reach = Math.min(main ? SIZE_REACH : LEG_REACH, marks.upper.getDistance(marks.lower) / 2);
  const legAt = (mark: paper.Point) => {
    const at = mark.add(shift);
    const corner = nearest(corners.filter((c) => c.getDistance(underarm) > 1), at);
    const pt = corner && corner.getDistance(at) < reach ? corner : line.getNearestPoint(at);
    return !main || pt.getDistance(at) < SIZE_REACH ? pt : null;
  };
  const [upper, lower] = [legAt(marks.upper), legAt(marks.lower)];
  return upper && lower && upper.getDistance(lower) > 1 ? { line, upper, lower, underarm, waist } : null;
}

/**
 * The dart moved along its line to where the cut through the dart crosses it, for a size so much smaller
 * that a slanting cut comes out somewhere else on its seam. `way` is which way along the line its lower leg is.
 */
function centredOn(dart: DartOn, dartCut: paper.Path, way: number): DartOn | null {
  const { line, upper, lower } = dart;
  const crossing = nearest(line.getIntersections(dartCut).map((hit) => hit.point), upper.add(lower).multiply(0.5));
  if (!crossing) return null;
  const at = line.getNearestLocation(crossing).offset;
  const half = (way * upper.getDistance(lower)) / 2;
  const along = (d: number) => line.getPointAt(line.closed ? (at + d + line.length) % line.length : Math.min(line.length, Math.max(0, at + d)));
  return { ...dart, upper: along(-half), lower: along(half) };
}

/** The lines round the piece like its cutting line: other sizes, and its stitching line. */
function linesLikeIt(layer: paper.Layer, outline: paper.Path): paper.Path[] {
  const { width, height } = outline.bounds;
  return linesOf(layer).filter((l) => l !== outline && l.bounds.width >= width * LIKE_OUTLINE && l.bounds.height >= height * LIKE_OUTLINE);
}

/** Draws the seam from `from` to `to` as one curve toward `by`. */
function curveSeam(line: paper.Path, from: paper.Point, to: paper.Point, by: paper.Point) {
  const none = new paper.Point(0, 0);
  const curve = new paper.Path({
    segments: [new paper.Segment(from, none, by.subtract(from).multiply(2 / 3)), new paper.Segment(to, by.subtract(to).multiply(2 / 3), none)],
    insert: false,
  });
  replaceStretch(line, from, line.getNearestPoint(from.add(to).multiply(0.5)), to, curve);
}

/**
 * Moves a leg's end to where truing put it, and eases the rest of its seam over to it: not at all at the
 * seam's other end (`far`), and more toward the leg. So the seam still leaves its other end the way it did.
 */
function easeToLeg(leg: paper.Segment, cap: paper.Segment, far: paper.Point, to: paper.Point) {
  const by = to.subtract(leg.point);
  const ahead = leg.next !== cap;
  const seam = [leg];
  for (let seg = leg; seg.point.getDistance(far) > 0.5; seam.push(seg)) {
    seg = ahead ? seg.next : seg.previous;
    // The other end isn't there (truing the armhole can take the underarm, on a tiny piece): only the leg moves.
    if (!seg || seg === cap || seam.includes(seg)) {
      seam.length = 1;
      break;
    }
  }
  if (by.length < 0.01) return;
  const lengths = seam.slice(1).map((seg, i) => (ahead ? seam[i] : seg).curve.length);
  const total = lengths.reduce((sum, l) => sum + l, 0);
  // How far along the seam each point is, from nought at the far end to one at the leg.
  const along = seam.map((_, i) => (total > 0 ? lengths.slice(i).reduce((sum, l) => sum + l, 0) / total : Number(i === 0)));
  const curves = seam.slice(1).map((seg, i) => {
    const near = seam[i];
    const chord = seg.point.subtract(near.point);
    const [out, back] = ahead ? [near.handleOut, seg.handleIn] : [near.handleIn, seg.handleOut];
    const straight = out.isZero() && back.isZero();
    const share = (at: number) => by.multiply((2 * at * (along[i] - along[i + 1])) / 3);
    return [(straight ? chord.divide(3) : out).subtract(share(along[i])), (straight ? chord.divide(-3) : back).add(share(along[i + 1]))];
  });
  seam.forEach((seg, i) => (seg.point = seg.point.add(by.multiply(along[i] ** 2))));
  curves.forEach(([out, back], i) => {
    if (ahead) [seam[i].handleOut, seam[i + 1].handleIn] = [out, back];
    else [seam[i].handleIn, seam[i + 1].handleOut] = [out, back];
  });
}

/** Moves the piece (put back by putBackPiece) and draws the dart. Returns where the dart's legs end on the cutting line. */
export function moveForSideDart(move: SideDartMove): { upperLeg: paper.Point; lowerLeg: paper.Point } | null {
  const layer = layerNamed(alterState.alteredLayerName);
  const outline = layer && joinOutline(layer);
  const { base } = move;
  const marks = base.extraPoints;
  if (!layer || !outline || !marks) return null;

  // The piece's own dart goes: its lines, and its notch in the outline. The new one's drawn in its place.
  for (const line of linesOf(layer)) {
    if (line !== outline && !line.closed && liesAlongDart(line, marks.sideDartPoint, [marks.sideDartUpper, marks.sideDartLower])) line.remove();
  }
  const main = findDartOn(outline, base);
  if (!main) return null;
  const legsOn = { sideDartUpper: main.upper, sideDartLower: main.lower };
  const plan = sideDartPlan({ ...move, base: { ...base, extraPoints: { ...marks, ...legsOn } } }, outline.bounds.width + outline.bounds.height);
  const isBetween = ({ upper, lower }: DartOn) => plan.partAt(upper) === ARM && plan.partAt(lower) === MIDRIFF;
  const dartCut = new paper.Path({ segments: plan.cuts[DART], insert: false });
  const darts = [main, ...linesLikeIt(layer, outline).flatMap((line) => {
    const found = findDartOn(line, base, main);
    if (!found) return [];
    return isBetween(found) ? found : [1, -1].map((way) => centredOn(found, dartCut, way)).find((d) => d && isBetween(d)) ?? [];
  })].filter(isBetween);
  for (const { line, upper, lower } of darts) {
    replaceStretch(line, upper, line.getNearestPoint(upper.add(lower).multiply(0.5)), lower, new paper.Path({ segments: [upper, lower], insert: false }));
  }
  /** Where the dart's cut crosses the straight line between its legs. */
  const opensAt = darts.map(({ upper, lower }) => new paper.Path.Line({ from: upper, to: lower, insert: false }).getNearestLocation(dartCut.getNearestPoint(upper.add(lower).multiply(0.5))).point);

  moveParts(layer, plan);

  let legs: { upperLeg: paper.Point; lowerLeg: paper.Point } | null = null;
  const [turned, stretched] = [(pt: paper.Point) => plan.moves[ARM].transform(pt), plan.stretches![MIDRIFF]];
  for (const [i, dart] of darts.entries()) {
    const { line } = dart;
    const [upper, lower] = [turned(dart.upper), stretched(dart.lower)];
    const [underarm, waist] = [turned(dart.underarm), stretched(dart.waist)];
    // A seam shaped by hand is the same shape on every size, moved over to it.
    const curveBy = (by: paper.Point | null | undefined, end: paper.Point, was: paper.Point) => by && by.add(end.subtract(was).multiply(0.5));
    const first = darts[0];
    const upperBy = curveBy(move.upperCurve, underarm.add(upper), turned(first.underarm).add(turned(first.upper)));
    const lowerBy = curveBy(move.lowerCurve, waist.add(lower), stretched(first.waist).add(stretched(first.lower)));
    const middle = upper.add(lower).multiply(0.5);
    if (!replaceStretch(line, upper, turned(opensAt[i]), lower, new paper.Path({ segments: [upper, middle, lower], insert: false }))) continue;
    const [top, bottom] = [pointAt(line, upper), pointAt(line, lower)];
    const cap = top && [top.next, top.previous].find((seg) => seg && (seg.next === bottom || seg.previous === bottom));
    if (!top || !bottom || !cap) continue;
    /** The way the seam runs from a leg, away from the dart. */
    const away = (leg: paper.Segment) => {
      const ahead = leg.next !== cap;
      const handle = ahead ? leg.handleOut : leg.handleIn;
      return handle.isZero() ? (ahead ? leg.next : leg.previous).point.subtract(leg.point) : handle;
    };
    // Each size's dart has its own point, as far in from its seam.
    const tip = move.tip.add(dart.upper.add(dart.lower).subtract(main.upper).subtract(main.lower).multiply(0.5));
    const trued = trueDart(tip, upper, lower, move.press, upperBy ? upperBy.subtract(upper) : away(top), lowerBy ? lowerBy.subtract(lower) : away(bottom));
    cap.point = trued.capPoint;
    easeToLeg(top, cap, underarm, trued.upperLeg);
    easeToLeg(bottom, cap, waist, trued.lowerLeg);
    if (upperBy) curveSeam(line, underarm, trued.upperLeg, upperBy);
    if (lowerBy) curveSeam(line, waist, trued.lowerLeg, lowerBy);
    legs ??= line === outline ? { upperLeg: trued.upperLeg.clone(), lowerLeg: trued.lowerLeg.clone() } : null;
  }
  return legs;
}

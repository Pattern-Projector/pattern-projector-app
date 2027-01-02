/**
 * How a dart is made, or made deeper or shallower: its legs on the cutting line, the cap between them,
 * and the seam lengthened to match. It works on the dart it's given; the tools that say which are dart.ts and dart-change.ts.
 */
import * as Engine from "@/views/edit/engine";
import { freshCopy, isCorner, joinOutline, keepCuttingLine, linesOf, moveCorner, onLeg, outlineOf, replaceSeam, seamEnd, PX_PER_IN, toPoint, type FoundDart } from "./dart-geometry";
import { contouredCap, drawLegs, fitCurve, legSegments, STRAIGHT_LEGS, type LegCurve } from "./dart-contour";
import { legLines } from "./dart-marks";
import { alterState } from "./state";
import type { SpreadDirection, SpreadUnit } from "./types";
import { formatFractionOrDecimal } from "./utils";

/** The depth asked for, in pattern units: negative to make a dart shallower. */
export function depthPx(): number {
  const sign = alterState.spreadDirection === "remove" ? -1 : 1;
  return sign * alterState.spreadAmount * (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);
}

/** How much deeper a step made a dart, or with a minus, shallower. */
export const depthSummary = (amount: number, unit: SpreadUnit, direction: SpreadDirection) => `${direction === "remove" ? "−" : ""}${formatFractionOrDecimal(amount, unit, 16)} ${unit}`;

/** A dart's deepened to the nearest 1/16 inch that there's room for. */
const DEPTH_STEP = PX_PER_IN / 16;
/** How far along the seam it looks either side of a place to tell whether the piece has a corner there, and how much of a turn is one (degrees). */
const CORNER_SPAN = PX_PER_IN / 2;
const PIECE_CORNER = 45;
/** A dart nearly as wide each side as it's long has a fold that's along its seam, so there's nowhere for its cap to go. */
const WIDEST = 1.8;
/** How much more so a dart that's wide or slanted already can get. */
const A_LITTLE = 1.25;

/** How far a dart's leg can go along the seam from `from` before the piece turns a corner, up to `most`. A notch or a jog, which goes on the same way after it, isn't one. */
function roomAlong(outline: paper.Path, from: number, way: 1 | -1, most: number): number {
  const len = outline.length;
  const at = (by: number) => outline.getPointAt((((from + way * by) % len) + len) % len);
  const turnAt = (by: number) => Math.abs(at(by).subtract(at(by - CORNER_SPAN)).getDirectedAngle(at(by + CORNER_SPAN).subtract(at(by))));
  for (let by = CORNER_SPAN; by < most; by += DEPTH_STEP) {
    if (turnAt(by) < PIECE_CORNER) continue;
    // It starts to turn before the corner: that's where it turns the most.
    while (by < most && turnAt(by + 1) > turnAt(by)) by++;
    return Math.min(by, most);
  }
  return most;
}

/** What the dart does to the cutting line: its legs on it, its point, and the cap between the legs (none for a V). */
export interface DartPlan {
  legs: [paper.Point, paper.Point];
  tip: paper.Point;
  /** A point between the legs on the cutting line as it was, to tell which way round the stretch they replace goes. */
  through: paper.Point;
  cap: paper.Point | null;
  /** The dart drawn there, if it was. */
  was: FoundDart | null;
  /** How much deeper the dart gets: less than nought for shallower, and never more than it had, or than there's room for. */
  depth: number;
  /** How curved its legs are (dart-contour.ts). */
  curve: LegCurve;
  /** All of the dart's taken out: the cutting line goes straight across. */
  closes?: boolean;
}

/** Where a new dart goes: on the seam, and its point. */
interface NewDart {
  seamAt: paper.Point;
  tip: paper.Point;
}

/** How wide a dart is next to its length, and how far off the seam its cap is next to its width. */
function shapeOf({ legs, tip, cap }: DartPlan): { wide: number; off: number } {
  const mouth = legs[1].subtract(legs[0]);
  const middle = legs[0].add(legs[1]).divide(2);
  return { wide: mouth.length / tip.getDistance(middle), off: cap ? Math.abs(cap.subtract(middle).cross(mouth.normalize())) / mouth.length : 0 };
}

/** Whether a dart as deep as this keeps to the shape of a dart: not nearly as wide as it can fold, or with its cap a long way off the seam. One that's `like` that already (short, or at a slant) can be a little more so. */
function isSound(plan: DartPlan, like: DartPlan | null): boolean {
  const [now, before] = [shapeOf(plan), like ? shapeOf(like) : { wide: 0, off: 0 }];
  return now.wide <= Math.max(WIDEST, before.wide * A_LITTLE) && now.off <= Math.max(1, before.off * A_LITTLE);
}

/**
 * The dart on `outline` once it's `depth` deeper, as planned by planAsAsked, or as much of that as there's room for: its legs stay on
 * the seam it's on, and its cap by the seam. Null if it can't be made at all.
 */
export function planDart(outline: paper.Path, from: FoundDart | NewDart, depth: number, press: 0 | 1, curve = STRAIGHT_LEGS): DartPlan | null {
  const asked = planAsAsked(outline, from, depth, press, curve);
  if (!asked || depth <= 0) return asked;
  const len = outline.length;
  const ahead = (a: number, b: number) => (((b - a) % len) + len) % len;
  const [a, b] = ("legs" in from ? from.legs.map(toPoint) : [from.seamAt, from.seamAt]).map((p) => outline.getNearestLocation(p).offset);
  // The seam either side of the dart, in the order the cutting line runs. A V's legs are part of that line, so its point says which way is between them.
  const tipAt = "legs" in from && from.drawn === "outline" ? outline.getNearestLocation(toPoint(from.point)).offset : null;
  const isInOrder = tipAt === null ? ahead(a, b) <= len / 2 : ahead(a, tipAt) <= ahead(a, b);
  const [before, after] = isInOrder ? [a, b] : [b, a];
  const most = Math.min(depth, 2 * Math.min(roomAlong(outline, before, -1, depth / 2), roomAlong(outline, after, 1, depth / 2)));
  const least = planAsAsked(outline, from, Math.min(DEPTH_STEP, depth), press, curve);
  if (most === depth && isSound(asked, least)) return asked;
  for (let less = Math.floor(most / DEPTH_STEP) * DEPTH_STEP; less > 0; less -= DEPTH_STEP) {
    const plan = planAsAsked(outline, from, less, press, curve);
    if (plan && isSound(plan, least)) return plan;
  }
  return null;
}

/** The depth a step is saved with: what was asked for, or what was made when that's less. */
export function depthMade(plan: DartPlan | null): number {
  const asked = depthPx();
  if (!plan || asked <= 0 || asked - plan.depth < 0.5) return alterState.spreadAmount;
  return Number(((plan.depth / PX_PER_IN) * (alterState.spreadUnit === "cm" ? 2.54 : 1)).toFixed(4));
}

/** Whether there wasn't room for all the depth that was asked for. */
export const isCutShort = (plan: DartPlan) => depthPx() - plan.depth > 0.5;

/**
 * The dart on `outline` (the piece as it was) once it's `depth` deeper, or null if it can't be made.
 * `from` is the dart drawn there, or where a new one goes. It's pressed toward the leg `press`, in the
 * order the cutting line runs, and its legs have as much of the `curve` as there's room for.
 */
function planAsAsked(outline: paper.Path, from: FoundDart | NewDart, depth: number, press: 0 | 1, curve: LegCurve): DartPlan | null {
  /** All of a dart taken out, when that's as much as it has or more. */
  const closed = (legs: DartPlan["legs"], through: paper.Point, width: number): DartPlan | null =>
    was && { legs, tip: toPoint(was.point), through, cap: null, was, depth: -width, curve: STRAIGHT_LEGS, closes: true };
  const [was, isNew] = "legs" in from ? [from, null] : [null, from];
  const tip = was ? toPoint(was.point) : isNew!.tip;
  if ((was?.drawn !== "outline" && !outline.contains(tip))) return null;
  const len = outline.length;
  const at = (o: number) => outline.getPointAt(((o % len) + len) % len);
  const offsetOf = (p: paper.Point) => outline.getNearestLocation(p).offset;
  const ahead = (from: number, to: number) => (((to - from) % len) + len) % len;
  if (was?.drawn === "outline") {
    // A V in the cutting line: its legs run into the piece, so they're opened along the seam either side of it.
    let o0 = offsetOf(toPoint(was.legs[0]));
    let o1 = offsetOf(toPoint(was.legs[1]));
    const tipAt = offsetOf(toPoint(was.point));
    if (ahead(o0, tipAt) > ahead(o0, o1)) [o0, o1] = [o1, o0];
    const leg0 = at(o0);
    const leg1 = at(o1);
    const width = leg0.getDistance(leg1);
    if (width + depth < 1) return closed([leg0, leg1], tip, width);
    const legs: [paper.Point, paper.Point] =
      depth >= 0 ? [at(o0 - depth / 2), at(o1 + depth / 2)] : [leg0.add(leg1.subtract(leg0).normalize(-depth / 2)), leg1.add(leg0.subtract(leg1).normalize(-depth / 2))];
    return { legs, tip, through: tip, cap: null, was, depth, curve: fitCurve(legs, tip, curve) };
  }
  // On a seam: from the dart drawn there (its legs as they meet the seam), or from nothing.
  let o0 = offsetOf(was ? toPoint(was.legs[0]) : isNew!.seamAt);
  let o1 = offsetOf(was ? toPoint(was.legs[1]) : isNew!.seamAt);
  if (ahead(o0, o1) > len / 2) [o0, o1] = [o1, o0];
  const width = ahead(o0, o1);
  if (width + depth < 1) return closed([at(o0), at(o1)], at(o0 + width / 2), at(o0).getDistance(at(o1)));
  const legs: [paper.Point, paper.Point] = [at(o0 - depth / 2), at(o0 + width + depth / 2)];
  const away = press === 0 ? at(o0 - depth / 2 - 10).subtract(legs[0]) : at(o0 + width + depth / 2 + 10).subtract(legs[1]);
  const fits = fitCurve(legs, tip, curve);
  return { legs, tip, through: at(o0 + width / 2), cap: contouredCap(tip, legs, press, away, fits), was, depth, curve: fits };
}

/** The dart made on the working copy: the cutting line changed, and its legs drawn. */
function makeDart(altered: paper.Layer, outline: paper.Path, plan: DartPlan) {
  const scope = Engine.paperScope!;
  const across = new scope.Path({ segments: plan.closes ? plan.legs : plan.cap ? [plan.legs[0], plan.cap, plan.legs[1]] : legSegments(plan.legs, plan.tip, plan.curve), insert: false });
  if (!replaceSeam(altered, outline, plan.legs[0], plan.through, plan.legs[1], across)) return false;
  // The legs drawn before go; the dart's legs are drawn again where they are now.
  if (plan.was) legLines(altered, outline, plan.was).forEach((line) => line.remove());
  if (plan.cap) drawLegs(altered, outline, plan.legs, plan.tip, plan.curve);
  return true;
}

/**
 * Lengthens the seam the dart's on by `by` at its end `which` (0 before the dart, 1 after), along
 * the way the seam's going there. The end's point moves, so the seam beyond it carries on from
 * where it is now. Returns where it was and where it went, or null if the seam has no end to lengthen.
 */
function lengthenSeam(outline: paper.Path, legs: [paper.Point, paper.Point], which: 0 | 1, by: number): { from: paper.Point; to: paper.Point } | null {
  const len = outline.length;
  const wrap = (o: number) => ((o % len) + len) % len;
  const way = which === 1 ? 1 : -1;
  const from = outline.getNearestLocation(legs[which]).offset;
  const corner = seamEnd(outline, from, way);
  if (!corner) return null;
  const lengthTo = () => wrap(way * (corner.location.offset - outline.getNearestLocation(legs[which]).offset));
  const target = lengthTo() + by;
  const before = corner.point.clone();
  // Out along the seam at its end; again until it's as long as it should be (a curve changes as it's moved).
  for (let i = 0; i < 4; i++) {
    const going = outline.getTangentAt(wrap(corner.location.offset - way * 0.5)).multiply(way);
    const short = target - lengthTo();
    if (Math.abs(short) < 0.01) break;
    corner.point = corner.point.add(going.normalize(short));
  }
  return { from: before, to: corner.point.clone() };
}

/**
 * Takes the darts on the seam beyond a lengthened end along with it (a side seam's dart, when the
 * waist is lengthened). The seam swings about its other end, where \`from\` went to \`to\` at this
 * one, going on along the cutting line \`which\` way (as lengthenSeam).
 */
function carryDarts(layer: paper.Layer, outline: paper.Path, which: 0 | 1, { from, to }: { from: paper.Point; to: paper.Point }, darts: FoundDart[]) {
  const len = outline.length;
  const wrap = (o: number) => ((o % len) + len) % len;
  const way = which === 1 ? 1 : -1;
  const offsetOf = (p: paper.Point) => outline.getNearestLocation(p).offset;
  const start = offsetOf(to);
  const ahead = (p: paper.Point) => wrap(way * (offsetOf(p) - start));
  const spans = darts.map((dart) => {
    const [a, b] = dart.legs.map(toPoint);
    const [near, far] = [ahead(a), ahead(b)].sort((x, y) => x - y);
    return { a, b, tip: toPoint(dart.point), near, far };
  });
  const inDart = (o: number) => spans.some((d) => o > d.near - 1 && o < d.far + 1);
  const others = outline.segments.map((seg) => ({ seg, at: ahead(seg.point) })).filter(({ at }) => at > 0.5 && at < len - 0.5);
  others.sort((a, b) => a.at - b.at);
  const farEnd = others.find(({ seg, at }) => !inDart(at) && isCorner(outline, seg));
  if (!farEnd) return;
  const onSeam = spans.filter((d) => d.far < farEnd.at);
  if (!onSeam.length) return;
  const chord = farEnd.seg.point.subtract(from);
  /** How far the seam moves beside \`p\`: all the way at the lengthened end, not at all at the other. */
  const shift = (p: paper.Point) => to.subtract(from).multiply(Math.min(Math.max(1 - p.subtract(from).dot(chord) / chord.dot(chord), 0), 1));
  // A dart's point moves with the middle of its mouth, so it keeps its shape.
  const moveOf = (p: paper.Point) => {
    const dart = onSeam.find((d) => p.getDistance(d.tip) < 1 || onLeg(p, d.tip, d.a.add(d.b).divide(2)));
    return dart ? shift(dart.a.add(dart.b).divide(2)) : shift(p);
  };
  // Lines drawn inside the dart: its legs, and its middle.
  for (const line of linesOf(layer)) {
    if (line === outline || line.closed) continue;
    const drawn = onSeam.some(({ a, b, tip }) => line.segments.every((seg) => [a, b, a.add(b).divide(2)].some((end) => onLeg(seg.point, tip, end))));
    if (drawn) line.segments.forEach((seg) => (seg.point = seg.point.add(moveOf(seg.point))));
  }
  const moves = others.filter(({ at }) => at < farEnd.at).map(({ seg }) => ({ seg, from: seg.point.clone(), to: seg.point.add(moveOf(seg.point)) }));
  for (const move of moves) {
    if (outline.parent) move.seg.point = move.to;
    else moveCorner(layer, move.from, move.to);
  }
}

/** The end of the seam farther from the dart: the one to lengthen, unless the other's asked for. */
function fartherEnd(outline: paper.Path, plan: DartPlan): 0 | 1 {
  const len = outline.length;
  const wrap = (o: number) => ((o % len) + len) % len;
  const reach = (which: 0 | 1) => {
    const way = which === 1 ? 1 : -1;
    const from = outline.getNearestLocation(plan.legs[which]).offset;
    const corner = seamEnd(outline, from, way);
    return corner ? wrap(way * (corner.location.offset - from)) : 0;
  };
  return reach(0) > reach(1) ? 0 : 1;
}

/**
 * Makes the dart on the working copy, whose cutting line is `outline`. Whether it could be. Separate lines are made one
 * first where they have to be.
 */
export function applyDart(altered: paper.Layer, outline: paper.Path, plan: DartPlan): boolean {
  let made = makeDart(altered, outline, plan);
  // Separate lines may not be found to go round the piece once one has a dart in it, and a dart can run past the
  // end of one onto the next: then they're made one line first.
  if (!outline.parent && (!made || (outlineOf(altered)?.bounds.area ?? 0) < outline.bounds.area * 0.9)) {
    freshCopy();
    outline = joinOutline(altered)!;
    const area = Math.abs(outline.area);
    made = makeDart(altered, outline, plan);
    // Most of the piece gone: the dart isn't on the line taken for the cutting line.
    if (made && Math.abs(outline.area) < area / 2) {
      freshCopy();
      made = false;
    }
  }
  if (made && outline.parent) keepCuttingLine(altered, outline);
  return made;
}

/**
 * Keeps the length of the seam a dart was made on, by lengthening it at the end `end`, or the one farther from the dart.
 * The other `darts` on the seam beyond it go along. Where the end is now, or null if there's none to lengthen.
 */
export function keepSeamLength(altered: paper.Layer, plan: DartPlan, end: 0 | 1 | null, darts: FoundDart[]): paper.Point | null {
  // Joined again from open lines, now they have the dart.
  const now = outlineOf(altered);
  if (!now) return null;
  const which = end ?? fartherEnd(now, plan);
  const moved = lengthenSeam(now, plan.legs, which, plan.depth);
  if (!moved) return null;
  if (!now.parent) moveCorner(altered, moved.from, moved.to);
  carryDarts(altered, now, which, moved, darts);
  return moved.to;
}

/** The end of the dart's seam (0 before the dart, 1 after) that `pt` is nearer, or null if neither is. */
export function nearerEnd(altered: paper.Layer | null, plan: DartPlan, pt: paper.Point): 0 | 1 | null {
  const now = altered && outlineOf(altered);
  if (!now) return null;
  const corners = ([0, 1] as const).map((which) => seamEnd(now, now.getNearestLocation(plan.legs[which]).offset, which === 1 ? 1 : -1));
  const d = corners.map((c) => (c ? c.point.getDistance(pt) : Infinity));
  return d[0] === d[1] ? null : d[0] < d[1] ? 0 : 1;
}

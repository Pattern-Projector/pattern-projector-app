/**
 * The shape of a dart's legs. A contoured dart's legs bow away from each other (fitted: it takes in more in the
 * middle, as under the bust) or toward each other (looser: for a full stomach or hip).
 *
 * How much is its `bow`: how much wider the dart is where it's fullest than with straight legs, or with a minus, how
 * much narrower. Both legs take half of it, mirrored about the dart's middle, so they stay the same length.
 */
import * as Engine from "@/views/edit/engine";
import { capPoint, toPoint, type FoundDart } from "./dart-geometry";
import { legLines } from "./dart-marks";

type Legs = [paper.Point, paper.Point];

/** How a dart's legs curve: how much, in pattern units, and how far from the point to the seam they're fullest, from 0 to 1. */
export interface LegCurve {
  bow: number;
  at: number;
}

/** Halfway down, where a curve's fullest unless it's put somewhere else. */
export const HALFWAY = 0.5;
export const STRAIGHT_LEGS: LegCurve = { bow: 0, at: HALFWAY };

/** The nearest the point and the seam a leg that's one curve can be fullest. */
const NEAREST_POINT = 1 / 3;
const NEAREST_SEAM = 2 / 3;
const withinLeg = (at: number) => Math.min(Math.max(at, NEAREST_POINT), NEAREST_SEAM);

export const sameCurve = (a: LegCurve, b: LegCurve) => Math.abs(a.bow - b.bow) < 0.5 && (Math.abs(a.at - b.at) < 0.005 || Math.abs(a.bow) < 0.5);
export const shareOf = (curve: LegCurve, share: number): LegCurve => ({ ...curve, bow: curve.bow * share });

/** How far a leg's off straight, a share \`s\` of the way from the point, with its handles this far off. */
const offAt = (point: number, seam: number, s: number) => 3 * s * (1 - s) ** 2 * point + 3 * s ** 2 * (1 - s) * seam;

/** How far off the leg the handles at its point and seam ends are, for it to be 1 off where it's fullest. */
function handlesFor(at: number): { point: number; seam: number } {
  const s = withinLeg(at);
  // Level there: how the curve's slope comes from each handle.
  const [fromPoint, fromSeam] = [(1 - s) * (1 - 3 * s), s * (2 - 3 * s)];
  const [point, seam] = [Math.max(fromSeam, 0), Math.max(-fromPoint, 0)];
  const off = offAt(point, seam, s);
  return { point: point / off, seam: seam / off };
}

/** The most legs can bow in, as a share of what'd have them touch. */
const MOST_IN = 0.8;
/** The most a dart can widen from the seam on, for its length. */
const MOST_OUT = 1;
/** Drawn legs this close to straight are straight, in pattern units. */
const STRAIGHT = 4;

/** The way out from the dart's middle on each leg's side, square to it. */
function outward(legs: Legs, tip: paper.Point): Legs {
  const middle = legs[0].subtract(tip).normalize().add(legs[1].subtract(tip).normalize());
  const square = middle.normalize().rotate(90, new Engine.paperScope!.Point(0, 0));
  const side = legs[0].subtract(tip).dot(square) >= 0 ? 1 : -1;
  return [square.multiply(side), square.multiply(-side)];
}

const ALONG = Array.from({ length: 20 }, (_, i) => i / 20);

/** As much of the curve asked for as the dart has room for. */
export function fitCurve(legs: Legs, tip: paper.Point, { bow, at }: LegCurve): LegCurve {
  const length = legs[0].add(legs[1]).divide(2).getDistance(tip);
  const { point, seam } = handlesFor(at);
  // The dart's as wide as it's far from the point: where the curve takes the biggest share of that, and the same from the seam.
  const byPoint = Math.max(...ALONG.map((s) => 3 * (1 - s) ** 2 * point + 3 * s * (1 - s) * seam));
  const bySeam = Math.max(...ALONG.map((s) => 3 * (1 - s) * s * point + 3 * (1 - s) ** 2 * seam));
  const most = { in: (MOST_IN * legs[0].getDistance(legs[1])) / byPoint, out: (MOST_OUT * length) / bySeam };
  return { bow: Math.min(Math.max(bow, -most.in), most.out), at };
}

/** A dart's legs as a line: the first leg's end, the point, and the second leg's end, curved. */
export function legSegments(legs: Legs, tip: paper.Point, { bow, at }: LegCurve): paper.Segment[] {
  const { Segment } = Engine.paperScope!;
  if (!bow) return [legs[0], tip, legs[1]].map((p) => new Segment(p));
  const [a, b] = outward(legs, tip).map((way) => way.multiply(bow / 2));
  const { point, seam } = handlesFor(at);
  const third = (leg: paper.Point) => tip.subtract(leg).divide(3);
  return [
    new Segment(legs[0], undefined, third(legs[0]).add(a.multiply(seam))),
    new Segment(tip, third(legs[0]).multiply(-1).add(a.multiply(point)), third(legs[1]).multiply(-1).add(b.multiply(point))),
    new Segment(legs[1], third(legs[1]).add(b.multiply(seam))),
  ];
}

/** Where a leg's fullest, on its curve. */
export function fullestOn(legs: Legs, tip: paper.Point, which: 0 | 1, { bow, at }: LegCurve): paper.Point {
  return tip.add(legs[which].subtract(tip).multiply(withinLeg(at))).add(outward(legs, tip)[which].multiply(bow / 2));
}

/** The curve that has a leg fullest at `pt`, or as near it as one can be: the other way round from fullestOn. */
export function curveThrough(legs: Legs, tip: paper.Point, which: 0 | 1, pt: paper.Point): LegCurve {
  const [leg, out, off] = [legs[which].subtract(tip), outward(legs, tip)[which], pt.subtract(tip)];
  return { bow: (2 * leg.cross(off)) / leg.cross(out), at: withinLeg(off.cross(out) / leg.cross(out)) };
}

/** The cap's point (capPoint) for curved legs: worked out from the way the leg meets the seam. */
export function contouredCap(tip: paper.Point, legs: Legs, toward: 0 | 1, seamAway: paper.Point, { bow, at }: LegCurve): paper.Point {
  if (!bow) return capPoint(tip, legs, toward, seamAway);
  return capPoint(tip, legs, toward, seamAway, legs[toward].subtract(tip).subtract(outward(legs, tip)[toward].multiply((bow / 2) * 3 * handlesFor(at).seam)));
}

/** Draws a dart's legs on a piece, like its cutting line. */
export function drawLegs(layer: paper.Layer, outline: paper.Path, legs: Legs, tip: paper.Point, curve = STRAIGHT_LEGS) {
  new Engine.paperScope!.Path({
    segments: legSegments(legs, tip, curve),
    strokeColor: outline.strokeColor,
    strokeWidth: outline.strokeWidth,
    strokeScaling: outline.strokeScaling,
    parent: layer,
    data: { isDartLegs: true },
  });
}

/**
 * How a dart's legs curve as they're drawn on the piece, whose cutting line is `outline`. With `onlyOurs`, legs
 * the pattern came with count as straight.
 */
export function drawnCurve(piece: paper.Layer, outline: paper.Path, dart: FoundDart, onlyOurs = false): LegCurve {
  const isV = dart.drawn === "outline";
  const lines = isV ? [outline] : legLines(piece, outline, dart);
  const drawn = onlyOurs ? lines.filter((line) => line.data?.isDartLegs) : lines;
  const legs: Legs = [toPoint(dart.legs[0]), toPoint(dart.legs[1])];
  const tip = toPoint(dart.point);
  const out = outward(legs, tip);
  const reach = [-1e6, 1e6].map((bow) => fitCurve(legs, tip, { bow, at: HALFWAY }).bow);
  /** How far off straight a leg is, this share of the way from the point. */
  const offLeg = (leg: paper.Point, way: paper.Point, share: number): number[] => {
    const hits = drawn.flatMap((line) => {
      // Between the line's own ends: a straight one that stops short of the point isn't curved.
      const start = line.getNearestPoint(leg);
      // The other leg's line, or a dash further down.
      if (start.getDistance(leg) > leg.getDistance(tip) / 4) return [];
      const end = line.getNearestPoint(tip);
      const there = end.add(start.subtract(end).multiply(share));
      const [from, to] = reach.map((by) => there.add(way.multiply(by)));
      const across = new Engine.paperScope!.Path.Line({ from, to, insert: false });
      return line.getIntersections(across).map((hit) => hit.point.subtract(there).dot(way));
    });
    return hits.length ? [hits.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))] : [];
  };
  const offs = legs.flatMap((leg, i) => {
    const [byPoint, bySeam] = [offLeg(leg, out[i], 1 / 3), offLeg(leg, out[i], 2 / 3)];
    return byPoint.length && bySeam.length ? [[byPoint[0], bySeam[0]]] : [];
  });
  if (!offs.length) return STRAIGHT_LEGS;
  // One leg that can't be told is taken to be like the other.
  const [byPoint, bySeam] = [0, 1].map((k) => (2 * offs.reduce((sum, off) => sum + off[k], 0)) / offs.length);
  // The one curve that goes through both, and where that's furthest off.
  const [point, seam] = [3 * byPoint - 1.5 * bySeam, 3 * bySeam - 1.5 * byPoint];
  const shares = Array.from({ length: 101 }, (_, i) => NEAREST_POINT + ((NEAREST_SEAM - NEAREST_POINT) * i) / 100);
  const at = shares.reduce((best, s) => (Math.abs(offAt(point, seam, s)) > Math.abs(offAt(point, seam, best)) + 1e-9 ? s : best));
  const bow = offAt(point, seam, at);
  return Math.abs(bow) < STRAIGHT ? STRAIGHT_LEGS : fitCurve(legs, tip, { bow, at });
}

/**
 * The shape of a dart's legs. A contoured dart's legs bow away from each other (fitted: it takes in more in the
 * middle, as under the bust) or toward each other (looser: for a full stomach or hip).
 *
 * How much is its `bow`: how much wider the dart is halfway down than with straight legs, or with a minus, how
 * much narrower. Both legs take half of it, mirrored about the dart's middle, so they stay the same length.
 */
import * as Engine from "@/views/edit/engine";
import { capPoint, toPoint, type FoundDart } from "./dart-geometry";
import { legLines } from "./dart-marks";

type Legs = [paper.Point, paper.Point];

/** The most legs can bow in, as a share of the dart's mouth: at a quarter they'd touch at the point. */
const MOST_IN = 0.2;
/** The most they can bow out, as a share of the dart's length. */
const MOST_OUT = 0.25;
/** Drawn legs this close to straight are straight, in pattern units. */
const STRAIGHT = 4;

/** The way out from the dart's middle on each leg's side, square to it. */
function outward(legs: Legs, tip: paper.Point): Legs {
  const middle = legs[0].subtract(tip).normalize().add(legs[1].subtract(tip).normalize());
  const square = middle.normalize().rotate(90, new Engine.paperScope!.Point(0, 0));
  const side = legs[0].subtract(tip).dot(square) >= 0 ? 1 : -1;
  return [square.multiply(side), square.multiply(-side)];
}

/** As much of the bow asked for as the dart has room for. */
export function fitBow(legs: Legs, tip: paper.Point, bow: number): number {
  const length = legs[0].add(legs[1]).divide(2).getDistance(tip);
  return Math.min(Math.max(bow, -MOST_IN * legs[0].getDistance(legs[1])), MOST_OUT * length);
}

/** A dart's legs as a line: the first leg's end, the point, and the second leg's end, curved by `bow`. */
export function legSegments(legs: Legs, tip: paper.Point, bow: number): paper.Segment[] {
  const { Segment } = Engine.paperScope!;
  if (!bow) return [legs[0], tip, legs[1]].map((p) => new Segment(p));
  const out = outward(legs, tip);
  // A curve whose handles are both this far off the leg is half the bow off it, halfway along.
  const [a, b] = out.map((way) => way.multiply((bow / 2) * (4 / 3)));
  const third = (leg: paper.Point) => tip.subtract(leg).divide(3);
  return [
    new Segment(legs[0], undefined, third(legs[0]).add(a)),
    new Segment(tip, third(legs[0]).multiply(-1).add(a), third(legs[1]).multiply(-1).add(b)),
    new Segment(legs[1], third(legs[1]).add(b)),
  ];
}

/** The cap's point (capPoint) for legs with a bow: worked out from the way the leg meets the seam. */
export function contouredCap(tip: paper.Point, legs: Legs, toward: 0 | 1, seamAway: paper.Point, bow: number): paper.Point {
  if (!bow) return capPoint(tip, legs, toward, seamAway);
  return capPoint(tip, legs, toward, seamAway, legs[toward].subtract(tip).subtract(outward(legs, tip)[toward].multiply(2 * bow)));
}

/** Draws a dart's legs on a piece, like its cutting line. */
export function drawLegs(layer: paper.Layer, outline: paper.Path, legs: Legs, tip: paper.Point, bow = 0) {
  new Engine.paperScope!.Path({
    segments: legSegments(legs, tip, bow),
    strokeColor: outline.strokeColor,
    strokeWidth: outline.strokeWidth,
    strokeScaling: outline.strokeScaling,
    parent: layer,
    data: { isDartLegs: true },
  });
}

/**
 * The bow of a dart's legs as they're drawn on the piece, whose cutting line is `outline`. With `onlyOurs`, legs
 * the pattern came with count as straight.
 */
export function drawnBow(piece: paper.Layer, outline: paper.Path, dart: FoundDart, onlyOurs = false): number {
  const isV = dart.drawn === "outline";
  const lines = isV ? [outline] : legLines(piece, outline, dart);
  const drawn = onlyOurs ? lines.filter((line) => line.data?.isDartLegs) : lines;
  const legs: Legs = [toPoint(dart.legs[0]), toPoint(dart.legs[1])];
  const tip = toPoint(dart.point);
  const out = outward(legs, tip);
  const reach = [-1e6, 1e6].map((bow) => fitBow(legs, tip, bow));
  const offs = legs.flatMap((leg, i) => {
    const hits = drawn.flatMap((line) => {
      // Between the line's own ends: a straight one that stops short of the point isn't curved.
      const start = line.getNearestPoint(leg);
      // The other leg's line, or a dash further down.
      if (start.getDistance(leg) > leg.getDistance(tip) / 4) return [];
      const halfway = start.add(line.getNearestPoint(tip)).divide(2);
      const [from, to] = reach.map((by) => halfway.add(out[i].multiply(by)));
      const across = new Engine.paperScope!.Path.Line({ from, to, insert: false });
      return line.getIntersections(across).map((hit) => hit.point.subtract(halfway).dot(out[i]));
    });
    return hits.length ? [hits.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))] : [];
  });
  // One leg that can't be told is taken to be like the other.
  const bow = offs.length === 1 ? 2 * offs[0] : offs.reduce((sum, off) => sum + off, 0);
  return Math.abs(bow) < STRAIGHT ? 0 : fitBow(legs, tip, bow);
}

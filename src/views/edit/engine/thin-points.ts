/**
 * Fewer points on a line, so it can be shaped by hand: each curve is made as long as one can be and
 * still stay on the line as it was. Corners and long straight lines stay as they are.
 * It's looser than refit-curves.ts, which every imported line goes through, so it's only for a line
 * opened to be edited.
 */
import { distanceTo, fitWithDirections, type WeightedPt } from "@/lib/curve-fit";
import { CORNER_TURN, fittableCurves, turn } from "./refit-curves";

/** How far the line may stray from how it was, in pattern units (1/96 in, 0.26 mm): under a printed line's width. */
const MOST_STRAY = 1;
/** How much longer or shorter a curve may be than what it stands for: it hasn't looped or cut across. */
const LENGTH_SLACK = 0.01;
/** Each curve is followed at this many places along it. */
const SAMPLES = 8;
/** After this many curves in a row that can't be taken in too, no more are tried. */
const MISSES = 3;

type Curve = [a: paper.Point, handleOut: paper.Point, handleIn: paper.Point, b: paper.Point];

/** A copy of a closed line without the points it can do without, or null when it needs them all. */
export function withFewerPoints(scope: paper.PaperScope, path: paper.Path): paper.Path | null {
  const { curves } = path;
  const n = curves.length;
  if (!path.closed || n < 4) return null;
  const fittable = fittableCurves(curves, true);
  const [from, to] = [curves.map((c) => c.getTangentAtTime(0)), curves.map((c) => c.getTangentAtTime(1))];
  const lengths = curves.map((c) => c.length);
  const along = curves.map((c) => Array.from({ length: SAMPLES - 1 }, (_, i) => c.getPointAtTime((i + 1) / SAMPLES)));
  const before = (i: number) => (i + n - 1) % n;
  // Whether the line has to stop at the start of a curve: at a corner, or where a long straight line starts or ends.
  const stops = curves.map((_, i) => !fittable[i] || !fittable[before(i)] || turn(to[before(i)], from[i]) > CORNER_TURN);
  /** Which way the line goes through the start of a curve: halfway between the two, where it turns a little. */
  const through = (i: number) => to[before(i)].add(from[i]).normalize();

  /** One curve in place of `count` of them from `i`, or null when it would stray. */
  const oneFor = (i: number, count: number): Curve | null => {
    const last = (i + count - 1) % n;
    const end = (last + 1) % n;
    const pts: WeightedPt[] = [];
    let length = 0;
    for (let k = 0; k < count; k++) {
      const at = (i + k) % n;
      if (k > 0) pts.push({ x: curves[at].point1.x, y: curves[at].point1.y, w: 1 });
      pts.push(...along[at].map(({ x, y }) => ({ x, y, w: 1 })));
      length += lengths[at];
    }
    const [a, b] = [curves[i].point1, curves[last].point2];
    const fit = fitWithDirections(a, b, stops[i] ? from[i] : through(i), stops[end] ? to[last] : through(end), pts);
    if (!fit || pts.some((p) => distanceTo(fit, p) > MOST_STRAY)) return null;
    const [c1, c2] = [new scope.Point(fit.c1).subtract(a), new scope.Point(fit.c2).subtract(b)];
    const drawn = new scope.Path({ segments: [new scope.Segment(a, undefined, c1), new scope.Segment(b, c2)], insert: false });
    return Math.abs(drawn.length - length) <= LENGTH_SLACK * length ? [a, c1, c2, b] : null;
  };

  const out: Curve[] = [];
  const start = Math.max(0, stops.indexOf(true));
  for (let done = 0; done < n; ) {
    const i = (start + done) % n;
    const { point1, handle1, handle2, point2 } = curves[i];
    let best: Curve = [point1, handle1, handle2, point2];
    let taken = 1;
    for (let count = 2, misses = 0; done + count <= n && misses < MISSES && !stops[(i + count - 1) % n]; count++) {
      const one = oneFor(i, count);
      if (one) [best, taken, misses] = [one, count, 0];
      else misses++;
    }
    out.push(best);
    done += taken;
  }
  if (out.length === n) return null;
  const segments = out.map(([point, handleOut], i) => new scope.Segment(point, out[(i + out.length - 1) % out.length][2], handleOut));
  return new scope.Path({ segments, closed: true, insert: false });
}

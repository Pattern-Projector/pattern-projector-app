/** Where a size goes among the others, from which of their outlines its lines run between. */
import { distanceToLines } from "./near-lines";
import { bboxContainsPoint, bboxOf, bboxOfRuns, bboxesOverlap, pointInPolygon, polylineLength, samplePolyline } from "./polygon";
import type { SizedPiece } from "./size-outlines";
import type { Point2D, Polyline } from "./types";

/** In pattern units, 96 to the inch: how far apart the places looked at are, how close to an outline is on it, and how far outside the largest a next size's line can be. */
const EVERY = 24;
const ON = 2;
const REACH = 120;

/**
 * How many of the `count` sizes come before the one drawn with these lines, or null when they run beside none of
 * them. An outline's `size` is its place among the sizes, smallest first.
 */
export function placeAmongSizes(lines: readonly Polyline[], pieces: readonly SizedPiece[], count: number): number | null {
  // How many places along the lines say it could go in each place.
  const says = new Array<number>(count + 1).fill(0);
  const points = lines.flatMap(({ points: p, closed }) => {
    const round = closed ? [...p, p[0]] : p;
    return samplePolyline(round, Math.max(2, Math.ceil(polylineLength(round) / EVERY) + 1));
  });
  if (points.length === 0) return null;
  const box = bboxOf(points);
  for (const { outlines } of pieces) {
    const loops = outlines.map(({ loop }) => [...loop.points, loop.points[0]]);
    const around = bboxOfRuns(loops.map((l) => ({ points: l })));
    if (outlines.length < 2 || !bboxesOverlap(box, around, REACH)) continue;
    const near = distanceToLines(loops, REACH);
    for (const p of points) {
      const off = bboxContainsPoint(around, p, REACH) ? near(p) : Infinity;
      if (off <= ON || off > REACH) continue;
      for (const at of between(p, outlines)) says[at]++;
    }
  }
  const most = Math.max(...says);
  return most > 0 ? says.indexOf(most) : null;

  /** The places a size through this point could go. */
  function between(p: Point2D, outlines: SizedPiece["outlines"]): number[] {
    const [inside, outside]: [number[], number[]] = [[], []];
    for (const { size, loop } of outlines) (pointInPolygon(p, loop.points) ? inside : outside).push(size);
    if (outside.length === 0) return [0];
    if (inside.length === 0) return [count];
    // Outside the smaller sizes and inside the larger or, where a larger size cuts further in, the other way round.
    const [from, to] = Math.max(...outside) < Math.min(...inside) ? [Math.max(...outside), Math.min(...inside)] : [Math.max(...inside), Math.min(...outside)];
    return from < to ? Array.from({ length: to - from }, (_, i) => from + 1 + i) : [];
  }
}

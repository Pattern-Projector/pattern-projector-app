/**
 * Where a size's lines stop without meeting anything, to be joined by hand when the gap is too wide
 * to be filled in by itself.
 */
import type { LoopOptions } from "./loops";
import { distanceToLines } from "./near-lines";
import { findOutlines } from "./outline-network";
import { bboxOf, polylineLength, type BBox } from "./polygon";
import type { Point2D, Stroke } from "./types";

/** An end of a run of lines that isn't part of a closed outline. */
export interface LooseEnd {
  /** Which size: its place in the list of sizes. */
  size: number;
  at: Point2D;
  /** The box round the run of lines it's the end of, and how long they are. */
  run: BBox;
  length: number;
}

/** The loose ends of the lines in one size's style. An end on a line of another kind (a hem every size shares) isn't loose. */
export function looseEndsOf(strokes: readonly Stroke[], key: string, size: number, sizeKeys: readonly string[], options: LoopOptions): LooseEnd[] {
  const { loops, openChains } = findOutlines(strokes.filter((s) => s.styleKey === key), options);
  if (openChains.length === 0) return [];
  const shared = strokes.filter((s) => !sizeKeys.includes(s.styleKey)).flatMap((s) => s.polylines.map((l) => (l.closed ? [...l.points, l.points[0]] : l.points)));
  const toShared = distanceToLines(shared, options.overlapTolerance);
  const toLoops = distanceToLines(loops.map((l) => [...l.points, l.points[0]]), options.overlapTolerance);
  const meets = (p: Point2D, own: number) =>
    openChains.some(({ points }, i) => i !== own && Math.min(...[points[0], points[points.length - 1]].map((q) => Math.hypot(p.x - q.x, p.y - q.y))) <= options.endpointTolerance);
  return openChains.flatMap(({ points }, i) => {
    const run = bboxOf(points);
    const length = polylineLength(points);
    return [points[0], points[points.length - 1]]
      .filter((p) => toShared(p) === Infinity && toLoops(p) === Infinity && !meets(p, i))
      .map((at) => ({ size, at, run, length }));
  });
}

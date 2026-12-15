/** The lengths of the lines of a path between its corners, for the Measure tool. */
import { cornersOf, DEFAULT_MATCH_OPTIONS, type MatchOptions } from "./match-sizes";
import type { Point2D } from "./types";

/** A line between two corners: how long it is along the path, and the point halfway along it. */
interface Stretch {
  length: number;
  middle: Point2D;
}

/** How far along the path each point is. A closed path has one more, for the whole length. */
function arcAt(points: readonly Point2D[], closed: boolean): number[] {
  const at = [0];
  const count = closed ? points.length : points.length - 1;
  for (let i = 1; i <= count; i++) {
    const a = points[i - 1];
    const b = points[i % points.length];
    at.push(at[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return at;
}

/** The point that far along the path (`at` from `arcAt`). */
function pointAt(points: readonly Point2D[], at: readonly number[], s: number): Point2D {
  let k = 0;
  while (k < at.length - 2 && at[k + 1] < s) k++;
  const a = points[k];
  const b = points[(k + 1) % points.length];
  const span = at[k + 1] - at[k];
  const u = span > 0 ? (s - at[k]) / span : 0;
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/**
 * The lines between the corners of a path, in order. An open path's ends count as corners. A closed
 * path with no corner (a circle) is one line, all the way round.
 */
export function stretchesOf(points: readonly Point2D[], closed: boolean, options: MatchOptions = DEFAULT_MATCH_OPTIONS): Stretch[] {
  if (points.length < 2) return [];
  const at = arcAt(points, closed);
  const total = at[at.length - 1];
  if (total === 0) return [];
  const corners = cornersOf(points, options).map((p) => at[points.indexOf(p)]);
  const marks = new Set(corners);
  // The ends of an open path are corners. A closed path with none is cut where it begins.
  if (!closed) {
    marks.add(0);
    marks.add(total);
  } else if (marks.size === 0) marks.add(0);
  const sorted = [...marks].sort((a, b) => a - b);
  // A closed path ends where it began.
  if (closed) sorted.push(sorted[0] + total);
  const stretches: Stretch[] = [];
  for (let k = 0; k + 1 < sorted.length; k++) {
    const from = sorted[k];
    const to = sorted[k + 1];
    if (to - from <= 0) continue;
    const half = (from + to) / 2;
    stretches.push({ length: to - from, middle: pointAt(points, at, half % total || half) });
  }
  return stretches;
}

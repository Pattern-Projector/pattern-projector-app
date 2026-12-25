/** How far points are from a set of lines, quickly: for looking at many places along long lines. */
import { pointToSegment } from "./polygon";
import type { Point2D } from "./types";

/**
 * Gives how far a point is from the nearest of the lines (`runs`, each a run of points), or Infinity
 * when that's more than `within`.
 */
export function distanceToLines(runs: readonly (readonly Point2D[])[], within: number): (p: Point2D) => number {
  const cell = Math.max(4 * within, 1);
  const cells = new Map<string, [Point2D, Point2D][]>();
  const column = (v: number) => Math.floor(v / cell);
  for (const points of runs) {
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [points[i], points[i + 1]];
      // Long segments are put in only the squares they pass near, a bit at a time.
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / cell));
      const seen = new Set<string>();
      for (let k = 0; k < steps; k++) {
        const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        const [p, q] = [at(k / steps), at((k + 1) / steps)];
        for (let x = column(Math.min(p.x, q.x) - within); x <= column(Math.max(p.x, q.x) + within); x++) {
          for (let y = column(Math.min(p.y, q.y) - within); y <= column(Math.max(p.y, q.y) + within); y++) seen.add(`${x},${y}`);
        }
      }
      for (const key of seen) (cells.get(key) ?? cells.set(key, []).get(key)!).push([a, b]);
    }
  }
  return (p) => {
    let best = Infinity;
    for (const [a, b] of cells.get(`${column(p.x)},${column(p.y)}`) ?? []) best = Math.min(best, pointToSegment(p, a, b).distSq);
    const distance = Math.sqrt(best);
    return distance <= within ? distance : Infinity;
  };
}

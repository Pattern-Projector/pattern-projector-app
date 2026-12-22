/** Finding the same line on two sizes of a piece, and moving what's inside an outline along with it. */
import type { Point2D } from "./types";

/** How far a size's line can be from where the outlines say it should be, and still be the same line (1 in). */
const MARK_REACH = 96;

const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * For each line in `expected`, which of `marks` is the same line, and whether its points go the
 * other way: as many points, none further than `MARK_REACH` from where it's expected. Closest pairs
 * first, each line used once. Null where there's none.
 */
export function pairMarks(expected: readonly Point2D[][], marks: readonly Point2D[][]): ({ index: number; reversed: boolean } | null)[] {
  const pairs = expected.flatMap((e, i) =>
    marks.flatMap((mark, j) => {
      if (mark.length !== e.length) return [];
      return [mark, [...mark].reverse()].flatMap((turned, way) => {
        const off = Math.max(...e.map((p, k) => distance(p, turned[k])));
        return off <= MARK_REACH ? [{ i, j, off, reversed: way === 1 }] : [];
      });
    })
  );
  const out: ({ index: number; reversed: boolean } | null)[] = expected.map(() => null);
  const used = new Set<number>();
  for (const { i, j, reversed } of pairs.sort((a, b) => a.off - b.off)) {
    if (out[i] || used.has(j)) continue;
    out[i] = { index: j, reversed };
    used.add(j);
  }
  return out;
}

/** The point of a closed outline nearest to `p`. */
export function nearestOn(outline: readonly Point2D[], p: Point2D): Point2D {
  let best = outline[0];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    const d = { x: b.x - a.x, y: b.y - a.y };
    const length2 = d.x * d.x + d.y * d.y;
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / length2)) : 0;
    const q = { x: a.x + d.x * t, y: a.y + d.y * t };
    if (distance(q, p) < distance(best, p)) best = q;
  }
  return best;
}

/**
 * How a point inside an outline moves when the outline moves from `from` to `to` (the same points,
 * moved): each point of the outline pulls it along with it, the nearer the harder. A point on the
 * outline moves with it exactly.
 */
export function followOutline(from: readonly Point2D[], to: readonly Point2D[]): (p: Point2D) => Point2D {
  return (p) => {
    let wx = 0;
    let wy = 0;
    let total = 0;
    for (let i = 0; i < from.length; i++) {
      const d2 = (from[i].x - p.x) ** 2 + (from[i].y - p.y) ** 2;
      if (d2 < 1e-12) return to[i];
      const w = 1 / d2;
      wx += w * (to[i].x - from[i].x);
      wy += w * (to[i].y - from[i].y);
      total += w;
    }
    return total > 0 ? { x: p.x + wx / total, y: p.y + wy / total } : p;
  };
}

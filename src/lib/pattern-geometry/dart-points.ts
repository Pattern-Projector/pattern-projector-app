/**
 * The points of narrow darts cut in from a piece's edge. Near its point a dart's two sides are so
 * close that their ends count as meeting, though the lines go on: in dashes, or a tip drawn on its
 * own. An outline that goes straight across there is carried on round the point.
 */
import { endDirection, nearestOnPolyline, pushPoints, type Fragment, type Loop, type LoopOptions, type OutlineRun } from "./loops";
import { bboxOf, distanceToPolygon, polygonArea, polylineLength } from "./polygon";
import type { Point2D } from "./types";

/** Most lines the way round a point is drawn with. */
const MOST_LINES = 8;
/** The way round a point is at most this many times the corner gap: longer, and it's something else. */
const LONGEST_WAY = 20;
/** Two directions this close (the cosine of the angle between them) are the same way. */
const SAME_WAY = 0.85;

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);
const dot = (a: Point2D, b: Point2D) => a.x * b.x + a.y * b.y;

/**
 * The lines leading from `from`, heading `dir`, round a point and back to `to`, in order and in the
 * direction they're followed, or null.
 */
function wayRound(from: Point2D, to: Point2D, dir: Point2D, lines: readonly Fragment[], options: LoopOptions): Fragment[] | null {
  // Not back past the tip of a line that turns there: a tip drawn on its own can be tiny.
  const outOf = (points: readonly Point2D[], atStart: boolean) => {
    const end = points[atStart ? 0 : points.length - 1];
    return endDirection(points, atStart, Math.min(Math.max(options.endpointTolerance, 1), 0.9 * Math.max(...points.map((p) => dist(p, end)))));
  };
  const way: Fragment[] = [];
  const used = new Set<number>();
  let at = from;
  let heading = dir;
  let turned = false;
  let length = 0;
  while (way.length < MOST_LINES) {
    let next: { frag: Fragment; points: Point2D[]; cost: number } | null = null;
    for (const frag of lines) {
      if (used.has(frag.id)) continue;
      for (const reversed of [false, true]) {
        const points = reversed ? [...frag.points].reverse() : frag.points;
        const gap = dist(at, points[0]);
        if (gap > options.cornerGapTolerance) continue;
        const out = outOf(points, true);
        // `outOf` points out of the line's end: going in is the other way.
        const on = -dot(out, heading);
        // On the same way, or, once, back up the other side.
        if (on < SAME_WAY && (turned || on > -SAME_WAY)) continue;
        const ahead = gap > 1 ? dot({ x: (points[0].x - at.x) / gap, y: (points[0].y - at.y) / gap }, heading) : 1;
        // A line going on starts ahead, not beside: beside is the dart's other side.
        if (on >= SAME_WAY && ahead < SAME_WAY && gap > options.endpointTolerance / 2) continue;
        const cost = gap + (on < 0 ? options.cornerGapTolerance : 0);
        if (!next || cost < next.cost) next = { frag, points, cost };
      }
    }
    if (!next) return null;
    used.add(next.frag.id);
    way.push({ ...next.frag, points: next.points });
    length += next.frag.length;
    if (length > LONGEST_WAY * options.cornerGapTolerance) return null;
    at = next.points[next.points.length - 1];
    heading = outOf(next.points, false);
    if (dot(heading, dir) < -SAME_WAY) turned = true;
    if (turned && dist(at, to) <= options.cornerGapTolerance) return way;
  }
  return null;
}

/** What's left of a dart's side past `p`, the place the outline leaves it for the other one before it ends, heading `dir`. */
function restOfSide(p: Point2D, dir: Point2D, strokeId: string | null, lines: readonly Fragment[], options: LoopOptions): Fragment[] {
  return lines.flatMap((line) => {
    if (line.strokeId !== strokeId) return [];
    const { seg, distSq } = nearestOnPolyline(p, line.points);
    if (seg < 0 || distSq > 1) return [];
    return [line.points.slice(seg + 1), line.points.slice(0, seg + 1).reverse()].flatMap((after) => {
      const points = [p, ...after];
      const length = polylineLength(points);
      if (length <= 1 || length > options.cornerGapTolerance * LONGEST_WAY || -dot(endDirection(points, true, 1), dir) < SAME_WAY) return [];
      return [{ ...line, points, length, bbox: bboxOf(points) }];
    });
  });
}

/** An outline carried on round the point of each narrow dart it goes straight across. `lines` are the pattern's lines: a tip can be drawn as a closed sliver. */
export function reachDartPoints(loop: Loop, lines: readonly Fragment[], options: LoopOptions): Loop {
  const loopRuns = loop.runs;
  if (!loopRuns) return loop;
  const lookBack = Math.max(options.endpointTolerance, 1);
  const drawn = loopRuns.flatMap((run, i) => (run.strokeId === null ? [] : [i]));
  const added = new Map<number, Fragment[]>();
  const crossed = new Set<number>();
  let reach: Fragment[] | null = null;
  drawn.forEach((i, k) => {
    const j = drawn[(k + 1) % drawn.length];
    const [side, other] = [loopRuns[i].points, loopRuns[j].points];
    const [p, q] = [side[side.length - 1], other[0]];
    if (dist(p, q) > options.cornerGapTolerance) return;
    const dir = endDirection(side, false, lookBack);
    if (dot(dir, endDirection(other, true, lookBack)) < SAME_WAY) return;
    // Only lines that aren't in the outline yet.
    reach ??= lines.filter((l) => l.length > 1 && distanceToPolygon(l.points[l.points.length >> 1], loop.points) > 1);
    const near = LONGEST_WAY * options.cornerGapTolerance;
    const close = reach.filter((l) => dist(l.points[0], p) < near);
    const rest = [...restOfSide(p, dir, loopRuns[i].strokeId, lines, options), ...restOfSide(q, endDirection(other, true, lookBack), loopRuns[j].strokeId, lines, options)];
    const way = wayRound(p, q, dir, [...rest.map((l, n) => ({ ...l, id: -1 - n })), ...close], options);
    if (!way) return;
    added.set(i, way);
    // The gap that was filled in between the sides, if there was one.
    for (let g = (i + 1) % loopRuns.length; g !== j; g = (g + 1) % loopRuns.length) crossed.add(g);
  });
  if (added.size === 0) return loop;

  const runs: OutlineRun[] = [];
  const bridgedGaps = loop.bridgedGaps.filter((gap) => ![...crossed].some((i) => loopRuns[i].points.some((p) => dist(p, gap.a) < 1e-6)));
  const follow = (strokeId: string | null, points: readonly Point2D[]) => {
    const last = runs[runs.length - 1]?.points;
    const from = last?.[last.length - 1];
    if (from && dist(from, points[0]) > options.endpointTolerance && strokeId !== null) {
      runs.push({ strokeId: null, points: [from, points[0]] });
      bridgedGaps.push({ a: from, b: points[0], length: dist(from, points[0]) });
    }
    runs.push({ strokeId, points: [...points] });
  };
  loopRuns.forEach((run, i) => {
    if (crossed.has(i)) return;
    if (run.strokeId === null) runs.push(run);
    else if (runs[runs.length - 1]?.strokeId === null) runs.push(run);
    else follow(run.strokeId, run.points);
    for (const line of added.get(i) ?? []) follow(line.strokeId, line.points);
  });
  const points: Point2D[] = [];
  for (const run of runs) pushPoints(points, run.points);
  if (points.length > 2 && dist(points[0], points[points.length - 1]) < 1e-6) points.pop();
  const ways = [...added.values()].flat();
  return {
    points,
    strokeIds: [...new Set([...loop.strokeIds, ...ways.map((l) => l.strokeId)])],
    styleKeys: [...new Set([...loop.styleKeys, ...ways.map((l) => l.styleKey)])],
    bridgedGaps,
    area: polygonArea(points),
    bbox: bboxOf(points),
    runs,
  };
}

/**
 * Finding the darts drawn on a pattern: two straight legs of about the same length that meet at a
 * point at a narrow angle. A dart can be drawn as a V in a piece's outline, as one line that goes
 * down one leg and back up the other, or as two separate lines that meet at the point.
 */
import type { Point2D } from "./types";

/** A dart: its point (the tip, inside the piece), and the far end of each leg (on the seam). */
interface Dart {
  point: Point2D;
  legs: [Point2D, Point2D];
  /** How it was drawn: a V in a closed line (an outline), a V in an open line, or two lines. */
  drawn: "outline" | "v" | "lines";
}

interface DartOptions {
  /** Pattern units to the inch: 96 in the edit view, 72 for the corpus readers. */
  unitsPerInch: number;
  /** Shortest and longest a leg can be, in inches. Shorter is a notch or an arrowhead. */
  minLeg: number;
  maxLeg: number;
  /** Narrowest and widest the dart can open, in degrees. */
  minAngle: number;
  maxAngle: number;
  /** How alike the legs' lengths have to be: the shorter over the longer. */
  legRatio: number;
  /** How far a straight leg's points can stray from its line, in inches. */
  straightness: number;
}

const DEFAULT_DART_OPTIONS: DartOptions = {
  unitsPerInch: 96,
  minLeg: 1,
  maxLeg: 10,
  minAngle: 1.5,
  maxAngle: 40,
  legRatio: 0.8,
  straightness: 0.02,
};

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

/** How far `p` is from the line through `a` and `b`. */
function offLine(p: Point2D, a: Point2D, b: Point2D): number {
  const len = dist(a, b);
  if (len < 1e-9) return dist(p, a);
  return Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
}

/**
 * The far end of the straight run from point `i` of a line, going one way (`step` of 1 or -1):
 * the last point the line reaches with every point on the way still on the straight line to it.
 */
function straightEnd(points: readonly Point2D[], i: number, step: 1 | -1, closed: boolean, tol: number): Point2D | null {
  const n = points.length;
  const at = (k: number) => points[((k % n) + n) % n];
  let end: Point2D | null = null;
  for (let k = 1; k < n; k++) {
    const j = i + step * k;
    if (!closed && (j < 0 || j >= n)) break;
    const candidate = at(j);
    let straight = true;
    for (let m = 1; m < k && straight; m++) straight = offLine(at(i + step * m), points[i], candidate) <= tol;
    if (!straight) break;
    end = candidate;
  }
  return end;
}

/** The angle at `point` between its legs, in degrees. */
function openingAngle(point: Point2D, a: Point2D, b: Point2D): number {
  const ax = a.x - point.x;
  const ay = a.y - point.y;
  const bx = b.x - point.x;
  const by = b.y - point.y;
  const cos = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** Whether two legs from `point` make a dart: each long enough, alike in length, and narrow. */
function isDart(point: Point2D, a: Point2D, b: Point2D, o: DartOptions): boolean {
  const la = dist(point, a) / o.unitsPerInch;
  const lb = dist(point, b) / o.unitsPerInch;
  if (Math.min(la, lb) < o.minLeg || Math.max(la, lb) > o.maxLeg) return false;
  if (Math.min(la, lb) / Math.max(la, lb) < o.legRatio) return false;
  const angle = openingAngle(point, a, b);
  return angle >= o.minAngle && angle <= o.maxAngle;
}

/**
 * The darts drawn in `lines` (each a run of points, closed when it's an outline). A V in a line
 * and two lines meeting at a point are both found; one found more than once (the same tip) is kept
 * once.
 */
export function findDarts(
  lines: readonly { points: readonly Point2D[]; closed: boolean }[],
  options: Partial<DartOptions> = {}
): Dart[] {
  const o = { ...DEFAULT_DART_OPTIONS, ...options };
  const tol = o.straightness * o.unitsPerInch;
  const found: Dart[] = [];

  // A V in a line: a point where straight runs either side of it come back at a narrow angle.
  for (const line of lines) {
    const pts = line.points;
    for (let i = 0; i < pts.length; i++) {
      if (!line.closed && (i === 0 || i === pts.length - 1)) continue;
      const a = straightEnd(pts, i, -1, line.closed, tol);
      const b = straightEnd(pts, i, 1, line.closed, tol);
      if (a && b && isDart(pts[i], a, b, o)) found.push({ point: pts[i], legs: [a, b], drawn: line.closed ? "outline" : "v" });
    }
  }

  // Two straight lines meeting at a point.
  const straight = lines
    .filter((l) => !l.closed && l.points.length >= 2)
    .filter((l) => {
      const first = l.points[0];
      const last = l.points[l.points.length - 1];
      return l.points.every((p) => offLine(p, first, last) <= tol);
    })
    .map((l) => [l.points[0], l.points[l.points.length - 1]] as const);
  const meet = 2 * tol;
  // Ends that meet, found by the grid square they're in (and the ones around it), not every pair.
  const cell = (p: Point2D) => [Math.floor(p.x / meet), Math.floor(p.y / meet)];
  const grid = new Map<string, { line: number; end: Point2D; other: Point2D }[]>();
  straight.forEach(([s, e], line) => {
    for (const [end, other] of [[s, e], [e, s]]) {
      const [cx, cy] = cell(end);
      const key = `${cx},${cy}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key)!.push({ line, end, other });
    }
  });
  straight.forEach(([s, e], line) => {
    for (const [p, a] of [[s, e], [e, s]]) {
      const [cx, cy] = cell(p);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const q of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
            if (q.line <= line || dist(p, q.end) > meet) continue;
            const point = { x: (p.x + q.end.x) / 2, y: (p.y + q.end.y) / 2 };
            if (isDart(point, a, q.other, o)) found.push({ point, legs: [a, q.other], drawn: "lines" });
          }
        }
      }
    }
  });

  // The same dart found twice (a rounded tip, or drawn both ways): keep the narrowest at each tip.
  const kept: Dart[] = [];
  for (const d of found.sort((x, y) => openingAngle(x.point, ...x.legs) - openingAngle(y.point, ...y.legs))) {
    if (kept.every((k) => dist(k.point, d.point) > meet * 5)) kept.push(d);
  }
  return kept;
}

/**
 * Tidies a seam allowance line made by offsetting a piece's outline. Where the outline turns in
 * sharply (the tip of a dart cut out of the piece, a deep notch), the lines from each side cross
 * and run on past each other, leaving a spike or a small loop. Those are cut off where the line
 * crosses itself, so the two sides meet in a point.
 */

/** How many points are measured along each part of the line to tell where it runs. */
const SAMPLES = 48;

/** Points along the part of a closed line from one length along it to another, wrapping round. */
function portionPoints(path: paper.Path, from: number, to: number): paper.Point[] {
  const total = path.length;
  const points: paper.Point[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const p = path.getPointAt(Math.min((from + ((to - from) * i) / SAMPLES) % total, total));
    if (p) points.push(p);
  }
  return points;
}

/** Signed area of a polygon, which way round it runs. */
function signedArea(points: readonly paper.Point[]): number {
  let area = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    area += p.x * q.y - q.x * p.y;
  });
  return area / 2;
}

/** Whether a point is inside a polygon. */
function inside(pt: paper.Point, points: readonly paper.Point[]): boolean {
  let within = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = [points[i], points[j]];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) within = !within;
  }
  return within;
}

/** Takes the part from one length along a closed line to another (wrapping round) out of it, joining the ends. */
function cutOut(path: paper.Path, from: number, to: number) {
  const total = path.length;
  // Opened where the part starts, the line runs from there all the way round.
  path.splitAt(path.getLocationAt(from));
  const rest = path.splitAt(path.getLocationAt((to - from + total) % total));
  if (!rest) return;
  const segments = rest.segments.map((s) => s.clone());
  const [head, tail] = [segments[0], segments[segments.length - 1]];
  // Both ends are where the line crossed itself.
  if (segments.length > 2) {
    head.handleIn = tail.handleIn.clone();
    segments.pop();
  }
  path.removeSegments();
  path.addSegments(segments);
  path.closed = true;
}

/**
 * Cuts off the parts of a closed seam allowance line that loop back: ones that run the wrong way
 * round, and ones inside the rest of the line (the lines from a dart's legs, run on past where
 * they cross).
 */
export function cutOffsetLoops(path: paper.Path): void {
  if (!path.closed) return;
  // Each cut takes one loop out; a line has only so many.
  for (let guard = 0; guard < 100; guard++) {
    const total = path.length;
    if (total <= 0) return;
    const whole = Math.sign(signedArea(portionPoints(path, 0, total)));
    let best: { from: number; to: number; length: number } | null = null;
    for (const loc of path.getIntersections(path)) {
      const other = loc.intersection;
      if (!other) continue;
      const a = Math.min(loc.offset, other.offset);
      const b = Math.max(loc.offset, other.offset);
      // Either way round from one pass over the crossing to the other is a loop; the shorter is the one that may go.
      for (const [from, to] of [[a, b], [b, a + total]]) {
        const length = to - from;
        if (length < 1e-3 || length > total / 2 || (best && length >= best.length)) continue;
        const loop = portionPoints(path, from, to);
        const wrongWay = Math.sign(signedArea(loop)) === -whole;
        if (wrongWay || inside(loop[Math.floor(loop.length / 2)], portionPoints(path, to, from + total))) {
          best = { from, to, length };
        }
      }
    }
    if (!best) return;
    cutOut(path, best.from, best.to);
  }
}

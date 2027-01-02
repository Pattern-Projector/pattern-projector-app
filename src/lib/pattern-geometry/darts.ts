/**
 * Finding the darts drawn on a pattern: two legs of about the same length, straight or a little
 * curved, that meet at a point at a narrow angle. A dart can be drawn as a V in a piece's outline,
 * as one line that goes down one leg and back up the other, or as two separate lines that meet at
 * the point. A fish-eye dart is two, one for each point, with legs that end where it's widest.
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

/** A curved leg turns no more than this at any of its points, in degrees. Sharper is a corner. */
const LEG_TURN = 6;
/** A curved leg is this close to straight: how far it strays from the line between its ends, over its length. */
const LEG_CURVE = 0.04;
/** A leg that curves can be this much longer than a straight one: a long straight V is more often two seams. */
const CURVED_LONGER = 1.5;
/** A dart's legs can stop short of its point: this far apart, in inches, this share of how far apart their other ends are, and this share of a leg. */
const BLUNT = 0.15;
const BLUNT_SHARE = 0.1;
const BLUNT_OF_LEG = 1 / 30;
/** Two curves this close to parallel, in degrees, come near each other by chance: they're only a dart if they meet. */
const NARROW = 6;
/** Two lines open from their point by at least this share of the angle between their ends. Seams of two sizes that touch run side by side there, or cross. */
const OPENS = 1 / 4;
/** One leg is longer than the other by no more than this share of the dart's mouth. More, and one of two lines side by side just goes on further. */
const MOUTH_SLANT = 0.9;
/** The legs of a closed triangle by itself are at least this alike: others are the inside of a 4, or an arrowhead. */
const TRIANGLE_RATIO = 0.9;
/** Lines that turn back at both ends, at angles between these, in degrees, are a zigzag. */
const ZIGZAG = [15, 60];
/** A line goes on into another where they're this close to straight, in degrees. */
const GOES_ON = 170;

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

/** Whether a run of points is a leg: straight, or curved a little one way or the other, with no corner in it. */
function isLeg(points: readonly Point2D[], tol: number): boolean {
  const [a, b] = [points[0], points[points.length - 1]];
  const within = Math.max(tol, LEG_CURVE * dist(a, b));
  return points.every((p, i) => offLine(p, a, b) <= within && (i === 0 || i === points.length - 1 || openingAngle(p, points[i - 1], points[i + 1]) >= 180 - LEG_TURN));
}

/** An end of a line: the line's place in the list, its other end, a point near this one, to tell which way it goes, and whether the line curves. */
interface LineEnd {
  line: number;
  end: Point2D;
  other: Point2D;
  next: Point2D;
  curved: boolean;
}

/** Whether two lines that come together open out from there like a dart's legs, and don't only run close to each other. */
function opensOut(a: LineEnd, b: LineEnd, tol: number): boolean {
  const turn = (p: Point2D, q: Point2D) => {
    const [ax, ay, bx, by] = [p.x - a.end.x, p.y - a.end.y, q.x - b.end.x, q.y - b.end.y];
    return (Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * 180) / Math.PI;
  };
  const whole = turn(a.other, b.other);
  if ((a.curved || b.curved) && Math.abs(whole) < NARROW && dist(a.end, b.end) > tol) return false;
  if (turn(a.next, b.next) * Math.sign(whole) < OPENS * Math.abs(whole)) return false;
  return Math.abs(dist(a.end, a.other) - dist(b.end, b.other)) <= MOUTH_SLANT * dist(a.other, b.other);
}

/** The far end of the leg from point `i` of a line, going one way, however it curves. */
function legEnd(points: readonly Point2D[], i: number, step: 1 | -1, closed: boolean, tol: number): Point2D | null {
  const n = points.length;
  const run = [points[i]];
  for (let k = 1; k < n; k++) {
    const j = i + step * k;
    if (!closed && (j < 0 || j >= n)) break;
    const next = points[((j % n) + n) % n];
    if (dist(next, run[run.length - 1]) < 1e-6) continue;
    if (!isLeg([...run, next], tol)) break;
    run.push(next);
  }
  return run.length > 1 ? run[run.length - 1] : null;
}

/** The two halves of a closed line with a point at each end and no other corner, or none. */
function fishEye(points: readonly Point2D[], o: DartOptions): Dart[] {
  const ring = points.filter((p, i) => dist(p, points[(i + 1) % points.length]) > 1e-6);
  const n = ring.length;
  if (n < 4) return [];
  const angles = ring.map((p, i) => openingAngle(p, ring[(i + n - 1) % n], ring[(i + 1) % n]));
  const tips = angles.flatMap((angle, i) => (angle <= o.maxAngle ? [i] : []));
  if (tips.length !== 2 || angles.some((angle, i) => !tips.includes(i) && angle < 90)) return [];
  const [s, t] = tips;
  const widest = (side: Point2D[]) => side.reduce((far, p) => (offLine(p, ring[s], ring[t]) > offLine(far, ring[s], ring[t]) ? p : far));
  const sides = [ring.slice(s + 1, t), [...ring.slice(t + 1), ...ring.slice(0, s)]];
  if (sides.some((side) => side.length === 0)) return [];
  const legs: [Point2D, Point2D] = [widest(sides[0]), widest(sides[1])];
  const halves = [ring[s], ring[t]].map((point): Dart => ({ point, legs, drawn: "outline" }));
  return halves.every((d) => isDart(d.point, ...d.legs, o)) ? halves : [];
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

  // A V in a line: a point where the runs either side of it come back at a narrow angle.
  for (const line of lines) {
    const pts = line.points;
    const halves = line.closed ? fishEye(pts, o) : [];
    if (halves.length > 0) {
      found.push(...halves);
      continue;
    }
    const corners = line.closed ? new Set(pts.map((p) => `${p.x},${p.y}`)).size : 0;
    for (let i = 0; i < pts.length; i++) {
      if (!line.closed && (i === 0 || i === pts.length - 1)) continue;
      const a = straightEnd(pts, i, -1, line.closed, tol);
      const b = straightEnd(pts, i, 1, line.closed, tol);
      if (!a || !b) continue;
      const [point, drawn] = [pts[i], line.closed ? ("outline" as const) : ("v" as const)];
      const straight = isDart(point, a, b, o);
      if (straight && corners === 3 && Math.min(dist(point, a), dist(point, b)) < TRIANGLE_RATIO * Math.max(dist(point, a), dist(point, b))) continue;
      // Most points are on a line that goes on: only a sharp one can be a dart's.
      if (!straight && openingAngle(point, a, b) > o.maxAngle) continue;
      const [c, d] = [legEnd(pts, i, -1, line.closed, tol), legEnd(pts, i, 1, line.closed, tol)];
      if (!c || !d) continue;
      const curves = dist(a, c) > tol || dist(b, d) > tol;
      // In an outline, seams that curve from the point on can be the gap between two straps.
      if (curves && (straight || !line.closed) && isDart(point, c, d, { ...o, maxLeg: CURVED_LONGER * o.maxLeg })) found.push({ point, legs: [c, d], drawn });
      else if (straight) found.push({ point, legs: [a, b], drawn });
    }
  }

  // Two lines, each a leg, that meet at a point or stop just short of it.
  const single = lines.filter((l) => !l.closed && l.points.length >= 2 && isLeg(l.points, tol)).map((l) => l.points);
  const meet = 2 * tol;
  const reach = Math.max(meet, BLUNT * o.unitsPerInch);
  // Ends that meet, found by the grid square they're in (and the ones around it), not every pair.
  const cell = (p: Point2D) => [Math.floor(p.x / reach), Math.floor(p.y / reach)];
  const grid = new Map<string, LineEnd[]>();
  const ends = single.map((points, line): LineEnd[] => {
    const [s, e] = [points[0], points[points.length - 1]];
    // Which way it leaves each end: to its first point a bit further on, as the first few can be very close.
    const past = (from: Point2D, run: readonly Point2D[]) => run.find((p) => dist(p, from) >= dist(s, e) / 10) ?? from;
    const curved = points.some((p) => offLine(p, s, e) > tol);
    return [
      { line, end: s, other: e, next: past(s, points), curved },
      { line, end: e, other: s, next: past(e, [...points].reverse()), curved },
    ];
  });
  for (const both of ends) {
    for (const from of both) {
      const { end } = from;
      const [cx, cy] = cell(end);
      const key = `${cx},${cy}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key)!.push(from);
    }
  }
  const endsBy = (p: Point2D) => {
    const [cx, cy] = cell(p);
    return [-1, 0, 1].flatMap((dx) => [-1, 0, 1].flatMap((dy) => grid.get(`${cx + dx},${cy + dy}`) ?? []));
  };
  /** Whether a leg turns back again at its far end, into another line. */
  const zigzags = (line: number, point: Point2D, far: Point2D) =>
    endsBy(far).some((q) => {
      if (q.line === line || dist(far, q.end) > meet) return false;
      const angle = openingAngle(far, point, q.other);
      return angle >= ZIGZAG[0] && angle <= ZIGZAG[1] && isDart(far, point, q.other, { ...o, maxAngle: ZIGZAG[1] });
    });
  /** Whether two ends that don't meet are nearer each other than either is to another line it would make a dart with. */
  const nearest = (p: Point2D, a: Point2D, q: Point2D, b: Point2D) => {
    const nearer = (end: Point2D, far: Point2D) => endsBy(end).some((r) => dist(end, r.end) < dist(p, q) - 1e-6 && isDart(end, far, r.other, o));
    return !nearer(p, a) && !nearer(q, b);
  };
  /** Whether another line carries a leg on past the point, so it's where two darts touch and not the point of one. */
  const goesOn = (line: number, p: Point2D, far: Point2D) => endsBy(p).some((q) => q.line !== line && dist(p, q.end) <= meet && dist(q.end, q.other) >= o.minLeg * o.unitsPerInch && openingAngle(p, far, q.other) >= GOES_ON);
  for (const both of ends) {
    for (const leg of both) {
      const { line, end: p, other: a } = leg;
      for (const q of endsBy(p)) {
        const gap = dist(p, q.end);
        if (q.line <= line || gap > Math.max(meet, Math.min(reach, BLUNT_SHARE * dist(a, q.other), BLUNT_OF_LEG * dist(p, a)))) continue;
        const point = { x: (p.x + q.end.x) / 2, y: (p.y + q.end.y) / 2 };
        if (!isDart(point, a, q.other, o) || !opensOut(leg, q, tol)) continue;
        if (openingAngle(point, a, q.other) >= ZIGZAG[0] && (zigzags(line, point, a) || zigzags(q.line, point, q.other))) continue;
        if (gap > meet && !nearest(p, a, q.end, q.other)) continue;
        if (goesOn(line, p, a) || goesOn(q.line, q.end, q.other)) continue;
        found.push({ point, legs: [a, q.other], drawn: "lines" });
      }
    }
  }

  // The same dart found twice (a rounded tip, or drawn both ways): keep the narrowest at each tip.
  const kept: Dart[] = [];
  for (const d of found.sort((x, y) => openingAngle(x.point, ...x.legs) - openingAngle(y.point, ...y.legs))) {
    if (kept.every((k) => dist(k.point, d.point) > meet * 5)) kept.push(d);
  }
  return kept;
}

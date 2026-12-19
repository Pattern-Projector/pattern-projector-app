/**
 * Matching points across two sizes of a piece, so one can be blended into the next. Each outline is
 * cut into stretches at its corners; a point on one size matches the point on the other at the same
 * share of the length of the same stretch. Notches are matched by order within each stretch.
 */
import type { Loop } from "./loops";
import { bboxOf, distanceToPolygon, pointToSegment, signedArea } from "./polygon";
import type { Point2D } from "./types";

/** How corners and notches are told apart. Distances are in the outline's own units. */
export interface MatchOptions {
  /** How far either side of a point the outline is looked at to see if it turns there. */
  cornerReach: number;
  /** An outline that turns more than this (in degrees) over that stretch has a corner there. */
  cornerAngle: number;
  /** A turn whose two straight sides are both shorter than this is a small step (a notch drawn in the line), not a corner. */
  stepSide: number;
  /** A corner left out of one size (a jog) has a corner of the other size's within this of it. */
  cornerShift: number;
  /** A notch is a small mark: no bigger than this across... */
  notchMax: number;
  /** ...and not a speck. */
  notchMin: number;
  /** How close a mark must come to the outline to be on it. */
  touch: number;
  /** A notch runs across the outline, not along it: its far end is at least this much of its size away. */
  notchAcross: number;
}

/** In points (1/72 in), as the pattern-geometry defaults are. */
export const DEFAULT_MATCH_OPTIONS: MatchOptions = {
  cornerReach: 18,
  cornerAngle: 40,
  stepSide: 18,
  cornerShift: 144,
  notchMax: 54,
  notchMin: 3,
  touch: 3,
  notchAcross: 0.4,
};

/** How much a side may bend, in degrees, and still count as one straight side. */
const SIDE_BEND = 20;

/** Where each point of a closed outline is along it, and the whole length. */
function arcLengths(points: readonly Point2D[]): {
  at: number[];
  total: number;
} {
  const at = [0];
  for (let i = 1; i <= points.length; i++) {
    const a = points[i - 1];
    const b = points[i % points.length];
    at.push(at[i - 1] + Math.hypot(a.x - b.x, a.y - b.y));
  }
  return { at, total: at[points.length] };
}

/** The point that far along a closed outline (wrapping round). */
function pointAlong(
  points: readonly Point2D[],
  at: readonly number[],
  total: number,
  s: number
): Point2D {
  s = ((s % total) + total) % total;
  let lo = 0;
  let hi = points.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (at[mid] <= s) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[(lo + 1) % points.length];
  const span = at[lo + 1] - at[lo];
  const t = span > 0 ? (s - at[lo]) / span : 0;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** How far along a closed outline its point nearest to p is, and how far p is from it. */
function placeAlong(
  points: readonly Point2D[],
  at: readonly number[],
  p: Point2D
): { s: number; d: number } {
  let best = { s: 0, d: Infinity };
  for (let i = 0; i < points.length; i++) {
    const { distSq, t } = pointToSegment(
      p,
      points[i],
      points[(i + 1) % points.length]
    );
    if (distSq < best.d)
      best = { s: at[i] + t * (at[i + 1] - at[i]), d: distSq };
  }
  return { s: best.s, d: Math.sqrt(best.d) };
}

/** How long the outline runs straight from a point, going forwards or back. */
function straightRun(
  points: readonly Point2D[],
  from: number,
  step: 1 | -1
): number {
  const n = points.length;
  const heading = (i: number) => {
    const a = points[(i + n) % n];
    const b = points[(i + step + n) % n];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const first = heading(from);
  let run = 0;
  for (let k = 0, i = from; k < n; k++, i += step) {
    let bend = Math.abs(((heading(i) - first) * 180) / Math.PI);
    if (bend > 180) bend = 360 - bend;
    if (bend > SIDE_BEND) break;
    const a = points[(i + n) % n];
    const b = points[(i + step + n) % n];
    run += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return run;
}

/**
 * The corners of a closed outline, in order along it: where it turns sharply, the sharpest of any
 * close together. A small step in the line (how a notch can be drawn) isn't a corner.
 */
export function cornersOf(
  points: readonly Point2D[],
  options: MatchOptions = DEFAULT_MATCH_OPTIONS
): Point2D[] {
  const { cornerReach: reach, cornerAngle } = options;
  const { at, total } = arcLengths(points);
  if (total < 4 * reach) return [];
  const turns: { i: number; turn: number }[] = [];
  points.forEach((p, i) => {
    const before = pointAlong(points, at, total, at[i] - reach);
    const after = pointAlong(points, at, total, at[i] + reach);
    const a = Math.atan2(p.y - before.y, p.x - before.x);
    const b = Math.atan2(after.y - p.y, after.x - p.x);
    let turn = Math.abs(((b - a) * 180) / Math.PI);
    if (turn > 180) turn = 360 - turn;
    if (turn > cornerAngle) turns.push({ i, turn });
  });
  const kept: number[] = [];
  const apart = (i: number, j: number) => {
    const d = Math.abs(at[i] - at[j]);
    return Math.min(d, total - d) > reach;
  };
  for (const c of [...turns].sort((x, y) => y.turn - x.turn)) {
    if (kept.every((k) => apart(k, c.i))) kept.push(c.i);
  }
  // A small step in the line (a notch drawn in it) turns where both its sides are short: not a corner.
  const isStep = (i: number) =>
    straightRun(points, i, -1) < options.stepSide &&
    straightRun(points, i, 1) < options.stepSide;
  return kept
    .filter((i) => !isStep(i))
    .sort((x, y) => x - y)
    .map((i) => points[i]);
}

/** A small mark that might be a notch: its points, and its box to check against first. */
export interface Mark {
  id: string;
  /** The size it's drawn with (by number, from 0), or -1 when it's drawn for every size. */
  size: number;
  points: Point2D[];
  box: ReturnType<typeof bboxOf>;
}

/** The options with every distance multiplied by `k` (the defaults are in points: 96/72 for edit-view units). */
export function scaleMatchOptions(o: MatchOptions, k: number): MatchOptions {
  return { ...o, cornerReach: o.cornerReach * k, stepSide: o.stepSide * k, cornerShift: o.cornerShift * k, notchMax: o.notchMax * k, notchMin: o.notchMin * k, touch: o.touch * k };
}

/**
 * The marks on a size's closed outline (notches): each mark with where it meets the outline, in
 * order along it. Another size's marks don't count, even where they touch it.
 */
export function notchHits(
  loop: Loop,
  size: number,
  marks: readonly Mark[],
  options: MatchOptions = DEFAULT_MATCH_OPTIONS
): { id: string; p: Point2D }[] {
  const { touch } = options;
  const { at } = arcLengths(loop.points);
  const box = loop.bbox;
  const found: { s: number; p: Point2D; id: string }[] = [];
  for (const m of marks) {
    if (m.size !== -1 && m.size !== size) continue;
    if (
      m.box.maxX < box.minX - touch ||
      m.box.minX > box.maxX + touch ||
      m.box.maxY < box.minY - touch ||
      m.box.minY > box.maxY + touch
    )
      continue;
    let best = { s: 0, d: Infinity, p: m.points[0] };
    let far = 0;
    for (const p of m.points) {
      const placed = placeAlong(loop.points, at, p);
      if (placed.d < best.d) best = { ...placed, p };
      far = Math.max(far, placed.d);
    }
    const across = Math.hypot(m.box.maxX - m.box.minX, m.box.maxY - m.box.minY);
    if (best.d <= touch && far >= options.notchAcross * across)
      found.push({ s: best.s, p: best.p, id: m.id });
  }
  return found.sort((a, b) => a.s - b.s);
}

/** The notches on a size's closed outline, each by where it meets it, in order along it. */
export function notchesOn(loop: Loop, size: number, marks: readonly Mark[], options: MatchOptions = DEFAULT_MATCH_OPTIONS): Point2D[] {
  return notchHits(loop, size, marks, options).map((h) => h.p);
}

/**
 * Whether two sizes' points (corners or notches, each in order along its outline) are the same
 * ones: as many, and each nearest to the one in the same place along the other, both going round
 * the same way.
 */
export function sameInOrder(
  a: readonly Point2D[],
  b: readonly Point2D[],
  sameWay: boolean
): boolean {
  return pairInOrder(a, b, sameWay) !== null;
}

/** For each point of a, the index of the point of b it pairs with, or null when they aren't the same points. */
function pairInOrder(
  a: readonly Point2D[],
  b: readonly Point2D[],
  sameWay: boolean
): number[] | null {
  if (a.length !== b.length) return null;
  if (a.length === 0) return [];
  const order = sameWay
    ? b.map((_, i) => i)
    : b.map((_, i) => b.length - 1 - i);
  const other = order.map((i) => b[i]);
  const near = (p: Point2D, q: Point2D) => Math.hypot(p.x - q.x, p.y - q.y);
  const nearest = a.map((p) =>
    other.reduce((bi, q, i) => (near(p, q) < near(p, other[bi]) ? i : bi), 0)
  );
  if (!nearest.every((j, i) => j === (nearest[0] + i) % a.length)) return null;
  return nearest.map((j) => order[j]);
}

/** One outline cut at its corners. `corners` are distances along `points`, in order, from the first. */
interface Cut {
  points: Point2D[];
  at: number[];
  total: number;
  corners: number[];
}

/** An outline cut at its corners, or null when it has none to cut at. */
function cutAtCorners(points: Point2D[], options: MatchOptions): Cut | null {
  const corners = cornersOf(points, options);
  if (corners.length === 0) return null;
  const { at, total } = arcLengths(points);
  return {
    points,
    at,
    total,
    corners: corners.map((c) => placeAlong(points, at, c).s),
  };
}

/** Two sizes' outlines of a piece, matched point for point. */
export interface OutlineMatch {
  /** The corners of each, and the two lists pair up by position: corner i of a is corner i of b. */
  a: Cut;
  /** `b`, wound the same way as `a` and with its corners starting at the one that matches a's first. */
  b: Cut;
}

/** Why two outlines couldn't be matched, in the words of a message to the user. */
export interface MatchFailure {
  reason: "no-corners" | "corner-count" | "corner-order";
  /** The corner counts, when they're what differed. */
  counts?: [number, number];
}

/**
 * Matches two outlines of one piece. Both are wound the same way, their corners are found and lined
 * up by position, and the match then pairs points by their share of the length of the stretch
 * between corners. Returns why not, not a guess, when the corners don't line up.
 */
export function matchOutlines(
  a: Loop,
  b: Loop,
  options: MatchOptions = DEFAULT_MATCH_OPTIONS
): OutlineMatch | MatchFailure {
  const pointsB =
    Math.sign(signedArea(a.points)) === Math.sign(signedArea(b.points))
      ? b.points
      : [...b.points].reverse();
  let cutA = cutAtCorners(a.points, options);
  let cutB = cutAtCorners(pointsB, options);
  if (!cutA || !cutB) return { reason: "no-corners" };
  const counts: [number, number] = [cutA.corners.length, cutB.corners.length];
  // A size can have a corner more where it's drawn with a jog or a hook: those corners are left out
  // when each corner of the other has one of its own close by.
  if (counts[0] > counts[1]) cutA = withCornersNear(cutA, cutB, options);
  else if (counts[1] > counts[0]) cutB = withCornersNear(cutB, cutA, options);
  if (cutA.corners.length !== cutB.corners.length)
    return { reason: "corner-count", counts };
  const at = (cut: Cut) =>
    cut.corners.map((s) => pointAlong(cut.points, cut.at, cut.total, s));
  const paired = pairInOrder(at(cutA), at(cutB), true);
  if (!paired) return { reason: "corner-order" };
  return {
    a: cutA,
    b: { ...cutB, corners: paired.map((j) => cutB.corners[j]) },
  };
}

/** `cut` with only the corners nearest each corner of `like`, when each has its own within reach and the others lie along `like`, else as it is. */
function withCornersNear(cut: Cut, like: Cut, options: MatchOptions): Cut {
  const at = (c: Cut) => c.corners.map((s) => pointAlong(c.points, c.at, c.total, s));
  const mine = at(cut);
  const wanted = at(like).map((p) => {
    let best = 0;
    mine.forEach((q, i) => {
      if (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(mine[best].x - p.x, mine[best].y - p.y)) best = i;
    });
    return Math.hypot(mine[best].x - p.x, mine[best].y - p.y) <= options.cornerShift ? best : -1;
  });
  if (wanted.includes(-1) || new Set(wanted).size !== wanted.length) return cut;
  // A corner left out lies along the other outline (a jog), not off in space (a different shape).
  const left = mine.filter((_, i) => !wanted.includes(i));
  if (left.some((p) => distanceToPolygon(p, like.points) > options.cornerShift)) return cut;
  return { ...cut, corners: [...wanted].sort((x, y) => x - y).map((i) => cut.corners[i]) };
}

/** The stretch a distance along a cut falls in (the one starting at corner `i`), and how far through it (0 to 1). */
function stretchAt(cut: Cut, s: number): { i: number; share: number } {
  const { corners, total } = cut;
  const n = corners.length;
  const rel = (x: number) => (((x - corners[0]) % total) + total) % total;
  const r = rel(s);
  let i = n - 1;
  for (let k = 0; k < n - 1; k++) {
    if (r < rel(corners[k + 1])) {
      i = k;
      break;
    }
  }
  const start = rel(corners[i]);
  const end = i === n - 1 ? total : rel(corners[i + 1]);
  return { i, share: end > start ? (r - start) / (end - start) : 0 };
}

/** The distance along a cut at that share of the stretch starting at corner `i`. */
function distanceAt(cut: Cut, i: number, share: number): number {
  const { corners, total } = cut;
  const n = corners.length;
  const start = corners[i];
  const next = corners[(i + 1) % n];
  const length = (((next - start) % total) + total) % total || total;
  return start + share * length;
}

/**
 * The point on b that matches the point `s` along a (a distance along a's outline from its first
 * point). It's at the same share of the same stretch between corners.
 */
export function pointOnB(match: OutlineMatch, s: number): Point2D {
  const { i, share } = stretchAt(match.a, s);
  return pointAtPlace(match, "b", i + share);
}

/** A notch's place along an outline: which stretch, and how far through it. */
function notchPlaces(
  cut: Cut,
  notches: readonly Point2D[]
): { i: number; share: number }[] {
  return notches.map((p) =>
    stretchAt(cut, placeAlong(cut.points, cut.at, p).s)
  );
}

/**
 * Pairs the notches of two matched outlines: in each stretch between corners, the first with the
 * first and so on. `a` and `b` are each size's notches (see `notchesOn`). Returns for each notch
 * of a the index of its notch in b, or null when a stretch has a different number on each.
 */
export function matchNotches(
  match: OutlineMatch,
  a: readonly Point2D[],
  b: readonly Point2D[]
): number[] | null {
  const placesA = notchPlaces(match.a, a);
  const placesB = notchPlaces(match.b, b);
  const pairs: number[] = [];
  for (let i = 0; i < match.a.corners.length; i++) {
    const inA = placesA
      .flatMap((p, k) => (p.i === i ? [{ k, share: p.share }] : []))
      .sort((x, y) => x.share - y.share);
    const inB = placesB
      .flatMap((p, k) => (p.i === i ? [{ k, share: p.share }] : []))
      .sort((x, y) => x.share - y.share);
    if (inA.length !== inB.length) return null;
    inA.forEach((n, j) => (pairs[n.k] = inB[j].k));
  }
  return pairs;
}

/**
 * Where each vertex of a and of b lies along the match: a whole number for the stretch between
 * corners it's in, plus how far through that stretch it is (0 to 1). Points that match have the
 * same place.
 */
export function placesOf(match: OutlineMatch): { a: number[]; b: number[] } {
  const of = (cut: Cut) =>
    cut.points.map((_, j) => {
      const { i, share } = stretchAt(cut, cut.at[j]);
      return i + share;
    });
  return { a: of(match.a), b: of(match.b) };
}

/** The point of a or b at a place along the match (see `placesOf`). */
export function pointAtPlace(
  match: OutlineMatch,
  side: "a" | "b",
  place: number
): Point2D {
  const cut = match[side];
  const n = cut.corners.length;
  const whole = Math.floor(place);
  return pointAlong(
    cut.points,
    cut.at,
    cut.total,
    distanceAt(cut, ((whole % n) + n) % n, place - whole)
  );
}

/** The place along the match (see `placesOf`) of the point on a or b nearest to p, such as a notch. */
export function placeOf(
  match: OutlineMatch,
  side: "a" | "b",
  p: Point2D
): number {
  const cut = match[side];
  const { i, share } = stretchAt(cut, placeAlong(cut.points, cut.at, p).s);
  return i + share;
}

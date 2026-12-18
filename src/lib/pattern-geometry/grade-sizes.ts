/**
 * Grading a size a pattern doesn't have, from the sizes it does. Sizes are numbered by their place
 * in the pattern's sizes, smallest first, so a size one past the largest is the largest's number
 * plus one: what's graded is the next size, which keeps every grade one step from sizes the
 * designer drew.
 *
 * The new size is the nearest size, moved: each of its points goes as far again as the sizes
 * nearest it grow there (a line fitted through them). That difference is smoothed along each
 * stretch between corners, with the corners themselves where the fit puts them. Without it, a curve
 * drawn as straight sides in slightly different places on each size grades into a zigzag, since
 * going past the sizes multiplies how far they're out from each other.
 *
 * A line inside the piece (a dart, a pocket) is graded the same way, point by point, from the line
 * that answers to it in each size. A line with none to answer to it moves with the outline.
 */
import type { SizedOutline } from "./blend-sizes";
import {
  DEFAULT_MATCH_OPTIONS,
  matchNotches,
  matchOutlines,
  placeOf,
  placesOf,
  pointAtPlace,
  type MatchFailure,
  type MatchOptions,
  type OutlineMatch,
} from "./match-sizes";
import type { Point2D } from "./types";

/** How many sizes at an end a new size past it is graded from, at most. */
const FIT_SIZES = 3;
/** How far along the outline the difference between sizes is smoothed over, as a share of `cornerReach` (1/4 in). */
const SMOOTH_REACH = 2;
/** How far a size's line can be from where the outlines say it should be, and still be the same line (1 in). */
const MARK_REACH = 96;
/** How near the outline a line's end is when it's drawn to the outline (1/32 in). */
const ON_OUTLINE = 3;

/** An outline to grade from, with the lines inside it, each as its points. */
export type GradeOutline = SizedOutline & { marks?: Point2D[][] };

/** A piece graded in a new size. */
interface GradedPiece {
  outline: Point2D[];
  /** The nearest size's notches, placed on the new outline, in the same order. */
  notches: Point2D[];
  /** False when the sizes have different numbers of notches in a stretch: `notches` is then empty. */
  notchesMatched: boolean;
  /** The size it's drawn from: its lines are drawn like this one's, and `outline` has a point for each of this one's. */
  nearest: SizedOutline;
  /** The nearest size's lines in the new size, in the same order. Null for one the other sizes have no line like. */
  marks: (Point2D[] | null)[];
  /** Where a point of the nearest size's piece (a marking inside it) goes in the new size. */
  move: (p: Point2D) => Point2D;
}

/** Why a piece couldn't be graded: which size couldn't be matched to the nearest, and why. */
interface GradeFailure {
  reason: MatchFailure["reason"];
  counts?: [number, number];
  size: number;
}

/** A line fitted through each size's point (or number) against its size: where it is at `value`. */
function fitAt<T extends number | Point2D>(sizes: readonly number[], at: readonly T[], value: number): T {
  const n = sizes.length;
  const mean = sizes.reduce((a, b) => a + b, 0) / n;
  const spread = sizes.reduce((a, s) => a + (s - mean) ** 2, 0);
  const fit = (pick: (v: T) => number) => {
    const m = at.reduce((a, v) => a + pick(v), 0) / n;
    const slope = spread > 0 ? sizes.reduce((a, s, i) => a + (s - mean) * (pick(at[i]) - m), 0) / spread : 0;
    return m + slope * (value - mean);
  };
  if (typeof at[0] === "number") return fit((v) => v as number) as T;
  return { x: fit((v) => (v as Point2D).x), y: fit((v) => (v as Point2D).y) } as T;
}

/**
 * The sizes a new size is graded from: the sizes either side of it, or up to `FIT_SIZES` at the end
 * it's past, nearest first. Null when it's past the end by more than one size (the piece isn't
 * drawn in the sizes at that end), or there aren't two.
 */
function sizesFor(bySize: readonly GradeOutline[], value: number, fit: number): GradeOutline[] | null {
  const first = bySize[0].size;
  const last = bySize[bySize.length - 1].size;
  if (value > last + 1 || value < first - 1) return null;
  if (value > last) return bySize.slice(-fit).reverse();
  if (value < first) return bySize.slice(0, fit);
  const above = bySize.findIndex((o) => o.size > value);
  const pair = [bySize[above - 1], bySize[above]];
  return value - pair[0].size <= pair[1].size - value ? pair : [pair[1], pair[0]];
}

/**
 * Smooths how far each point moves along one stretch between corners: `d` at each point, `u` how
 * far along the stretch it is and `length` the stretch's length. The corners (`start`, `end`) keep
 * their own; what's left once the line between them is taken off is smoothed, and goes to nothing
 * at the corners.
 */
function smoothStretch(d: readonly Point2D[], u: readonly number[], length: number, start: Point2D, end: Point2D, reach: number): Point2D[] {
  const line = (s: number) => ({ x: start.x + (end.x - start.x) * s, y: start.y + (end.y - start.y) * s });
  const rest = d.map((p, k) => {
    const l = line(length > 0 ? u[k] / length : 0);
    return { x: p.x - l.x, y: p.y - l.y };
  });
  return u.map((uk, k) => {
    let wx = 0;
    let wy = 0;
    let total = 0;
    for (let j = 0; j < u.length; j++) {
      // Mirrored, turned over, at each corner, so what's left goes to nothing there.
      for (const [at, sign] of [[u[j], 1], [-u[j], -1], [2 * length - u[j], -1]] as const) {
        const w = Math.exp(-(((at - uk) / reach) ** 2) / 2);
        wx += w * sign * rest[j].x;
        wy += w * sign * rest[j].y;
        if (sign > 0) total += w;
      }
    }
    const l = line(length > 0 ? uk / length : 0);
    return total > 0 ? { x: l.x + wx / total, y: l.y + wy / total } : l;
  });
}

/**
 * A piece in a size it isn't drawn in. Each outline's `size` is its place in the pattern's sizes
 * (smallest first, from 0), and `value` is the new size's: -1 is the size below the smallest, and
 * one past the largest is the one above. Tries fewer sizes when one at the end can't be matched.
 * Null when the piece has fewer than two sizes, or none next to `value`.
 */
export function gradePiece(
  outlines: readonly GradeOutline[],
  value: number,
  options: MatchOptions = DEFAULT_MATCH_OPTIONS
): GradedPiece | GradeFailure | null {
  const bySize = [...outlines].sort((a, b) => a.size - b.size);
  if (bySize.length < 2) return null;
  let failure: GradeFailure | null = null;
  for (let fit = FIT_SIZES; fit >= 2; fit--) {
    const from = sizesFor(bySize, value, fit);
    if (!from) return null;
    const graded = gradeFrom(from, value, options);
    if ("outline" in graded) return graded;
    failure ??= graded;
  }
  return failure;
}

/** A piece graded from `from`, the nearest size first. */
function gradeFrom(from: readonly GradeOutline[], value: number, options: MatchOptions): GradedPiece | GradeFailure {
  const [nearest, ...others] = from;
  const matches: OutlineMatch[] = [];
  for (const o of others) {
    const match = matchOutlines(nearest.loop, o.loop, options);
    if ("reason" in match) return { ...match, size: o.size };
    matches.push(match);
  }
  // A corner left out of the nearest size for one size but not another: they don't line up.
  const stretches = matches[0].a.corners.length;
  if (matches.some((m) => m.a.corners.length !== stretches)) return { reason: "corner-count", size: others[0].size };
  const sizes = from.map((o) => o.size);
  const points = nearest.loop.points;
  const places = placesOf(matches[0]).a;
  /** Where the new size is at a place along the outline, from each size's point there. */
  const fitted = (place: number) =>
    fitAt(sizes, [pointAtPlace(matches[0], "a", place), ...matches.map((m) => pointAtPlace(m, "b", place))], value);

  // How far each point moves, smoothed along each stretch between corners.
  const moved = points.map((p, k) => {
    const q = fitted(places[k]);
    return { x: q.x - p.x, y: q.y - p.y };
  });
  const cornerMove = Array.from({ length: stretches }, (_, i) => {
    const p = pointAtPlace(matches[0], "a", i);
    const q = fitted(i);
    return { x: q.x - p.x, y: q.y - p.y };
  });
  const reach = SMOOTH_REACH * options.cornerReach;
  const smoothed = [...moved];
  for (let i = 0; i < stretches; i++) {
    const inStretch = places.map((p, k) => (Math.floor(p + 1e-9) % stretches === i ? k : -1)).filter((k) => k >= 0);
    if (inStretch.length === 0) continue;
    const length = stretchLength(matches[0], i);
    const u = inStretch.map((k) => Math.max(0, places[k] - Math.floor(places[k] + 1e-9)) * length);
    const done = smoothStretch(inStretch.map((k) => moved[k]), u, length, cornerMove[i], cornerMove[(i + 1) % stretches], reach);
    inStretch.forEach((k, j) => (smoothed[k] = done[j]));
  }
  const outline = withoutKnots(points.map((p, k) => ({ x: p.x + smoothed[k].x, y: p.y + smoothed[k].y })), options.cornerReach);

  // Each notch of the nearest size, at the place along the outline the sizes' notches there go to.
  const own = nearest.notches ?? [];
  const pairs = matches.map((m, j) => matchNotches(m, own, others[j].notches ?? []));
  const notchesMatched = pairs.every((p) => p !== null);
  const notches = notchesMatched
    ? own.map((notch, n) => {
        const mine = placeOf(matches[0], "a", notch);
        // Each size's place for it, taken round the same way as the nearest's, so one just past a corner doesn't go back across the piece.
        const theirs = matches.map((m, j) => {
          const p = placeOf(m, "b", (others[j].notches ?? [])[pairs[j]![n]]);
          return p - mine > stretches / 2 ? p - stretches : mine - p > stretches / 2 ? p + stretches : p;
        });
        return onOutline(outline, places, fitAt(sizes, [mine, ...theirs], value), stretches);
      })
    : [];
  const marks = gradeMarks(from, matches, value, points, places, outline);
  return { outline, notches, notchesMatched, nearest, marks, move: followOutline(points, outline) };
}

/** The nearest size's lines in the new size (see `GradedPiece.marks`). `from` and `matches` are as in `gradeFrom`. */
function gradeMarks(
  from: readonly GradeOutline[],
  matches: readonly OutlineMatch[],
  value: number,
  points: readonly Point2D[],
  places: readonly number[],
  outline: readonly Point2D[]
): (Point2D[] | null)[] {
  const [nearest, ...others] = from;
  const own = nearest.marks ?? [];
  const theirs = others.map((o, j) => {
    // Where each of the nearest size's lines should be in this size, going by the outlines.
    const move = followOutline(points, places.map((p) => pointAtPlace(matches[j], "b", p)));
    return pairMarks(own.map((mark) => mark.map(move)), o.marks ?? []);
  });
  return own.map((mark, n) => {
    const found = others.flatMap((o, j) => {
      const other = theirs[j][n];
      return other ? [{ size: o.size, mark: other }] : [];
    });
    if (found.length === 0) return null;
    const sizes = [nearest.size, ...found.map((f) => f.size)];
    const graded = mark.map((p, k) => fitAt(sizes, [p, ...found.map((f) => f.mark[k])], value));
    // An end drawn to the outline (a dart's leg) stays on it.
    for (const k of [0, mark.length - 1]) {
      if (distance(mark[k], nearestOn(points, mark[k])) <= ON_OUTLINE) graded[k] = nearestOn(outline, graded[k]);
    }
    return graded;
  });
}

/**
 * For each line in `expected`, the one of `marks` that's the same line, with its points in the same
 * order: as many points, none further than `MARK_REACH` from where it's expected. Closest pairs
 * first, each line used once. Null where there's none.
 */
function pairMarks(expected: readonly Point2D[][], marks: readonly Point2D[][]): (Point2D[] | null)[] {
  const pairs = expected.flatMap((e, i) =>
    marks.flatMap((mark, j) => {
      if (mark.length !== e.length) return [];
      return [mark, [...mark].reverse()].flatMap((turned) => {
        const off = Math.max(...e.map((p, k) => distance(p, turned[k])));
        return off <= MARK_REACH ? [{ i, j, off, turned }] : [];
      });
    })
  );
  const out: (Point2D[] | null)[] = expected.map(() => null);
  const used = new Set<number>();
  for (const { i, j, turned } of pairs.sort((a, b) => a.off - b.off)) {
    if (out[i] || used.has(j)) continue;
    out[i] = turned;
    used.add(j);
  }
  return out;
}

const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);

/** The point of a closed outline nearest to `p`. */
function nearestOn(outline: readonly Point2D[], p: Point2D): Point2D {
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
 * An outline with any small loop it makes in itself cut out: where it crosses itself within `span`
 * along it (sizes that meet at a corner can cross over there when graded on), the points between
 * the two crossing sides go, and it turns at where they cross. Keeps a point for each point it had,
 * so it still matches the size it's drawn from point for point.
 */
function withoutKnots(points: Point2D[], span: number): Point2D[] {
  const n = points.length;
  const out = [...points];
  const cross = (a: Point2D, b: Point2D, c: Point2D, d: Point2D): Point2D | null => {
    const r = { x: b.x - a.x, y: b.y - a.y };
    const q = { x: d.x - c.x, y: d.y - c.y };
    const den = r.x * q.y - r.y * q.x;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c.x - a.x) * q.y - (c.y - a.y) * q.x) / den;
    const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
    return t > 0 && t < 1 && u > 0 && u < 1 ? { x: a.x + r.x * t, y: a.y + r.y * t } : null;
  };
  for (let i = 0; i < n; i++) {
    let along = 0;
    for (let k = 2; k < n - 1; k++) {
      const j = (i + k) % n;
      along += Math.hypot(out[(j + n - 1) % n].x - out[j].x, out[(j + n - 1) % n].y - out[j].y);
      if (along > span) break;
      const at = cross(out[i], out[(i + 1) % n], out[j], out[(j + 1) % n]);
      if (!at) continue;
      // Every point from the first side's end to the second side's start goes to where they cross.
      for (let m = 1; m <= k; m++) out[(i + m) % n] = at;
      break;
    }
  }
  return out;
}

/** The length of the nearest size's stretch from corner `i` to the next. */
function stretchLength(match: OutlineMatch, i: number): number {
  const { corners, total } = match.a;
  const start = corners[i];
  const next = corners[(i + 1) % corners.length];
  return (((next - start) % total) + total) % total || total;
}

/** The point of the new outline at a place (see `placesOf`), between the points either side of it. */
function onOutline(outline: readonly Point2D[], places: readonly number[], place: number, stretches: number): Point2D {
  const wrap = (p: number) => ((p % stretches) + stretches) % stretches;
  // The places in order round the outline from the first point's.
  const base = places[0];
  const ahead = (p: number) => wrap(p - base);
  const q = ahead(place);
  for (let k = 0; k < outline.length; k++) {
    const a = ahead(places[k]);
    const b = k + 1 < outline.length ? ahead(places[k + 1]) : stretches;
    if (q >= a && q <= b) {
      const t = b > a ? (q - a) / (b - a) : 0;
      const p = outline[k];
      const r = outline[(k + 1) % outline.length];
      return { x: p.x + (r.x - p.x) * t, y: p.y + (r.y - p.y) * t };
    }
  }
  return outline[0];
}

/**
 * How a point inside an outline moves when the outline moves from `from` to `to` (the same points,
 * moved): each point of the outline pulls it along with it, the nearer the harder. A point on the
 * outline moves with it exactly.
 */
function followOutline(from: readonly Point2D[], to: readonly Point2D[]): (p: Point2D) => Point2D {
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

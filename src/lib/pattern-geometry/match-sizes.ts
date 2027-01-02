/**
 * Matching points across two sizes of a piece, so one can be blended into the next. Each outline is
 * cut into stretches at its corners; a point on one size matches the point on the other at the same
 * share of the length of the same stretch. Notches are matched by order within each stretch, and one
 * drawn in the outline itself starts and ends a stretch, so it blends with the same one of the other size.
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
  /** A corner can be clipped (cut across) by an edge no longer than this. */
  clipMax: number;
  /** A notch is a small mark: no bigger than this across... */
  notchMax: number;
  /** ...and not a speck. */
  notchMin: number;
  /** How close a mark must come to the outline to be on it. */
  touch: number;
  /** A dart's legs can stop this far short of each other at the tip (to leave room for a label), and of the outline. */
  dartGap: number;
  /** A notch runs across the outline, not along it: its far end is at least this much of its size away. */
  notchAcross: number;
}

/** In points (1/72 in), as the pattern-geometry defaults are. */
export const DEFAULT_MATCH_OPTIONS: MatchOptions = {
  cornerReach: 18,
  cornerAngle: 40,
  stepSide: 18,
  cornerShift: 144,
  clipMax: 54,
  notchMax: 54,
  notchMin: 3,
  touch: 3,
  dartGap: 18,
  notchAcross: 0.4,
};

/** How much a side may bend, in degrees, and still count as one straight side. */
const SIDE_BEND = 20;
/** The least a line turns, in degrees, at each end of the edge across a clipped corner. */
const CLIP_TURN = 15;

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

/** How far along a closed outline each clipped corner starts and ends: a short straight edge that cuts across it, turning the same way at both ends, between two straight sides. */
function clipsOf(points: readonly Point2D[], at: readonly number[], options: MatchOptions): { start: number; end: number }[] {
  const n = points.length;
  /** How far the outline turns at a vertex, in degrees: more than 0 one way and less the other. */
  const turns = points.map((p, i) => {
    const before = points[(i - 1 + n) % n];
    const after = points[(i + 1) % n];
    const turn = ((Math.atan2(after.y - p.y, after.x - p.x) - Math.atan2(p.y - before.y, p.x - before.x)) * 180) / Math.PI;
    return turn > 180 ? turn - 360 : turn < -180 ? turn + 360 : turn;
  });
  const clips: { start: number; end: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (Math.abs(turns[i]) < CLIP_TURN) continue;
    // On to the next place it turns: the edge's other end.
    let edge = 0;
    let j = i;
    do {
      edge += at[j + 1] - at[j];
      j = (j + 1) % n;
    } while (edge <= options.clipMax && Math.abs(turns[j]) < CLIP_TURN && j !== i);
    if (edge > options.clipMax || j === i) continue;
    if (Math.sign(turns[i]) !== Math.sign(turns[j])) continue;
    const turn = Math.abs(turns[i] + turns[j]);
    if (turn <= options.cornerAngle || turn >= 180) continue;
    if (straightRun(points, i, -1) < options.stepSide || straightRun(points, j, 1) < options.stepSide) continue;
    clips.push({ start: at[i], end: at[i] + edge });
  }
  return clips;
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
  return { ...o, cornerReach: o.cornerReach * k, stepSide: o.stepSide * k, cornerShift: o.cornerShift * k, clipMax: o.clipMax * k, notchMax: o.notchMax * k, notchMin: o.notchMin * k, touch: o.touch * k, dartGap: o.dartGap * k };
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

/** The most the way across a notch's mouth can turn from the outline either side of it, in degrees. */
const MOUTH_TURN = 35;
/** How far along the outline steps out to a notch and back, for each unit across its mouth: less is only a bend. */
const LEAST_DETOUR = 1.4;

/** A notch drawn in the outline itself: how far along the outline it starts and ends, which side of it it's on, and whether it comes to a corner. */
interface NotchInLine {
  start: number;
  end: number;
  left: boolean;
  sharp: boolean;
}

/**
 * The notches drawn in a closed outline, in order along it: where it steps out to one side, comes
 * straight back and carries on the same way, as round a tab or a triangle. No bigger than a mark can be.
 */
function notchesInLine(points: readonly Point2D[], at: readonly number[], total: number, options: MatchOptions): NotchInLine[] {
  const { cornerReach: reach, notchMax, notchMin } = options;
  if (total < 4 * reach) return [];
  const n = points.length;
  const heading = (from: Point2D, to: Point2D) => Math.atan2(to.y - from.y, to.x - from.x);
  const turned = (a: number, b: number) => Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180);
  const found: (NotchInLine & { fit: number })[] = [];
  for (let i = 0; i < n; i++) {
    const a = points[i];
    /** The heading of the outline up to here, worked out when it's first needed. */
    let before: number | null = null;
    for (let c = 2; c < n; c++) {
      const j = (i + c) % n;
      const length = at[j] - at[i] + (j < i ? total : 0);
      if (length > 2 * notchMax) break;
      const b = points[j];
      const mouth = Math.hypot(b.x - a.x, b.y - a.y);
      if (mouth > notchMax / 2 || length < LEAST_DETOUR * mouth) continue;
      before ??= heading(pointAlong(points, at, total, at[i] - reach), a);
      const after = heading(b, pointAlong(points, at, total, at[j] + reach));
      if (turned(before, after) > MOUTH_TURN) continue;
      const across = mouth > options.touch / 2 ? heading(a, b) : before;
      if (turned(before, across) > MOUTH_TURN || turned(across, after) > MOUTH_TURN) continue;
      let out = 0;
      let sharp = false;
      for (let k = 1; k < c; k++) {
        const p = points[(i + k) % n];
        sharp ||= turned(heading(points[(i + k - 1) % n], p), heading(p, points[(i + k + 1) % n])) > options.cornerAngle;
        const d = Math.cos(across) * (p.y - a.y) - Math.sin(across) * (p.x - a.x);
        if (Math.abs(d) > Math.abs(out)) out = d;
      }
      if (Math.abs(out) < notchMin) continue;
      found.push({ start: at[i], end: at[i] + length, left: out > 0, sharp, fit: Math.abs(out) / length });
    }
  }
  // One notch can be measured from several points either side of it: the closest fit is it.
  const apart = (p: NotchInLine, q: NotchInLine) => [-total, 0, total].every((by) => p.end + by <= q.start || q.end <= p.start + by);
  const kept: NotchInLine[] = [];
  for (const { fit: _, ...notch } of found.sort((p, q) => q.fit - p.fit)) if (kept.every((k) => apart(k, notch))) kept.push(notch);
  return kept.sort((p, q) => p.start - q.start);
}

/**
 * The notches on a size's closed outline, each by where it meets it, in order along it: the marks on
 * it and the ones drawn in it. One with no corners, all curve, is a round label the outline goes round.
 */
export function notchesOn(loop: Loop, size: number, marks: readonly Mark[], options: MatchOptions = DEFAULT_MATCH_OPTIONS): Point2D[] {
  const { at, total } = arcLengths(loop.points);
  const hits = notchHits(loop, size, marks, options).map(({ p }) => ({ s: placeAlong(loop.points, at, p).s, p }));
  const inLine = notchesInLine(loop.points, at, total, options)
    // A mark drawn where the outline steps out too is the same notch.
    .filter(({ start, end, sharp }) => sharp && !hits.some(({ s }) => [s, s + total].some((x) => x >= start - options.touch && x <= end + options.touch)))
    .map(({ start, end }) => ({ s: ((start + end) / 2) % total, p: midpoint(pointAlong(loop.points, at, total, start), pointAlong(loop.points, at, total, end)) }));
  return [...hits, ...inLine].sort((a, b) => a.s - b.s).map(({ p }) => p);
}

const midpoint = (a: Point2D, b: Point2D): Point2D => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * The marks that aren't just a corner of one of the outlines. A line in dashes or in pieces can have
 * a corner drawn on its own, which is small and touches the outline as a notch does, but runs along
 * the two sides that meet there. It can be another size's corner that touches this one's outline.
 */
export function withoutCorners(marks: readonly Mark[], loops: readonly Loop[], options: MatchOptions = DEFAULT_MATCH_OPTIONS): Mark[] {
  const { cornerReach: reach, cornerAngle, touch } = options;
  const outlines = loops.map(({ points, bbox }) => {
    const { at, total } = arcLengths(points);
    return { points, bbox, at, total, notches: notchesInLine(points, at, total, options) };
  });
  const isCorner = (m: Mark, { points, bbox, at, total, notches }: (typeof outlines)[number]) => {
    if (m.box.maxX < bbox.minX - reach || m.box.minX > bbox.maxX + reach || m.box.maxY < bbox.minY - reach || m.box.minY > bbox.maxY + reach) return false;
    const { s, d } = m.points.map((p) => placeAlong(points, at, p)).reduce((a, b) => (b.d < a.d ? b : a));
    if (d > reach) return false;
    // The corners of a notch drawn in an outline are the notch.
    if (notches.some(({ start, end }) => [s, s + total].some((x) => x >= start - touch && x <= end + touch))) return false;
    // Each side as it runs up to the corner, from a little way off: the outline can cut across the corner itself.
    const side = (way: 1 | -1) =>
      SIDE_FROM.map((k) => {
        const [near, far] = [k, k + 1].map((x) => pointAlong(points, at, total, s + way * x * reach));
        return { near, heading: Math.atan2(near.y - far.y, near.x - far.x) };
      });
    const off = (p: Point2D, { near, heading }: { near: Point2D; heading: number }) => Math.abs(Math.cos(heading) * (p.y - near.y) - Math.sin(heading) * (p.x - near.x));
    return side(-1).some((a) =>
      side(1).some((b) => {
        const turn = 180 - Math.abs((((((b.heading - a.heading) * 180) / Math.PI + 540) % 360) - 180));
        return turn > cornerAngle && m.points.every((p) => Math.min(off(p, a), off(p, b)) <= touch / 2);
      })
    );
  };
  return marks.filter((m) => !outlines.some((o) => isCorner(m, o)));
}

/** How far from a corner its sides are looked at, in `cornerReach`s. */
const SIDE_FROM = [0.5, 1, 2];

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

/** An outline cut at its corners, or null when it has none to cut at. With `clipped`, a clipped corner is one corner, in the middle of the edge across it. */
function cutAtCorners(points: Point2D[], options: MatchOptions, clipped: boolean): Cut | null {
  const { at, total } = arcLengths(points);
  let corners = cornersOf(points, options).map((c) => placeAlong(points, at, c).s);
  if (clipped) {
    const clips = clipsOf(points, at, options);
    const onClip = (s: number) =>
      clips.some((c) => (((s - c.start + options.touch) % total) + total) % total <= c.end - c.start + 2 * options.touch);
    corners = [...corners.filter((s) => !onClip(s)), ...clips.map((c) => ((c.start + c.end) / 2) % total)].sort((x, y) => x - y);
  }
  return corners.length === 0 ? null : { points, at, total, corners };
}

/** Two sizes' outlines of a piece, matched point for point. */
export interface OutlineMatch {
  /** The corners of each, and where each notch drawn in both starts and ends. The two lists pair up by position: corner i of a is corner i of b. */
  a: Cut;
  /** `b`, wound the same way as `a` and with its corners starting at the one that matches a's first. */
  b: Cut;
}

/** Why two outlines couldn't be matched, in the words of a message to the user. */
export interface MatchFailure {
  reason: "no-corners" | "corner-count" | "corner-order";
  /** The corner counts, when they're what differed. */
  counts?: [number, number];
  /** Matched by hand: which of the corners given is out of order. */
  corner?: number;
}

/** Corners matched by hand: for each, where it is on each size, by the size's number. */
export type HandCorners = readonly Readonly<Record<number, Point2D>>[];

/**
 * Matches one size's outline of a piece (`a`) to each of the others. Every match has the same
 * corners of `a`, so a place along one is the same place along the rest. When the corners don't
 * line up as they're drawn, they're tried again with each clipped corner taken as one: a size can
 * have its corners clipped where another's are square. Failing that, they're lined up in order
 * round the piece (see `alignCorners`), and only when every corner pairs up if `everyCorner` is
 * set. Returns why not when that doesn't work either, with which of the others (`index`) it was.
 * Notches drawn in the outlines are matched too (see `withNotches`).
 */
export function matchToEach(
  a: Loop,
  others: readonly Loop[],
  options: MatchOptions = DEFAULT_MATCH_OPTIONS,
  everyCorner = false
): OutlineMatch[] | (MatchFailure & { index: number }) {
  const matches = matchCorners(a, others, options, everyCorner);
  return Array.isArray(matches) ? withNotches(matches, options) : matches;
}

/** `matchToEach` by the corners alone, without the notches drawn in the outlines. */
function matchCorners(a: Loop, others: readonly Loop[], options: MatchOptions, everyCorner = false): OutlineMatch[] | (MatchFailure & { index: number }) {
  let failure: (MatchFailure & { index: number }) | null = null;
  for (const clipped of [false, true]) {
    const matches: OutlineMatch[] = [];
    for (const [index, b] of others.entries()) {
      const match = matchPair(a, b, options, clipped);
      if ("reason" in match) {
        failure ??= { ...match, index };
        break;
      }
      // A corner left out for one size but not another.
      if (matches.length > 0 && match.a.corners.join() !== matches[0].a.corners.join()) {
        failure ??= { reason: "corner-count", index };
        break;
      }
      matches.push(match);
    }
    if (matches.length === others.length) return matches;
  }
  const aligned = alignToEach(a, others, options, everyCorner);
  return aligned ?? failure!;
}

/**
 * Matches one size's outline to each of the others by lining their corners up in order (see
 * `alignCorners`), keeping the corners that all of them have. Null when they don't line up.
 */
function alignToEach(a: Loop, others: readonly Loop[], options: MatchOptions, everyCorner: boolean): OutlineMatch[] | null {
  const cutA = cutAtCorners(a.points, options, true);
  if (!cutA) return null;
  const aligned: { cut: Cut; pairs: Map<number, number> }[] = [];
  for (const b of others) {
    const cut = cutAtCorners(woundLike(a, b), options, true);
    const pairs = cut && alignCorners(cutA, cut, options);
    if (!pairs) return null;
    aligned.push({ cut, pairs });
  }
  const shared = cutA.corners.map((_, i) => i).filter((i) => aligned.every(({ pairs }) => pairs.has(i)));
  if (everyCorner && [cutA, ...aligned.map((o) => o.cut)].some((cut) => cut.corners.length !== shared.length)) return null;
  if (shared.length < 2 || shared.length * 2 < cutA.corners.length) return null;
  const matches = aligned.map(({ cut, pairs }) => ({
    a: { ...cutA, corners: shared.map((i) => cutA.corners[i]) },
    b: { ...cut, corners: shared.map((i) => cut.corners[pairs.get(i)!]) },
  }));
  return matches.every((m) => staysClose(m, options)) ? matches : null;
}

/** A point of `from`'s outline where it would be with the outline stretched to the size and place of `to`'s. */
function fitTo(from: readonly Point2D[], to: readonly Point2D[]): (p: Point2D) => Point2D {
  const [f, t] = [bboxOf(from), bboxOf(to)];
  const scale = (t0: number, t1: number, f0: number, f1: number) => (f1 > f0 ? (t1 - t0) / (f1 - f0) : 1);
  const [kx, ky] = [scale(t.minX, t.maxX, f.minX, f.maxX), scale(t.minY, t.maxY, f.minY, f.maxY)];
  return (p) => ({ x: t.minX + (p.x - f.minX) * kx, y: t.minY + (p.y - f.minY) * ky });
}

/**
 * Which corner of b each corner of a is (by their numbers), going round both in the same order,
 * with the two outlines stretched to the same size. For sizes that change by more than the space
 * between two corners, as at a dart, where the nearest corner isn't the same one. Corners that pair
 * up turn the same way and are close. One left out of either lies along the other's outline. The
 * pairs closest together overall are taken, or null when there are none.
 */
function alignCorners(a: Cut, b: Cut, options: MatchOptions): Map<number, number> | null {
  const { cornerShift, cornerReach } = options;
  const cornerPoints = (c: Cut) => c.corners.map((s) => pointAlong(c.points, c.at, c.total, s));
  const turnsLeft = (c: Cut) =>
    c.corners.map((s) => {
      const [p, q, r] = [s - cornerReach, s, s + cornerReach].map((d) => pointAlong(c.points, c.at, c.total, d));
      return (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x) > 0;
    });
  const fit = fitTo(b.points, a.points);
  const [pa, pb] = [cornerPoints(a), cornerPoints(b).map(fit)];
  const [leftA, leftB] = [turnsLeft(a), turnsLeft(b)];
  const outlineB = b.points.map(fit);
  const [n, m] = [pa.length, pb.length];
  // Leaving out a corner of each costs as much as the furthest apart a pair can be.
  const skip = (p: Point2D, outline: readonly Point2D[]) => (distanceToPolygon(p, outline) <= cornerShift / 2 ? cornerShift / 2 : Infinity);
  const skipA = pa.map((p) => skip(p, outlineB));
  const skipB = pb.map((p) => skip(p, a.points));
  const pair = pa.map((p, i) =>
    pb.map((q, j) => {
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      return leftA[i] === leftB[j] && d <= cornerShift ? d : Infinity;
    })
  );
  let best: { cost: number; pairs: Map<number, number> } | null = null;
  // Round from each pair that could be the first: cost[i][j] is the least for the next i corners of a and j of b.
  for (let i0 = 0; i0 < n; i0++) {
    for (let j0 = 0; j0 < m; j0++) {
      if (pair[i0][j0] === Infinity) continue;
      const cost = Array.from({ length: n }, () => new Array<number>(m).fill(Infinity));
      cost[0][0] = pair[i0][j0];
      const steps = (i: number, j: number) => {
        const [ia, jb] = [(i0 + i) % n, (j0 + j) % m];
        return [
          { cost: i > 0 && j > 0 ? cost[i - 1][j - 1] + pair[ia][jb] : Infinity, di: 1, dj: 1 },
          { cost: i > 0 ? cost[i - 1][j] + skipA[ia] : Infinity, di: 1, dj: 0 },
          { cost: j > 0 ? cost[i][j - 1] + skipB[jb] : Infinity, di: 0, dj: 1 },
        ].reduce((x, y) => (y.cost < x.cost ? y : x));
      };
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) if (i > 0 || j > 0) cost[i][j] = steps(i, j).cost;
      const total = cost[n - 1][m - 1];
      if (total === Infinity || (best && total >= best.cost)) continue;
      const pairs = new Map([[i0, j0]]);
      for (let i = n - 1, j = m - 1; i > 0 || j > 0; ) {
        const { di, dj } = steps(i, j);
        if (di && dj) pairs.set((i0 + i) % n, (j0 + j) % m);
        i -= di;
        j -= dj;
      }
      best = { cost: total, pairs };
    }
  }
  return best?.pairs ?? null;
}

/** Whether every point of a matches one of b close to it, with the two stretched to the same size: a check that the right corners were paired. */
function staysClose(match: OutlineMatch, options: MatchOptions): boolean {
  const { points, at } = match.a;
  const fit = fitTo(match.b.points, points);
  return points.every((p, k) => {
    const q = fit(pointOnB(match, at[k]));
    return Math.hypot(p.x - q.x, p.y - q.y) <= options.cornerShift;
  });
}

/** The points of b, going round the same way as a. */
function woundLike(a: Loop, b: Loop): Point2D[] {
  return Math.sign(signedArea(a.points)) === Math.sign(signedArea(b.points)) ? b.points : [...b.points].reverse();
}

/** Which corner of b has to go for the rest to run round it in order: of those that would do, the one furthest from where a has it. -1 when they're in order. */
function outOfOrder(a: Cut, b: Cut, touch: number): number {
  const wrap = (s: number, total: number) => ((s % total) + total) % total;
  const inOrder = (along: readonly number[]) =>
    along.reduce((sum, s, i) => {
      const step = wrap(along[(i + 1) % along.length] - s, b.total);
      return sum + (step <= touch ? Infinity : step);
    }, 0) <= b.total + touch;
  if (inOrder(b.corners)) return -1;
  /** How far round a corner is from where it should be, as a share of the outline, by each of the others. */
  const astray = b.corners.map((s, i) =>
    b.corners.reduce((sum, other, j) => sum + Math.abs(wrap((s - other) / b.total - (a.corners[i] - a.corners[j]) / a.total + 0.5, 1) - 0.5), 0)
  );
  const alone = b.corners.map((_, i) => i).filter((i) => inOrder(b.corners.filter((_, k) => k !== i)));
  return (alone.length > 0 ? alone : astray.map((_, i) => i)).reduce((x, y) => (astray[y] > astray[x] ? y : x));
}

/**
 * Matches one size's outline of a piece to each of the others by corners given by hand, for when
 * `matchToEach` can't or gets it wrong. Only corners given on every one of the sizes count, and
 * each is taken to the nearest place on its size's outline. There have to be at least two, in the
 * same order round every size. Returns why not when there aren't, as `matchToEach` does.
 */
export function matchByHand(
  a: NumberedOutline,
  others: readonly NumberedOutline[],
  corners: HandCorners,
  options: MatchOptions = DEFAULT_MATCH_OPTIONS
): OutlineMatch[] | (MatchFailure & { index: number }) {
  const cut = (points: Point2D[], size: number, order: readonly number[]): Cut => {
    const { at, total } = arcLengths(points);
    return { points, at, total, corners: order.map((i) => placeAlong(points, at, corners[i][size]).s % total) };
  };
  const whole = corners.map((_, i) => i).filter((i) => [a, ...others].every((o) => corners[i][o.size]));
  if (whole.length < 2) return { reason: "no-corners", index: 0 };
  // In order round `a`: they can be given in any order.
  const given = cut(a.loop.points, a.size, whole);
  const sorted = whole.map((i, k) => ({ i, s: given.corners[k] })).sort((x, y) => x.s - y.s).map(({ i }) => i);
  // Two at the same place on every size are one corner: the app finds some twice.
  const same = (i: number, j: number) => [a, ...others].every(({ size }) => Math.hypot(corners[i][size].x - corners[j][size].x, corners[i][size].y - corners[j][size].y) <= options.touch);
  const order = sorted.filter((i, k) => !sorted.slice(0, k).some((j) => same(i, j)));
  if (order.length < 2) return { reason: "no-corners", index: 0 };
  const cutA = cut(a.loop.points, a.size, order);
  const matches: OutlineMatch[] = [];
  for (const [index, o] of others.entries()) {
    const b = cut(woundLike(a.loop, o.loop), o.size, order);
    // Two at the same place on `a` are caught by checking it too.
    const wrong = Math.max(outOfOrder(b, cutA, options.touch), outOfOrder(cutA, b, options.touch));
    if (wrong >= 0) return { reason: "corner-order", corner: order[wrong], index };
    matches.push({ a: cutA, b });
  }
  return withNotches(matches, options);
}

/** A size's outline, by the size's number. */
interface NumberedOutline {
  size: number;
  loop: Loop;
}

/**
 * The corners to start matching a piece's sizes by hand from: the ones the app would match by itself, or when it can't,
 * those it can tell on as many of the sizes as it can. A size it can't tell any on has no places in them. None when it can't tell any.
 */
export function startingCorners(outlines: readonly NumberedOutline[], options: MatchOptions = DEFAULT_MATCH_OPTIONS): HandCorners {
  const bySize = [...outlines].sort((a, b) => b.size - a.size);
  const [largest, ...smaller] = bySize;
  if (smaller.length === 0) return [];
  const matched = matchCorners(largest.loop, smaller.map((o) => o.loop), options);
  if (Array.isArray(matched)) {
    return inOrderOnly(matched[0].a.corners.map((_, i) => Object.fromEntries([[largest.size, pointAtPlace(matched[0], "a", i)], ...matched.map((m, k) => [smaller[k].size, pointAtPlace(m, "b", i)])])), bySize, options);
  }
  // Each size tried as the one the others are lined up with.
  let best: { corners: HandCorners; on: NumberedOutline[] } = { corners: [], on: [] };
  for (const base of bySize) {
    const cut = cutAtCorners(base.loop.points, options, true);
    if (!cut) continue;
    const lined = bySize.flatMap((o) => {
      const other = o === base ? null : cutAtCorners(woundLike(base.loop, o.loop), options, true);
      const pairs = other && alignCorners(cut, other, options);
      return other && pairs && pairs.size >= 2 ? [{ o, other, pairs }] : [];
    });
    if (lined.length + 1 <= best.on.length || lined.length === 0) continue;
    const shared = cut.corners.map((_, i) => i).filter((i) => lined.every(({ pairs }) => pairs.has(i)));
    const at = (c: Cut, i: number) => pointAlong(c.points, c.at, c.total, c.corners[i]);
    const corners = shared.map((i) => Object.fromEntries([[base.size, at(cut, i)], ...lined.map(({ o, other, pairs }) => [o.size, at(other, pairs.get(i)!)])]));
    best = { corners, on: [base, ...lined.map(({ o }) => o)] };
  }
  return inOrderOnly(best.corners, best.on, options);
}

/** The corners given, without any that aren't in order round every one of `outlines` (two can be at one place on one size and not on another). */
function inOrderOnly(corners: HandCorners, outlines: readonly NumberedOutline[], options: MatchOptions): HandCorners {
  let kept = [...corners];
  while (kept.length >= 2) {
    const matches = matchByHand(outlines[0], outlines.slice(1), kept, options);
    if (Array.isArray(matches) || matches.corner === undefined) break;
    const wrong = matches.corner;
    kept = kept.filter((_, i) => i !== wrong);
  }
  return kept;
}

/** Corners matched by hand, put on each size that has none of them and that the app can match to one that has. */
export function cornersOnMore(corners: HandCorners, outlines: readonly NumberedOutline[], options: MatchOptions = DEFAULT_MATCH_OPTIONS): HandCorners {
  let filled = corners;
  const has = (o: NumberedOutline) => filled.some((c) => c[o.size]);
  for (const o of outlines) {
    if (has(o)) continue;
    const nearestFirst = outlines.filter(has).sort((p, q) => Math.abs(p.size - o.size) - Math.abs(q.size - o.size));
    for (const known of nearestFirst) {
      const match = matchOutlines(known.loop, o.loop, options);
      if ("reason" in match) continue;
      filled = filled.map((c) => (c[known.size] ? { ...c, [o.size]: pointAtPlace(match, "b", placeOf(match, "a", c[known.size])) } : c));
      break;
    }
  }
  return filled;
}

/**
 * The matches, with each notch drawn in the outlines starting and ending a stretch of its own. Matched
 * only by its share of the way between two corners, a notch would blend with the plain line beside the
 * other size's, and come out as two shallow ones. In a stretch where the sizes don't have as many, on
 * the same sides, there's no telling which is which, so it's left as it is.
 */
function withNotches(matches: OutlineMatch[], options: MatchOptions): OutlineMatch[] {
  if (matches.length === 0) return matches;
  const cuts = [matches[0].a, ...matches.map((m) => m.b)];
  /** For each cut, the notches in each stretch, in order along it. */
  const inStretches = cuts.map((cut) => {
    const stretches: NotchInLine[][] = cut.corners.map(() => []);
    for (const notch of notchesInLine(cut.points, cut.at, cut.total, options)) {
      const [from, to] = [stretchAt(cut, notch.start), stretchAt(cut, notch.end)];
      // One with a corner in it is matched by the corner.
      if (from.i === to.i && from.share > 0 && from.share < to.share) stretches[from.i].push(notch);
    }
    return stretches.map((list, i) => list.sort((p, q) => stretchAt(cut, p.start).share - stretchAt(cut, q.start).share));
  });
  const [first, ...rest] = inStretches;
  const same = first.map((own, i) => rest.every((other) => other[i].length === own.length && other[i].every((notch, k) => notch.left === own[k].left)));
  if (!first.some((own, i) => own.length > 0 && same[i])) return matches;
  const [a, ...bs] = cuts.map((cut, c) => ({
    ...cut,
    corners: cut.corners.flatMap((corner, i) => [corner, ...(same[i] ? inStretches[c][i].flatMap(({ start, end }) => [start % cut.total, end % cut.total]) : [])]),
  }));
  return bs.map((b) => ({ a, b }));
}

/** Matches two outlines of one piece (see `matchToEach`). */
export function matchOutlines(a: Loop, b: Loop, options: MatchOptions = DEFAULT_MATCH_OPTIONS): OutlineMatch | MatchFailure {
  const matches = matchToEach(a, [b], options);
  if (Array.isArray(matches)) return matches[0];
  const { index: _, ...failure } = matches;
  return failure;
}

/**
 * Matches two outlines of one piece. Both are wound the same way, their corners are found and lined
 * up by position, and the match then pairs points by their share of the length of the stretch
 * between corners. Returns why not, not a guess, when the corners don't line up.
 */
function matchPair(
  a: Loop,
  b: Loop,
  options: MatchOptions,
  clipped: boolean
): OutlineMatch | MatchFailure {
  let cutA = cutAtCorners(a.points, options, clipped);
  let cutB = cutAtCorners(woundLike(a, b), options, clipped);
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

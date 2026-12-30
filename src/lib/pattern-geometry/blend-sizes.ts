/**
 * Blending between sizes: the outline of a piece drawn so that it passes from one size to the
 * next along its length. Sizes are numbered from 0 in size order. A size value is a fractional
 * number: 2 is exactly size 2, and 2.3 is 30% of the way from size 2 to size 3.
 */
import type { Loop } from "./loops";
import {
  DEFAULT_MATCH_OPTIONS,
  matchByHand,
  matchNotches,
  matchToEach,
  placeOf,
  placesOf,
  pointAtPlace,
  type HandCorners,
  type MatchFailure,
  type MatchOptions,
  type OutlineMatch,
} from "./match-sizes";
import type { Measurement } from "./sizes";
import type { Point2D } from "./types";

/** A measurement's line across a piece: how far along the grainline it is, and the size at it. */
interface Level {
  along: number;
  size: number;
}

/** A size's outline of a piece. */
export interface SizedOutline {
  size: number;
  loop: Loop;
  /** Its notches, in order along the outline (see `notchesOn`). */
  notches?: Point2D[];
}

/** How many times a point's size value is worked out again from where its blended point lands. */
const SETTLE_STEPS = 4;
/** Places along the outlines closer than this are the same place. */
const SAME_PLACE = 1e-6;

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/**
 * The size value at a distance along the grainline. Above the first level it's the first level's
 * size, below the last it's the last's, and between two levels it blends smoothly from one size to
 * the other (so there's no kink at a level line).
 */
export function levelValue(levels: readonly Level[], along: number): number {
  const sorted = [...levels].sort((a, b) => a.along - b.along);
  if (sorted.length === 0) return 0;
  if (along <= sorted[0].along) return sorted[0].size;
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (along <= b.along) {
      const span = b.along - a.along;
      return (
        a.size +
        (b.size - a.size) * smoothstep(span > 0 ? (along - a.along) / span : 1)
      );
    }
  }
  return sorted[sorted.length - 1].size;
}

/** The size value at a point, from levels measured along the grainline: `origin` is where along is 0, and `grain` is the direction it runs (a unit vector). */
export function valueAlongGrain(
  levels: readonly Level[],
  origin: Point2D,
  grain: Point2D
): (p: Point2D) => number {
  return (p) =>
    levelValue(levels, (p.x - origin.x) * grain.x + (p.y - origin.y) * grain.y);
}

/** A blended piece: its outline, and its notches on that outline in the order of the largest size's. */
interface BlendedPiece {
  outline: Point2D[];
  notches: Point2D[];
  /** False when the sizes have different numbers of notches in a stretch: the outline is blended, and `notches` is left empty. */
  notchesMatched: boolean;
}

/** Why a piece couldn't be blended: which size couldn't be matched to the largest, and why. */
interface BlendFailure {
  reason: MatchFailure["reason"];
  counts?: [number, number];
  /** Matched by hand: which of the corners given is out of order. */
  corner?: number;
  size: number;
}

/** For something at a point on each of some sizes (smallest first): which two sizes it's between, by their place in the list, and how far. */
function betweenSizes(sizes: readonly number[], value: (p: Point2D) => number) {
  /** The two sizes (by place in the list) a size value falls between: one when it's exactly a size or beyond the ends. */
  const bracket = (v: number) => {
    const c = Math.min(Math.max(v, sizes[0]), sizes[sizes.length - 1]);
    const hi = sizes.findIndex((size) => size >= c);
    return { lo: sizes[hi] === c ? hi : hi - 1, hi };
  };
  return (at: readonly Point2D[]) => {
    let v = value(at[at.length - 1]);
    let { lo, hi } = bracket(v);
    for (let step = 0; step < SETTLE_STEPS && lo !== hi; step++) {
      v = value({ x: (at[lo].x + at[hi].x) / 2, y: (at[lo].y + at[hi].y) / 2 });
      ({ lo, hi } = bracket(v));
    }
    const t =
      lo === hi
        ? 0
        : (Math.min(Math.max(v, sizes[0]), sizes[sizes.length - 1]) -
            sizes[lo]) /
          (sizes[hi] - sizes[lo]);
    return { lo, hi, t };
  };
}

const mix = (a: Point2D, b: Point2D, t: number): Point2D => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

/** Blends a point between sizes, given where it is on each of `sizes` (smallest first), as `blendPiece` does the outline. */
export function sizeMixer(sizes: readonly number[], value: (p: Point2D) => number): (at: readonly Point2D[]) => Point2D {
  const between = betweenSizes(sizes, value);
  return (at) => {
    const { lo, hi, t } = between(at);
    return lo === hi ? at[hi] : mix(at[lo], at[hi], t);
  };
}

/**
 * A piece blended between its sizes. `value` gives the size value at a point on the piece. The
 * outline is walked at every place any size has a vertex (so a size's own outline comes out whole).
 * At each, the point on every size that matches it (see `matchToEach`) is found. The size value
 * comes from the average position of the two sizes it falls between, and the point is that far
 * between those two sizes' points. Corners blend to corners.
 *
 * Each notch of the largest size is placed the same way: its place along its stretch is blended
 * with the place of the notch that matches it on each size (see `matchNotches`), and put on the
 * blended outline. Returns why not when a size can't be matched to the largest. When a size has a
 * different number of notches in a stretch, the outline is still blended, with no notches placed
 * (`notchesMatched` is false). `corners` matched by hand are used instead of the ones it would find.
 */
export function blendPiece(
  outlines: readonly SizedOutline[],
  value: (p: Point2D) => number,
  options: MatchOptions = DEFAULT_MATCH_OPTIONS,
  corners?: HandCorners
): BlendedPiece | BlendFailure {
  const bySize = [...outlines].sort((a, b) => a.size - b.size);
  if (bySize.length === 0) return { outline: [], notches: [], notchesMatched: true };
  const largest = bySize[bySize.length - 1];
  const largestNotches = largest.notches ?? [];
  if (bySize.length === 1)
    return { outline: largest.loop.points, notches: largestNotches, notchesMatched: true };
  let notchesMatched = true;
  const matches: {
    size: number;
    match: OutlineMatch;
    places: { a: number[]; b: number[] };
    /** For each notch of the largest, the matching notch of this size. */
    notches: Point2D[];
  }[] = [];
  const smaller = bySize.slice(0, -1);
  const matched = corners ? matchByHand(largest, smaller, corners, options) : matchToEach(largest.loop, smaller.map((o) => o.loop), options);
  if (!Array.isArray(matched)) {
    const { index, ...failure } = matched;
    return { ...failure, size: smaller[index].size };
  }
  for (const [i, o] of smaller.entries()) {
    const match = matched[i];
    const pairs = matchNotches(match, largestNotches, o.notches ?? []);
    if (!pairs) notchesMatched = false;
    matches.push({
      size: o.size,
      match,
      places: placesOf(match),
      notches: pairs ? pairs.map((j) => (o.notches ?? [])[j]) : [],
    });
  }
  // Every place along the outlines where any size has a vertex, in order.
  const places = [
    ...new Set(matches.flatMap((m) => [...m.places.a, ...m.places.b])),
  ].sort((x, y) => x - y);
  const distinct = places.filter(
    (p, i) => i === 0 || p - places[i - 1] > SAME_PLACE
  );
  const between = betweenSizes(bySize.map((o) => o.size), value);
  const first = matches[0].match;
  const stretches = first.a.corners.length;
  const blendAt = (place: number): Point2D => {
    // The point of each size at this place, smallest first.
    const at = [
      ...matches.map((m) => pointAtPlace(m.match, "b", place)),
      pointAtPlace(first, "a", place),
    ];
    const { lo, hi, t } = between(at);
    return lo === hi ? at[hi] : mix(at[lo], at[hi], t);
  };
  const notches = (notchesMatched ? largestNotches : []).map((notch, n) => {
    const at = [...matches.map((m) => m.notches[n]), notch];
    const placeOn = [
      ...matches.map((m) => placeOf(m.match, "b", m.notches[n])),
      placeOf(first, "a", notch),
    ];
    const { lo, hi, t } = between(at);
    // A notch just either side of a corner is at either end of a stretch: go round, not back across it.
    const toward =
      placeOn[hi] - placeOn[lo] > stretches / 2
        ? placeOn[hi] - stretches
        : placeOn[lo] - placeOn[hi] > stretches / 2
        ? placeOn[hi] + stretches
        : placeOn[hi];
    const place =
      lo === hi ? placeOn[hi] : placeOn[lo] + (toward - placeOn[lo]) * t;
    return blendAt(((place % stretches) + stretches) % stretches);
  });
  return { outline: distinct.map(blendAt), notches, notchesMatched };
}

/**
 * Which markings inside a piece (pockets, darts, buttonholes, placement lines) to show once its
 * sizes are blended. Each is drawn for one size (or for every size); it's kept when that is the
 * size nearest to the size value at its centre, so one size's markings show at each place. The
 * lines drawn to the outline are blended instead (see `planLines`).
 */
export function markingsToKeep(
  markings: readonly { id: string; size: number; centre: Point2D }[],
  value: (p: Point2D) => number,
  sizes: readonly number[]
): Set<string> {
  const nearest = (v: number) =>
    sizes.reduce(
      (best, s) => (Math.abs(s - v) < Math.abs(best - v) ? s : best),
      sizes[0]
    );
  return new Set(
    markings
      .filter((m) => m.size === -1 || nearest(value(m.centre)) === m.size)
      .map((m) => m.id)
  );
}

/**
 * Where along a piece each measurement is, guessed from its outline: the bust at the widest point
 * in the top half, the waist at the narrowest below it, and the hip at the widest below that.
 * `outline` is a closed outline, `origin` is where along is 0 and `grain` is the direction it runs
 * (a unit vector), as in `valueAlongGrain`. Distances are in the outline's units.
 */
export function guessLevels(outline: readonly Point2D[], origin: Point2D, grain: Point2D): Record<Measurement, number> {
  const across = { x: -grain.y, y: grain.x };
  const along = outline.map((p) => (p.x - origin.x) * grain.x + (p.y - origin.y) * grain.y);
  const length = Math.max(...along);
  const ROWS = 60;
  // How wide the outline is across the grain at each row, from the points either side of it.
  const widths = Array.from({ length: ROWS + 1 }, (_, i) => {
    const at = (length * i) / ROWS;
    const crossing: number[] = [];
    outline.forEach((p, k) => {
      const q = outline[(k + 1) % outline.length];
      const a = along[k];
      const b = along[(k + 1) % outline.length];
      if ((a <= at && b > at) || (b <= at && a > at)) {
        const u = (at - a) / (b - a);
        const x = p.x + (q.x - p.x) * u;
        const y = p.y + (q.y - p.y) * u;
        crossing.push((x - origin.x) * across.x + (y - origin.y) * across.y);
      }
    });
    return crossing.length > 1 ? Math.max(...crossing) - Math.min(...crossing) : 0;
  });
  const pick = (from: number, to: number, widest: boolean) => {
    let best = Math.round(from * ROWS);
    for (let i = best; i <= Math.round(to * ROWS); i++) if (widest ? widths[i] > widths[best] : widths[i] > 0 && (widths[best] === 0 || widths[i] < widths[best])) best = i;
    return best;
  };
  const bust = pick(0.1, 0.5, true);
  const waist = Math.max(pick(bust / ROWS + 0.1, 0.8, false), bust + 1);
  const hip = Math.max(pick(waist / ROWS + 0.1, 0.95, true), waist + 1);
  return { bust: (length * bust) / ROWS, waist: (length * waist) / ROWS, hip: (length * Math.min(hip, ROWS)) / ROWS };
}

/** The direction of a closed outline at a point of it (the side nearest it), in degrees. */
export function directionAt(points: readonly Point2D[], p: Point2D): number {
  let best = { d: Infinity, angle: 0 };
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const d = Math.hypot((a.x + b.x) / 2 - p.x, (a.y + b.y) / 2 - p.y);
    if (d < best.d) best = { d, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
  });
  return best.angle;
}

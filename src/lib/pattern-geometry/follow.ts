/**
 * Finding a place on a line again after the line's changed: moved, turned, flipped, reshaped, or
 * lengthened by an alteration. A line is remembered by its corners: where they were, how sharply it
 * turns at each and how far apart they are along it. Its corners now are paired up with those in
 * order, so where the line has gone doesn't matter. A place between two corners stays the same share
 * of the way from one to the other.
 */
import { pointOn, type Line } from "./along";
import { cornersOf, type MatchOptions } from "./match-sizes";
import type { Point2D } from "./types";

/** A line as it was, small enough to be saved with what's on it. */
export interface LineShape {
  closed: boolean;
  /** Its corners in order along it (an open line's ends count), with how far it turns at each, in degrees (less than nothing where it turns out of the area it goes round, as at a dart's point), and how far along it each is. */
  corners: { x: number; y: number; turn: number; at: number }[];
  total: number;
  /** The area it goes round (closed with a straight line if it's open): its sign is which way round. */
  area: number;
}

/** Where a line that was remembered is now. */
export interface Followed {
  /** How well its corners pair up: the lengths and turns that don't, added up. Less is better. */
  cost: number;
  /** How far along the line now a place is that was `s` along it (any number, round and round a closed one). */
  place: (s: number) => number;
  /** Which way along it now is the way it went: 1, or -1 for back. */
  way: 1 | -1;
  /** It's been flipped over. */
  mirrored: boolean;
  /** Where a point went, when the line's only been moved, turned or flipped, not reshaped. */
  moved: ((p: Point2D) => Point2D) | null;
}

/** What corners with no partner cost for each degree they turn the line, against a unit of length that doesn't match. */
const SKIPPED_TURN = 2;
/** What they cost for each degree however they turn: a dart's three come to no turn at all, and cost only this. */
const SKIPPED_CORNER = 0.25;
/** The most corners in a row with no partner: a dart adds three. */
const MOST_SKIPPED = 5;
/** More corners than this aren't paired: it's not a seam but lettering or a texture. */
const MOST_CORNERS = 60;
/** How much of a line's corners have to find a partner. */
const LEAST_PAIRED = 0.6;
/** The most that can be off, as a share of the line's length, for it to be the same line. */
const MOST_OFF = 0.6;
/** Pairings this good, as a share of the line's length, are of a line that's only been moved. */
const EXACT = 0.005;
/** For a line that's been reshaped, what a pairing's marked down by for flipping it... */
const FLIPPED = 0.1;
/** ...and for moving all its corners from where they were: most changes leave some of them. */
const ALL_MOVED = 0.2;
/** How close a line's stretches and corners have to stay for it only to have been moved. */
const SAME = 0.5;

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

/** The way a line goes at a place, looking on from it (`way` 1) or back. An open line's end is looked at from inside it. */
export function directionAlong(line: Line, s: number, way: 1 | -1): Point2D {
  const reach = 2;
  let [from, to] = [s, s + way * reach];
  if (!line.closed && (to < 0 || to > line.total)) [from, to] = [s - way * reach, s];
  const [a, b] = [pointOn(line, from), pointOn(line, to)];
  const len = dist(a, b) || 1;
  return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
}

export function shapeOf(line: Line, options: MatchOptions): LineShape {
  const { points, closed, at, total } = line;
  const places = new Set(cornersOf(points, options).map((c) => at[points.indexOf(c)]));
  if (!closed) {
    places.add(0);
    places.add(total);
  } else if (places.size < 2) {
    // Nothing to tell one part from another by: where it starts, and halfway round.
    places.add(0);
    places.add(total / 2);
  }
  let area = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    area += (p.x * q.y - q.x * p.y) / 2;
  });
  const inward = area < 0 ? -1 : 1;
  const reach = options.cornerReach / 2;
  const round = (n: number) => Math.round(n * 100) / 100;
  const corners = [...places]
    .sort((a, b) => a - b)
    .map((s) => {
      const p = pointOn(line, s);
      const before = pointOn(line, s - reach);
      const after = pointOn(line, s + reach);
      const end = !closed && (s === 0 || s === total);
      const turn = end ? 0 : Math.atan2((p.x - before.x) * (after.y - p.y) - (p.y - before.y) * (after.x - p.x), (p.x - before.x) * (after.x - p.x) + (p.y - before.y) * (after.y - p.y));
      return { x: round(p.x), y: round(p.y), turn: Math.round((inward * turn * 180) / Math.PI), at: round(s) };
    });
  return { closed, corners, total: round(total), area: Math.round(area) };
}

/** Whether two lines are as good as the same line in the same place. */
export function sameLine(a: LineShape, b: LineShape): boolean {
  const near = (m: number, n: number) => Math.abs(m - n) <= 0.1;
  return a.closed === b.closed && near(a.total, b.total) && a.corners.length === b.corners.length &&
    a.corners.every((c, i) => near(c.x, b.corners[i].x) && near(c.y, b.corners[i].y) && near(c.at, b.corners[i].at));
}

/** Corners paired up, each by its number: going on past the last, a closed line's are counted on round again. */
type Pairs = [number, number][];

/** How far along a corner is, by its number counted on round a closed line. */
function placeOf({ corners, total }: LineShape, i: number): number {
  const n = corners.length;
  return corners[((i % n) + n) % n].at + Math.floor(i / n) * total;
}

const turnOf = ({ corners }: LineShape, i: number) => corners[((i % corners.length) + corners.length) % corners.length].turn;

/** The best pairing with corner `i0` of `was` on `j0` of `now`, going `way` round it, or null if it's over `limit`. */
function pairFrom(was: LineShape, now: LineShape, i0: number, j0: number, way: 1 | -1, limit: number): { cost: number; pairs: Pairs } | null {
  const n = was.closed ? was.corners.length : was.corners.length - 1;
  const m = now.closed ? now.corners.length : now.corners.length - 1;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const from: [number, number][][] = Array.from({ length: n + 1 }, () => []);
  cost[0][0] = 0;
  const wasAt = Array.from({ length: n + 1 }, (_, a) => placeOf(was, i0 + a));
  const nowAt = Array.from({ length: m + 1 }, (_, b) => way * placeOf(now, j0 + way * b));
  const wasTurn = wasAt.map((_, a) => turnOf(was, i0 + a));
  const nowTurn = nowAt.map((_, b) => turnOf(now, j0 + way * b));
  for (let a = 1; a <= n; a++) {
    for (let b = 1; b <= m; b++) {
      let [netWas, sumWas] = [0, 0];
      for (let p = a - 1; p >= Math.max(0, a - MOST_SKIPPED - 1); p--) {
        let [netNow, sumNow] = [0, 0];
        for (let q = b - 1; q >= Math.max(0, b - MOST_SKIPPED - 1); q--) {
          const total =
            cost[p][q] +
            Math.abs(wasAt[a] - wasAt[p] - (nowAt[b] - nowAt[q])) +
            Math.abs(wasTurn[a] - nowTurn[b]) +
            SKIPPED_TURN * (Math.abs(netWas) + Math.abs(netNow)) +
            SKIPPED_CORNER * (sumWas + sumNow);
          if (total < cost[a][b] - 1e-6) {
            cost[a][b] = total;
            from[a][b] = [p, q];
          }
          netNow += nowTurn[q];
          sumNow += Math.abs(nowTurn[q]);
        }
        netWas += wasTurn[p];
        sumWas += Math.abs(wasTurn[p]);
      }
    }
  }
  if (cost[n][m] >= limit) return null;
  const pairs: Pairs = [];
  for (let [a, b] = [n, m]; ; [a, b] = from[a][b]) {
    pairs.unshift([i0 + a, j0 + way * b]);
    if (a === 0) break;
  }
  return { cost: cost[n][m], pairs };
}

/** Where points go that are only moved, turned and maybe flipped to get from `a` to `b`, or null if that doesn't do it. */
function onlyMoved(a: Point2D[], b: Point2D[], mirrored: boolean): ((p: Point2D) => Point2D) | null {
  const middle = (ps: Point2D[]) => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length });
  const [ca, cb] = [middle(a), middle(b)];
  const side = mirrored ? -1 : 1;
  let [cos, sin] = [0, 0];
  a.forEach((p, i) => {
    const [px, py, qx, qy] = [p.x - ca.x, (p.y - ca.y) * side, b[i].x - cb.x, b[i].y - cb.y];
    cos += px * qx + py * qy;
    sin += px * qy - py * qx;
  });
  const len = Math.hypot(cos, sin);
  if (len < 1e-9) return null;
  [cos, sin] = [cos / len, sin / len];
  const to = (p: Point2D) => {
    const [x, y] = [p.x - ca.x, (p.y - ca.y) * side];
    return { x: cb.x + x * cos - y * sin, y: cb.y + x * sin + y * cos };
  };
  return a.every((p, i) => dist(to(p), b[i]) <= SAME) ? to : null;
}

/**
 * Where a line that was `was` is, if `now` is what's become of it; null if it isn't. Of pairings as
 * good as each other (a rectangle's, turned half way round), the one with the corners in the order
 * they were in is taken: moving, turning and flipping a line keep it. When it's been reshaped, one
 * that leaves corners where they were is likelier.
 */
export function followLine(was: LineShape, now: LineShape): Followed | null {
  const n = was.corners.length;
  const m = now.corners.length;
  if (was.closed !== now.closed || n < 2 || m < 2 || n > MOST_CORNERS || m > MOST_CORNERS || was.total <= 0) return null;
  let best: { cost: number; pairs: Pairs; way: 1 | -1; score: number } | null = null;
  const corner = (shape: LineShape, i: number) => shape.corners[((i % shape.corners.length) + shape.corners.length) % shape.corners.length];
  const flips = (way: 1 | -1) => was.area * now.area * way < 0;
  const attempt = (i0: number, j0: number, way: 1 | -1) => {
    // As good isn't better: the first one tried is kept.
    const limit = Math.min(was.total * MOST_OFF, best ? best.score : Infinity);
    const found = pairFrom(was, now, i0, j0, way, limit);
    if (!found) return;
    const stayed = found.pairs.filter(([i, j]) => dist(corner(was, i), corner(now, j)) <= 1).length / found.pairs.length;
    const exact = found.cost <= EXACT * was.total;
    const score = exact ? found.cost : found.cost + was.total * ((flips(way) ? FLIPPED : 0) + ALL_MOVED * (1 - stayed));
    if (!best || score < best.score - 1) best = { ...found, way, score };
  };
  if (was.closed) {
    // Any of the sharpest few might have been taken away, but not all of them.
    const sharpest = was.corners.map((c, i) => ({ i, turn: c.turn })).sort((a, b) => Math.abs(b.turn) - Math.abs(a.turn) || a.i - b.i).slice(0, 3);
    for (const { i } of sharpest) if (i < m) attempt(i, i, 1);
    for (const way of [1, -1] as const) for (const { i } of sharpest) for (let j = 0; j < m; j++) attempt(i, j, way);
  } else {
    attempt(0, 0, 1);
    attempt(0, m - 1, -1);
  }
  const found = best as { cost: number; pairs: Pairs; way: 1 | -1 } | null;
  if (!found) return null;
  const { pairs, way, cost } = found;
  const paired = was.closed ? pairs.length - 1 : pairs.length;
  if (paired < Math.max(2, Math.ceil(n * LEAST_PAIRED))) return null;

  const knots = pairs.map(([i, j]) => ({ was: placeOf(was, i), now: placeOf(now, j) }));
  const start = knots[0].was;
  const place = (s: number) => {
    const rounds = was.closed ? Math.floor((s - start) / was.total) : 0;
    const at = s - rounds * was.total;
    let k = 0;
    while (k < knots.length - 2 && knots[k + 1].was < at) k++;
    const [a, b] = [knots[k], knots[k + 1]];
    const span = b.was - a.was;
    return a.now + (span > 0 ? (b.now - a.now) * ((at - a.was) / span) : 0) + rounds * way * now.total;
  };
  const mirrored = flips(way);
  const same = paired === n && n === m && knots.every((k, i) => i === 0 || Math.abs(k.was - knots[i - 1].was - Math.abs(k.now - knots[i - 1].now)) <= SAME);
  const ends = (shape: LineShape, which: 0 | 1) => pairs.map((pair) => corner(shape, pair[which]));
  return { cost, place, way, mirrored, moved: same ? onlyMoved(ends(was, 0), ends(now, 1), mirrored) : null };
}

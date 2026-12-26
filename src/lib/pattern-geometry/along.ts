/**
 * Measuring along a line of the pattern, such as round an armscye. A pattern's line is often drawn
 * as many short paths end to end (a PDF's own pieces of it), so the paths are joined into one line
 * first: from the one picked, on through whichever path goes on from each end, the one in the same
 * style and turning least where there are more. Then a stretch of it is measured from one point to
 * another, the way it goes.
 */
import { cornersOf, DEFAULT_MATCH_OPTIONS, type MatchOptions } from "./match-sizes";
import type { Point2D } from "./types";

/** A line of the pattern: its points (flattened), and what it's drawn like. */
export interface AlongLine {
  points: Point2D[];
  closed: boolean;
  /** What it's drawn like (colour, width, dashes): sizes told apart by style stay apart. */
  key: string | null;
  /** How bold it's drawn (its width, darker counting for more): of lines as near a tap, the boldest is the one meant. */
  weight?: number;
}

/** A whole line: its points (a closed one without its first again at the end). */
export interface Line {
  points: Point2D[];
  closed: boolean;
  /** How far along it each point is; a closed one has one more, for the whole way round. */
  at: number[];
  total: number;
}

/** The pattern's line through a point, joined up from the paths it's drawn as. */
export interface Chain extends Line {
  /** Where an end of a measurement catches (as how far along): its corners, its notches and an open line's ends. */
  catches: number[];
  /** The paths it's joined from, and any drawn over it where it was found, by their place in the lines it was found in. */
  paths: number[];
}

export interface ChainOptions {
  /** Paths whose ends are this close (pattern units) are joined. */
  join: number;
  /** A path shorter than this might be a mark on the line (a notch): it goes on from an end only where it turns little. */
  shortest: number;
  /** A path that turns more than this (degrees) at a join is taken only when none turns less... */
  bend: number;
  /** ...and one that turns more than this goes back the way the line came, so never. */
  most: number;
  /** How far back from an end the line's direction is taken. */
  reach: number;
  /** Lines this much nearer a tap than another (pattern units) are nearer; closer than that, they're as near. */
  tie: number;
  corners: MatchOptions;
}

/** In pattern units (96 an inch). */
export const DEFAULT_CHAIN_OPTIONS: ChainOptions = {
  join: 1.5,
  shortest: 12,
  bend: 60,
  most: 135,
  reach: 6,
  tie: 0.5,
  corners: DEFAULT_MATCH_OPTIONS,
};

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

function lengthOf(points: readonly Point2D[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += dist(points[i - 1], points[i]);
  return len;
}

/** A closed line's points without its first point again at the end. */
function ownPoints(line: AlongLine): Point2D[] {
  const p = line.points;
  if (line.closed && p.length > 1 && dist(p[0], p[p.length - 1]) < 1e-9) return p.slice(0, -1);
  return p.slice();
}

/** The nearest point on a segment to `p`, and how far along it (0 to 1). */
function onSegment(p: Point2D, a: Point2D, b: Point2D): { t: number; d: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return { t, d: Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)) };
}

/** How near a line comes to `p`. */
function nearness(points: readonly Point2D[], closed: boolean, p: Point2D): number {
  let best = Infinity;
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) best = Math.min(best, onSegment(p, points[i], points[(i + 1) % points.length]).d);
  return best;
}

/** The direction a run of points leaves from its first point, looked at over `reach`. */
function leaving(points: readonly Point2D[], reach: number): Point2D {
  const from = points[0];
  let to = points[points.length - 1];
  for (let i = 1; i < points.length; i++) {
    if (dist(from, points[i]) >= reach) {
      to = points[i];
      break;
    }
  }
  const len = dist(from, to) || 1;
  return { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
}

/** How much the line turns (degrees) going on from `inward` (the way it arrived) to `out`. */
function turnOf(inward: Point2D, out: Point2D): number {
  const dot = Math.max(-1, Math.min(1, inward.x * out.x + inward.y * out.y));
  return (Math.acos(dot) * 180) / Math.PI;
}

export function lineOf(points: Point2D[], closed: boolean): Line {
  const at = [0];
  const count = closed ? points.length : points.length - 1;
  for (let i = 1; i <= count; i++) at.push(at[i - 1] + dist(points[i - 1], points[i % points.length]));
  return { points, closed, at, total: at[at.length - 1] };
}

/**
 * Joins the paths lines are drawn as into whole lines: `joinFrom` gives the one a path (by its place
 * in `lines`) is part of, and which paths it's made of.
 */
export function joinerOf(lines: readonly AlongLine[], options: ChainOptions = DEFAULT_CHAIN_OPTIONS) {
  const own = lines.map(ownPoints);
  const lengths = own.map((pts, i) => lengthOf(pts) + (lines[i].closed && pts.length > 1 ? dist(pts[pts.length - 1], pts[0]) : 0));
  // The ends of the open paths, in cells a join across.
  const cell = Math.max(options.join, 1e-6);
  const ends = new Map<string, { line: number; first: boolean }[]>();
  const cellOf = (q: Point2D) => [Math.floor(q.x / cell), Math.floor(q.y / cell)];
  own.forEach((pts, i) => {
    if (lines[i].closed || pts.length < 2 || lengths[i] === 0) return;
    for (const first of [true, false]) {
      const [cx, cy] = cellOf(first ? pts[0] : pts[pts.length - 1]);
      const k = `${cx},${cy}`;
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k)!.push({ line: i, first });
    }
  });
  const near = (q: Point2D, used: ReadonlySet<number>) => {
    const [cx, cy] = cellOf(q);
    const out: { line: number; first: boolean }[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const e of ends.get(`${cx + dx},${cy + dy}`) ?? []) {
          const pts = own[e.line];
          if (!used.has(e.line) && dist(q, e.first ? pts[0] : pts[pts.length - 1]) <= options.join) out.push(e);
        }
      }
    }
    return out;
  };
  const joinFrom = (picked: number): Line & { used: Set<number> } => {
    let points: Point2D[];
    let closed = lines[picked].closed;
    const used = new Set([picked]);
    if (closed) {
      points = own[picked];
    } else {
      points = own[picked];
      const key = lines[picked].key;
      /** Goes on from the end of `run` (its last point) as far as it goes, adding to it, or till it's back at `start`. */
      const grow = (run: Point2D[], start: Point2D) => {
        for (let guard = 0; guard < lines.length; guard++) {
          const end = run[run.length - 1];
          const back = leaving([...run].reverse(), options.reach);
          const inward = { x: -back.x, y: -back.y };
          const choices = near(end, used)
            .map((e) => {
              const pts = e.first ? own[e.line] : [...own[e.line]].reverse();
              return { e, pts, turn: turnOf(inward, leaving(pts, options.reach)), same: lines[e.line].key === key };
            })
            .filter((c) => c.turn <= options.most && (c.turn <= options.bend || lengths[c.e.line] >= options.shortest))
            .sort((a, b) => Number(a.turn > options.bend) - Number(b.turn > options.bend) || Number(b.same) - Number(a.same) || a.turn - b.turn);
          const next = choices[0];
          if (!next) return;
          used.add(next.e.line);
          run.push(...next.pts.slice(1));
          // Back round to where it began: it's a closed line.
          if (dist(run[run.length - 1], start) <= options.join) return;
        }
      };
      const forward = [...points];
      grow(forward, points[0]);
      if (dist(forward[forward.length - 1], forward[0]) <= options.join && forward.length > 2) {
        points = forward.slice(0, -1);
        closed = true;
      } else {
        const backward = [...points].reverse();
        grow(backward, forward[forward.length - 1]);
        points = [...backward.reverse(), ...forward.slice(points.length)];
      }
    }
    return { ...lineOf(points, closed), used };
  };
  return { own, lengths, joinFrom };
}

/**
 * The line through `p` (within `reach` of it), joined from the paths it's drawn as, or null if no
 * line comes that near. Where lines lie close together, the paths in `passOver` (by their place in
 * `lines`) are passed over for the next one near.
 */
export function chainAt(
  lines: readonly AlongLine[],
  p: Point2D,
  reach: number,
  options: ChainOptions = DEFAULT_CHAIN_OPTIONS,
  passOver: ReadonlySet<number> = new Set(),
): Chain | null {
  const { own, lengths, joinFrom } = joinerOf(lines, options);

  // The line picked: the nearest; of lines as near, the boldest (an outline over a faint
  // construction line), then the longest (not a notch drawn on it). Not one of `passOver`'s, while
  // there's another.
  const near: { i: number; d: number }[] = [];
  own.forEach((pts, i) => {
    if (pts.length < 2 || lengths[i] === 0) return;
    const d = nearness(pts, lines[i].closed, p);
    if (d <= reach) near.push({ i, d });
  });
  const weight = (i: number) => lines[i].weight ?? 1;
  near.sort((a, b) => (Math.abs(a.d - b.d) > options.tie ? a.d - b.d : weight(b.i) - weight(a.i) || lengths[b.i] - lengths[a.i]));
  const picked = (near.find((c) => !passOver.has(c.i)) ?? near[0])?.i ?? -1;
  if (picked < 0) return null;

  const { used, ...line } = joinFrom(picked);
  const { points, closed, at, total } = line;
  if (total === 0) return null;
  const catches = new Set<number>();
  if (!closed) {
    catches.add(0);
    catches.add(total);
  }
  for (const c of cornersOf(points, options.corners)) catches.add(at[points.indexOf(c)]);
  // A notch: a short line, not part of this one, with an end on it.
  const chain: Chain = { ...line, catches: [], paths: [...used] };
  // A path drawn over it there (the same line drawn twice) is it too.
  for (const { i } of near) {
    if (!used.has(i) && own[i].every((q) => positionOn(chain, q).distance <= options.join)) chain.paths.push(i);
  }
  own.forEach((pts, i) => {
    if (used.has(i) || pts.length < 2 || lengths[i] >= options.shortest * 3) return;
    const a = positionOn(chain, pts[0]);
    const b = positionOn(chain, pts[pts.length - 1]);
    // One end on it and the other off it: across the line, not along it.
    if (a.distance <= options.join && b.distance > options.join) catches.add(a.at);
    else if (b.distance <= options.join && a.distance > options.join) catches.add(b.at);
  });
  chain.catches = [...catches].sort((a, b) => a - b);
  return chain;
}

/** How far along the chain the point nearest `p` is, and how far `p` is from it. */
export function positionOn(chain: Line, p: Point2D): { at: number; distance: number } {
  const { points, closed, at } = chain;
  let best = { at: 0, distance: Infinity };
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const { t, d } = onSegment(p, points[i], points[(i + 1) % points.length]);
    if (d < best.distance) best = { at: at[i] + (at[i + 1] - at[i]) * t, distance: d };
  }
  return best;
}

/** The point that far along the chain (any distance, round and round on a closed one). */
export function pointOn(chain: Line, s: number): Point2D {
  const { points, at, total, closed } = chain;
  const w = closed ? ((s % total) + total) % total : Math.max(0, Math.min(total, s));
  let k = 0;
  let last = at.length - 2;
  while (k < last) {
    const mid = (k + last + 1) >> 1;
    if (at[mid] < w) k = mid;
    else last = mid - 1;
  }
  const a = points[k];
  const b = points[(k + 1) % points.length];
  const span = at[k + 1] - at[k];
  const u = span > 0 ? (w - at[k]) / span : 0;
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/** The nearest place an end catches at (`s` itself when none's within `within`). */
export function caught(chain: Chain, s: number, within: number): number {
  let best = s;
  let bestD = within;
  for (const c of chain.catches) {
    for (const k of chain.closed ? [-1, 0, 1] : [0]) {
      const at = c + k * chain.total;
      const d = Math.abs(at - s);
      if (d <= bestD) {
        best = at;
        bestD = d;
      }
    }
  }
  return best;
}

/**
 * On a closed chain, which way round to `to` from `from`: the place for `to` (as far along, any
 * number) nearest `near`, or the shorter way round without one. On an open chain, `to` itself.
 */
export function wayRound(chain: Chain, from: number, to: number, near?: number): number {
  if (!chain.closed) return to;
  const aim = near ?? from;
  let best = to;
  for (let k = -2; k <= 2; k++) {
    const at = to + k * chain.total;
    if (Math.abs(at - aim) < Math.abs(best - aim)) best = at;
  }
  // Never more than once round.
  if (best - from > chain.total) best -= chain.total;
  if (from - best > chain.total) best += chain.total;
  return best;
}

/** The chain's points from `from` to `to` (as far along each; `to` may be less), and how long that is. */
export function stretchOf(chain: Line, from: number, to: number): { points: Point2D[]; length: number } {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const out: Point2D[] = [pointOn(chain, lo)];
  const { at, total, closed, points } = chain;
  const rounds = closed ? [Math.floor(lo / total), Math.floor(hi / total)] : [0, 0];
  for (let r = rounds[0]; r <= rounds[1]; r++) {
    for (let i = 0; i < points.length; i++) {
      const s = at[i] + r * total;
      if (s > lo && s < hi) out.push(points[i]);
    }
  }
  out.push(pointOn(chain, hi));
  if (to < from) out.reverse();
  return { points: out, length: hi - lo };
}

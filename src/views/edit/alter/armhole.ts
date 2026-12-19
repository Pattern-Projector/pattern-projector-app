/**
 * How much an altered piece's armhole has changed, for fitting the sleeve cap to it (cap-fit.ts).
 *
 * The piece's outline, and the outline of the piece as it was, are each split into seams at their
 * corners. A seam is as long as it's sewn: without what its darts take up. The corners of the two are
 * matched by their order round the piece, the lengths of the seams between them and how sharply they
 * turn, so it doesn't matter if the altered piece has been moved, turned or flipped since. A corner
 * with no match (a bend left where a bust adjustment hinged the armhole) is part of the seam it's on.
 */
import paper from "paper";
import { dartsOn, isCorner, outlineOf, toPoint } from "./dart-geometry";

interface Seam {
  /** Where it starts and how long it is, along the outline (which runs clockwise). */
  from: number;
  drawn: number;
  /** Its length without its darts. */
  sewn: number;
  /** How sharply the piece turns at the corner it starts from, in degrees. */
  turn: number;
}

interface PieceSeams {
  outline: paper.Path;
  seams: Seam[];
  /** Whether a place along the outline is in a dart's mouth (or on the dart, one drawn into it). */
  inDart: (at: number) => boolean;
}

/** A seam of the altered piece, and how much longer it is than it was. */
export interface SeamChange {
  line: paper.Path;
  middle: paper.Point;
  change: number;
}

/** Corners nearer each other than this are one. */
const SAME_CORNER = 2;
/** What leaving a corner unmatched costs for each degree it turns, against a mismatch in seam length. */
const SKIPPED_CORNER = 2;
/** The most corners in a row left unmatched. */
const MOST_SKIPPED = 4;
/** Less of the outline than this, and it's only part of the piece as it was. */
const SAME_PIECE = 0.7;
/** How far a seam has to curve into the piece, for its length, to be an armhole. */
const ARMHOLE_CURVE = 0.1;

function seamsOf(layer: paper.Layer): PieceSeams | null {
  const outline = outlineOf(layer)?.clone({ insert: false }) as paper.Path | undefined;
  if (!outline || outline.length < 1) return null;
  outline.clockwise = true;
  const len = outline.length;
  const ahead = (from: number, to: number) => (((to - from) % len) + len) % len;

  // What each dart takes up of the outline: from one leg to the other, the short way round.
  const darts: { from: number; length: number }[] = [];
  for (const dart of dartsOn(layer)) {
    const legs = dart.legs.map(toPoint);
    if (legs.some((leg) => outline.getNearestPoint(leg).getDistance(leg) > 2)) continue;
    const [a, b] = legs.map((leg) => outline.getNearestLocation(leg).offset);
    const mouth = ahead(a, b) <= ahead(b, a) ? { from: a, length: ahead(a, b) } : { from: b, length: ahead(b, a) };
    // The pointed seam across a dart can read as a dart too, between the same legs: it's counted once.
    if (darts.every((d) => Math.min(ahead(d.from, mouth.from), ahead(mouth.from, d.from)) > SAME_CORNER)) darts.push(mouth);
  }
  const inDart = (at: number) => darts.some((d) => ahead(d.from - 1, at) <= d.length + 2);

  const corners: { at: number; turn: number }[] = [];
  const tangent = (at: number) => outline.getTangentAt((at + len) % len);
  for (const seg of outline.segments) {
    const at = seg.location.offset;
    if (inDart(at) || !isCorner(outline, seg)) continue;
    if (corners.every((c) => Math.min(ahead(c.at, at), ahead(at, c.at)) > SAME_CORNER)) {
      corners.push({ at, turn: Math.abs(tangent(at - 0.5).getDirectedAngle(tangent(at + 0.5))) });
    }
  }
  if (corners.length < 2) return null;
  corners.sort((a, b) => a.at - b.at);
  const seams = corners.map(({ at: from, turn }, i) => {
    const drawn = ahead(from, corners[(i + 1) % corners.length].at);
    const taken = darts.filter((d) => ahead(from, d.from) < drawn).reduce((sum, d) => sum + d.length, 0);
    return { from, drawn, sewn: drawn - taken, turn };
  });
  return { outline, seams, inDart };
}

/** The seam from corner `i` on past `count` corners, as one. */
function joined(seams: Seam[], i: number, count: number): Seam {
  const n = seams.length;
  const run = Array.from({ length: count }, (_, k) => seams[(((i + k) % n) + n) % n]);
  const total = (key: "drawn" | "sewn") => run.reduce((sum, s) => sum + s[key], 0);
  return { from: run[0].from, drawn: total("drawn"), sewn: total("sewn"), turn: run[0].turn };
}

/**
 * The seams of `was` and the same seams of `now`, between the corners the two have in common: the
 * matching round the piece that fits their lengths and corners best. Null if there's none that
 * finds all but one of the corners there were.
 */
function pairSeams(now: Seam[], was: Seam[]): { now: Seam; was: Seam }[] | null {
  const n = was.length;
  const m = now.length;
  let best: { now: Seam; was: Seam }[] | null = null;
  let bestCost = Infinity;
  // The other way round is for a piece that's been flipped.
  for (const way of [1, -1]) {
    // The corner `j` of `now`, counted this way round, and the seam on from it to the `count`th after.
    const cornerNow = (j: number) => now[(((way * j) % m) + m) % m];
    const seamNow = (j: number, count: number) => joined(now, way === 1 ? j : -(j + count), count);
    for (let i0 = 0; i0 < n; i0++) {
      for (let j0 = 0; j0 < m; j0++) {
        const cost = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
        const from = Array.from({ length: n + 1 }, () => new Array<[number, number]>(m + 1));
        cost[0][0] = 0;
        for (let a = 1; a <= n; a++) {
          for (let b = 1; b <= m; b++) {
            const turns = Math.abs(was[(i0 + a) % n].turn - cornerNow(j0 + b).turn);
            for (let p = Math.max(0, a - MOST_SKIPPED - 1); p < a; p++) {
              for (let q = Math.max(0, b - MOST_SKIPPED - 1); q < b; q++) {
                if (cost[p][q] === Infinity) continue;
                let skipped = 0;
                for (let k = p + 1; k < a; k++) skipped += was[(i0 + k) % n].turn;
                for (let k = q + 1; k < b; k++) skipped += cornerNow(j0 + k).turn;
                const off = Math.abs(joined(was, i0 + p, a - p).sewn - seamNow(j0 + q, b - q).sewn);
                const total = cost[p][q] + off + turns + SKIPPED_CORNER * skipped;
                if (total < cost[a][b] - 0.01) [cost[a][b], from[a][b]] = [total, [p, q]];
              }
            }
          }
        }
        if (cost[n][m] >= bestCost) continue;
        const pairs: { now: Seam; was: Seam }[] = [];
        for (let [a, b] = [n, m]; a > 0; ) {
          const [p, q] = from[a][b];
          pairs.push({ was: joined(was, i0 + p, a - p), now: seamNow(j0 + q, b - q) });
          [a, b] = [p, q];
        }
        if (pairs.length >= Math.max(2, n - 1)) [best, bestCost] = [pairs, cost[n][m]];
      }
    }
  }
  return best;
}

/** How far a seam curves into the piece from the straight line between its ends. */
function curvesIn({ outline, inDart }: PieceSeams, seam: Seam): number {
  const at = (d: number) => outline.getPointAt((seam.from + d) % outline.length);
  const start = at(0);
  const chord = at(seam.drawn).subtract(start);
  if (chord.length < 1) return 0;
  // The outline runs clockwise, so the piece is on its right.
  const inward = new paper.Point(-chord.y, chord.x).normalize();
  // A dart drawn into the line goes far into the piece, and isn't the seam curving.
  const places = Array.from({ length: 19 }, (_, i) => (seam.drawn * (i + 1)) / 20).filter((d) => !inDart((seam.from + d) % outline.length));
  const depth = Math.max(0, ...places.map((d) => at(d).subtract(start).dot(inward)));
  return depth / chord.length > ARMHOLE_CURVE ? depth : 0;
}

/** A seam as a line of its own. */
function lineOf({ outline }: PieceSeams, seam: Seam): paper.Path {
  const count = Math.max(8, Math.ceil(seam.drawn / 8));
  const points = Array.from({ length: count + 1 }, (_, i) => outline.getPointAt((seam.from + (seam.drawn * i) / count) % outline.length));
  return new paper.Path({ segments: points, insert: false });
}

/**
 * A seam of `piece` and how it's changed from `original`: the one nearest `near`, or with none, its
 * armhole (the seam that curves furthest into the piece as it was; failing that, the one that's
 * changed most). Null if the two can't be compared: the piece is only part of what it was, or its
 * corners can't be matched.
 */
export function seamChange(piece: paper.Layer, original: paper.Layer, near: paper.Point | null): SeamChange | null {
  const now = seamsOf(piece);
  const was = seamsOf(original);
  if (!now || !was || now.outline.length < was.outline.length * SAME_PIECE) return null;
  const pairs = pairSeams(now.seams, was.seams);
  if (!pairs) return null;
  const rated = pairs.map((pair) => ({ depth: curvesIn(was, pair.was), change: pair.now.sewn - pair.was.sewn, line: lineOf(now, pair.now) }));
  const away = (line: paper.Path) => line.getNearestPoint(near!).getDistance(near!);
  const [best] = near
    ? rated.sort((a, b) => away(a.line) - away(b.line))
    : rated.sort((a, b) => b.depth - a.depth || Math.abs(b.change) - Math.abs(a.change));
  return { line: best.line, middle: best.line.getPointAt(best.line.length / 2), change: best.change };
}

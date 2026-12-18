/**
 * How much an altered piece's armhole has changed, for fitting the sleeve cap to it (cap-fit.ts).
 *
 * The piece's outline, and the outline of the piece as it was, are each split into seams at their
 * corners. A seam is as long as it's sewn: without what its darts take up. The seams of the two are
 * paired by their order round the piece and their lengths, so it doesn't matter if the altered
 * piece has been moved, turned or flipped since.
 */
import paper from "paper";
import { dartsOn, isCorner, outlineOf, toPoint } from "./dart-geometry";

interface Seam {
  /** Where it starts and how long it is, along the outline (which runs clockwise). */
  from: number;
  drawn: number;
  /** Its length without its darts. */
  sewn: number;
}

interface PieceSeams {
  outline: paper.Path;
  seams: Seam[];
}

/** A seam of the altered piece, and how much longer it is than it was. */
export interface SeamChange {
  line: paper.Path;
  middle: paper.Point;
  change: number;
}

/** Corners nearer each other than this are one. */
const SAME_CORNER = 2;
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

  const corners: number[] = [];
  for (const seg of outline.segments) {
    const at = seg.location.offset;
    if (inDart(at) || !isCorner(outline, seg)) continue;
    if (corners.every((c) => Math.min(ahead(c, at), ahead(at, c)) > SAME_CORNER)) corners.push(at);
  }
  if (corners.length < 2) return null;
  corners.sort((a, b) => a - b);
  const seams = corners.map((from, i) => {
    const drawn = ahead(from, corners[(i + 1) % corners.length]);
    const taken = darts.filter((d) => ahead(from, d.from) < drawn).reduce((sum, d) => sum + d.length, 0);
    return { from, drawn, sewn: drawn - taken };
  });
  return { outline, seams };
}

/** For each of `now`'s seams, the one of `was` it's paired with: the turn round the piece that fits their lengths best. */
function pairSeams(now: Seam[], was: Seam[]): Seam[] | null {
  const n = now.length;
  if (n !== was.length) return null;
  let best: Seam[] | null = null;
  let bestOff = Infinity;
  // The other way round is for a piece that's been flipped.
  for (const way of [1, -1]) {
    for (let shift = 0; shift < n; shift++) {
      const pairs = now.map((_, i) => was[(((way * i + shift) % n) + n) % n]);
      const off = pairs.reduce((sum, s, i) => sum + Math.abs(s.sewn - now[i].sewn), 0);
      if (off < bestOff - 0.01) [best, bestOff] = [pairs, off];
    }
  }
  return best;
}

/** How far a seam curves into the piece from the straight line between its ends. */
function curvesIn({ outline }: PieceSeams, seam: Seam): number {
  const at = (d: number) => outline.getPointAt((seam.from + d) % outline.length);
  const start = at(0);
  const chord = at(seam.drawn).subtract(start);
  if (chord.length < 1) return 0;
  // The outline runs clockwise, so the piece is on its right.
  const inward = new paper.Point(-chord.y, chord.x).normalize();
  const depth = Math.max(...Array.from({ length: 19 }, (_, i) => at((seam.drawn * (i + 1)) / 20).subtract(start).dot(inward)));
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
 * armhole (the seam that curves furthest into the piece; failing that, the one that's changed
 * most). Null if the two can't be compared: corners have been added or taken away.
 */
export function seamChange(piece: paper.Layer, original: paper.Layer, near: paper.Point | null): SeamChange | null {
  const now = seamsOf(piece);
  const was = seamsOf(original);
  const pairs = now && was && pairSeams(now.seams, was.seams);
  if (!now || !pairs) return null;
  const rated = now.seams.map((seam, i) => {
    const change = seam.sewn - pairs[i].sewn;
    return { seam, change, line: lineOf(now, seam) };
  });
  const away = (line: paper.Path) => line.getNearestPoint(near!).getDistance(near!);
  const depth = (seam: Seam) => curvesIn(now, seam);
  const [best] = near
    ? rated.sort((a, b) => away(a.line) - away(b.line))
    : rated.sort((a, b) => depth(b.seam) - depth(a.seam) || Math.abs(b.change) - Math.abs(a.change));
  return { line: best.line, middle: best.line.getPointAt(best.line.length / 2), change: best.change };
}

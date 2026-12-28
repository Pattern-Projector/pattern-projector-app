/**
 * Matching the lines two pieces are cut on (cut-options.ts) where they're sewn together: a front's
 * leg line and the back's that end at the same place on the side seam. Pieces are sewn along seams
 * about as long as each other, so a line's end is told by how much of its seam it keeps and cuts off.
 * A seam is as long as it's sewn: a dart in it (a bust dart in a front's side seam) isn't counted.
 */
import { lineOf, positionOn, type Line } from "./along";
import type { CutOption } from "./cut-options";
import { findDarts } from "./darts";
import { cornersOf, DEFAULT_MATCH_OPTIONS, scaleMatchOptions } from "./match-sizes";
import { polylineLength } from "./polygon";
import type { Point2D, Stroke } from "./types";

/** An end of a line: how much it keeps and cuts off of the seam it's on. */
interface SeamEnd {
  kept: number;
  cutOff: number;
}

// Distances are in inches.
/** Two seams this close in length can be sewn together. */
const SAME_SEAM = 0.5;
/** Two lines this close along their seams end at the same place. */
const SAME_PLACE = 1 / 6;
/** A line that ends this near a corner leaves that seam as it was, so there's nothing to match. */
const AT_CORNER = 1 / 8;

/** A dart's legs end this near the outline. */
const ON_OUTLINE = 1 / 4;
/** This near a dart's mouth is still in it. */
const BY_DART = 1 / 4;

/** A dart's legs can be drawn this loosely: a little bent, or not quite meeting at the point. */
const LOOSE_LEGS = 0.06;
/** The shortest a dart's leg can be. */
const SHORTEST_LEG = 1;

/** The darts in an outline, drawn into it or with lines that end on it. */
function dartsIn(round: Line, strokes: readonly Stroke[], unitsPerInch: number) {
  const isOn = (p: Point2D) => positionOn(round, p).distance <= ON_OUTLINE * unitsPerInch;
  const legs = strokes
    .flatMap((s) => s.polylines)
    .filter((l) => !l.closed && polylineLength(l.points, false) >= SHORTEST_LEG * unitsPerInch && (isOn(l.points[0]) || isOn(l.points[l.points.length - 1])));
  return findDarts([{ points: round.points, closed: true }, ...legs], { unitsPerInch, straightness: LOOSE_LEGS });
}

/** Gives the ends of the lines on an outline. Its darts are looked for in the piece's `strokes`. */
export function seamEndsOn(outline: readonly Point2D[], strokes: readonly Stroke[], unitsPerInch: number): (cut: CutOption) => SeamEnd[] {
  const round = lineOf([...outline], true);
  const { total } = round;
  const ahead = (from: number, to: number) => (((to - from) % total) + total) % total;
  // What each dart takes up of the outline: from one leg to the other, the short way round.
  const mouths: { from: number; length: number }[] = [];
  for (const { legs } of dartsIn(round, strokes, unitsPerInch)) {
    const [a, b] = legs.map((leg) => positionOn(round, leg));
    if (Math.max(a.distance, b.distance) > ON_OUTLINE * unitsPerInch) continue;
    const from = ahead(a.at, b.at) <= ahead(b.at, a.at) ? a.at : b.at;
    const length = Math.min(ahead(a.at, b.at), ahead(b.at, a.at));
    // A dart can be found twice: by its legs, and by the pointed seam across it.
    if (mouths.every((m) => ahead(m.from, from) >= m.length && ahead(from, m.from) >= length)) mouths.push({ from, length });
  }
  const near = BY_DART * unitsPerInch;
  const inMouth = (at: number) => mouths.some((m) => ahead(m.from - near, at) <= m.length + 2 * near);
  const corners = cornersOf(outline, scaleMatchOptions(DEFAULT_MATCH_OPTIONS, unitsPerInch / 72))
    .map((c) => positionOn(round, c).at)
    .filter((at) => !inMouth(at));
  /** How far it is from a place to the nearest corner going one way round, without the darts on the way. */
  const toCorner = (at: number, way: 1 | -1) => {
    const far = Math.min(...corners.map((c) => (way === 1 ? ahead(at, c) : ahead(c, at))));
    const start = way === 1 ? at : at - far;
    return far - mouths.filter((m) => ahead(start, m.from) < far).reduce((sum, m) => sum + m.length, 0);
  };
  return ({ from, to }) => {
    if (corners.length < 2) return [];
    const ends = [
      { kept: toCorner(from, -1), cutOff: toCorner(from, 1) },
      { kept: toCorner(to, 1), cutOff: toCorner(to, -1) },
    ];
    return ends.map((e) => ({ kept: e.kept / unitsPerInch, cutOff: e.cutOff / unitsPerInch })).filter((e) => Math.min(e.kept, e.cutOff) > AT_CORNER);
  };
}

/** How far apart (in inches) two lines on different pieces end on a seam they share. Null if they don't end at the same place on one. */
export function endsApart(a: readonly SeamEnd[], b: readonly SeamEnd[]): number | null {
  const offs = a.flatMap((p) =>
    b.flatMap((q) => {
      if (Math.abs(p.kept + p.cutOff - q.kept - q.cutOff) > SAME_SEAM) return [];
      // From the corner they agree on more: one of the seams can be a little longer past the other.
      const off = Math.min(Math.abs(p.kept - q.kept), Math.abs(p.cutOff - q.cutOff));
      return off <= SAME_PLACE ? [off] : [];
    }),
  );
  return offs.length > 0 ? Math.min(...offs) : null;
}

/**
 * Lines of sizes that weren't found: ones that run between a piece's outlines in two sizes, most of
 * the way round, but aren't in either. A size graded from those two would have the wrong step.
 */
import { distanceToLines } from "./near-lines";
import { bboxContainsPoint, bboxesOverlap, bboxOfRuns, pointInPolygon, polylineLength, samplePolyline } from "./polygon";
import type { SizedPiece, SizeOutline } from "./size-outlines";
import type { Point2D, Stroke } from "./types";

interface MissedOptions {
  /** How far apart the places looked at along a line are. */
  every: number;
  /** Two outlines closer than this are one line there, and a line this close to one is on it. */
  apart: number;
  /** Lines along this share of where the outlines are apart are of missed sizes, in one style or several... */
  share: number;
  /** ...with each style along at least this much. */
  eachShare: number;
  /** A style that's another size's needs this much: a side of that size can run there where pieces are drawn over each other. */
  shareOfFound: number;
  /** ...if this much of each one is between the outlines, leaving out what's on them. A page's frame only crosses. */
  mostly: number;
}

/** In pattern units, 96 to the inch. */
const MISSED_OPTIONS: MissedOptions = { every: 8, apart: 2, share: 0.3, eachShare: 0.15, shareOfFound: 0.45, mostly: 0.5 };

const round = ({ loop }: SizeOutline): Point2D[] => [...loop.points, loop.points[0]];

/** A style that's between this many pairs of a piece's sizes is of a marking every size has, not of a missed one. */
const MARKING_GAPS = 3;

/** The lines between two outlines of a piece that are a size's of their own. `strokes` are those that could be, and `found` the styles of the other sizes found. */
function between(a: SizeOutline, b: SizeOutline, strokes: readonly Stroke[], found: ReadonlySet<string>, { every, apart, share, eachShare, shareOfFound, mostly }: MissedOptions): { style: string; ids: string[] }[] {
  const placesOn = (points: readonly Point2D[]) => samplePolyline(points, Math.max(2, Math.ceil(polylineLength(points) / every) + 1));
  const [offA, offB] = [a, b].map((o) => distanceToLines([round(o)], apart));
  const isIn = (o: SizeOutline, p: Point2D) => bboxContainsPoint(o.loop.bbox, p) && pointInPolygon(p, o.loop.points);
  const apartFor = Math.max(...([[a, offB], [b, offA]] as const).map(([o, off]) => placesOn(round(o)).filter((p) => off(p) > apart).length));
  const own = new Set([...a.loop.strokeIds, ...b.loop.strokeIds]);
  const byStyle = new Map<string, { places: Set<string>; ids: string[] }>();
  for (const s of strokes) {
    const box = bboxOfRuns(s.polylines);
    if (own.has(s.id) || !(bboxesOverlap(box, a.loop.bbox) || bboxesOverlap(box, b.loop.bbox))) continue;
    const off = s.polylines.flatMap(({ points, closed }) => placesOn(closed ? [...points, points[0]] : points)).filter((p) => offA(p) > apart && offB(p) > apart);
    const inside = off.filter((p) => isIn(a, p) !== isIn(b, p));
    if (inside.length === 0 || inside.length < mostly * off.length) continue;
    const alike = byStyle.get(s.styleKey) ?? { places: new Set<string>(), ids: [] };
    // A line drawn over itself counts once.
    for (const p of inside) alike.places.add(`${Math.round(p.x / every)},${Math.round(p.y / every)}`);
    alike.ids.push(s.id);
    byStyle.set(s.styleKey, alike);
  }
  const styles = [...byStyle].map(([style, { places, ids }]) => ({ style, ids, along: places.size / apartFor }));
  const inFound = styles.filter((l) => found.has(l.style) && l.along >= shareOfFound);
  const inOthers = styles.filter((l) => !found.has(l.style) && l.along >= eachShare);
  const together = inOthers.reduce((sum, l) => sum + l.along, 0);
  return [...inFound, ...(together >= share ? inOthers : [])];
}

/**
 * The lines, by id, of sizes missed between a piece's outlines: `outlines` in order of size, each
 * looked at with the next. `strokes` are those that aren't in another size's outline. `order` has the
 * line styles of the sizes found, in the same order: a size the piece has no outline for isn't missed
 * where it should be, but one that draws lines between two others has a missed size in its style.
 * With `used`, only the gaps between the first so many are looked for missed sizes in, and the rest
 * help tell those from markings.
 */
export function missedBetween(outlines: SizedPiece["outlines"], strokes: readonly Stroke[], sizeKeys: readonly string[], order: readonly string[] = sizeKeys, used = outlines.length, options: MissedOptions = MISSED_OPTIONS): string[] {
  const missedIn = (i: number) => {
    const [a, b] = [outlines[i], outlines[i + 1]];
    const [from, to] = [a, b].map((o) => order.indexOf(sizeKeys[o.size])).sort((x, y) => x - y);
    const due = new Set(order.slice(from + 1, to));
    const others = new Set(order.filter((key) => key !== sizeKeys[a.size] && key !== sizeKeys[b.size]));
    return between(a, b, strokes.filter((s) => !due.has(s.styleKey)), others, options);
  };
  const gaps = Array.from({ length: Math.max(0, outlines.length - 1) }, (_, i) => i);
  const missed = gaps.slice(0, Math.max(0, used - 1)).map(missedIn);
  if (missed.every((m) => m.length === 0)) return [];
  const everywhere = [...missed, ...gaps.slice(missed.length).map(missedIn)].flatMap((m) => m.map((l) => l.style));
  const isMarking = (style: string) => !order.includes(style) && everywhere.filter((s) => s === style).length >= MARKING_GAPS;
  return [...new Set(missed.flat().filter((l) => !isMarking(l.style)).flatMap((l) => l.ids))];
}

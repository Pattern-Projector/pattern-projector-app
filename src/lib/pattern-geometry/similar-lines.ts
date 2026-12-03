/**
 * Picking one grainline picks the others: the lines drawn like it. A grainline is a straight line
 * that touches nothing else, so that's what "like it" means, in the same style as the one picked.
 */
import { polylineLength } from "./polygon";
import type { Point2D, Stroke } from "./types";

/** Straight lines shorter than this (in points) are marks, not grainlines. */
const MIN_LENGTH = 60;
/** How straight: the way straight across is at least this much of the line's length. */
const STRAIGHT = 0.985;

/** A line of one run of points that goes straight and is long enough for a grainline. */
function isStraightLine(stroke: Stroke): boolean {
  if (stroke.polylines.length !== 1) return false;
  const [{ points, closed }] = stroke.polylines;
  if (closed || points.length < 2) return false;
  const length = polylineLength(points, false);
  const a = points[0];
  const b = points[points.length - 1];
  return length >= MIN_LENGTH && Math.hypot(b.x - a.x, b.y - a.y) / length >= STRAIGHT;
}

/** How near another line must come to an end of this one to count as touching it. */
const TOUCH = 8;
/** Another line this close to lying along this one is a copy of it (pages overlap), not a join. */
const SAME_LINE = 1;

type Box = { minX: number; minY: number; maxX: number; maxY: number };

function boxOf(stroke: Stroke): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const { points } of stroke.polylines) {
    for (const p of points) {
      if (p.x < box.minX) box.minX = p.x;
      if (p.y < box.minY) box.minY = p.y;
      if (p.x > box.maxX) box.maxX = p.x;
      if (p.y > box.maxY) box.maxY = p.y;
    }
  }
  return box;
}

function distToSegment(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Whether `other` comes within TOUCH of either end of the straight line `s`, without lying along it. */
function touchesEnds(s: Stroke, sBox: Box, other: Stroke, otherBox: Box): boolean {
  const { points } = s.polylines[0];
  const ends = [points[0], points[points.length - 1]];
  if (
    otherBox.minX > sBox.maxX + TOUCH || otherBox.maxX < sBox.minX - TOUCH ||
    otherBox.minY > sBox.maxY + TOUCH || otherBox.maxY < sBox.minY - TOUCH
  ) return false;
  const along = other.polylines.every(({ points: ps }) =>
    ps.every((p) => distToSegment(p, ends[0], ends[1]) <= SAME_LINE));
  if (along) return false;
  return other.polylines.some(({ points: ps }) =>
    ends.some((e) => ps.some((p, i) => (i > 0 ? distToSegment(e, ps[i - 1], p) : Math.hypot(e.x - p.x, e.y - p.y)) <= TOUCH)));
}

/**
 * The picked line and the others like it: straight and not joined to any other line, among
 * `strokes`, which are the lines of one style. Nothing when the picked line isn't like that itself,
 * so picking an outline doesn't pick every line of its style.
 */
export function findLinesLike(strokes: readonly Stroke[], pickedId: string): string[] {
  const boxes = strokes.map(boxOf);
  const alone = (i: number) =>
    isStraightLine(strokes[i]) && !strokes.some((o, j) => j !== i && touchesEnds(strokes[i], boxes[i], o, boxes[j]));
  const picked = strokes.findIndex((s) => s.id === pickedId);
  if (picked < 0 || !alone(picked)) return [];
  const likes = strokes.flatMap((s, i) => (i !== picked && isStraightLine(s) && alone(i) ? [s.id] : []));
  return [pickedId, ...likes];
}

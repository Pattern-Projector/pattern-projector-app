/**
 * Telling apart outlines drawn as one line: some patterns draw the largest size and the smallest without lifting the
 * pen, each ending where it starts, so the line comes back to its start part way along.
 */
import { bboxOf, polygonArea } from "./polygon";
import type { Point2D } from "./types";

/** How close to its start a line has to come to be back at it, in pattern units. */
const AT_START = 0.05;
/** The least area of an outline, in square pattern units (an inch): less is a mark or a letter. */
const LEAST_AREA = 96 * 96;
/** Outlines of one piece are at least this share of the largest's area, and reach no further past it than this. */
const LEAST_SHARE = 0.5;
const PAST_LARGEST = 2;

/** Where each outline starts in a line that's several, each round the same piece and back to where it began: places in `points`. Empty when it's one line. */
export function joinedLoopStarts(points: readonly Point2D[], closed: boolean): number[] {
  if (points.length < 6) return [];
  const [start] = points;
  const isBack = ({ x, y }: Point2D) => Math.hypot(x - start.x, y - start.y) <= AT_START;
  const ends = points.flatMap((p, i) => (i > 0 && isBack(p) ? [i] : []));
  // Not back at the end: there'd be a part left over that's no outline.
  if (ends.length === 0 || (!closed && ends[ends.length - 1] !== points.length - 1)) return [];
  if (closed && ends[ends.length - 1] !== points.length - 1) ends.push(points.length);
  const loops = ends
    .map((end, i) => ({ from: i === 0 ? 0 : ends[i - 1], end }))
    // A point drawn twice isn't an outline.
    .filter(({ from, end }) => end - from > 1)
    .map(({ from, end }) => {
      const loop = points.slice(from, end);
      return { from, area: Math.abs(polygonArea(loop)), box: bboxOf(loop) };
    });
  if (loops.length < 2) return [];
  const largest = loops.reduce((a, b) => (b.area > a.area ? b : a));
  const isSize = ({ area, box }: (typeof loops)[number]) =>
    area >= LEAST_AREA &&
    area >= largest.area * LEAST_SHARE &&
    box.minX >= largest.box.minX - PAST_LARGEST &&
    box.minY >= largest.box.minY - PAST_LARGEST &&
    box.maxX <= largest.box.maxX + PAST_LARGEST &&
    box.maxY <= largest.box.maxY + PAST_LARGEST;
  return loops.every(isSize) ? loops.map((l) => l.from) : [];
}

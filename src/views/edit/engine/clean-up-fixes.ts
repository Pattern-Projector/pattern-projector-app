/**
 * Fixing the outlines of a clean-up by hand (clean-up.ts): lines left out, and gaps joined that are
 * too wide to be filled in by themselves. Also finds what a tap on the pattern is on.
 */
import { endDirection } from "@/lib/pattern-geometry/loops";
import { bboxOf, pointToSegment, polylineLength, samplePolyline, type BBox } from "@/lib/pattern-geometry/polygon";
import type { Point2D, Stroke } from "@/lib/pattern-geometry/types";
import type { CleanUpPlan, PlannedLayer } from "./clean-up";
import { EDIT_PIECE_OPTIONS } from "./piece-plan";
import type { OutlineSearch } from "./size-order";

/** A gap joined by hand. */
export interface JoinedGap {
  /** The layer it's on, by its place in the plan's. */
  layer: number;
  size: number;
  a: Point2D;
  b: Point2D;
}

/** What's been changed by hand. */
export interface CleanUpFixes {
  /** Lines left out of the outlines, by their ids in the plan. They stay in the pattern as they are. */
  leftOut: ReadonlySet<string>;
  joined: readonly JoinedGap[];
}

export const NO_FIXES: CleanUpFixes = { leftOut: new Set(), joined: [] };

const sameJoin = (a: JoinedGap, b: JoinedGap) => a.layer === b.layer && a.size === b.size && distance(a.a, b.a) < 1 && distance(a.b, b.b) < 1;

/** The sizes to look for again in a layer, going from the fixes a plan has to others. */
export function sizesToRedo(layer: PlannedLayer, place: number, { fixes: from, outAtFirst }: CleanUpPlan, to: CleanUpFixes): number[] {
  const { strokes, keys } = layer.found.search;
  const all = keys.length > 0 ? keys.map((_, i) => i) : [0];
  const sizes = new Set<number>();
  for (const s of strokes) {
    if (from.leftOut.has(s.id) === to.leftOut.has(s.id)) continue;
    const own = keys.indexOf(s.styleKey);
    // A line every size shares can be in any of their outlines, and so can one that's never been looked at.
    if (own < 0 || outAtFirst.has(s.id)) return all;
    sizes.add(own);
    // One size's line can close another's outline too.
    for (const o of [...layer.outlines, ...layer.atFirst]) if (o.loop.strokeIds.includes(s.id)) sizes.add(o.size);
  }
  for (const [some, others] of [[from.joined, to.joined], [to.joined, from.joined]]) {
    for (const j of some) if (j.layer === place && !others.some((o) => sameJoin(j, o))) sizes.add(j.size);
  }
  return [...sizes];
}

const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);

function distanceToLines(p: Point2D, polylines: Stroke["polylines"]): number {
  let best = Infinity;
  for (const { points, closed } of polylines) {
    for (let i = 0; i + 1 < points.length; i++) best = Math.min(best, pointToSegment(p, points[i], points[i + 1]).distSq);
    if (closed) best = Math.min(best, pointToSegment(p, points[points.length - 1], points[0]).distSq);
  }
  return Math.sqrt(best);
}

/** A line this short (5/8 in) can be one dash of a line drawn dash by dash. */
const DASH = 60;

/** A line on the pattern: the strokes it's drawn in, and where it runs. */
interface WholeLine {
  ids: string[];
  polylines: Stroke["polylines"];
}

/** The whole of a line drawn dash by dash: the dashes that carry straight on from one, both ways. */
function wholeLine(stroke: Stroke, strokes: readonly Stroke[]): WholeLine {
  const isDash = (s: Stroke) => s.polylines.length === 1 && !s.polylines[0].closed && polylineLength(s.polylines[0].points) <= DASH;
  if (!isDash(stroke)) return { ids: [stroke.id], polylines: stroke.polylines };
  const { gapTolerance, perpTolerance } = EDIT_PIECE_OPTIONS.loop;
  const left = new Set(strokes.filter((s) => s !== stroke && s.styleKey === stroke.styleKey && isDash(s)));
  const ids = [stroke.id];
  let run = [...stroke.polylines[0].points].reverse();
  for (const forwards of [true, false]) {
    let points = forwards ? stroke.polylines[0].points : [...stroke.polylines[0].points].reverse();
    run.reverse();
    for (;;) {
      const end = points[points.length - 1];
      const way = endDirection(points, false, 1);
      let next: { stroke: Stroke; points: Point2D[]; gap: number } | null = null;
      for (const s of left) {
        const own = s.polylines[0].points;
        for (const p of [own, [...own].reverse()]) {
          const gap = distance(end, p[0]);
          if (gap > gapTolerance || (next && gap >= next.gap)) continue;
          const onward = endDirection([...p].reverse(), false, 1);
          const aside = Math.abs((p[0].x - end.x) * way.y - (p[0].y - end.y) * way.x);
          // `onward` points back out of the dash's start, so it's opposite when the dash carries on.
          if (aside <= perpTolerance && -(onward.x * way.x + onward.y * way.y) >= 0.85) next = { stroke: s, points: p, gap };
        }
      }
      if (!next) break;
      left.delete(next.stroke);
      ids.push(next.stroke.id);
      points = next.points;
      run = [...run, ...points];
    }
  }
  return { ids, polylines: [{ points: run, closed: false }] };
}

/** Lines this close (1/2 mm) all along are drawn on top of each other. */
const STACKED = 2;
/** The shorter of two stacked lines is at least this much of the longer: a side that only starts out along another line isn't a copy of it. */
const STACKED_SHARE = 0.5;

const lengthOf = ({ polylines }: WholeLine) => polylines.reduce((sum, l) => sum + polylineLength(l.points, l.closed), 0);
const boxOf = (polylines: Stroke["polylines"]) => bboxOf(polylines.flatMap((l) => l.points));
const boxWithin = (a: BBox, b: BBox) => a.minX >= b.minX - STACKED && a.minY >= b.minY - STACKED && a.maxX <= b.maxX + STACKED && a.maxY <= b.maxY + STACKED;

/** Whether two lines are one on top of the other, though one can run on further. */
function areStacked(a: WholeLine, b: WholeLine): boolean {
  const [short, long] = lengthOf(a) <= lengthOf(b) ? [a, b] : [b, a];
  if (lengthOf(short) < lengthOf(long) * STACKED_SHARE) return false;
  return short.polylines.every(({ points, closed }) =>
    samplePolyline(closed ? [...points, points[0]] : points, 32).every((p) => distanceToLines(p, long.polylines) <= STACKED),
  );
}

/**
 * A line and the ones drawn on top of it: a marking can be drawn again in every size, and twice in
 * each. They look like one line, and with only one left out the next would be used in its place.
 */
function withStacked(line: WholeLine, strokes: readonly Stroke[]): string[] {
  const boxes = new Map(strokes.map((s) => [s, boxOf(s.polylines)]));
  const taken = new Set(line.ids);
  // Copies of the copies too, so that the same ones are found from any of them.
  const stack = [line];
  for (const of of stack) {
    const box = boxOf(of.polylines);
    const looked = new Set<string>();
    for (const s of strokes) {
      const b = boxes.get(s)!;
      if (taken.has(s.id) || looked.has(s.id) || !(boxWithin(b, box) || boxWithin(box, b))) continue;
      const other = wholeLine(s, strokes);
      other.ids.forEach((id) => looked.add(id));
      if (!areStacked(of, other)) continue;
      other.ids.forEach((id) => taken.add(id));
      stack.push(other);
    }
  }
  return [...taken];
}

/** A layer's lines, and the ids of those that can be picked: an outline's drawn from them, or they're left out. */
interface LinesToPick {
  search: OutlineSearch;
  canPick: ReadonlySet<string>;
}

/**
 * The line at a point, of those that can be picked: the ids of all of it, and of the lines on top of
 * it. Not those of the sizes `skip` says, which aren't shown.
 */
export function pickLineAt(layers: readonly LinesToPick[], at: Point2D, within: number, skip: ReadonlySet<number>): string[] | null {
  let best: { stroke: Stroke; search: OutlineSearch; off: number } | null = null;
  for (const { search, canPick } of layers) {
    for (const stroke of search.strokes) {
      if (!canPick.has(stroke.id)) continue;
      const off = distanceToLines(at, stroke.polylines);
      if (off <= within && (!best || off < best.off)) best = { stroke, search, off };
    }
  }
  if (!best) return null;
  const { strokes, keys } = best.search;
  return withStacked(wholeLine(best.stroke, strokes), strokes.filter((s) => !skip.has(keys.indexOf(s.styleKey))));
}

/** The nearest of the ends to a point, if it's close. */
export function nearestEnd<T extends { at: Point2D }>(ends: readonly T[], at: Point2D, within: number): T | null {
  const near = ends.filter((e) => distance(e.at, at) <= within).sort((a, b) => distance(a.at, at) - distance(b.at, at));
  return near[0] ?? null;
}

/** The ends of the lines that a loose end could be joined to: any of its own size's, or of the lines every size shares. */
export function endsToJoin({ strokes, keys }: OutlineSearch, { size, at }: { size: number; at: Point2D }): { at: Point2D }[] {
  return strokes
    .filter((s) => keys.length === 0 || s.styleKey === keys[size] || !keys.includes(s.styleKey))
    .flatMap((s) => s.polylines.flatMap((l) => (l.closed ? [] : [{ at: l.points[0] }, { at: l.points[l.points.length - 1] }])))
    .filter((e) => distance(e.at, at) > 1);
}

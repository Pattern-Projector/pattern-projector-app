/**
 * Drawing a piece's outline again as one closed line, from the lines the pattern draws it with
 * (loose, with gaps, drawn twice, or shared by every size). The stretches of those lines that go
 * round the piece are copied, curves and all, and joined up. What the same lines draw besides the
 * outline (a dart, a lengthen line) is found too, so it can be kept.
 */
import type { BridgedGap, Loop, OutlineRun } from "@/lib/pattern-geometry/loops";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import { samplePolyline } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { pathsInLayer } from "./piece-detect";
import { refitPath } from "./refit-curves";
import { paperScope } from "./state";

/** A copied stretch can be this far (pattern units, 96 an inch) from the outline found, which has its curves as straight pieces. */
const COPY_TOLERANCE = 3;
/** ...and this much longer or shorter, as a share of its length. */
const COPY_LENGTH_SLACK = 0.1;
/** Ends this close are one point: 1/96 in. */
const SAME_POINT = 1;
/** Two lines turning more than this (degrees) where they meet make a corner. */
const CORNER_TURN = 20;
/** A corner's lines are carried on by at most this many times the gap between them. */
const CORNER_REACH = 1.5;
/** Two straight lines are one where the point between them is this close to the line through both. */
const STRAIGHT_WITHIN = 0.1;

/** How close (pattern units) a line runs to the outline to be the outline, drawn there or drawn again beside it. */
const ALONG_OUTLINE = 8;

/** An outline drawn again as one line. */
export interface CleanOutline {
  /** Closed, with no style, in the piece's own units. It isn't in the pattern. */
  path: paper.Path;
  /** Where lines didn't meet, and the gap between them was filled in. */
  gaps: BridgedGap[];
  /** How many stretches couldn't be copied from the pattern's lines, and are fitted to the outline found. */
  fitted: number;
  /** The stretches of it no line of the pattern draws, only guessed from the other sizes, each from corner to corner. */
  guessed: paper.Path[];
}

const pointOf = (p: Point2D) => new paperScope!.Point(p.x, p.y);

/** A path's points, its curves as straight pieces a hair from them. A closed one ends where it starts. */
export function flatPoints(path: paper.Path): Point2D[] {
  const flat = path.clone({ insert: false }) as paper.Path;
  flat.flatten(0.05);
  const points = flat.segments.map(({ point }) => ({ x: point.x, y: point.y }));
  // A dot drawn as a closed path has nothing left once it's flattened.
  return path.closed && points.length > 0 ? [...points, points[0]] : points;
}

/** The part of an open path between two places along it. */
function partOf(path: paper.Path, from: number, to: number): paper.Path {
  const part = path.clone({ insert: false }) as paper.Path;
  if (to < part.length) part.splitAt(to)?.remove();
  return from > 0 ? (part.splitAt(from) ?? part) : part;
}

/** A closed path opened at a place along it. */
function openedAt(path: paper.Path, at: number): paper.Path {
  const open = path.clone({ insert: false }) as paper.Path;
  open.splitAt(at);
  return open;
}

/** The point halfway along a run of points. */
function halfway(points: readonly Point2D[]): paper.Point {
  const line = new paperScope!.Path({ segments: points.map(pointOf), insert: false });
  return line.getPointAt(line.length / 2);
}

/**
 * Takes out the places a path goes straight out and back along itself, as a notch drawn as a tick
 * without lifting the pen, and gives each as a line of its own. Ones shorter than `least` are left.
 */
function takeTicks(path: paper.Path, least = 2 * SAME_POINT): paper.Path[] {
  const ticks: paper.Path[] = [];
  for (let i = 1; i < path.segments.length - 1; i++) {
    const [base, tip, back] = [path.segments[i - 1], path.segments[i], path.segments[i + 1]];
    const straight = tip.handleIn.isZero() && tip.handleOut.isZero() && base.handleOut.isZero() && back.handleIn.isZero();
    if (!straight || base.point.getDistance(back.point) > SAME_POINT || tip.point.getDistance(base.point) <= least) continue;
    ticks.push(new paperScope!.Path({ segments: [base.point, tip.point], insert: false }));
    base.handleOut = back.handleOut;
    path.removeSegments(i, i + 2);
    i = Math.max(0, i - 2);
  }
  return ticks;
}

/** A run without its ticks. One that's all tick is the point of a dart, drawn on its own. */
function withoutTicks(run: OutlineRun): OutlineRun {
  const line = new paperScope!.Path({ segments: run.points.map(pointOf), insert: false });
  return takeTicks(line).length > 0 && line.segments.length > 1 ? { ...run, points: flatPoints(line) } : run;
}

/** A stretch of the outline: the part of a line, running the way the outline goes, between two places along it. */
interface Part {
  line: paper.Path;
  from: number;
  to: number;
}

const whole = (line: paper.Path): Part => ({ line, from: 0, to: line.length });

/** The stretch of a path from one end of a run to the other, by way of its middle, or null when the path doesn't go that way. */
function stretchAlong(source: paper.Path, run: OutlineRun): Part | null {
  const { points } = run;
  const [start, middle, end] = [pointOf(points[0]), halfway(points), pointOf(points[points.length - 1])];
  if (!middle) return null;
  const path = source.clone({ insert: false }) as paper.Path;
  // A line that comes back to where it started is closed, as it is to the outline finder.
  if (path.segments.length > 2 && path.firstSegment.point.getDistance(path.lastSegment.point) <= 1.5) path.closed = true;
  const at = (p: paper.Point) => path.getOffsetOf(path.getNearestPoint(p));
  const [a, m, b] = [at(start), at(middle), at(end)];
  if (path.closed) {
    const open = openedAt(path, a);
    const total = open.length;
    const from = (x: number) => (((x - a) % total) + total) % total;
    // Round to where it started: all of it.
    if (start.getDistance(end) <= SAME_POINT && from(m) > SAME_POINT) return whole(open);
    if (from(m) < from(b)) return whole(partOf(open, 0, from(b)));
    const back = partOf(open, from(b), total);
    back.reverse();
    return whole(back);
  }
  if ((m - a) * (b - m) < 0) return null;
  if (a <= b) return { line: path, from: a, to: b };
  path.reverse();
  return { line: path, from: path.length - a, to: path.length - b };
}

/** Whether a stretch is the run it was copied for: near it all along, and about as long. */
function follows(stretch: paper.Path, run: OutlineRun): boolean {
  const line = new paperScope!.Path({ segments: run.points.map(pointOf), insert: false });
  if (Math.abs(stretch.length - line.length) > COPY_LENGTH_SLACK * line.length + 2 * COPY_TOLERANCE) return false;
  return run.points.every((p) => stretch.getNearestPoint(pointOf(p)).getDistance(pointOf(p)) <= COPY_TOLERANCE);
}

/** A run of the outline as a path: copied from the line it follows, or else the run's own points. */
function partFor(run: OutlineRun, sources: readonly paper.Path[]): { part: Part; copied: boolean } {
  let best: Part | null = null;
  let bestOff = Infinity;
  for (const source of sources) {
    if (source.segments.length < 2) continue;
    const part = stretchAlong(source, run);
    const stretch = part && partOf(part.line, part.from, part.to);
    if (!stretch || stretch.segments.length < 2 || !follows(stretch, run)) continue;
    const middle = halfway(run.points);
    const off = stretch.getNearestPoint(middle).getDistance(middle);
    if (off < bestOff) [best, bestOff] = [part, off];
  }
  if (best) return { part: best, copied: true };
  return { part: whole(new paperScope!.Path({ segments: run.points.map(pointOf), insert: false })), copied: false };
}

/**
 * Brings the end of one part and the start of the next together along the lines they're on, where
 * those lines carry on alongside each other (as where pages overlap): there's no gap between them then.
 */
function closeUp(a: Part, b: Part) {
  const [end, start] = [a.line.getPointAt(a.to), b.line.getPointAt(b.from)];
  const gap = end.getDistance(start);
  if (gap <= SAME_POINT) return;
  // Each line's nearest place to the other's end, not far from where its own part stops.
  const onA = a.line.getNearestLocation(start);
  const onB = b.line.getNearestLocation(end);
  const canA = Math.abs(onA.offset - a.to) <= 2 * gap && onA.offset > a.from;
  const canB = Math.abs(onB.offset - b.from) <= 2 * gap && onB.offset < b.to;
  if (canA && onA.distance < gap / 2 && (!canB || onA.distance <= onB.distance)) a.to = onA.offset;
  else if (canB && onB.distance < gap / 2) b.from = onB.offset;
}

/**
 * A run along an item drawn in several paths, cut where it goes from one of them to the next: there's
 * a gap there. Pieces of it on none of the paths are left out.
 */
function cutBetweenPaths(run: OutlineRun, sources: readonly paper.Path[]): OutlineRun[] {
  if (sources.length < 2 || partFor(run, sources).copied) return [run];
  const near = sources.map((s) => distanceToLines([flatPoints(s)], SAME_POINT));
  const runs: OutlineRun[] = [];
  let on = -1;
  for (let i = 0; i + 1 < run.points.length; i++) {
    const [a, b] = [run.points[i], run.points[i + 1]];
    const places = [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b];
    const next = near.findIndex((from) => places.every((p) => from(p) <= SAME_POINT));
    if (next >= 0 && next === on) runs[runs.length - 1].points.push(b);
    else if (next >= 0) runs.push({ strokeId: run.strokeId, points: [a, b] });
    on = next;
  }
  return runs.length > 0 ? runs : [run];
}

/** Where two lines that turn at a gap meet when they're carried on, or null when they run on, or meet too far off. */
function cornerOf(a: paper.Path, b: paper.Path, gap: number): paper.Point | null {
  const [end, start] = [a.lastSegment.point, b.firstSegment.point];
  const [da, db] = [a.getTangentAt(a.length), b.getTangentAt(0)];
  if (!da || !db || Math.abs(da.getDirectedAngle(db)) < CORNER_TURN) return null;
  const cross = da.x * db.y - da.y * db.x;
  if (Math.abs(cross) < 0.2) return null;
  const between = start.subtract(end);
  const along = (between.x * db.y - between.y * db.x) / cross;
  const meet = end.add(da.multiply(along));
  const reach = CORNER_REACH * gap;
  return meet.getDistance(end) <= reach && meet.getDistance(start) <= reach ? meet : null;
}

/** Takes out the points in the middle of a straight line, as where a page cut it in two. */
function straighten(path: paper.Path) {
  for (let i = path.segments.length - 1; i >= 0 && path.segments.length > 3; i--) {
    const s = path.segments[i];
    const [before, after] = [s.previous, s.next];
    if (!before || !after || s.hasHandles() || !before.handleOut.isZero() || !after.handleIn.isZero()) continue;
    const line = new paperScope!.Path.Line({ from: before.point, to: after.point, insert: false });
    const onIt = line.getNearestPoint(s.point);
    // Between the two, not a spike past one of them.
    if (onIt.getDistance(s.point) <= STRAIGHT_WITHIN && !onIt.isClose(before.point, 1e-9) && !onIt.isClose(after.point, 1e-9)) s.remove();
  }
}

/**
 * An outline found (`loop`, see size-outlines.ts) as one closed line. `items` are the pattern's lines by
 * the ids the outline has for them. Null when there's nothing to draw.
 */
export function cleanOutline(loop: Loop, items: ReadonlyMap<string, paper.Item>): CleanOutline | null {
  const scope = paperScope;
  if (!scope || loop.points.length < 3) return null;
  const drawn = (loop.runs ?? []).filter((r) => (r.strokeId !== null || r.guessed) && r.points.length >= 2);
  const runs = drawn.length > 0 ? drawn : [{ strokeId: null, points: [...loop.points, loop.points[0]] }];
  let fitted = 0;
  const stretches = runs.map(withoutTicks).flatMap((run) => {
    const item = run.strokeId === null ? undefined : items.get(run.strokeId);
    const sources = item ? pathsInLayer(item) : [];
    sources.forEach(takeTicks);
    return cutBetweenPaths(run, sources).map((r) => {
      const { part, copied } = partFor(r, sources);
      if (!copied && !r.guessed) fitted++;
      return part;
    });
  });
  if (stretches.length > 1) stretches.forEach((part, i) => closeUp(part, stretches[(i + 1) % stretches.length]));
  const parts = stretches.map(({ line, from, to }) => {
    const part = partOf(line, from, to);
    // Handles past its ends would bend the line across to the next part.
    part.firstSegment.handleIn = new scope.Point(0, 0);
    part.lastSegment.handleOut = new scope.Point(0, 0);
    return part;
  });

  // Each part's end is brought to the next one's start: at a corner where they'd cross, and
  // otherwise straight across.
  const gaps: BridgedGap[] = [];
  const corners: (paper.Point | null)[] = parts.map((part, i) => {
    const next = parts[(i + 1) % parts.length];
    const [a, b] = [part.lastSegment.point, next.firstSegment.point];
    const length = a.getDistance(b);
    if (length <= SAME_POINT) return null;
    gaps.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, length });
    return cornerOf(part, next, length);
  });

  const path = new scope.Path({ insert: false });
  const add = (s: paper.Segment) => {
    const last = path.lastSegment;
    if (last && last.point.getDistance(s.point) <= SAME_POINT) last.handleOut = s.handleOut.clone();
    else path.add(new scope.Segment(s.point, s.handleIn, s.handleOut));
  };
  parts.forEach((part, i) => {
    part.segments.forEach((s, k) => {
      // Points of one line can be close together: only where two lines meet are they one.
      if (k === 0) add(s);
      else path.add(new scope.Segment(s.point, s.handleIn, s.handleOut));
    });
    const corner = corners[i];
    if (corner) path.add(new scope.Segment(corner));
  });
  const [first, last] = [path.firstSegment, path.lastSegment];
  if (path.segments.length > 2 && first.point.getDistance(last.point) <= SAME_POINT) {
    first.handleIn = last.handleIn.clone();
    last.remove();
  }
  path.closed = true;
  // Ticks drawn in dashes: `besideOutlines` keeps those longer than it takes for the outline.
  takeTicks(path, ALONG_OUTLINE);
  straighten(path);
  refitPath(scope, path);
  return { path, gaps, fitted, guessed: runs.filter((r) => r.guessed).flatMap((r) => stretchesOn(path, r.points)) };
}

/** A stretch between corners shorter than this isn't one to point out on its own. */
const LEAST_STRETCH = 12;

/** Where a run of points goes along a closed line, cut at its corners. */
export function stretchesOn(path: paper.Path, points: Point2D[]): paper.Path[] {
  const along = stretchAlong(path, { strokeId: null, points });
  if (!along) return [];
  const parts: paper.Path[] = [];
  let left = partOf(along.line, along.from, along.to);
  for (let i = 1; i < left.segments.length - 1; ) {
    const [before, after] = [left.curves[i - 1], left.curves[i]];
    const turn = Math.abs(before.getTangentAtTime(1).getDirectedAngle(after.getTangentAtTime(0)));
    const at = left.getOffsetOf(left.segments[i].point);
    if (turn < CORNER_TURN || at < LEAST_STRETCH || left.length - at < LEAST_STRETCH) {
      i++;
      continue;
    }
    const rest = left.splitAt(at);
    parts.push(left);
    left = rest;
    i = 1;
  }
  return [...parts, left];
}

/** A line has to run along the outline at least this far to be part of it: a shorter stretch only meets it or crosses it. */
const LEAST_ALONG = 24;
/** What's left of a line is kept back to where it's this close to the outline, so it still meets it. */
const MEETS_OUTLINE = 0.5;
/** How far apart the places along a line are that are looked at. */
const LOOK_EVERY = 2;

/** How far a place is from the nearest of a piece's new outlines, for `besideOutlines`. */
export function fromOutlines(outlines: readonly paper.Path[]): (p: Point2D) => number {
  return distanceToLines(outlines.map(flatPoints), ALONG_OUTLINE);
}

/**
 * What a line draws besides its piece's new outlines (`fromOutline`, see `fromOutlines`), as paths in
 * the piece's own units, not in the pattern. Null when none of the line runs along an outline, so
 * it's left as it is. `drawnTwice` is for a line that isn't one the outline was found from: it's part
 * of it only where it's right on it.
 */
export function besideOutlines(item: paper.Item, fromOutline: (p: Point2D) => number, drawnTwice = false): paper.Path[] | null {
  let touched = false;
  const reach = drawnTwice ? COPY_TOLERANCE : ALONG_OUTLINE;
  const left = pathsInLayer(item).flatMap((path) => {
    const asDrawn = path.clone({ insert: false }) as paper.Path;
    const ticks = takeTicks(path);
    // A short dash is part of the outline when all of it is right on it: a notch isn't.
    if (path.length < LEAST_ALONG) {
      if (samplePolyline(flatPoints(path), 5).some((p) => fromOutline(p) > COPY_TOLERANCE)) return [asDrawn];
      touched = true;
      return ticks;
    }
    const count = Math.max(2, Math.ceil(path.length / LOOK_EVERY));
    const place = (k: number) => (path.length * k) / count;
    const offs = samplePolyline(flatPoints(path), count + 1).map(fromOutline);
    // The stretches along an outline, long enough to be it.
    const on = offs.map(() => false);
    for (let i = 0; i <= count; i++) {
      if (offs[i] > reach) continue;
      let j = i;
      while (j < count && offs[j + 1] <= reach) j++;
      if (place(j) - place(i) >= LEAST_ALONG) on.fill(true, i, j + 1);
      i = j;
    }
    if (!on.includes(true)) return [asDrawn];
    touched = true;
    // Each stretch between them, carried on to where it meets the outline.
    const parts: paper.Path[] = [];
    for (let i = 0; i <= count; i++) {
      if (on[i]) continue;
      let j = i;
      while (j < count && !on[j + 1]) j++;
      let [from, to] = [i, j];
      while (from > 0 && offs[from] > MEETS_OUTLINE && offs[from - 1] < offs[from]) from--;
      while (to < count && offs[to] > MEETS_OUTLINE && offs[to + 1] < offs[to]) to++;
      if (to > from) parts.push(partOf(path.closed ? openedAt(path, 0) : path, place(from), place(to)));
      i = j;
    }
    // On a closed line, the stretch over its first point is one.
    if (path.closed && parts.length > 1 && !on[0] && !on[count]) {
      const tail = parts.pop()!;
      tail.join(parts[0], 0.01);
      parts[0] = tail;
    }
    return [...parts, ...ticks];
  });
  return touched ? left : null;
}

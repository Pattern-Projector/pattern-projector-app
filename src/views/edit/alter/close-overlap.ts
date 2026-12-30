/**
 * Closing a line where two parts of a piece overlap, as when it's shortened. The overlap is taken
 * out: each part's line stops halfway across it, and the two meet there. Where they don't quite
 * line up, as on a slanted seam, the seam is trued.
 */
import paper from "paper";
import { extendedCut } from "./cut-path";
import { smoothAcross } from "./true-up";
import { isGrainPart } from "./utils";

/** How far either side of where two parts meet the seam is trued, in pattern units. */
const TRUE_REACH = 3 * 96;
/** Two parts' lines closer than this where they meet are in line already. */
const IN_LINE = 0.05;
/** A turn sharper than this, in degrees, is a corner or a notch: truing stops short of it. */
const CORNER_TURN = 25;

/** The middle of an overlap: the cut halfway between where the parts either side of it went. */
export function middleOfOverlap(cut: readonly paper.Point[], one: (pt: paper.Point) => paper.Point, other: (pt: paper.Point) => paper.Point): paper.Path {
  return extendedCut(cut.map((pt) => one(pt).add(other(pt)).divide(2)));
}

/** The point of `line` at `offset`, made one if there isn't one there. */
function segmentAt(line: paper.Path, offset: number): paper.Segment | null {
  const at = line.getPointAt(offset);
  const curve = line.getLocationAt(offset)?.curve;
  if (!at || !curve) return null;
  const there = [curve.segment1, curve.segment2].find((s) => s.point.getDistance(at) < 1e-6);
  return there ?? line.divideAt(offset);
}

/** Whether a line turns a corner between two points on it: from the way it comes into `last` to the way it leaves `first`. */
function isCornerBetween(last: paper.Segment, first: paper.Segment): boolean {
  let into = last.previous?.curve;
  let out = first.curve;
  // Two points at the same place have no direction.
  while (into && into.length < 1e-6 && into.segment1 !== first) into = into.previous;
  while (out && out.length < 1e-6 && out.segment2 !== last) out = out.next;
  return !!into && !!out && Math.abs(into.getTangentAtTime(1).getDirectedAngle(out.getTangentAtTime(0))) > CORNER_TURN;
}

/** How far a line goes from a point on it, one way, without turning a corner: no more than `most`. */
function straightRun(from: paper.Segment, way: "next" | "previous", most: number): number {
  let run = 0;
  let heading: paper.Point | null = null;
  for (let seg = from; run < most && seg[way] && (run === 0 || seg !== from); seg = seg[way]) {
    const curve = way === "next" ? seg.curve : seg[way].curve;
    // Two points at the same place have no direction, and can have a corner between them.
    if (!curve || curve.length < 1e-6) continue;
    const [start, end] = way === "next" ? [0, 1] : [1, 0];
    if (heading && Math.abs(heading.getDirectedAngle(curve.getTangentAtTime(start))) > CORNER_TURN) break;
    heading = curve.getTangentAtTime(end);
    run += curve.length;
  }
  return Math.min(run, most);
}

/** The way a line heads out from one of its ends. */
function wayOut(line: paper.Path, atEnd: boolean): paper.Point {
  return atEnd ? line.getTangentAt(line.length) : line.getTangentAt(0).multiply(-1);
}

/** Two lines' ends this close are the same place. */
const TOUCHING = 1;

/**
 * Joins on the line that carries on from one end of `line`, as where a seam is drawn in pieces or
 * cut at a page's edge. Its points are moved over, not copied. Returns the line that was joined on
 * (`line` itself, if its own ends meet), or null.
 */
function joinNext(line: paper.Path, atEnd: boolean): paper.Path | null {
  if (line.closed || line.length < 1e-6) return null;
  const end = atEnd ? line.lastSegment : line.firstSegment;
  const way = wayOut(line, atEnd);
  const touches = (seg: paper.Segment) => seg.point.getDistance(end.point) < TOUCHING;
  const own = atEnd ? line.firstSegment : line.lastSegment;
  if (line.segments.length > 2 && touches(own)) {
    line.firstSegment.handleIn = line.lastSegment.handleIn;
    line.lastSegment.remove();
    line.closed = true;
    return line;
  }
  const colour = line.strokeColor?.toCSS(true);
  // The one that carries on straightest, when more than one starts there (a notch, say).
  const next = (line.parent?.children ?? [])
    .filter((item): item is paper.Path => item instanceof paper.Path && item !== line && !item.closed && item.visible && !item.data?.isHelper && !item.data?.isNotch && !isGrainPart(item))
    .filter((other) => other.length > 1e-6 && other.strokeColor?.toCSS(true) === colour)
    .flatMap((other) => [true, false].filter((last) => touches(last ? other.lastSegment : other.firstSegment)).map((last) => ({ other, last, turn: way.dot(wayOut(other, last)) })))
    .sort((a, b) => a.turn - b.turn)[0];
  if (!next) return null;
  const { other, last } = next;
  if (last === atEnd) other.reverse();
  const segments = other.removeSegments();
  other.remove();
  if (atEnd) {
    end.handleOut = segments.shift()!.handleOut;
    line.addSegments(segments);
  } else {
    end.handleIn = segments.pop()!.handleIn;
    line.insertSegments(0, segments);
  }
  return other;
}

/** Parts a joined line again at `at`, so the piece is drawn in as many lines as it was. `other` is the part that was joined on, at the line's end or its start. */
function partAgain(line: paper.Path, at: paper.Point, other: paper.Path, atEnd: boolean) {
  const rest = line.splitAt(line.getNearestLocation(at));
  if (!rest || rest === line) return;
  const part = atEnd ? rest : line;
  const kept = atEnd ? line : rest;
  [kept.style, kept.data] = [line.style, line.data];
  [part.style, part.data] = [other.style, other.data];
}

/**
 * Takes the overlap out of a line between `a` and `b`, the two points it opened into at the cut,
 * by `middle` (see `middleOfOverlap`), and trues it there if `trued`. Where the parts moved away
 * from each other, the line is left as it is.
 */
export function closeOverlap(a: paper.Segment, b: paper.Segment, middle: paper.Path, trued: boolean) {
  let joined: { other: paper.Path; atEnd: boolean } | null = null;
  for (;;) {
    // Its line can be joined to another, or turned round, since it was cut.
    const line = a.path;
    if (!line || b.path !== line) return;
    const [end, start] = a.next === b ? [a, b] : [b, a];
    if (end.next !== start) return;
    const len = line.length;
    const wrap = (d: number) => (line.closed ? ((d % len) + len) % len : d);
    const [from, to] = [end.location.offset, start.location.offset];
    // Not the piece's other edge: only as far back as an overlap reaches on a seam that slants a lot.
    const reach = Math.min(end.point.getDistance(start.point) * 4, line.closed ? len / 3 : Infinity);
    const crossings = line.getIntersections(middle).map((c) => c.offset);
    const back = crossings.map((c) => wrap(from - c)).filter((d) => d > 1e-3 && d <= reach);
    const on = crossings.map((c) => wrap(c - to)).filter((d) => d > 1e-3 && d <= reach);
    let meet: paper.Point | null;
    if (back.length > 0 && on.length > 0) {
      const last = segmentAt(line, wrap(from - Math.min(...back)));
      const first = segmentAt(line, wrap(to + Math.min(...on)));
      if (!last || !first || last === first) return;
      meet = joinAcross(line, last, first, trued);
    } else {
      // Parts of a closed line moved away from each other.
      if (line.closed) return;
      // The overlap can run past the end of this line, onto the next one.
      const atEnd = !(back.length === 0 && from < reach);
      const other = !atEnd || (on.length === 0 && len - to < reach) ? joinNext(line, atEnd) : null;
      if (other) {
        joined = { other, atEnd };
        continue;
      }
      // One with no more to it, such as a dash, just meets halfway.
      meet = end.point.add(start.point).divide(2);
      end.point = meet;
      end.handleOut = start.handleOut;
      start.remove();
    }
    if (joined) partAgain(line, meet, joined.other, joined.atEnd);
    return;
  }
}

/** Takes out what's between `last` and `first` on a line, and has them meet. Returns where. */
function joinAcross(line: paper.Path, last: paper.Segment, first: paper.Segment, trued: boolean): paper.Point {
  while (last.next && last.next !== first) last.next.remove();
  last.handleOut = new paper.Point(0, 0);
  first.handleIn = new paper.Point(0, 0);
  const gap = last.point.getDistance(first.point);
  const run = trued && gap > IN_LINE && !isCornerBetween(last, first) ? Math.min(straightRun(last, "previous", TRUE_REACH), straightRun(first, "next", TRUE_REACH)) : 0;
  const meet = last.point.add(first.point).divide(2);
  // Half the step between them is part of the stretch too. It stops just short of a corner.
  if (run > gap && smoothAcross(line, meet, run + gap / 2 - 0.5)) return meet;
  last.point = meet;
  last.handleOut = first.handleOut;
  first.remove();
  return meet;
}

/**
 * Closing a line where two parts of a piece overlap, as when it's shortened. The overlap is taken
 * out: each part's line stops halfway across it, and the two meet there. Where they don't quite
 * line up, as on a slanted seam, the seam is trued.
 */
import paper from "paper";
import { extendedCut } from "./cut-path";
import { bendBetween, overlapsAt, TOUCHING, trueSeam } from "./true-up";
import { isGrainPart } from "./utils";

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

/** The way a line heads out from one of its ends. */
function wayOut(line: paper.Path, atEnd: boolean): paper.Point {
  return atEnd ? line.getTangentAt(line.length) : line.getTangentAt(0).multiply(-1);
}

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
 * by `middle` (see `middleOfOverlap`), and trues it there: `turned` is how far the parts turned
 * from each other, in degrees, or null not to true it. Where the parts moved away from each other, the
 * line is left as it is.
 */
export function closeOverlap(a: paper.Segment, b: paper.Segment, middle: paper.Path, turned: number | null, keep?: paper.Segment[]) {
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
      // A curve in what goes is part of how the two parts turn where they meet. A corner in it isn't.
      meet = joinAcross(last, first, turned === null ? null : turned + bendBetween(last, end) + bendBetween(start, first), keep);
    } else {
      if (line.closed) {
        // One part's seam stops at a corner before the middle, and the other's goes on past it: they meet at the corner.
        if (back.length !== on.length && overlapsAt(end, start)) meetAtShortEnd(end, start, back.length === 0);
        // Otherwise the parts moved away from each other.
        return;
      }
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

/** Has two parts that overlap meet where the shorter one's seam ends (`end`'s, or `start`'s), by taking out as much of the other's as goes past it. */
function meetAtShortEnd(end: paper.Segment, start: paper.Segment, endIsShort: boolean) {
  const [short, long] = endIsShort ? [end, start] : [start, end];
  const line = long.path;
  const over = long.point.getDistance(short.point);
  let nearest: { offset: number; d: number } | null = null;
  // Along the longer one, from where it was cut, as far as the overlap goes and a little more.
  for (let seg = long, gone = 0; gone < over * 1.5; ) {
    const curve = endIsShort ? seg.curve : seg.previous.curve;
    const at = curve.getNearestLocation(short.point);
    if (!nearest || at.distance < nearest.d) nearest = { offset: at.offset, d: at.distance };
    gone += curve.length;
    seg = endIsShort ? seg.next : seg.previous;
    if (seg === short) break;
  }
  // Only where it does go past it.
  if (!nearest || nearest.d > over / 4) return;
  const meet = segmentAt(line, nearest.offset);
  if (!meet || meet === short || meet === long) return;
  if (endIsShort) while (short.next !== meet) short.next.remove();
  else while (meet.next !== short) meet.next.remove();
  short[endIsShort ? "handleOut" : "handleIn"] = meet[endIsShort ? "handleOut" : "handleIn"];
  meet.remove();
}

/** Takes out what's between `last` and `first` on a line, and has them meet. Returns where. */
function joinAcross(last: paper.Segment, first: paper.Segment, turned: number | null, keep?: paper.Segment[]): paper.Point {
  while (last.next && last.next !== first) last.next.remove();
  last.handleOut = new paper.Point(0, 0);
  first.handleIn = new paper.Point(0, 0);
  const meet = last.point.add(first.point).divide(2);
  if (turned !== null && trueSeam(last, first, turned, keep)) return meet;
  last.point = meet;
  last.handleOut = first.handleOut;
  first.remove();
  return meet;
}

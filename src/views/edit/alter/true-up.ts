/**
 * Truing seams after a spread, as it's done by hand: a stretch of a line is drawn again as one
 * smooth curve (across a gap, or over a peak where two parts meet), or laid over with another
 * line (a cap as it was). A stretch runs between two points on the line, the way round that
 * passes a third.
 */
import paper from "paper";
import { ownStyleKeyOf } from "@/views/edit/engine/size-outlines";

interface Stretch {
  /** Where it starts and how long it is, along the line; backwards when it runs against it. */
  from: number;
  length: number;
  backwards: boolean;
}

/** Whether a line shows on its piece: not in a size that's turned off. The piece itself can be hidden (as it was, under the change). */
function shownOnPiece(item: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur !== item.layer; cur = cur.parent) if (!cur.visible) return false;
  return true;
}

/** Ends of two lines this close (half a millimetre) are the same place. */
export const TOUCHING = 2;

/** The way a line heads out from its end nearest `at`. */
function headingOut(line: paper.Path, at: paper.Point): { end: paper.Point; way: paper.Point } {
  const first = line.firstSegment.point.getDistance(at) <= line.lastSegment.point.getDistance(at);
  return first ? { end: line.firstSegment.point, way: line.getTangentAt(0).multiply(-1) } : { end: line.lastSegment.point, way: line.getTangentAt(line.length) };
}

/** Adds `other` on at one end of `path` (its last end, or its first), the right way round: across the gap if there is one. */
function attach(path: paper.Path, other: paper.Path, atEnd: boolean) {
  const end = atEnd ? path.lastSegment : path.firstSegment;
  const piece = other.clone({ insert: false }) as paper.Path;
  // Turned so it starts where `path` ends, or ends where `path` starts.
  const startsNear = piece.firstSegment.point.getDistance(end.point) <= piece.lastSegment.point.getDistance(end.point);
  if (startsNear !== atEnd) piece.reverse();
  const segments = piece.removeSegments();
  const touching = atEnd ? segments[0] : segments[segments.length - 1];
  if (touching.point.getDistance(end.point) < TOUCHING) {
    if (atEnd) end.handleOut = segments.shift()!.handleOut;
    else end.handleIn = segments.pop()!.handleIn;
  }
  if (atEnd) path.addSegments(segments);
  else path.insertSegments(0, segments);
  closeUp(path);
}

/** How near the ends of two pieces of one seam are: a seam is often broken at a notch. */
const CHAIN_REACH = 24;
/** How far a piece can turn from the one before (cos 45°). */
const CHAIN_TURN = Math.SQRT1_2;

/**
 * `line` as one line with the lines that carry on from its ends, as a copy, and the lines it's
 * made of. A seam is often drawn in pieces (a cap in two halves, broken at its notch, or cut at
 * the page edges), and it's smoothed and measured as one. A piece carries on when its end is
 * near, it's in the same colour and shows, and it heads the same way: a notch or a line across
 * the seam doesn't, nor does a line on another pattern layer, which could be another size's.
 * Of two that do, it's the one drawn in the same dashes. A line that goes round the piece by itself
 * is whole already: what carries on from its ends is another size's.
 */
function chainOf(line: paper.Path, lines: paper.Path[]): { path: paper.Path; used: paper.Path[] } {
  const path = line.clone({ insert: false }) as paper.Path;
  const used = [line];
  const colour = (p: paper.Path) => p.strokeColor?.toCSS(true) ?? "";
  const rest = lines.filter((l) => l !== line && !l.closed && l.length >= 10 && l.parent === line.parent && l.data?.layer === line.data?.layer && colour(l) === colour(line) && shownOnPiece(l));
  if (line.length > CHAIN_REACH * 8 && line.firstSegment.point.getDistance(line.lastSegment.point) < CHAIN_REACH) return { path, used };
  const look = ownStyleKeyOf(line);
  const next = (): { other: paper.Path; atEnd: boolean } | null => {
    let best: { other: paper.Path; atEnd: boolean; d: number } | null = null;
    for (const atEnd of [false, true]) {
      const end = atEnd ? path.lastSegment.point : path.firstSegment.point;
      const out = headingOut(path, end);
      for (const other of rest) {
        if (used.includes(other)) continue;
        const theirs = headingOut(other, end);
        const gap = theirs.end.getDistance(end);
        if (gap > CHAIN_REACH) continue;
        // Further than any line drawn like it.
        const d = gap + (ownStyleKeyOf(other) === look ? 0 : CHAIN_REACH);
        if (best && d >= best.d) continue;
        // Their end is ahead of ours, and they head on the same way.
        const ahead = gap < TOUCHING || theirs.end.subtract(end).normalize().dot(out.way) > CHAIN_TURN;
        if (ahead && theirs.way.multiply(-1).dot(out.way) > CHAIN_TURN) best = { other, atEnd, d };
      }
    }
    return best;
  };
  for (let found = next(); found && !path.closed; found = next()) {
    attach(path, found.other, found.atEnd);
    used.push(found.other);
  }
  return { path, used };
}

/**
 * The seam at `pt` (within half an inch) as one line, with the pieces it's drawn in joined (a cap
 * drawn in two halves, broken at its notch). It starts from the line nearest `pt` that shows (the
 * longest, of lines as near), so not a notch or a line across it. On the piece being changed
 * (`inPlace`) the pieces are swapped for it; otherwise it's a copy.
 */
export function seamNear(lines: paper.Path[], pt: paper.Point, inPlace = false): paper.Path | null {
  // A line with no points, as some patterns have, isn't near anything.
  const distance = (line: paper.Path) => line.getNearestPoint(pt)?.getDistance(pt) ?? Infinity;
  const line = lines
    .filter((l) => shownOnPiece(l) && distance(l) < 48)
    .sort((a, b) => Math.round(distance(a) / 2) - Math.round(distance(b) / 2) || b.length - a.length)[0];
  if (!line) return null;
  const { path, used } = chainOf(line, lines);
  if (!inPlace) return path;
  if (used.length === 1) return line;
  path.insertAbove(line);
  used.forEach((u) => u.remove());
  return path;
}

/** The stretch of `path` from the point nearest `from` to the one nearest `to`, passing nearest `through`. */
function stretchOf(path: paper.Path, from: paper.Point, through: paper.Point, to: paper.Point): Stretch | null {
  const at = (p: paper.Point) => path.getNearestLocation(p)?.offset ?? null;
  const [a, m, b] = [at(from), at(through), at(to)];
  if (a === null || m === null || b === null || Math.abs(a - b) < 1e-6) return null;
  const len = path.length;
  if (path.closed) {
    const ahead = (x: number, y: number) => (y - x + len) % len;
    return ahead(a, m) < ahead(a, b) ? { from: a, length: ahead(a, b), backwards: false } : { from: a, length: ahead(b, a), backwards: true };
  }
  if ((a - m) * (m - b) < 0) return null;
  return { from: a, length: Math.abs(b - a), backwards: b < a };
}

/** A distance along a line, brought round onto it when it's closed. */
function offsetOn(path: paper.Path, d: number): number {
  const len = path.length;
  return path.closed ? ((d % len) + len) % len : Math.min(len, Math.max(0, d));
}

/** The point `d` along a stretch. */
function pointOn(path: paper.Path, s: Stretch, d: number): paper.Point {
  return path.getPointAt(offsetOn(path, s.from + (s.backwards ? -d : d)));
}

/** How long a line is from `from` to `to`, passing `through`; null if it can't be told. */
export function lengthAlong(path: paper.Path, from: paper.Point, through: paper.Point, to: paper.Point): number | null {
  return stretchOf(path, from, through, to)?.length ?? null;
}

/** Places about `step` apart along a line from `from` to `to`, passing `through`, both ends with them; null if it can't be told. */
export function placesAlong(path: paper.Path, from: paper.Point, through: paper.Point, to: paper.Point, step: number): paper.Point[] | null {
  const s = stretchOf(path, from, through, to);
  if (!s) return null;
  const n = Math.max(4, Math.ceil(s.length / step));
  return Array.from({ length: n + 1 }, (_, i) => pointOn(path, s, (s.length * i) / n));
}

/** The point of `path` at `pt`, made one if there isn't one there. */
export function pointAt(path: paper.Path, pt: paper.Point): paper.Segment | null {
  const near = path.segments.find((s) => s.point.getDistance(pt) < 0.01);
  if (near) return near;
  const loc = path.getNearestLocation(pt);
  return loc ? (path.divideAt(loc) ?? null) : null;
}

/**
 * Puts `line` (which runs from `from` to `to`) in place of the stretch of `path` between them that
 * passes `through`. Returns whether it was.
 */
export function replaceStretch(path: paper.Path, from: paper.Point, through: paper.Point, to: paper.Point, line: paper.Path): boolean {
  const s = stretchOf(path, from, through, to);
  if (!s || line.segments.length < 2) return false;
  // Points at both ends, then the stretch running forwards along the path from `start`.
  const a = pointAt(path, pointOn(path, s, 0));
  const b = pointAt(path, pointOn(path, s, s.length));
  if (!a || !b || a === b) return false;
  const [startSeg, endSeg] = s.backwards ? [b, a] : [a, b];
  const rep = s.backwards ? (line.clone({ insert: false }) as paper.Path) : line;
  if (s.backwards) rep.reverse();
  let start = startSeg.index;
  let end = endSeg.index;
  if (path.closed && start > end) {
    // So the stretch doesn't run over the path's first point: start the path at `start`.
    const segs = path.removeSegments();
    path.addSegments([...segs.slice(start), ...segs.slice(0, start)]);
    end = (end - start + segs.length) % segs.length;
    start = 0;
  }
  if (end <= start) return false;
  path.removeSegments(start + 1, end);
  path.insertSegments(start + 1, rep.segments.slice(1, -1).map((seg) => seg.clone()));
  path.segments[start].handleOut = rep.firstSegment.handleOut.clone();
  path.segments[start + rep.segments.length - 1].handleIn = rep.lastSegment.handleIn.clone();
  return true;
}

/** The smooth curve from one place on a line to another, leaving it at each end the way it was going (a straight line stays straight). */
function smoothBetween(path: paper.Path, from: number, to: number): paper.Path | null {
  const [p0, p1] = [path.getPointAt(from), path.getPointAt(to)];
  const [t0, t1] = [path.getTangentAt(from), path.getTangentAt(to)];
  if (!p0 || !p1 || !t0 || !t1) return null;
  const third = p0.getDistance(p1) / 3;
  if (third < 0.01) return null;
  // The curve heads off each end the way the line was going, towards where those two directions
  // meet (as near a round curve as one piece can be); straight across when they don't meet ahead.
  let [out0, in1] = [t0.multiply(third), t1.multiply(-third)];
  const cross = t0.x * t1.y - t0.y * t1.x;
  if (Math.abs(cross) > 1e-6) {
    const gap = p1.subtract(p0);
    const along = (gap.x * t1.y - gap.y * t1.x) / cross;
    const meet = p0.add(t0.multiply(along));
    if (along > 0 && meet.subtract(p1).dot(t1) < 0) [out0, in1] = [meet.subtract(p0).multiply(2 / 3), meet.subtract(p1).multiply(2 / 3)];
  }
  const none = new paper.Point(0, 0);
  return new paper.Path({ segments: [new paper.Segment(p0, none, out0), new paper.Segment(p1, in1, none)], insert: false });
}

/** The parts of its reach a smoothed stretch can go to on each side, furthest first. */
const REACH_PARTS = [1, 0.7, 0.5, 0.35, 0.25, 0.18];

/** How tightly a line bends where it bends most between two places along it, in degrees for each unit. */
function tightest(line: paper.Path, from: number, to: number): number {
  const step = (to - from) / 16;
  if (step < 0.01) return 0;
  const ways = Array.from({ length: 17 }, (_, i) => line.getTangentAt(offsetOn(line, from + step * i)));
  return Math.max(...ways.slice(1).map((way, i) => turnBetween(ways[i], way))) / step;
}

/** The same for one smooth curve, measured at points along it, so a short sharp bend in a long curve isn't missed. */
function tightestOf(curve: paper.Curve): number {
  const bends = Array.from({ length: 17 }, (_, i) => Math.abs(curve.getCurvatureAtTime(i / 16)));
  return (Math.max(...bends) * 180) / Math.PI;
}

/**
 * Smooths `path` across the stretch from `from` to `to` along it, going up to `reach` before and after it, and
 * more than `least`: it's drawn again as one smooth curve. Each side stops where the seam comes out
 * gentlest: a line that bends more on one side would be pointed there if both went as far.
 */
function smoothAcross(path: paper.Path, from: number, to: number, reach: [number, number], least: number): boolean {
  const [befores, afters] = reach.map((r) => REACH_PARTS.map((part) => r * part).filter((d) => d > least));
  // What's left as it was, beside a curve that stops short, counts too.
  const leftBefore = befores.map((d) => tightest(path, from - reach[0], from - d));
  const leftAfter = afters.map((d) => tightest(path, to + d, to + reach[1]));
  let best: { curve: paper.Path; bend: number } | null = null;
  befores.forEach((before, i) =>
    afters.forEach((after, j) => {
      const curve = smoothBetween(path, offsetOn(path, from - before), offsetOn(path, to + after));
      if (!curve) return;
      const bend = Math.max(tightestOf(curve.firstCurve), leftBefore[i], leftAfter[j]);
      if (!best || bend < best.bend * 0.8) best = { curve, bend };
    }),
  );
  const curve = (best as { curve: paper.Path } | null)?.curve;
  if (!curve) return false;
  return replaceStretch(path, curve.firstSegment.point, path.getPointAt(offsetOn(path, (from + to) / 2)), curve.lastSegment.point, curve);
}

/** How far either side of where two parts meet a seam is trued, in pattern units. */
const TRUE_REACH = 3 * 96;
/** A turn sharper than this, in degrees, is a corner or a notch of the piece, not part of a seam. */
export const CORNER_TURN = 25;
/** Two parts' lines closer than this where they meet are in line already. */
const IN_LINE = 0.05;
/** How many places along a curve its turn is measured at. */
const TURN_STEPS = 8;

/** How many degrees apart two directions are. */
const turnBetween = (a: paper.Point, b: paper.Point) => Math.abs(a.getDirectedAngle(b));

/** The first curve with any length, one way along a line from `from`. Two points at the same place have no direction. */
function curveFrom(from: paper.Segment, way: "next" | "previous"): paper.Curve | null {
  let seg: paper.Segment | null = from;
  do {
    const curve: paper.Curve | undefined = way === "next" ? seg.curve : seg.previous?.curve;
    if (curve && curve.length > 1e-6) return curve;
    seg = seg[way];
  } while (seg && seg !== from);
  return null;
}

/**
 * How far a seam goes from a point on it, one way: to where it has turned as much as a corner does
 * (at one, or little by little round a curve), a point in `keep`, or the end of the line. No more than TRUE_REACH.
 */
function seamRun(from: paper.Segment, way: "next" | "previous", keep: paper.Segment[]): number {
  let run = 0;
  let heading: paper.Point | null = null;
  for (let seg = from; run < TRUE_REACH && seg[way] && (run === 0 || seg !== from); seg = seg[way]) {
    if (seg !== from && keep.includes(seg)) return run;
    const curve = way === "next" ? seg.curve : seg.previous.curve;
    if (!curve || curve.length < 1e-6) continue;
    const timeAt = (part: number) => (way === "next" ? part : 1 - part);
    heading ??= curve.getTangentAtTime(timeAt(0));
    const isPast = (part: number) => turnBetween(heading!, curve.getTangentAtTime(timeAt(part))) > CORNER_TURN;
    if (isPast(0)) return run;
    const past = Array.from({ length: TURN_STEPS }, (_, i) => (i + 1) / TURN_STEPS).find(isPast);
    if (past !== undefined) {
      // Where along the curve it has turned that much.
      let [low, high] = [past - 1 / TURN_STEPS, past];
      for (let i = 0; i < 12; i++) {
        const mid = (low + high) / 2;
        if (isPast(mid)) high = mid;
        else low = mid;
      }
      const offset = curve.getOffsetAtTime(timeAt(low));
      return Math.min(run + (way === "next" ? offset : curve.length - offset), TRUE_REACH);
    }
    run += curve.length;
  }
  return Math.min(run, TRUE_REACH);
}

/** How far a line bends round its curves from one of its points on to another, in degrees. Not at its corners. */
export function bendBetween(from: paper.Segment, to: paper.Segment): number {
  let bend = 0;
  let heading: paper.Point | null = null;
  const add = (tangent: paper.Point) => {
    const turn = heading ? turnBetween(heading, tangent) : 0;
    if (turn <= CORNER_TURN) bend += turn;
    heading = tangent;
  };
  for (let seg = from; seg !== to && seg.next; seg = seg.next) {
    if (seg.curve.length < 1e-6) continue;
    for (let i = 0; i <= TURN_STEPS; i++) add(seg.curve.getTangentAtTime(i / TURN_STEPS));
  }
  return bend;
}

/** Whether two parts' lines overlap where they meet: the second starts back behind where the first ends. */
export function overlapsAt(last: paper.Segment, first: paper.Segment): boolean {
  const into = curveFrom(last, "previous")?.getTangentAtTime(1);
  return !into || first.point.subtract(last.point).dot(into) < 0;
}

/** How far each side of where two parts meet a notch drawn into the line can go, along the line. */
const NOTCH = 36;

/** The last corner within NOTCH of a point on a line, one way: the far end of a notch there. The point itself, without one. */
function pastNotch(from: paper.Segment, way: "next" | "previous", keep: paper.Segment[]): paper.Segment {
  let past = from;
  let gone = 0;
  let heading: paper.Point | null = null;
  for (let seg = from; seg[way] && (seg === from ? gone === 0 : !keep.includes(seg)); seg = seg[way]) {
    const curve = way === "next" ? seg.curve : seg.previous.curve;
    if (!curve || curve.length < 1e-6) continue;
    const [start, end] = way === "next" ? [0, 1] : [1, 0];
    if (heading && turnBetween(heading, curve.getTangentAtTime(start)) > CORNER_TURN) past = seg;
    heading = curve.getTangentAtTime(end);
    gone += curve.length;
    if (gone > NOTCH) break;
  }
  return past;
}

/** Closes a line whose own ends are at the same place, so it carries on past them. Returns whether it did. */
export function closeUp(line: paper.Path): boolean {
  const [first, last] = [line.firstSegment, line.lastSegment];
  if (line.closed || line.segments.length < 3 || line.length < TOUCHING * 8 || first.point.getDistance(last.point) >= TOUCHING) return false;
  first.handleIn = last.handleIn;
  last.remove();
  line.closed = true;
  return true;
}

/** How a seam goes into `last` and out of `first`, and how far to one side `first` starts. Null at a line's end. */
function joint(last: paper.Segment, first: paper.Segment): { turn: number; step: number } | null {
  const into = curveFrom(last, "previous")?.getTangentAtTime(1);
  const out = curveFrom(first, "next")?.getTangentAtTime(0);
  if (!into || !out) return null;
  const across = first.point.subtract(last.point);
  return { turn: turnBetween(into, out), step: Math.abs(into.x * across.y - into.y * across.x) };
}

/**
 * Trues a seam where two parts of a piece meet, for every alteration: it's drawn again as one smooth
 * curve there. `last` and `first` are the two parts' ends, in the order the line runs, or one
 * point for both. `turned` is how far the parts turned from each other, in degrees: a turn that's sharper
 * than that explains is a corner of the piece, and stays one. It stops short of corners, and of
 * the points in `keep`, but goes over a notch drawn right where the parts meet. Returns whether it was
 * trued: not when the parts are in line already.
 */
export function trueSeam(last: paper.Segment, first: paper.Segment, turned: number, keep: paper.Segment[] = []): boolean {
  const most = CORNER_TURN + Math.abs(turned);
  let [from, to] = [last, first];
  let at = joint(from, to);
  if (!at || (at.step <= IN_LINE && Math.abs(turned) < 0.1)) return false;
  // Past a notch, if the seam carries on the same way on the other side of it.
  const [past, next] = [pastNotch(last, "previous", keep), pastNotch(first, "next", keep)];
  const beyond = past !== last || next !== first ? joint(past, next) : null;
  if (beyond && beyond.turn <= most) [from, to, at] = [past, next, beyond];
  if (at.turn > most) return false;
  const [before, after] = [seamRun(from, "previous", keep), seamRun(to, "next", keep)].map((run) => run - 0.5);
  const least = Math.max(at.step, 1);
  if (Math.min(before, after) <= least) return false;
  // What's between them is part of the stretch too. It stops just short of a corner.
  const start = from.location.offset;
  return smoothAcross(from.path, start, start + stretchBetween(from.path, from, to), [before, after], least);
}

/** How long a line is from one of its points on to another. */
function stretchBetween(line: paper.Path, from: paper.Segment, to: paper.Segment): number {
  if (from === to) return 0;
  const by = to.location.offset - from.location.offset;
  return by < 0 ? by + line.length : by;
}

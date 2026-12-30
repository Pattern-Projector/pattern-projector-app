/**
 * Truing seams after a spread, as it's done by hand: a stretch of a line is drawn again as one
 * smooth curve (across a gap, or over a peak where two parts meet), or laid over with another
 * line (a cap as it was). A stretch runs between two points on the line, the way round that
 * passes a third.
 */
import paper from "paper";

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
  if (touching.point.getDistance(end.point) < 1) {
    if (atEnd) end.handleOut = segments.shift()!.handleOut;
    else end.handleIn = segments.pop()!.handleIn;
  }
  if (atEnd) path.addSegments(segments);
  else path.insertSegments(0, segments);
  if (path.segments.length > 2 && path.firstSegment.point.getDistance(path.lastSegment.point) < 1) {
    path.firstSegment.handleIn = path.lastSegment.handleIn;
    path.lastSegment.remove();
    path.closed = true;
  }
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
 * the seam doesn't.
 */
function chainOf(line: paper.Path, lines: paper.Path[]): { path: paper.Path; used: paper.Path[] } {
  const path = line.clone({ insert: false }) as paper.Path;
  const used = [line];
  const colour = (p: paper.Path) => p.strokeColor?.toCSS(true) ?? "";
  const rest = lines.filter((l) => l !== line && !l.closed && l.length >= 10 && l.parent === line.parent && colour(l) === colour(line) && shownOnPiece(l));
  const next = (): { other: paper.Path; atEnd: boolean } | null => {
    let best: { other: paper.Path; atEnd: boolean; d: number } | null = null;
    for (const atEnd of [false, true]) {
      const end = atEnd ? path.lastSegment.point : path.firstSegment.point;
      const out = headingOut(path, end);
      for (const other of rest) {
        if (used.includes(other)) continue;
        const theirs = headingOut(other, end);
        const d = theirs.end.getDistance(end);
        if (d > CHAIN_REACH || (best && d >= best.d)) continue;
        // Their end is ahead of ours, and they head on the same way.
        const ahead = d < 1 || theirs.end.subtract(end).normalize().dot(out.way) > CHAIN_TURN;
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

/** The point `d` along a stretch. */
function pointOn(path: paper.Path, s: Stretch, d: number): paper.Point {
  const len = path.length;
  const o = s.from + (s.backwards ? -d : d);
  return path.getPointAt(path.closed ? ((o % len) + len) % len : Math.min(len, Math.max(0, o)));
}

/** How long a line is from `from` to `to`, passing `through`; null if it can't be told. */
export function lengthAlong(path: paper.Path, from: paper.Point, through: paper.Point, to: paper.Point): number | null {
  return stretchOf(path, from, through, to)?.length ?? null;
}

/**
 * Points along the line from `from` to `to` (passing `middle`) in two halves, `count` + 1 each:
 * from `from` to `middle`, and from `middle` to `to`.
 */
export function halvesAlong(path: paper.Path, from: paper.Point, middle: paper.Point, to: paper.Point, count: number): [paper.Point[], paper.Point[]] | null {
  const s = stretchOf(path, from, middle, to);
  const m = path.getNearestLocation(middle)?.offset;
  if (!s || m === undefined) return null;
  const len = path.length;
  const raw = s.backwards ? s.from - m : m - s.from;
  const dm = path.closed ? ((raw % len) + len) % len : Math.abs(raw);
  const steps = (a: number, b: number) => Array.from({ length: count + 1 }, (_, i) => pointOn(path, s, a + ((b - a) * i) / count));
  return [steps(0, dm), steps(dm, s.length)];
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

/**
 * Smooths `path` across `at`, `reach` either side of it: that stretch is drawn again as one smooth
 * curve, leaving the line at each end the way it was going (a straight line stays straight).
 */
export function smoothAcross(path: paper.Path, at: paper.Point, reach: number): boolean {
  const loc = path.getNearestLocation(at);
  if (!loc || reach <= 0) return false;
  const len = path.length;
  const wrap = (o: number) => (path.closed ? ((o % len) + len) % len : Math.min(len, Math.max(0, o)));
  const [s, e] = [wrap(loc.offset - reach), wrap(loc.offset + reach)];
  const [p0, p1] = [path.getPointAt(s), path.getPointAt(e)];
  const [t0, t1] = [path.getTangentAt(s), path.getTangentAt(e)];
  const third = p0.getDistance(p1) / 3;
  if (!p0 || !p1 || !t0 || !t1 || third < 0.01) return false;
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
  const curve = new paper.Path({
    segments: [new paper.Segment(p0, new paper.Point(0, 0), out0), new paper.Segment(p1, in1, new paper.Point(0, 0))],
    insert: false,
  });
  return replaceStretch(path, p0, loc.point, p1, curve);
}

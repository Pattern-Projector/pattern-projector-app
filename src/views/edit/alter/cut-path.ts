/**
 * A slash and spread's cut, as the points it runs through: its start (the pivot end), any corners
 * it bends at, and its end (where it spreads). Two points are a straight cut; more make a bent one,
 * such as an L. Which side moves, where the cut meets the piece and where it hinges are worked out
 * here, the same way for any number of points.
 */
import paper from "paper";
import { insetHinge } from "./draw";

/** How far past the piece the cut's ends reach, so it crosses every line it should. */
const FAR = 10000;

/** The cut as one open path, its first leg run on back past the start and its last leg on past the end. */
export function extendedCut(points: paper.Point[]): paper.Path {
  const first = points[1].subtract(points[0]).normalize(FAR);
  const last = points[points.length - 1].subtract(points[points.length - 2]).normalize(FAR);
  const through = [points[0].subtract(first), ...points.slice(1, -1), points[points.length - 1].add(last)];
  return new paper.Path({ segments: through, insert: false });
}

/** Whether a point is inside a polygon of plain points (even-odd), without paper's boolean ops. */
function inPolygon(polygon: paper.Point[], pt: paper.Point): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * The part of the piece closed off by its outline, run from `from` to `to` (`forward` or the other
 * way round), and back through `via`. A cut ends where it meets the edge, so this, not which side
 * of its line run on a point is on, is what tells the parts of the piece apart.
 */
export function partOfPiece(outline: paper.Path, from: paper.Point, to: paper.Point, via: paper.Point[], forward: boolean): (pt: paper.Point) => boolean {
  const total = outline.length;
  const offsetOf = (pt: paper.Point) => outline.getNearestLocation(pt).offset;
  const start = offsetOf(forward ? from : to);
  const length = (offsetOf(forward ? to : from) - start + total) % total;
  const other = (start + length) % total;
  const along = (begin: number, span: number) => {
    const steps = Math.max(2, Math.ceil(span / 4));
    const offsets = Array.from({ length: steps + 1 }, (_, i) => (begin + (span * i) / steps) % total);
    // The corners too, so none is cut off between samples.
    for (const curve of outline.curves) {
      const at = offsetOf(curve.point1);
      if ((at - begin + total) % total < span) offsets.push(at);
    }
    offsets.sort((a, b) => ((a - begin + total) % total) - ((b - begin + total) % total));
    return offsets.map((o) => outline.getPointAt(o));
  };
  const back = forward ? via : [...via].reverse();
  // Each closes from the end of its stretch of outline back to where it began.
  const inside = [...along(start, length), ...back];
  const outside = [...along(other, total - length), ...[...back].reverse()];
  return (pt) => {
    const location = outline.getNearestLocation(pt);
    // Its ends count, however they round: that's where the cut leaves a point for each side.
    const past = (location.offset - start + total) % total;
    const onStretch = past <= length + 0.01 || past >= total - 0.01;
    if (location.point.getDistance(pt) < 0.5) return onStretch;
    if (inPolygon(inside, pt)) return true;
    if (inPolygon(outside, pt)) return false;
    // Off the piece altogether: with the edge it's nearest.
    return onStretch;
  };
}

/**
 * Which side of the cut a point is on: negative on the side that moves. For a straight cut that's
 * its left as drawn, start to end (how far out, times the cut's length). For a bent one it's the
 * inside of its corners: the part the cut closes off with its ends run on and joined straight.
 */
export function sideOf(points: paper.Point[]): (pt: paper.Point) => number {
  if (points.length === 2) {
    const [p1, p2] = points;
    const v1 = p2.subtract(p1);
    return (pt) => {
      const v2 = pt.subtract(p1);
      return v1.x * v2.y - v1.y * v2.x;
    };
  }
  const path = extendedCut(points);
  const polygon = path.segments.map((s) => s.point);
  return (pt) => (inPolygon(polygon, pt) ? -1 : 1);
}

/**
 * How far a point is from the cut: from its line, run on both ways, if it's straight, and from the
 * nearest of its legs if it bends.
 */
export function distanceToCut(points: paper.Point[], pt: paper.Point): number {
  if (points.length === 2) {
    const length = points[1].getDistance(points[0]);
    return length < 1e-9 ? pt.getDistance(points[0]) : Math.abs(sideOf(points)(pt)) / length;
  }
  return extendedCut(points).getNearestPoint(pt).getDistance(pt);
}

/**
 * Where the cut crosses the piece's outline (`paths`) nearest its start, on its first leg run on
 * both ways, and nearest its end, on its last leg run on both ways (the cut's own ends where it
 * doesn't cross). With `apart`, never one crossing for both, as when the start stops well short of
 * the edge it's by.
 */
export function cutEdges(points: paper.Point[], paths: paper.PathItem[], apart = false): { near: paper.Point; far: paper.Point } {
  const start = points[0];
  const end = points[points.length - 1];
  const crossings = (a: paper.Point, b: paper.Point) => {
    const vec = b.subtract(a);
    if (vec.length < 1e-4) return [];
    const dir = vec.normalize();
    const probe = new paper.Path.Line({ from: a.subtract(dir.multiply(FAR)), to: b.add(dir.multiply(FAR)), insert: false });
    return paths.flatMap((path) => path.getIntersections(probe).map((hit) => hit.point));
  };
  const nearest = (hits: paper.Point[], to: paper.Point) =>
    hits.reduce<paper.Point | null>((best, hit) => (!best || hit.getDistance(to) < best.getDistance(to) ? hit : best), null);
  const far = nearest(crossings(points[points.length - 2], end), end);
  const near = nearest(crossings(start, points[1]).filter((hit) => !apart || !far || hit.getDistance(far) > 1), start);
  return { near: near ?? start.clone(), far: far ?? end.clone() };
}

/**
 * Where the cut hinges: on the seam line, in from where it meets the edge at its start. A straight
 * cut goes in along itself towards where it leaves the piece; a bent one towards its first corner.
 */
export function hingeFor(points: paper.Point[], edges: { near: paper.Point; far: paper.Point }): paper.Point {
  return insetHinge(edges.near, points.length === 2 ? edges.far : points[1]);
}

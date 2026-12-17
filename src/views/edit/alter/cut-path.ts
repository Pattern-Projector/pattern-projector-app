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
 * doesn't cross).
 */
export function cutEdges(points: paper.Point[], paths: paper.PathItem[]): { near: paper.Point; far: paper.Point } {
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
  const near = nearest(crossings(start, points[1]), start);
  const far = nearest(crossings(points[points.length - 2], end), end);
  return { near: near ?? start.clone(), far: far ?? end.clone() };
}

/**
 * Where the cut hinges: on the seam line, in from where it meets the edge at its start. A straight
 * cut goes in along itself towards where it leaves the piece; a bent one towards its first corner.
 */
export function hingeFor(points: paper.Point[], edges: { near: paper.Point; far: paper.Point }): paper.Point {
  return insetHinge(edges.near, points.length === 2 ? edges.far : points[1]);
}

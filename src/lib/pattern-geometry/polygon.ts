/**
 * Polygon helpers for closed outlines given as point lists (the last point isn't repeated).
 */
import type { Point2D } from "./types";

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function bboxOf(points: readonly Point2D[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}


/** The box round a line's runs, worked out once for each list of runs (copies of a stroke share theirs). */
const runBoxes = new WeakMap<readonly { points: readonly Point2D[] }[], BBox>();
export function bboxOfRuns(runs: readonly { points: readonly Point2D[] }[]): BBox {
  let box = runBoxes.get(runs);
  if (!box) {
    box = bboxOf(runs.flatMap((r) => r.points));
    runBoxes.set(runs, box);
  }
  return box;
}

/** Whether two boxes overlap (touching counts), each grown by `margin`. */
export function bboxesOverlap(a: BBox, b: BBox, margin = 0): boolean {
  return a.minX <= b.maxX + margin && b.minX <= a.maxX + margin && a.minY <= b.maxY + margin && b.minY <= a.maxY + margin;
}

export function bboxContainsPoint(b: BBox, p: Point2D, margin = 0): boolean {
  return p.x >= b.minX - margin && p.x <= b.maxX + margin && p.y >= b.minY - margin && p.y <= b.maxY + margin;
}

/** Positive for one winding, negative for the other. */
export function signedArea(poly: readonly Point2D[]): number {
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Whether any two sides of a closed outline cross. */
export function selfCrosses(poly: readonly Point2D[]): boolean {
  const side = (a: Point2D, b: Point2D, c: Point2D) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % n]];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [c, d] = [poly[j], poly[(j + 1) % n]];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

export function polygonArea(poly: readonly Point2D[]): number {
  return Math.abs(signedArea(poly));
}

/** The centre of the area (falls back to the average point for a flat polygon). */
export function polygonCentroid(poly: readonly Point2D[]): Point2D {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    const cross = p.x * q.y - q.x * p.y;
    a += cross;
    cx += (p.x + q.x) * cross;
    cy += (p.y + q.y) * cross;
  }
  if (Math.abs(a) < 1e-9) {
    const sx = poly.reduce((s, p) => s + p.x, 0);
    const sy = poly.reduce((s, p) => s + p.y, 0);
    return { x: sx / (poly.length || 1), y: sy / (poly.length || 1) };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Even-odd ray casting. */
export function pointInPolygon(p: Point2D, poly: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y) {
      const x = ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
      if (p.x < x) inside = !inside;
    }
  }
  return inside;
}

/** How many of the points (0 to 1) are inside the polygon. */
export function fractionInside(points: readonly Point2D[], poly: readonly Point2D[], polyBox?: BBox): number {
  if (points.length === 0) return 0;
  const box = polyBox ?? bboxOf(poly);
  let n = 0;
  for (const p of points) {
    if (bboxContainsPoint(box, p) && pointInPolygon(p, poly)) n++;
  }
  return n / points.length;
}

export function polylineLength(points: readonly Point2D[], closed = false): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  if (closed && points.length > 2) {
    const a = points[points.length - 1];
    const b = points[0];
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return len;
}

/** Squared distance from a point to the segment a–b, and where along it (0 to 1) the nearest point is. */
export function pointToSegment(p: Point2D, a: Point2D, b: Point2D): { distSq: number; t: number } {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  let t = lenSq > 0 ? ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = p.x - (a.x + t * vx);
  const dy = p.y - (a.y + t * vy);
  return { distSq: dx * dx + dy * dy, t };
}

/** How far a point is from the outline of a closed polygon. */
export function distanceToPolygon(p: Point2D, poly: readonly Point2D[]): number {
  let best = Infinity;
  for (let i = 0, n = poly.length; i < n; i++) {
    const d = pointToSegment(p, poly[i], poly[(i + 1) % n]).distSq;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Evenly spaced points along a polyline (at least its ends), for "how much of it is inside" checks. */
export function samplePolyline(points: readonly Point2D[], count: number): Point2D[] {
  if (points.length <= 1 || count <= 1) return points.slice(0, 1);
  const total = polylineLength(points);
  if (total <= 0) return [points[0]];
  const out: Point2D[] = [];
  const step = total / (count - 1);
  let seg = 0;
  let segStart = 0;
  for (let k = 0; k < count; k++) {
    const target = Math.min(total, k * step);
    while (seg < points.length - 2) {
      const segLen = Math.hypot(points[seg + 1].x - points[seg].x, points[seg + 1].y - points[seg].y);
      if (segStart + segLen >= target) break;
      segStart += segLen;
      seg++;
    }
    const a = points[seg];
    const b = points[seg + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const t = segLen > 0 ? Math.min(1, Math.max(0, (target - segStart) / segLen)) : 0;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

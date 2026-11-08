/**
 * Which lines join up into one: line ends that meet, short gaps between lines heading at each
 * other, and (across pages) lines that run on over the overlap between pages.
 */
import { pointToSegment } from "./polygon";
import type { Point2D, Stroke } from "./types";

export interface Endpoint2D {
  pt: Point2D;
  /** Outward unit tangent vector */
  dir: Point2D;
}

export interface Segment2D {
  a: Point2D;
  b: Point2D;
  /** Unit direction vector from a to b */
  dir: Point2D;
  len: number;
}

export interface StrokeGeometry {
  id: string;
  styleKey: string;
  pageIndex: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  endpoints: Endpoint2D[];
  segments: Segment2D[];
}

export interface ConnectivityOptions {
  /** Line ends this close always join. */
  endpointTolerance: number;
  /** Gap between lines on the same page that's bridged when they head at each other. */
  intraPageGapTolerance: number;
  /** The same across a page join, where printing and stitching leave bigger gaps. */
  crossPageGapTolerance: number;
  /** How far off a line can be and still count as running on over the page overlap. */
  overlapTolerance: number;
  /** Points this close to a page's edge, on closed shapes, can join the next page. */
  pageBorderBand: number;
}

/** In points (1/72 in). */
export const DEFAULT_CONNECTIVITY_OPTIONS: ConnectivityOptions = {
  endpointTolerance: 10,
  intraPageGapTolerance: 18,
  crossPageGapTolerance: 45,
  overlapTolerance: 8,
  pageBorderBand: 48,
};

/** The same options at a different scale (for example 96/72 for CSS pixels). */
export function scaleConnectivityOptions(o: ConnectivityOptions, k: number): ConnectivityOptions {
  return {
    endpointTolerance: o.endpointTolerance * k,
    intraPageGapTolerance: o.intraPageGapTolerance * k,
    crossPageGapTolerance: o.crossPageGapTolerance * k,
    overlapTolerance: o.overlapTolerance * k,
    pageBorderBand: o.pageBorderBand * k,
  };
}

/** A stroke's line ends (with their outward directions), segments and bounds. Null if it's empty. */
export function buildStrokeGeometry(
  stroke: Stroke,
  options: ConnectivityOptions = DEFAULT_CONNECTIVITY_OPTIONS,
): StrokeGeometry | null {
  const endpoints: Endpoint2D[] = [];
  const segments: Segment2D[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const page = stroke.pageRect;
  const band = options.pageBorderBand;
  const nearEdge = (p: Point2D) =>
    !!page &&
    (Math.abs(p.x - page.left) <= band ||
      Math.abs(page.right - p.x) <= band ||
      Math.abs(p.y - page.top) <= band ||
      Math.abs(page.bottom - p.y) <= band);

  for (const sp of stroke.polylines) {
    const pts = sp.points;
    if (pts.length < 2) continue;

    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-3) {
        const dir = { x: dx / len, y: dy / len };
        segments.push({ a, b, dir, len });

        // If a closed subpath has vertices near the page boundary (e.g. sliced closed shape), register them as seam endpoints
        if (sp.closed && page) {
          if (nearEdge(a)) endpoints.push({ pt: a, dir: { x: -dir.x, y: -dir.y } });
          if (nearEdge(b)) endpoints.push({ pt: b, dir });
        }
      }
    }

    if (!sp.closed) {
      const p0 = pts[0];
      const p1 = pts[1];
      const len0 = Math.hypot(p0.x - p1.x, p0.y - p1.y) || 1;
      endpoints.push({
        pt: p0,
        dir: { x: (p0.x - p1.x) / len0, y: (p0.y - p1.y) / len0 },
      });

      const pN = pts[pts.length - 1];
      const pPrev = pts[pts.length - 2];
      const lenN = Math.hypot(pN.x - pPrev.x, pN.y - pPrev.y) || 1;
      endpoints.push({
        pt: pN,
        dir: { x: (pN.x - pPrev.x) / lenN, y: (pN.y - pPrev.y) / lenN },
      });
    }
  }

  if (endpoints.length === 0 && segments.length === 0) return null;
  return {
    id: stroke.id,
    styleKey: stroke.styleKey,
    pageIndex: stroke.pageIndex ?? 0,
    minX,
    minY,
    maxX,
    maxY,
    endpoints,
    segments,
  };
}

function pointToSegmentDistSq(p: Point2D, seg: Segment2D): number {
  return pointToSegment(p, seg.a, seg.b).distSq;
}

export function areStrokesConnected(
  a: StrokeGeometry,
  b: StrokeGeometry,
  options: ConnectivityOptions = DEFAULT_CONNECTIVITY_OPTIONS,
): boolean {
  const diffPage = a.pageIndex !== b.pageIndex;
  const maxTol = diffPage ? options.crossPageGapTolerance : options.intraPageGapTolerance;
  if (
    a.maxX + maxTol < b.minX ||
    b.maxX + maxTol < a.minX ||
    a.maxY + maxTol < b.minY ||
    b.maxY + maxTol < a.minY
  ) {
    return false;
  }

  const endTolSq = options.endpointTolerance * options.endpointTolerance;
  const gapTolSq = maxTol * maxTol;
  // Sideways slack for bridging a gap, relative to the default 18pt gap.
  const maxPerp = (diffPage ? 6 : 3) * (options.intraPageGapTolerance / DEFAULT_CONNECTIVITY_OPTIONS.intraPageGapTolerance);

  // 1. Check endpoint-to-endpoint proximity and collinear gap bridging
  for (let i = 0; i < a.endpoints.length; i++) {
    const ea = a.endpoints[i];
    for (let j = 0; j < b.endpoints.length; j++) {
      const eb = b.endpoints[j];
      const dx = eb.pt.x - ea.pt.x;
      const dy = eb.pt.y - ea.pt.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= endTolSq) {
        return true;
      }
      if (distSq <= gapTolSq && distSq > 1e-4) {
        const dist = Math.sqrt(distSq);
        const ux = dx / dist;
        const uy = dy / dist;
        // Outward tangents should point toward each other
        const dotA = ea.dir.x * ux + ea.dir.y * uy;
        const dotB = eb.dir.x * -ux + eb.dir.y * -uy;
        const perpA = Math.abs(dx * -ea.dir.y + dy * ea.dir.x);
        if (dotA >= 0.85 && dotB >= 0.85 && perpA <= maxPerp) {
          return true;
        }
      }
    }
  }

  // 2. Check cross-page overlap continuation (endpoint or segment midpoint of one lies along segment of the other)
  if (diffPage) {
    const overlapTolSq = options.overlapTolerance * options.overlapTolerance;
    for (let i = 0; i < a.endpoints.length; i++) {
      const ea = a.endpoints[i];
      for (let j = 0; j < b.segments.length; j++) {
        const seg = b.segments[j];
        if (pointToSegmentDistSq(ea.pt, seg) <= overlapTolSq) {
          const absDot = Math.abs(ea.dir.x * seg.dir.x + ea.dir.y * seg.dir.y);
          if (absDot >= 0.7) return true;
        }
      }
    }
    for (let i = 0; i < b.endpoints.length; i++) {
      const eb = b.endpoints[i];
      for (let j = 0; j < a.segments.length; j++) {
        const seg = a.segments[j];
        if (pointToSegmentDistSq(eb.pt, seg) <= overlapTolSq) {
          const absDot = Math.abs(eb.dir.x * seg.dir.x + eb.dir.y * seg.dir.y);
          if (absDot >= 0.7) return true;
        }
      }
    }
    // Also check segment-to-segment coincidence (e.g. closed or unclipped paths spanning multiple pages)
    for (let i = 0; i < a.segments.length; i++) {
      const sa = a.segments[i];
      const midA = { x: (sa.a.x + sa.b.x) * 0.5, y: (sa.a.y + sa.b.y) * 0.5 };
      for (let j = 0; j < b.segments.length; j++) {
        const sb = b.segments[j];
        const absDot = Math.abs(sa.dir.x * sb.dir.x + sa.dir.y * sb.dir.y);
        if (absDot >= 0.8) {
          if (
            pointToSegmentDistSq(sa.a, sb) <= overlapTolSq ||
            pointToSegmentDistSq(sa.b, sb) <= overlapTolSq ||
            pointToSegmentDistSq(midA, sb) <= overlapTolSq
          ) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

/**
 * Groups strokes of the same style that join up. Returns a Map from each stroke id to all the
 * stroke ids in its group (itself included).
 */
export function computeStrokeComponents(
  strokes: readonly Stroke[],
  options: ConnectivityOptions = DEFAULT_CONNECTIVITY_OPTIONS,
): Map<string, string[]> {
  const groupsByStyle = new Map<string, StrokeGeometry[]>();
  for (const stroke of strokes) {
    const geom = buildStrokeGeometry(stroke, options);
    if (!geom) continue;
    const list = groupsByStyle.get(geom.styleKey);
    if (list) list.push(geom);
    else groupsByStyle.set(geom.styleKey, [geom]);
  }

  const result = new Map<string, string[]>();
  const widestTol = Math.max(options.crossPageGapTolerance, options.intraPageGapTolerance);

  for (const paths of groupsByStyle.values()) {
    const n = paths.length;
    if (n === 1) {
      result.set(paths[0].id, [paths[0].id]);
      continue;
    }

    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    // Sort paths by minX to prune distant pairs via sweep-line
    paths.sort((a, b) => a.minX - b.minX);

    for (let i = 0; i < n; i++) {
      const a = paths[i];
      const limitX = a.maxX + widestTol;

      for (let j = i + 1; j < n; j++) {
        const b = paths[j];
        if (b.minX > limitX) {
          break; // Since sorted by minX, no subsequent path can be within tolerance
        }

        const maxTol = a.pageIndex !== b.pageIndex ? options.crossPageGapTolerance : options.intraPageGapTolerance;
        if (b.minX > a.maxX + maxTol || a.minY - maxTol > b.maxY || b.minY - maxTol > a.maxY) {
          continue;
        }

        if (find(i) !== find(j) && areStrokesConnected(a, b, options)) {
          union(i, j);
        }
      }
    }

    const components = new Map<number, string[]>();
    for (let i = 0; i < n; i++) {
      const root = find(i);
      const comp = components.get(root);
      if (comp) comp.push(paths[i].id);
      else components.set(root, [paths[i].id]);
    }

    for (const comp of components.values()) {
      for (const id of comp) {
        result.set(id, comp);
      }
    }
  }

  return result;
}

/**
 * Outlines (loops) and what's needed to find them: the options, and the helpers the outline
 * network (outline-network.ts) uses to follow and join lines. Also closing a line along another
 * outline (a smaller size that shares a fold drawn once).
 */
import { bboxOf, polygonArea, polylineLength, pointToSegment, type BBox } from "./polygon";
import type { Point2D } from "./types";

export interface LoopOptions {
  /** Line ends this close are the same point. */
  sameEnd: number;
  /** A line that stops on another this near the other's own end meets that end (or nearly: a gap), and doesn't cut the other there. */
  nearEnd: number;
  /** Points of the network of lines this close (ends, crossings, and where a line stops on another) are one point. */
  samePoint: number;
  /** A stretch of a line no longer than this, between two ends that are one point, is nothing. */
  shortestStretch: number;
  /** A longer one that comes back to its own point is an outline only if it's wider inside than this. A notch drawn out and back isn't. */
  leastInside: number;
  /** How far back from a line's end its direction is taken, to tell what it's heading at. */
  lookBack: number;
  /** How far along each line out of a point its direction is taken, to follow the outside edge round. */
  lookAlong: number;
  /** Two lines that, carried straight on, meet within this of both ends are the tip of a notch or dart. */
  tipReach: number;
  /** A gap isn't bridged over another line, which is one that comes this close to the bridge. Nor is this much at its two ends looked at. */
  bridgeClearance: number;
  /** A bridge this close to a point that's joined to both its ends is the long way round two shorter ones. */
  bridgePastPoint: number;
  /** A gap longer than this that's filled in is said to be one. A shorter one is two lines that meet. */
  leastGap: number;
  /** The next line round a dart's point starts ahead, not beside, unless it's this close. */
  besideGap: number;
  /** How far lines can miss each other by where they cross, or run on past a corner, and still close an outline there. */
  crossingSlack: number;
  /** An edge a size borrows carries on into another line that starts this close to its end. */
  edgeJoin: number;
  /** Outlines of one size whose boxes are this close on every side are one, found twice. */
  sameOutline: number;
  /** Upright outlines whose sides are this close to in line are pages in one row or column. */
  pageLine: number;
  /** A gap this wide is bridged when the lines on both sides head at each other. */
  gapTolerance: number;
  /** How far off a line can be and still count as running along another (doubled page overlaps). */
  overlapTolerance: number;
  /** Sideways slack when bridging a gap. */
  perpTolerance: number;
  /** A gap this wide is bridged at a corner, where the lines on both sides turn toward each other. */
  cornerGapTolerance: number;
  /** An outline whose two ends are at most this far apart is closed with a straight line, except across a dart's opening. */
  closeTolerance: number;
  /** ...as long as the gap is at most this much of the outline's length. */
  maxCloseGapRatio: number;
}

/** In points (1/72 in). */
export const DEFAULT_LOOP_OPTIONS: LoopOptions = {
  sameEnd: 4,
  nearEnd: 4,
  samePoint: 4,
  shortestStretch: 8,
  leastInside: 4,
  lookBack: 4,
  lookAlong: 8,
  tipReach: 8,
  bridgeClearance: 4,
  bridgePastPoint: 4,
  leastGap: 4,
  besideGap: 2,
  crossingSlack: 4,
  edgeJoin: 4,
  sameOutline: 2,
  pageLine: 4,
  gapTolerance: 18,
  overlapTolerance: 6,
  perpTolerance: 4,
  cornerGapTolerance: 12,
  closeTolerance: 54,
  maxCloseGapRatio: 0.08,
};

export function scaleLoopOptions(o: LoopOptions, k: number): LoopOptions {
  const scaled = { ...o };
  // All lengths, but for one share.
  for (const key of Object.keys(o) as (keyof LoopOptions)[]) if (key !== "maxCloseGapRatio") scaled[key] = o[key] * k;
  return scaled;
}

/** A gap that was filled in with a straight line. */
export interface BridgedGap {
  a: Point2D;
  b: Point2D;
  length: number;
}

/** A stretch of an outline that follows one line of the pattern, or (with no line) fills a gap. */
export interface OutlineRun {
  strokeId: string | null;
  points: Point2D[];
  /** No line of the pattern's there: it's a guess at where the outline runs, from the other sizes. */
  guessed?: true;
}

export interface Loop {
  /** The outline, not repeating the first point at the end. */
  points: Point2D[];
  strokeIds: string[];
  styleKeys: string[];
  /** Gaps wider than the endpoint tolerance that were filled in. */
  bridgedGaps: BridgedGap[];
  area: number;
  bbox: BBox;
  /** The lines it follows, in order round it. Not known for an outline closed along another, or from lines that cross. */
  runs?: OutlineRun[];
}

export interface OpenChain {
  points: Point2D[];
  strokeIds: string[];
  styleKeys: string[];
}

export interface LoopResult {
  loops: Loop[];
  openChains: OpenChain[];
}

export interface Fragment {
  id: number;
  points: Point2D[];
  strokeId: string;
  styleKey: string;
  bbox: BBox;
  length: number;
}

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

export function unit(dx: number, dy: number): Point2D {
  const l = Math.hypot(dx, dy);
  return l > 1e-9 ? { x: dx / l, y: dy / l } : { x: 0, y: 0 };
}

/** The outward direction at the end of a run of points, looking back far enough to skip tiny wiggles. */
export function endDirection(points: readonly Point2D[], atStart: boolean, lookBack: number): Point2D {
  const n = points.length;
  const end = atStart ? points[0] : points[n - 1];
  for (let k = 1; k < n; k++) {
    const p = atStart ? points[k] : points[n - 1 - k];
    if (dist(p, end) >= lookBack || k === n - 1) return unit(end.x - p.x, end.y - p.y);
  }
  return { x: 0, y: 0 };
}

/** Where on the polyline the point is nearest: segment index, position along it, and distance. */
export function nearestOnPolyline(p: Point2D, points: readonly Point2D[], from = 0, to = points.length - 1) {
  let best = { seg: -1, t: 0, distSq: Infinity };
  for (let i = from; i < to; i++) {
    const r = pointToSegment(p, points[i], points[i + 1]);
    if (r.distSq < best.distSq) best = { seg: i, t: r.t, distSq: r.distSq };
  }
  return best;
}

function lerp(a: Point2D, b: Point2D, t: number): Point2D {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Appends points, skipping ones that repeat the last. */
export function pushPoints(target: Point2D[], pts: readonly Point2D[]) {
  for (const p of pts) {
    const last = target[target.length - 1];
    if (!last || dist(last, p) > 1e-6) target.push(p);
  }
}

/**
 * Whether a gap between two line ends is a corner. Either each line runs on toward the other, or
 * one runs on straight into the other's end and the other turns away from it, as at a square
 * corner whose dashes stop short of the point (the corner is then the lines' meeting point).
 * `dotA` and `dotB` are how squarely each line points at the gap, `perpA` and `perpB` how far each
 * one's end is off the other line's straight run.
 */
export function isCornerGap(dotA: number, dotB: number, perpA: number, perpB: number, options: LoopOptions): boolean {
  if (dotA >= 0.3 && dotB >= 0.3) return true;
  if (dotA >= 0.85 && perpA <= options.perpTolerance && dotB >= 0) return true;
  return dotB >= 0.85 && perpB <= options.perpTolerance && dotA >= 0;
}

/**
 * Whether two lines, carried straight on from their ends, meet within `reach` of both: the tip of a
 * notch, too sharp for either line to point at the other's end. `a` and `b` are the ends, and
 * `dirA` and `dirB` the way each line is heading there.
 */
export function meetJustAhead(a: Point2D, dirA: Point2D, b: Point2D, dirB: Point2D, reach: number): boolean {
  const cross = dirA.x * dirB.y - dirA.y * dirB.x;
  if (Math.abs(cross) < 1e-6) return false;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const fromA = (dx * dirB.y - dy * dirB.x) / cross;
  const fromB = (dx * dirA.y - dy * dirA.x) / cross;
  return fromA >= 0 && fromA <= reach && fromB >= 0 && fromB <= reach;
}

/**
 * Closes an open chain whose two ends lie on another outline (a smaller size that shares a fold or
 * centre front line drawn only once), following that outline between them the way that makes the
 * smaller shape. Null when its ends aren't both on the outline.
 */
export function closeAlongLoop(chain: OpenChain, loop: Loop, options: LoopOptions = DEFAULT_LOOP_OPTIONS): Loop | null {
  const pts = chain.points;
  if (pts.length < 2) return null;
  const ring = [...loop.points, loop.points[0]];
  const tolSq = options.overlapTolerance * options.overlapTolerance;
  const a = nearestOnPolyline(pts[pts.length - 1], ring);
  const b = nearestOnPolyline(pts[0], ring);
  if (a.seg < 0 || b.seg < 0 || a.distSq > tolSq || b.distSq > tolSq) return null;
  const n = loop.points.length;
  const atA = lerp(ring[a.seg], ring[a.seg + 1], a.t);
  const atB = lerp(ring[b.seg], ring[b.seg + 1], b.t);
  const posA = a.seg + a.t;
  const posB = b.seg + b.t;

  // Forward round the outline from the chain's end to its start...
  const forward: Point2D[] = [atA];
  for (let k = 1, i = Math.floor(posA) + 1; k <= n; k++, i++) {
    const idx = i % n;
    const ahead = (idx - posA + n) % n;
    if (ahead >= (posB - posA + n) % n) break;
    forward.push(loop.points[idx]);
  }
  forward.push(atB);
  // ...or backward.
  const backward: Point2D[] = [atA];
  for (let k = 1, i = Math.ceil(posA) - 1; k <= n; k++, i--) {
    const idx = ((i % n) + n) % n;
    const behind = (posA - idx + n) % n;
    if (behind >= (posA - posB + n) % n) break;
    backward.push(loop.points[idx]);
  }
  backward.push(atB);

  const build = (path: Point2D[]) => {
    const out: Point2D[] = [];
    pushPoints(out, pts);
    pushPoints(out, path);
    if (out.length > 2 && dist(out[0], out[out.length - 1]) < 1e-6) out.pop();
    return out;
  };
  const points = build(polylineLength(forward) <= polylineLength(backward) ? forward : backward);
  if (points.length < 3) return null;
  return {
    points,
    strokeIds: [...chain.strokeIds],
    styleKeys: [...chain.styleKeys],
    bridgedGaps: [],
    area: polygonArea(points),
    bbox: bboxOf(points),
  };
}

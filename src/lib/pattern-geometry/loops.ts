/**
 * Turns the bits of a drawn outline (pieces of a cut line split across pages, drawn in several
 * strokes, in either direction, with small gaps and doubled-up page overlaps) into closed loops.
 */
import { bboxOf, polygonArea, polylineLength, pointToSegment, samplePolyline, type BBox } from "./polygon";
import type { Point2D, Stroke } from "./types";

export interface LoopOptions {
  /** Line ends this close are the same point. */
  endpointTolerance: number;
  /** A gap this wide is bridged when the lines on both sides head at each other. */
  gapTolerance: number;
  /** How far off a line can be and still count as running along another (doubled page overlaps). */
  overlapTolerance: number;
  /** Sideways slack when bridging a gap. */
  perpTolerance: number;
  /** A gap this wide is bridged at a corner, where the lines on both sides turn toward each other. */
  cornerGapTolerance: number;
  /** An outline whose two ends are at most this far apart is closed with a straight line. */
  closeTolerance: number;
  /** ...as long as the gap is at most this much of the outline's length. */
  maxCloseGapRatio: number;
}

/** In points (1/72 in). */
export const DEFAULT_LOOP_OPTIONS: LoopOptions = {
  endpointTolerance: 4,
  gapTolerance: 18,
  overlapTolerance: 6,
  perpTolerance: 4,
  cornerGapTolerance: 12,
  closeTolerance: 54,
  maxCloseGapRatio: 0.08,
};

export function scaleLoopOptions(o: LoopOptions, k: number): LoopOptions {
  return {
    endpointTolerance: o.endpointTolerance * k,
    gapTolerance: o.gapTolerance * k,
    overlapTolerance: o.overlapTolerance * k,
    perpTolerance: o.perpTolerance * k,
    cornerGapTolerance: o.cornerGapTolerance * k,
    closeTolerance: o.closeTolerance * k,
    maxCloseGapRatio: o.maxCloseGapRatio,
  };
}

/** A gap that was filled in with a straight line. */
export interface BridgedGap {
  a: Point2D;
  b: Point2D;
  length: number;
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
}

export interface OpenChain {
  points: Point2D[];
  strokeIds: string[];
  styleKeys: string[];
}

interface LoopResult {
  loops: Loop[];
  openChains: OpenChain[];
}

interface Fragment {
  id: number;
  points: Point2D[];
  strokeId: string;
  styleKey: string;
  bbox: BBox;
  length: number;
}

/** How many other ways to go a chain tries when it hits a dead end before it's left open. */
const MAX_BACKTRACKS = 40;

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

function unit(dx: number, dy: number): Point2D {
  const l = Math.hypot(dx, dy);
  return l > 1e-9 ? { x: dx / l, y: dy / l } : { x: 0, y: 0 };
}

/** The outward direction at the end of a run of points, looking back far enough to skip tiny wiggles. */
function endDirection(points: readonly Point2D[], atStart: boolean, lookBack: number): Point2D {
  const n = points.length;
  const end = atStart ? points[0] : points[n - 1];
  for (let k = 1; k < n; k++) {
    const p = atStart ? points[k] : points[n - 1 - k];
    if (dist(p, end) >= lookBack || k === n - 1) return unit(end.x - p.x, end.y - p.y);
  }
  return { x: 0, y: 0 };
}

/** Where on the polyline the point is nearest: segment index, position along it, and distance. */
function nearestOnPolyline(p: Point2D, points: readonly Point2D[], from = 0, to = points.length - 1) {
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
function pushPoints(target: Point2D[], pts: readonly Point2D[]) {
  for (const p of pts) {
    const last = target[target.length - 1];
    if (!last || dist(last, p) > 1e-6) target.push(p);
  }
}

/** Drops fragments that lie entirely along a longer one (a line printed twice on overlapping pages). */
function dropDuplicates(frags: Fragment[], tol: number): Fragment[] {
  const sorted = [...frags].sort((a, b) => b.length - a.length);
  const kept: Fragment[] = [];
  const tolSq = tol * tol;
  for (const f of sorted) {
    const covered = kept.some((k) => {
      if (
        f.bbox.minX < k.bbox.minX - tol ||
        f.bbox.maxX > k.bbox.maxX + tol ||
        f.bbox.minY < k.bbox.minY - tol ||
        f.bbox.maxY > k.bbox.maxY + tol
      ) {
        return false;
      }
      // Along its length, not only at its corners: a straight closing line touches the outline at both ends.
      const samples = samplePolyline(f.points, Math.min(200, Math.max(3, Math.ceil(f.length / tol) + 1)));
      return samples.every((p) => nearestOnPolyline(p, k.points).distSq <= tolSq);
    });
    if (!covered) kept.push(f);
  }
  return kept;
}

/**
 * Whether a gap between two line ends is a corner. Either each line runs on toward the other, or
 * one runs on straight into the other's end and the other turns away from it, as at a square
 * corner whose dashes stop short of the point (the corner is then the lines' meeting point).
 * `dotA` and `dotB` are how squarely each line points at the gap, `perpA` and `perpB` how far each
 * one's end is off the other line's straight run.
 */
function isCornerGap(dotA: number, dotB: number, perpA: number, perpB: number, options: LoopOptions): boolean {
  if (dotA >= 0.3 && dotB >= 0.3) return true;
  if (dotA >= 0.85 && perpA <= options.perpTolerance && dotB >= 0) return true;
  return dotB >= 0.85 && perpB <= options.perpTolerance && dotA >= 0;
}

interface Continuation {
  frag: Fragment;
  /** The points to add, in order. */
  points: Point2D[];
  /** The straight gap crossed to get there (0 when it runs on directly). */
  gap: number;
  score: number;
}

/**
 * Builds closed loops from strokes. Fragments are chained greedily from the longest: at each end,
 * the best next fragment is one whose end is close by (or across a short gap, heading back at it),
 * or one the chain's end lies along (the overlap between tiled pages). Chains that come back to
 * where they started are loops; nearly closed ones are closed with a straight line and their gap is
 * reported.
 */
export function buildLoops(strokes: readonly Stroke[], options: LoopOptions = DEFAULT_LOOP_OPTIONS): LoopResult {
  const loops: Loop[] = [];
  const openChains: OpenChain[] = [];
  let nextId = 0;
  let frags: Fragment[] = [];

  const makeLoop = (points: Point2D[], strokeIds: string[], styleKeys: string[], bridgedGaps: BridgedGap[]): Loop => ({
    points,
    strokeIds: [...new Set(strokeIds)],
    styleKeys: [...new Set(styleKeys)],
    bridgedGaps,
    area: polygonArea(points),
    bbox: bboxOf(points),
  });

  for (const s of strokes) {
    for (const pl of s.polylines) {
      const pts: Point2D[] = [];
      pushPoints(pts, pl.points);
      if (pts.length < 2) continue;
      if (pl.closed) {
        if (pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-6) pts.pop();
        if (pts.length >= 3) loops.push(makeLoop(pts, [s.id], [s.styleKey], []));
        continue;
      }
      frags.push({ id: nextId++, points: pts, strokeId: s.id, styleKey: s.styleKey, bbox: bboxOf(pts), length: polylineLength(pts) });
    }
  }

  frags = dropDuplicates(frags, options.overlapTolerance);
  const remaining = new Set(frags);
  const lookBack = Math.max(options.endpointTolerance, 1);

  /** Everything the chain could carry on with, best first. */
  const findContinuations = (chain: Point2D[]): Continuation[] => {
    const end = chain[chain.length - 1];
    const dir = endDirection(chain, false, lookBack);
    const reach = Math.max(options.gapTolerance, options.overlapTolerance);
    const overlapSq = options.overlapTolerance * options.overlapTolerance;
    const found: Continuation[] = [];
    const consider = (c: Continuation) => {
      found.push(c);
    };

    for (const f of [...remaining]) {
      if (
        end.x < f.bbox.minX - reach ||
        end.x > f.bbox.maxX + reach ||
        end.y < f.bbox.minY - reach ||
        end.y > f.bbox.maxY + reach
      ) {
        continue;
      }
      const pts = f.points;

      // Its ends, close by or across a short gap.
      for (const atStart of [true, false]) {
        const p = atStart ? pts[0] : pts[pts.length - 1];
        const d = dist(end, p);
        const ordered = atStart ? pts : [...pts].reverse();
        if (d <= options.endpointTolerance) {
          consider({ frag: f, points: ordered, gap: d, score: d });
          continue;
        }
        if (d <= options.gapTolerance) {
          const u = unit(p.x - end.x, p.y - end.y);
          const fDir = endDirection(pts, atStart, lookBack);
          const dotA = dir.x * u.x + dir.y * u.y;
          const dotB = -(fDir.x * u.x + fDir.y * u.y);
          const perp = Math.abs((p.x - end.x) * -dir.y + (p.y - end.y) * dir.x);
          if (dotA >= 0.85 && dotB >= 0.85 && perp <= options.perpTolerance) {
            consider({ frag: f, points: ordered, gap: d, score: d + options.endpointTolerance });
          } else if (d <= options.cornerGapTolerance && isCornerGap(dotA, dotB, perp, Math.abs((end.x - p.x) * -fDir.y + (end.y - p.y) * fDir.x), options)) {
            // A corner drawn with a gap in it. Straight gaps are tried first, so this only wins
            // where there's nothing better.
            consider({ frag: f, points: ordered, gap: d, score: 2 * options.gapTolerance + d });
          }
        }
      }

      // The chain's end runs along it: carry on from there, the way the chain was heading.
      const near = nearestOnPolyline(end, pts);
      if (near.seg >= 0 && near.distSq <= overlapSq) {
        const a = pts[near.seg];
        const b = pts[near.seg + 1];
        const segDir = unit(b.x - a.x, b.y - a.y);
        const along = dir.x * segDir.x + dir.y * segDir.y;
        if (Math.abs(along) >= 0.7) {
          const at = lerp(a, b, near.t);
          const rest = along > 0 ? [at, ...pts.slice(near.seg + 1)] : [at, ...pts.slice(0, near.seg + 1).reverse()];
          const restLen = polylineLength(rest);
          if (restLen <= options.overlapTolerance) {
            // All of it is behind the chain's end already: it's used up.
            remaining.delete(f);
            continue;
          }
          consider({ frag: f, points: rest, gap: 0, score: Math.sqrt(near.distSq) });
        }
      }
    }
    return found.sort((a, b) => a.score - b.score);
  };

  /**
   * If the chain's end has come back onto its start (or its start lies on its end), returns the
   * closed outline, trimmed of any doubled-up bit.
   */
  const closeIfBack = (chain: Point2D[], length: number): Point2D[] | null => {
    if (chain.length < 3 || length < 4 * options.gapTolerance) return null;
    const start = chain[0];
    const end = chain[chain.length - 1];
    if (dist(start, end) <= options.endpointTolerance) {
      return chain.slice(0, -1);
    }
    const overlapSq = options.overlapTolerance * options.overlapTolerance;
    const window = 3 * options.gapTolerance;
    // The end lies on the start's first stretch.
    let acc = 0;
    let lastSeg = 0;
    while (lastSeg < chain.length - 2 && acc < window) {
      acc += dist(chain[lastSeg], chain[lastSeg + 1]);
      lastSeg++;
    }
    const nearStart = nearestOnPolyline(end, chain, 0, Math.min(lastSeg, chain.length - 2));
    if (nearStart.seg >= 0 && nearStart.distSq <= overlapSq) {
      const at = lerp(chain[nearStart.seg], chain[nearStart.seg + 1], nearStart.t);
      return [at, ...chain.slice(nearStart.seg + 1, -1)];
    }
    // The start lies on the end's last stretch.
    acc = 0;
    let firstSeg = chain.length - 1;
    while (firstSeg > 1 && acc < window) {
      acc += dist(chain[firstSeg], chain[firstSeg - 1]);
      firstSeg--;
    }
    const nearEnd = nearestOnPolyline(start, chain, Math.max(firstSeg, 1), chain.length - 1);
    if (nearEnd.seg >= 0 && nearEnd.distSq <= overlapSq) {
      const at = lerp(chain[nearEnd.seg], chain[nearEnd.seg + 1], nearEnd.t);
      return [...chain.slice(0, nearEnd.seg + 1), at];
    }
    return null;
  };

  while (remaining.size > 0) {
    let first: Fragment | null = null;
    for (const f of remaining) if (!first || f.length > first.length) first = f;
    remaining.delete(first!);

    const chain: Point2D[] = [...first!.points];
    const strokeIds = [first!.strokeId];
    const styleKeys = [first!.styleKey];
    const gaps: BridgedGap[] = [];
    let length = first!.length;
    let closed: Point2D[] | null = null;
    let flipped = false;

    // Where the chain could have gone another way, to come back to when it runs into a dead end
    // without having closed (a short line leaving an outline at a corner).
    interface Step {
      frag: Fragment;
      alternatives: Continuation[];
      chainLength: number;
      count: number;
      gapCount: number;
      length: number;
    }
    interface Saved {
      chain: Point2D[];
      strokeIds: string[];
      styleKeys: string[];
      gaps: BridgedGap[];
      length: number;
      steps: Step[];
    }
    let steps: Step[] = [];
    let saved: Saved | null = null;
    let backtracks = 0;
    let gaveUp = false;

    const take = (next: Continuation, alternatives: Continuation[]) => {
      steps.push({ frag: next.frag, alternatives, chainLength: chain.length, count: strokeIds.length, gapCount: gaps.length, length });
      remaining.delete(next.frag);
      const end = chain[chain.length - 1];
      if (next.gap > options.endpointTolerance) gaps.push({ a: end, b: next.points[0], length: next.gap });
      pushPoints(chain, next.points);
      length += next.gap + polylineLength(next.points);
      strokeIds.push(next.frag.strokeId);
      styleKeys.push(next.frag.styleKey);
    };

    /** Puts the chain back as it was before the step. */
    const undo = (step: Step) => {
      chain.length = step.chainLength;
      strokeIds.length = step.count;
      styleKeys.length = step.count;
      gaps.length = step.gapCount;
      length = step.length;
      remaining.add(step.frag);
    };

    /** Goes back to the last place with another way to go and takes it. False when there is none left. */
    const backtrack = (): boolean => {
      saved ??= { chain: [...chain], strokeIds: [...strokeIds], styleKeys: [...styleKeys], gaps: [...gaps], length, steps: [...steps] };
      while (steps.length > 0 && backtracks < MAX_BACKTRACKS) {
        const step = steps.pop()!;
        undo(step);
        const alt = step.alternatives.find((c) => remaining.has(c.frag));
        if (!alt) continue;
        backtracks++;
        take(alt, step.alternatives.filter((c) => c !== alt));
        return true;
      }
      // Nothing closed it: leave it as it was.
      for (const step of steps) remaining.add(step.frag);
      chain.length = 0;
      chain.push(...saved.chain);
      strokeIds.length = 0;
      strokeIds.push(...saved.strokeIds);
      styleKeys.length = 0;
      styleKeys.push(...saved.styleKeys);
      gaps.length = 0;
      gaps.push(...saved.gaps);
      length = saved.length;
      steps = saved.steps;
      for (const step of steps) remaining.delete(step.frag);
      return false;
    };

    /** Whether the chain's two ends are close enough to join with a straight line. */
    const nearlyClosed = (): boolean => {
      const gap = dist(chain[0], chain[chain.length - 1]);
      return chain.length >= 3 && gap <= options.closeTolerance && gap <= options.maxCloseGapRatio * (length + gap);
    };

    for (;;) {
      closed = closeIfBack(chain, length);
      if (closed) break;
      const next = findContinuations(chain).filter((c) => remaining.has(c.frag));
      if (next.length > 0) {
        take(next[0], next.slice(1));
        continue;
      }
      // Nowhere to go but the chain has come all the way round (a corner drawn with a gap in it
      // ends it a little short of where it began): it's the outline, not a dead end to back out of.
      if (nearlyClosed()) break;
      if (!gaveUp && steps.length > 0) {
        if (backtrack()) continue;
        gaveUp = true;
      }
      if (!flipped) {
        // Try carrying on from the other end.
        chain.reverse();
        flipped = true;
        steps = [];
        saved = null;
        backtracks = 0;
        gaveUp = false;
        continue;
      }
      break;
    }

    if (!closed && nearlyClosed()) {
      gaps.push({ a: chain[chain.length - 1], b: chain[0], length: dist(chain[0], chain[chain.length - 1]) });
      closed = chain;
    }

    if (closed && closed.length >= 3) {
      loops.push(makeLoop(closed, strokeIds, styleKeys, gaps));
    } else {
      openChains.push({ points: chain, strokeIds: [...new Set(strokeIds)], styleKeys: [...new Set(styleKeys)] });
    }
  }

  return { loops, openChains };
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

/**
 * Patterns with seam allowance included often draw each piece twice in the same line style: the
 * cut line, and the stitching line inside it. These are one piece, with the gap between the two
 * lines as its seam allowance.
 */
import { bboxContainsPoint, distanceToPolygon, pointInPolygon, samplePolyline } from "./polygon";
import type { Loop } from "./loops";
import type { Point2D } from "./types";

interface SeamAllowanceOptions {
  /** A gap narrower than this is the two lines running together (a fold, a dart): no allowance. */
  sameLine: number;
  /** The narrowest seam allowance. Lines closer than this all round are sizes, or drawn twice. */
  minWidth: number;
  /** The widest seam allowance (a deep hem). */
  maxWidth: number;
}

/** In points (1/72 in): a seam allowance is 1/8 in to 2 in. */
export const DEFAULT_SEAM_ALLOWANCE_OPTIONS: SeamAllowanceOptions = {
  sameLine: 1.5,
  minWidth: 9,
  maxWidth: 144,
};

export function scaleSeamAllowanceOptions(o: SeamAllowanceOptions, k: number): SeamAllowanceOptions {
  return { sameLine: o.sameLine * k, minWidth: o.minWidth * k, maxWidth: o.maxWidth * k };
}

/** How many points along each outline are measured. */
const SAMPLES = 240;

function sampleLoop(loop: Loop): Point2D[] {
  return samplePolyline([...loop.points, loop.points[0]], SAMPLES);
}

/** How many of them (0 to 1) pass the test. */
function share<T>(items: readonly T[], test: (item: T) => boolean): number {
  return items.length ? items.filter(test).length / items.length : 0;
}

/**
 * Whether `inner` is the stitching line of a piece cut along `outer`: it sits inside it (touching
 * where there's no allowance), and the two stay about a seam allowance apart all round. A dart
 * drawn only on the stitching line, or a corner cut off the cut line, is allowed for.
 */
export function isStitchLineOf(outer: Loop, inner: Loop, options: SeamAllowanceOptions): boolean {
  if (inner.area >= outer.area) return false;
  const margin = options.sameLine;
  if (
    inner.bbox.minX < outer.bbox.minX - margin ||
    inner.bbox.minY < outer.bbox.minY - margin ||
    inner.bbox.maxX > outer.bbox.maxX + margin ||
    inner.bbox.maxY > outer.bbox.maxY + margin
  ) {
    return false;
  }
  const innerPts = sampleLoop(inner);
  const gaps = innerPts.map((p) => distanceToPolygon(p, outer.points));
  // Inside, or on the cut line.
  const inside = innerPts.map((p, i) => gaps[i] <= margin || (bboxContainsPoint(outer.bbox, p) && pointInPolygon(p, outer.points)));
  if (share(inside, Boolean) < 0.97) return false;
  // About a seam allowance in from the cut line nearly all round...
  if (share(gaps, (g) => g <= options.maxWidth) < 0.85) return false;
  // ...and really in from it for a good part of the way.
  if (share(gaps, (g) => g >= options.minWidth) < 0.15) return false;
  // Nothing of the cut line far from the stitching line: a pocket inside a piece isn't its stitching line.
  const outerPts = sampleLoop(outer);
  if (share(outerPts, (p) => distanceToPolygon(p, inner.points) <= options.maxWidth * 1.5) < 0.9) return false;
  return true;
}

/** Something with an outline that can hold another (a piece found on the pattern). */
interface Nestable {
  id: string;
  boundary: Loop;
  outlines: Loop[];
  parentId?: string;
  stitchLine?: Loop;
}

/**
 * Joins each piece's stitching line to its cut line: the two become one piece, cut along the outer
 * line, with the inner one as its `stitchLine`. Three or more outlines nested like this are sizes,
 * not a seam allowance, and are left as they are. So are pieces with more than one outline
 * already (other sizes).
 */
export function joinStitchLines<T extends Nestable>(pieces: readonly T[], options: SeamAllowanceOptions): T[] {
  const single = pieces.filter((p) => p.outlines.length === 1 && !p.stitchLine);
  const outerOf = new Map<string, T>();
  for (const inner of single) {
    const outer = single
      .filter((o) => o !== inner && o.boundary.area > inner.boundary.area && isStitchLineOf(o.boundary, inner.boundary, options))
      .sort((a, b) => a.boundary.area - b.boundary.area)[0];
    if (outer) outerOf.set(inner.id, outer);
  }
  const innersOf = new Map<string, number>();
  for (const outer of outerOf.values()) innersOf.set(outer.id, (innersOf.get(outer.id) ?? 0) + 1);
  const pairs = new Map<string, T>();
  for (const [innerId, outer] of outerOf) {
    // A nest of sizes: this outline has one inside it too, or is one of several inside the outer.
    if (innersOf.has(innerId) || outerOf.has(outer.id) || innersOf.get(outer.id)! > 1) continue;
    pairs.set(innerId, outer);
  }
  if (pairs.size === 0) return [...pieces];

  const byId = new Map(pieces.map((p) => [p.id, p]));
  const joined = new Map<string, T>();
  for (const [innerId, outer] of pairs) {
    const inner = byId.get(innerId)!;
    joined.set(outer.id, { ...outer, outlines: [outer.boundary, inner.boundary], stitchLine: inner.boundary });
  }
  return pieces
    .filter((p) => !pairs.has(p.id))
    .map((p) => {
      const next = joined.get(p.id) ?? p;
      // What was inside the stitching line is inside the joined piece.
      const parent = next.parentId && pairs.get(next.parentId);
      return parent ? { ...next, parentId: parent.id } : next;
    });
}

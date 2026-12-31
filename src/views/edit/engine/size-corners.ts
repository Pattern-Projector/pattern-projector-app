/**
 * A piece's corners matched by hand between its sizes, kept with the piece (`data.sizeCorners`) so grading between sizes and
 * New size both use them. Each is kept as how far across and down its size's outline it is, so it stays with a piece that's
 * been moved. Ones that aren't on the sizes' lines any more (the piece was turned, say) are left out.
 */
import { cornersOnMore, DEFAULT_MATCH_OPTIONS, scaleMatchOptions, type HandCorners } from "@/lib/pattern-geometry/match-sizes";
import { bboxOf, pointToSegment } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";
import type { BlendablePiece } from "./size-outlines";

/** One corner of a piece: where it is on each size, by the size's id. */
export type SizeCorner = { size: string; x: number; y: number }[];

/** How far from its size's line a corner can be and still be on it, in pattern units (1/16 in). */
const ON_LINE = 6;

/** How corners are told apart, in pattern units. */
export const CORNER_OPTIONS = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72);

/** The outline a size (by its id) has on the piece. */
function outlineOfSize(piece: BlendablePiece, id: string): readonly Point2D[] | null {
  const place = piece.sizes.findIndex((s) => s.id === id);
  return piece.outlines.find((o) => o.size === place)?.loop.points ?? null;
}

/** The point of a closed outline nearest to `p`, and how far off it is. */
export function nearestOnOutline(points: readonly Point2D[], p: Point2D): { point: Point2D; distance: number } {
  let best = { point: p, distance: Infinity };
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const { distSq, t } = pointToSegment(p, a, b);
    const distance = Math.sqrt(distSq);
    if (distance < best.distance) best = { point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, distance };
  });
  return best;
}

/** Keeps corners matched by hand with their piece. With none, it's back to the ones the app finds. */
export function keepSizeCorners(layer: paper.Layer, piece: BlendablePiece, corners: readonly SizeCorner[] | null) {
  const { sizeCorners: _, ...data } = layer.data ?? {};
  const kept = (corners ?? []).map((corner) =>
    corner.flatMap(({ size, x, y }) => {
      const outline = outlineOfSize(piece, size);
      if (!outline) return [];
      const box = bboxOf(outline);
      return [{ size, x: (x - box.minX) / (box.maxX - box.minX || 1), y: (y - box.minY) / (box.maxY - box.minY || 1) }];
    }),
  );
  layer.data = kept.length > 0 ? { ...data, sizeCorners: kept } : data;
}

/** The corners matched by hand kept with a piece, or null when it has none that are on its lines. */
export function sizeCornersOf(layer: paper.Layer | null | undefined, piece: BlendablePiece): SizeCorner[] | null {
  const kept = layer?.data?.sizeCorners as SizeCorner[] | undefined;
  if (!Array.isArray(kept)) return null;
  const corners: SizeCorner[] = [];
  for (const corner of kept) {
    const placed: SizeCorner = [];
    for (const { size, x, y } of corner) {
      const outline = outlineOfSize(piece, size);
      if (!outline) continue;
      const box = bboxOf(outline);
      const at = { x: box.minX + x * (box.maxX - box.minX), y: box.minY + y * (box.maxY - box.minY) };
      if (nearestOnOutline(outline, at).distance > ON_LINE) return null;
      placed.push({ size, ...at });
    }
    if (placed.length > 0) corners.push(placed);
  }
  return corners.length > 0 ? corners : null;
}

/** Corners as the matching takes them, by each size's number (`numberOf` its id), and on every one of `outlines` they can be put on. */
export function handCorners(corners: readonly SizeCorner[], numberOf: (id: string) => number | undefined, outlines: Parameters<typeof cornersOnMore>[1]): HandCorners {
  const numbered = corners.map((corner) =>
    Object.fromEntries(corner.flatMap(({ size, x, y }) => (numberOf(size) === undefined ? [] : [[numberOf(size)!, { x, y }]]))),
  );
  return cornersOnMore(numbered, outlines, CORNER_OPTIONS);
}

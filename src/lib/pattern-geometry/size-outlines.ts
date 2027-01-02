/**
 * Each size's outline of each piece in a pattern, so one size can be blended into the next. Every
 * size is found on its own, closed with the lines all sizes share (a fold, a centre front drawn
 * once), as showing one size does. The outlines are then grouped into pieces.
 */
import { findExtrasToKeep } from "./keep-extras";
import { withoutLayoutPicture } from "./layout-picture";
import type { Loop } from "./loops";
import { DEFAULT_PIECE_OPTIONS, type PieceOptions } from "./pieces";
import { DEFAULT_MATCH_OPTIONS, withoutCorners, type MatchOptions, type Mark } from "./match-sizes";
import { bboxOf, type BBox } from "./polygon";
import type { Stroke } from "./types";

/** Outlines of one piece in two sizes next to each other: the smaller is at least this much of the larger's area... */
const SIZE_AREA_RATIO = 0.6;
/** ...and at least this much of its box is over the larger's. */
const SIZE_OVERLAP = 0.8;

/** One size's outline of a piece. */
export interface SizeOutline {
  /** Which size: its place in the list of sizes, from 0. */
  size: number;
  loop: Loop;
  /** Whether it needed a line drawn once for every size to close. */
  shared: boolean;
  /** The line style of its size, and of each line in it that's drawn in another, by the line's id. */
  styleKey?: string;
  borrowed?: ReadonlyMap<string, string>;
}

/** A piece: each size's outline of it, largest first, and the sizes it has none for. */
export interface SizedPiece {
  outlines: SizeOutline[];
  missing: number[];
}

/** How much of the smaller box is inside the larger. */
function overlapOfSmaller(a: BBox, b: BBox): number {
  const w = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const h = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const area = (r: BBox) => (r.maxX - r.minX) * (r.maxY - r.minY);
  return (w * h) / Math.max(1, Math.min(area(a), area(b)));
}

/** Whether two outlines are the same one, found twice (a line drawn over itself, or a piece printed twice for two paper sizes). */
function sameOutline(a: SizeOutline, b: SizeOutline, tolerance: number): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= tolerance;
  const p = a.loop.bbox;
  const q = b.loop.bbox;
  return a.size === b.size && near(p.minX, q.minX) && near(p.minY, q.minY) && near(p.maxX, q.maxX) && near(p.maxY, q.maxY);
}

/**
 * Each size's outlines grouped into pieces: an outline joins the piece whose last (smallest so
 * far) outline it sits over, is near the size of, and has no outline of its size yet. Without one,
 * any other outline of a piece will do: sizes that get wider as they get shorter are all about as
 * big, so the last isn't always the size beside it. An outline found twice counts once.
 */
function groupIntoPieces(outlines: readonly SizeOutline[], tolerance: number): SizeOutline[][] {
  const pieces: SizeOutline[][] = [];
  const isBeside = (o: SizeOutline, q: SizeOutline) => o.loop.area >= SIZE_AREA_RATIO * q.loop.area && overlapOfSmaller(o.loop.bbox, q.loop.bbox) >= SIZE_OVERLAP;
  for (const o of [...outlines].sort((a, b) => b.loop.area - a.loop.area)) {
    if (pieces.some((p) => p.some((q) => sameOutline(o, q, tolerance)))) continue;
    const without = pieces.filter((p) => !p.some((q) => q.size === o.size));
    const piece = without.find((p) => isBeside(o, p[p.length - 1])) ?? without.find((p) => p.some((q) => isBeside(o, q)));
    if (piece) piece.push(o);
    else pieces.push([o]);
  }
  return pieces;
}

/** The outlines of one size, not yet grouped into pieces (see `sizeOutlines`). `size` is its place in the list of sizes (`sizeKeys`). */
export function outlinesOfSize(strokes: readonly Stroke[], sizeKeys: readonly string[], size: number, options: PieceOptions = DEFAULT_PIECE_OPTIONS): SizeOutline[] {
  const key = sizeKeys[size];
  const extras = findExtrasToKeep(strokes, [key], options, sizeKeys);
  const shared = new Set(extras.sharedEdgeIds);
  const styleOf = new Map(strokes.map((s) => [s.id, s.styleKey]));
  return extras.pieces.map((p) => {
    const borrowed = new Map(p.boundary.strokeIds.map((id) => [id, styleOf.get(id)!] as const).filter(([, style]) => style !== key));
    return { size, loop: p.boundary, shared: p.boundary.strokeIds.some((id) => shared.has(id)), styleKey: key, ...(borrowed.size > 0 ? { borrowed } : {}) };
  });
}

/**
 * The outlines, without the lines each only borrows: one of another size's that fills a gap here, and that no outline of
 * that size has. It's still that size's line, and cleaning up would take it away with this outline's. The shape stays.
 */
function withOwnLines(found: readonly SizeOutline[], sizes: number): SizeOutline[] {
  const sizeOf = new Map(found.flatMap(({ styleKey, size }) => (styleKey === undefined ? [] : [[styleKey, size] as const])));
  const linesOf = new Map<number, Set<string>>();
  for (const { size, loop } of found) linesOf.set(size, new Set([...(linesOf.get(size) ?? []), ...loop.strokeIds]));
  // The style of a size with no outlines at all isn't known, so any style could be its.
  const allKnown = linesOf.size >= sizes;
  const isBorrowed = (id: string, style: string) => {
    const size = sizeOf.get(style);
    return size === undefined ? !allKnown : !linesOf.get(size)!.has(id);
  };
  return found.map((o) => {
    const { borrowed, loop } = o;
    if (!borrowed) return o;
    const strokeIds = loop.strokeIds.filter((id) => !borrowed.has(id) || !isBorrowed(id, borrowed.get(id)!));
    return strokeIds.length === loop.strokeIds.length ? o : { ...o, loop: { ...loop, strokeIds } };
  });
}

/** The outlines of `sizes` sizes as pieces, each with the sizes it has none for. A small picture of the pattern isn't one. */
export function piecesOfOutlines(found: readonly SizeOutline[], sizes: number, options: PieceOptions = DEFAULT_PIECE_OPTIONS): SizedPiece[] {
  const pieces = groupIntoPieces(withOwnLines(found, sizes), options.loop.sameOutline);
  return withoutLayoutPicture(pieces, (outlines) => outlines).map((outlines) => {
    const present = new Set(outlines.map((o) => o.size));
    return { outlines, missing: Array.from({ length: sizes }, (_, size) => size).filter((size) => !present.has(size)) };
  });
}

/**
 * The pattern's pieces, each with one outline for each size it has. `sizeKeys` are the line styles
 * that tell the sizes apart, smallest first; a size is its place in that list. A line that isn't
 * in one of those styles is shared by every size. Also returns the id of every line in an outline
 * (counting an outline found twice), so what's left can be looked at for notches. `options` are
 * in the lines' own units (see `scalePieceOptions`).
 */
export function sizeOutlines(
  strokes: readonly Stroke[],
  sizeKeys: readonly string[],
  options: PieceOptions = DEFAULT_PIECE_OPTIONS,
): { pieces: SizedPiece[]; outlineStrokeIds: ReadonlySet<string> } {
  const found = sizeKeys.flatMap((_, size) => outlinesOfSize(strokes, sizeKeys, size, options));
  return { pieces: piecesOfOutlines(found, sizeKeys.length, options), outlineStrokeIds: new Set(found.flatMap((o) => o.loop.strokeIds)) };
}

/**
 * The small marks that might be notches: lines that aren't part of an outline or a corner of one (`found`,
 * from `sizeOutlines`), no bigger than a notch and not a speck. Each is for the size whose key its
 * line style is, or -1 when it's drawn for every size. `isMark` can rule lines out (dashed ones). With
 * other sizes ruled out, and only one size's line having any, they're for every size: a size in dashed
 * lines has its notches drawn solid, as the one size is.
 */
export function sizeMarks(
  strokes: readonly Stroke[],
  found: { pieces: readonly SizedPiece[]; outlineStrokeIds: ReadonlySet<string> },
  sizeKeys: readonly string[],
  isMark: (stroke: Stroke) => boolean = () => true,
  options: MatchOptions = DEFAULT_MATCH_OPTIONS,
): Mark[] {
  const small: Mark[] = [];
  for (const s of strokes) {
    if (found.outlineStrokeIds.has(s.id) || !isMark(s)) continue;
    const points = s.polylines.flatMap((pl) => pl.points);
    const box = bboxOf(points);
    const across = Math.hypot(box.maxX - box.minX, box.maxY - box.minY);
    if (across >= options.notchMin && across <= options.notchMax) small.push({ id: s.id, size: sizeKeys.indexOf(s.styleKey), points, box });
  }
  const marks = withoutCorners(small, found.pieces.flatMap((p) => p.outlines.map((o) => o.loop)), options);
  const withMarks = new Set(marks.map((m) => m.size).filter((size) => size >= 0));
  /** A bit of the size's own line, at a corner of it. */
  const isScrap = ({ box }: Mark) => Math.hypot(box.maxX - box.minX, box.maxY - box.minY) < 2 * options.notchMin;
  const canMark = new Set(strokes.filter(isMark).map((s) => s.styleKey));
  return withMarks.size === 1 && sizeKeys.some((key) => !canMark.has(key)) ? marks.map((m) => (isScrap(m) ? m : { ...m, size: -1 })) : marks;
}

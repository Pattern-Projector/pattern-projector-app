/**
 * The pattern's sizes told apart by line style, in order, from its lines alone: no paper.js, so it
 * can be worked out in a worker (size-worker.ts) while the page carries on. It takes a while for a
 * pattern drawn in a style for each of many sizes.
 */
import { guessCutStyles, type StyleInfo } from "@/lib/pattern-geometry/pieces";
import { bboxOf } from "@/lib/pattern-geometry/polygon";
import { sizeOutlines } from "@/lib/pattern-geometry/size-outlines";
import type { Stroke } from "@/lib/pattern-geometry/types";
import { EDIT_PIECE_OPTIONS } from "./piece-plan";

/** A piece's lines, for finding its sizes: each line with its style, and what each style is like. */
export interface SizeOrderPiece {
  strokes: Stroke[];
  styles: StyleInfo[];
}

/** What's needed to put the sizes told apart by line style in order. */
export interface SizeOrderRequest {
  pieces: SizeOrderPiece[];
  /** The line styles picked as one size each (settings.styleSizes), if any. */
  picked: string[];
}

/** What tells one size's lines from the others, for a size told apart by line style. */
const styleSizeKey = (style: string) => `size:${style}`;

/**
 * The line styles that are a piece's sizes, in the order found: the ones picked as sizes or,
 * without two of those, the ones that draw its cut line again for each size. None when there are
 * fewer than two.
 */
export function styleSizesOf(strokes: readonly Stroke[], styles: readonly StyleInfo[], picked: readonly string[]): string[] {
  if (picked.length >= 2) return [...picked];
  const keys = cutStylesOf(strokes, styles);
  return keys.length >= 2 ? keys : [];
}

/** The line styles a piece's cut line is drawn in, the likeliest first (see `guessCutStyles`), with each size's when it has more than one. */
export function cutStylesOf(strokes: readonly Stroke[], styles: readonly StyleInfo[]): string[] {
  // No lines (a piece not loaded yet, or emptied): no sizes, and no drawing to frame.
  if (strokes.length === 0) return [];
  // Guessing takes an outline round the whole drawing for a frame, and the biggest size of a piece on its own is that. A line far off keeps it from being one.
  const box = bboxOf(strokes.flatMap((s) => s.polylines.flatMap((pl) => pl.points)));
  const far = Math.max(box.maxX - box.minX, box.maxY - box.minY);
  const distant: Stroke = { id: "distant", styleKey: "distant", polylines: [{ points: [{ x: box.minX - far, y: box.minY - far }, { x: box.maxX + far, y: box.maxY + far }], closed: false }] };
  return guessCutStyles([...strokes, distant], [...styles], EDIT_PIECE_OPTIONS, true).styleKeys;
}

/** Each piece with outlines for two or more sizes: the line styles of its sizes, smallest outline first. */
function sizeStylesBySmallest(piece: SizeOrderPiece, picked: readonly string[]): string[][] {
  const sizes = styleSizesOf(piece.strokes, piece.styles, picked);
  if (sizes.length < 2) return [];
  const keyOf = new Map(sizes.map((style) => [style, styleSizeKey(style)]));
  const strokes = piece.strokes.map((s) => (keyOf.has(s.styleKey) ? { ...s, styleKey: keyOf.get(s.styleKey)! } : s));
  return sizeOutlines(strokes, sizes.map(styleSizeKey), EDIT_PIECE_OPTIONS)
    .pieces.filter((p) => p.outlines.length >= 2)
    .map((p) => [...p.outlines].sort((a, b) => a.loop.area - b.loop.area).map((o) => sizes[o.size]));
}

/**
 * How many line styles a piece has to be drawn in to take them for sizes. Two outlines in two
 * styles, one round the other, are as often a cut line and a stitching or other line as two
 * sizes; patterns drawn in a style for each size have more than that.
 */
const STYLE_SIZES_AT_LEAST = 3;

/**
 * The line styles that are the pattern's sizes, smallest first. Each piece puts its sizes in
 * order by how big they are; a style's place is its average place among the pieces that have the
 * most sizes. None when no piece is drawn in enough of them (see `STYLE_SIZES_AT_LEAST`), unless
 * they were picked as sizes.
 */
export function styleSizeOrder(req: SizeOrderRequest): string[] {
  const found = req.pieces.flatMap((piece) => sizeStylesBySmallest(piece, req.picked));
  const most = Math.max(0, ...found.map((styles) => styles.length));
  if (most < STYLE_SIZES_AT_LEAST && req.picked.length < 2) return [];
  const ranks = new Map<string, number[]>();
  for (const styles of found) {
    if (styles.length < most) continue;
    styles.forEach((style, rank) => ranks.set(style, [...(ranks.get(style) ?? []), rank]));
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return [...ranks.entries()].sort((a, b) => mean(a[1]) - mean(b[1])).map(([style]) => style);
}

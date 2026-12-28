/**
 * The pattern's sizes told apart by line style, in order, from its lines alone: no paper.js, so it
 * can be worked out in a worker (size-worker.ts) while the page carries on. It takes a while for a
 * pattern drawn in a style for each of many sizes.
 */
import { guessCutStyles, type StyleInfo } from "@/lib/pattern-geometry/pieces";
import { bboxOf } from "@/lib/pattern-geometry/polygon";
import { outlinesOfSize, piecesOfOutlines, sizeOutlines, type SizedPiece, type SizeOutline } from "@/lib/pattern-geometry/size-outlines";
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

/** A layer's lines, to find the outlines in that can be drawn again (see clean-up.ts). */
export interface OutlineSearch extends SizeOrderPiece {
  /** The line style each size's lines are in here, or none for a pattern with one size: its cut lines' style is guessed. */
  keys: string[];
}

/** The outlines found in a layer, each size's on its own. */
export interface OutlinesFound {
  outlines: SizeOutline[];
}

/** Each layer's outlines, of each size: no paper.js, so it can be done in a worker (outline-worker.ts). */
export function searchForOutlines(requests: readonly OutlineSearch[]): OutlinesFound[] {
  return requests.map(({ strokes, styles, keys }) => {
    const own = keys.length > 0 ? keys : cutStylesOf(strokes, styles).slice(0, 1);
    return { outlines: own.flatMap((key, size) => outlinesOfSize(strokes, key, size, EDIT_PIECE_OPTIONS)) };
  });
}

/** A layer's outlines as pieces. A pattern with one size has it at place 0. */
export const piecesFound = ({ keys }: OutlineSearch, outlines: readonly SizeOutline[]): SizedPiece[] => piecesOfOutlines(outlines, Math.max(1, keys.length), EDIT_PIECE_OPTIONS);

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
function cutStylesOf(strokes: readonly Stroke[], styles: readonly StyleInfo[]): string[] {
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
  const found = sizeOutlines(strokes, sizes.map(styleSizeKey), EDIT_PIECE_OPTIONS)
    .pieces.filter((p) => p.outlines.length >= 2)
    .map((p) => [...p.outlines].sort((a, b) => a.loop.area - b.loop.area).map((o) => sizes[o.size]));
  const dashed = new Set(piece.styles.filter((s) => s.dashed).map((s) => s.key));
  if (sizes.length < STYLE_SIZES_AT_LEAST || found.some((s) => s.length === sizes.length) || !sizes.every((s) => dashed.has(s))) return found;
  // No piece closes in every size, but styles that are all dashed are sizes all the same: a bigger one's lines reach further.
  return [[...sizes].sort((a, b) => reachOf(piece.strokes, a) - reachOf(piece.strokes, b))];
}

/** How far across and down the lines of a style reach, together. */
function reachOf(strokes: readonly Stroke[], style: string): number {
  const box = bboxOf(strokes.filter((s) => s.styleKey === style).flatMap((s) => s.polylines.flatMap((l) => l.points)));
  return box.maxX - box.minX + (box.maxY - box.minY);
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
 * most sizes, with those the rest have in between (see `withSizesBetween`). None when no piece is drawn in enough of them (see `STYLE_SIZES_AT_LEAST`), unless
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
  const order = [...ranks.entries()].sort((a, b) => mean(a[1]) - mean(b[1])).map(([style]) => style);
  return withSizesBetween(order, found);
}

/**
 * Adds the sizes that the pieces with the most don't have, as when a line of theirs stops short:
 * ones that other pieces have between the same two sizes, next to each other in `order`, each time.
 */
function withSizesBetween(order: readonly string[], found: readonly string[][]): string[] {
  const after = new Map<string, Set<string>>();
  for (const styles of found) {
    styles.forEach((style, i) => {
      if (order.includes(style)) return;
      const [a, b] = [order.indexOf(styles[i - 1]), order.indexOf(styles[i + 1])];
      const place = a >= 0 && b === a + 1 ? styles[i - 1] : "";
      after.set(style, (after.get(style) ?? new Set()).add(place));
    });
  }
  // Two in one place could be either way round.
  const between = (size: string) => [...after].filter(([, places]) => places.size === 1 && places.has(size)).map(([style]) => style);
  return order.flatMap((size) => (between(size).length === 1 ? [size, ...between(size)] : [size]));
}

/**
 * Paper.js adapter for each size's outline of a piece: turns the piece's lines into plain strokes,
 * one line style for each size, and hands them to the geometry that finds the outlines. The sizes
 * aren't set by the person: they're the pattern's layers named like sizes or, without them, the
 * line styles that draw the same piece again and again. A piece puts them in order by how big
 * their outlines are.
 */
import type { SizedOutline } from "@/lib/pattern-geometry/blend-sizes";
import { cornerStyles, type DashedLine } from "@/lib/pattern-geometry/corner-dashes";
import { FIT_SIZES } from "@/lib/pattern-geometry/grade-sizes";
import { DEFAULT_MATCH_OPTIONS, notchHits, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { missedBetween } from "@/lib/pattern-geometry/missed-sizes";
import type { StyleInfo } from "@/lib/pattern-geometry/pieces";
import { polylineLength } from "@/lib/pattern-geometry/polygon";
import { guessSizes, sizeIdOf, type PatternSize } from "@/lib/pattern-geometry/sizes";
import { sizeMarks, sizeOutlines, type SizedPiece } from "@/lib/pattern-geometry/size-outlines";
import type { Point2D, Stroke } from "@/lib/pattern-geometry/types";
import { t } from "@/lib/i18n";
import { historyStamp } from "./history";
import { getLayoutPieces } from "./layout-copies";
import { collectLeafItems, getStrokeStyleKeyAndSummary, itemToPolylines } from "./piece-detect";
import { EDIT_PIECE_OPTIONS, PX_SCALE } from "./piece-plan";
import { styleSizesOf, type OutlineSearch, type SizeOrderPiece } from "./size-order";
import { settings } from "./state";
import { styleKeyOf } from "./style-select";

/** A size's name by its place, smallest first. */
const numbered = (n: number) => t("Edit.sizeNumbered").replace("{n}", String(n));

/** What tells one size's lines from the others: its layer or line style, not its name. */
const sizeKeyOf = (size: PatternSize) => `size:${sizeIdOf(size)}`;

/**
 * What a line is drawn like, for telling sizes apart: its colour, width and dashes. The select tool
 * counts every dashed line of a colour and width as one style, because the dashes of one printed
 * line come out a little different on each path. Sizes drawn with different dashes (long dashes,
 * dots, dash and dot) need telling apart, so a dashed line also has how many dashes and gaps
 * make its pattern, how much of it is dash, and how many times longer its longest dash is than its
 * gaps and than its next dash, which stay the same when it's stretched. A dashed line's blacks that
 * look the same are one colour. A solid line's aren't: page frames are often in another black than
 * the pattern.
 */
export function ownStyleKeyOf(item: paper.Item): string | null {
  const [first] = sizeStyleKeysBefore(item);
  if (!first?.includes(":dashed")) return first ?? null;
  const key = inOneBlack(first);
  const { dashes, gaps } = dashesOf(item);
  if (dashes.length === 0 || gaps.length === 0) return key;
  const [longest, next] = [...dashes].sort((a, b) => b - a);
  const ratios = [longest / (gaps.reduce((sum, n) => sum + n, 0) / gaps.length), ...(next ? [longest / next] : [])];
  return `${key}:x${ratios.map(ratioStep).join("x")}`;
}

/**
 * Which step a ratio of dash lengths is on, each about a fifth more than the last: one line's come
 * out within a hundredth of each other. The simple ratios dashes are drawn in (2, 3, 4 to 1 and so
 * on) are all well inside a step.
 */
const ratioStep = (ratio: number) => Math.round(Math.log2(ratio) * 4);

/** A dashed line as `cornerStyles` takes it, or null for any other. */
function dashedLineOf(item: paper.Item, style: string): DashedLine | null {
  const { length } = item as paper.Path;
  if (!item.dashArray?.length || !style.includes(":dashed") || !(length > 0)) return null;
  return { style, paint: style.split(":dashed")[0], dashes: item.dashArray, length };
}

/** What the pattern's corner pieces are part of, until its lines change. */
let corners: { stamp: string; styleOf: (line: DashedLine) => string } | null = null;

/**
 * Gives a line's style, for telling sizes apart (see `ownStyleKeyOf`): for a corner piece, the style
 * of the line it's part of. For several lines, get this once. A pattern with size layers doesn't
 * need its corner pieces matched.
 */
export function sizeStyles(): (item: paper.Item) => string | null {
  if (guessSizes(settings.patternLayers ?? []).length >= 2) return ownStyleKeyOf;
  const pieces = getLayoutPieces();
  const stamp = `${historyStamp()}:${pieces.map((l) => `${l.id}.${l.children.length}`).join(",")}`;
  if (corners?.stamp !== stamp) {
    const leaves: paper.Item[] = [];
    for (const piece of pieces) collectLeafItems(piece, leaves, true);
    const lines = leaves.filter(isSizeLine).flatMap((item) => dashedLineOf(item, ownStyleKeyOf(item)!) ?? []);
    corners = { stamp, styleOf: cornerStyles(lines) };
  }
  const { styleOf } = corners;
  return (item) => {
    const own = ownStyleKeyOf(item);
    const line = own && dashedLineOf(item, own);
    return line ? styleOf(line) : own;
  };
}

/** One line's style, for telling sizes apart (see `sizeStyles`). */
export const sizeStyleKeyOf = (item: paper.Item): string | null => sizeStyles()(item);

/** A line's dashes, and the gaps between them. */
function dashesOf(item: paper.Item) {
  const lengths = (item.dashArray ?? []).filter((n) => n > 0);
  return { dashes: lengths.filter((_, i) => i % 2 === 0), gaps: lengths.filter((_, i) => i % 2 === 1) };
}

/** The darkest greys, up to this in red, green and blue, are blacks: one page can be in one and the next in another. */
const BLACK_UP_TO = 0x28;
const isBlack = (color: string) => [1, 3, 5].every((i) => parseInt(color.slice(i, i + 2), 16) <= BLACK_UP_TO);

/** A dashed line's key, with its black as the one all of them count as. */
const inOneBlack = (key: string) => key.replace(/^stroke:(#[0-9a-f]{6}):/, (all, color: string) => (isBlack(color) ? "stroke:#000000:" : all));

/** The keys `ownStyleKeyOf` used to give a line, the oldest first, which patterns saved before have (see `updateStyleSizes`). */
export function sizeStyleKeysBefore(item: paper.Item): string[] {
  const key = styleKeyOf(item);
  if (!key) return [];
  const { dashes, gaps } = dashesOf(item);
  if (!key.endsWith(":dashed") || dashes.length === 0) return [key];
  const dash = dashes.reduce((sum, n) => sum + n, 0);
  const total = gaps.reduce((sum, n) => sum + n, dash);
  const count = dashes.length + gaps.length;
  const oldest = `${key}:${count}:${Math.floor((dash / total) * 5)}`;
  return [oldest, `${inOneBlack(oldest)}${count < 4 ? "" : `:${Math.floor((Math.max(...dashes) / total) * 5 + 0.2)}`}`];
}

/** How a size's lines look: for showing which one is which. */
export interface LineLook {
  width: number;
  /** Dashes and gaps, in pattern units; none for a solid line. */
  dashes: number[];
}

/** How a line looks, and its colour. */
export function lineLookOf(item: paper.Item): { look: LineLook; color: string } {
  const summary = getStrokeStyleKeyAndSummary(item);
  return { look: { width: summary.strokeWidth, dashes: summary.dashed ? summary.dashArray : [] }, color: summary.color };
}

/** Whether an item is a line that can be a size's: not text, an image, a mark of the app's own, or a fill with no outline. */
export function isSizeLine(item: paper.Item): boolean {
  return item.className !== "PointText" && item.className !== "Raster" && !!item.strokeColor && item.strokeWidth > 0 && ownStyleKeyOf(item) !== null;
}

/** The dashes of one line come out this much longer on one path than another at most, on paths long enough to tell. */
const SAME_DASHES = 1.15;

/**
 * How many times over a line has its dash pattern before its dashes' length says anything: they're
 * stretched to end where the line does, and a short one's (a sample in the size key) by the most.
 */
const DASHES_TO_TELL = 4;

/** A paper.js layer's lines as strokes for the geometry, each with the item it came from. */
function linesOf(layer: paper.Layer) {
  const leaves: paper.Item[] = [];
  collectLeafItems(layer, leaves, true);
  const strokes: Stroke[] = [];
  const items = new Map<string, paper.Item>();
  const styles = new Map<string, StyleInfo>();
  const looks = new Map<string, LineLook>();
  // How long each style's dash pattern is, on the first line long enough to tell.
  const periods = new Map<string, number>();
  // The styles only corner pieces have been seen of: a longer line says more.
  const onlyCorners = new Set<string>();
  const styleOf = sizeStyles();
  for (const item of leaves) {
    if (!isSizeLine(item)) continue;
    const style = styleOf(item)!;
    const polylines = itemToPolylines(item);
    if (polylines.length === 0) continue;
    const id = String(item.id);
    strokes.push({ id, styleKey: style, polylines });
    items.set(id, item);
    const summary = getStrokeStyleKeyAndSummary(item);
    const period = summary.dashPeriod * PX_SCALE;
    const corner = style !== ownStyleKeyOf(item);
    if (!styles.has(style) || (onlyCorners.has(style) && !corner)) {
      if (corner) onlyCorners.add(style);
      else onlyCorners.delete(style);
      styles.set(style, { key: style, dashed: summary.dashed, dashPeriod: period });
      looks.set(style, lineLookOf(item).look);
    }
    if (!polylines.some((l) => polylineLength(l.points, l.closed) >= period * DASHES_TO_TELL)) continue;
    const [short, long] = [period, periods.get(style) ?? period].sort((a, b) => a - b);
    if (long > short * SAME_DASHES) styles.get(style)!.mixedDashes = true;
    if (!periods.has(style)) periods.set(style, period);
  }
  return { strokes, items, styles, looks };
}

/**
 * The sizes of a piece's pattern: its layers named like sizes (in the order their names go in), the
 * line styles picked as one size each or, without those, the line styles that draw its cut line again for each size (named by the order
 * found). Fewer than two means there's nothing to blend between.
 */
function sizesOf(strokes: readonly Stroke[], styles: ReadonlyMap<string, StyleInfo>): PatternSize[] {
  const named = guessSizes(settings.patternLayers ?? []).map((s) => ({ name: s.name, layer: s.id }));
  if (named.length >= 2) return named;
  // Lines picked as one size each or, without them, the styles guessed (see `styleSizesOf`).
  return styleSizesOf(strokes, [...styles.values()], settings.styleSizes ?? []).map((style, i) => ({ name: numbered(i + 1), style }));
}

/** A piece's lines as plain data, for putting the sizes told apart by line style in order (see `styleSizeOrder`). */
export function sizeOrderPieceOf(layer: paper.Layer): SizeOrderPiece {
  const { strokes, styles } = linesOf(layer);
  return { strokes, styles: [...styles.values()] };
}

/** The strokes with each size's lines in a line style of their own (see `sizeOutlines`), and the sizes. */
function sizedStrokes(layer: paper.Layer) {
  const { strokes: lines, items, styles, looks } = linesOf(layer);
  const sizes = sizesOf(lines, styles);
  const byLayer = new Map<string, string>();
  const byStyle = new Map<string, string>();
  for (const size of sizes) {
    if (size.layer) byLayer.set(size.layer, sizeKeyOf(size));
    else if (size.style) byStyle.set(size.style, sizeKeyOf(size));
  }
  const strokes = lines.map((s) => {
    const layerId = items.get(s.id)?.data?.layer;
    const own = (typeof layerId === "string" ? byLayer.get(layerId) : undefined) ?? byStyle.get(s.styleKey);
    return own ? { ...s, styleKey: own } : s;
  });
  return { sizes, keys: sizes.map(sizeKeyOf), strokes, items, looks };
}

/**
 * Each piece found in a paper.js layer, with one outline for each of the pattern's sizes (see
 * `sizeOutlines`). An outline's `size` is the place of its size in the order the sizes were found
 * in. A size that's turned off in the Layers tab is still looked at. A line that isn't in a size's
 * layer or style is shared by every size.
 */
export function sizeOutlinesOf(layer: paper.Layer): SizedPiece[] {
  const { keys, strokes } = sizedStrokes(layer);
  return sizeOutlines(strokes, keys, EDIT_PIECE_OPTIONS).pieces;
}

/**
 * The lines in a layer of sizes that weren't found, between the sizes a new one would be graded from.
 * `order` has the pattern's sizes by id, from the end the new one is past.
 */
export function missedLinesOf(layer: paper.Layer, order: readonly string[]): paper.Item[] {
  const { sizes, keys, strokes, items } = sizedStrokes(layer);
  if (keys.length < 2) return [];
  const placeOf = sizes.map((s) => order.indexOf(sizeIdOf(s)));
  // Sizes picked but not found aren't in the order: their lines are missed ones.
  const keysInOrder = order.map((id) => keys[sizes.findIndex((s) => sizeIdOf(s) === id)]).filter(Boolean);
  const { pieces } = sizeOutlines(strokes, keys, EDIT_PIECE_OPTIONS);
  const all = pieces.flatMap((p) => p.outlines).filter((o) => placeOf[o.size] >= 0);
  const ids = pieces.flatMap(({ outlines }) => {
    const from = outlines.filter((o) => placeOf[o.size] >= 0).sort((a, b) => placeOf[a.size] - placeOf[b.size]);
    // A piece that isn't drawn in the size at that end isn't graded.
    if (from.length === 0 || placeOf[from[0].size] !== 0) return [];
    const used = from.slice(0, FIT_SIZES);
    const elsewhere = new Set(all.filter((o) => !used.some((u) => u.size === o.size)).flatMap((o) => o.loop.strokeIds));
    return missedBetween(used, strokes.filter((s) => !elsewhere.has(s.id)), keys, keysInOrder);
  });
  return [...new Set(ids)].map((id) => items.get(id)!);
}

/** A size to clean up the outlines of: on a layer or, until it has one, in a line style. */
export interface SizeToClean {
  name: string;
  layer?: string;
  style?: string;
}

/** What there is to draw again in a layer. */
export interface OutlinesToClean {
  search: OutlineSearch;
  items: ReadonlyMap<string, paper.Item>;
}

/**
 * The sizes to clean up the outlines of: the pattern's size layers or, without them, those `findStyles` gives (the
 * line styles that tell its sizes apart, slow to find). None for a pattern with one size.
 */
export function sizesToClean(findStyles: () => readonly string[]): SizeToClean[] {
  const named = guessSizes(settings.patternLayers ?? []).map((s) => ({ name: s.name, layer: s.id }));
  if (named.length >= 2) return named;
  const styles = findStyles();
  return styles.length >= 2 ? styles.map((style, i) => ({ name: numbered(i + 1), style })) : [];
}

/** A layer's lines, and the items they're drawn with, for finding its outlines and drawing them again (clean-up.ts). */
export function outlinesToClean(layer: paper.Layer, sizes: readonly SizeToClean[]): OutlinesToClean {
  const { strokes, items, styles } = linesOf(layer);
  const keys = sizes.map((_, i) => `size:${i}`);
  const own = (s: Stroke) => sizes.findIndex((size) => (size.layer ? items.get(s.id)!.data?.layer === size.layer : size.style === s.styleKey));
  const sized = strokes.map((s) => {
    const size = own(s);
    return size < 0 ? s : { ...s, styleKey: keys[size] };
  });
  return { search: { strokes: sized, styles: [...styles.values()], keys }, items };
}

/** A marking inside a piece, drawn for one size. */
interface SizedMarking {
  item: paper.Item;
  /** Its size's place in the piece's sizes, smallest first. */
  size: number;
  centre: Point2D;
  /** Its points from end to end, or null when it isn't one open line. */
  points: Point2D[] | null;
}

/** A piece that has more than one size, ready to blend or grade. */
export interface BlendablePiece {
  /** The sizes the piece has an outline for, smallest first (by how big the outlines are). */
  sizes: { id: string; name: string; /** Its line style, for a size told apart by line style. */ style?: string; /** How its lines are drawn, for a size told apart by line style. */ look?: LineLook }[];
  /** Every size of the pattern, in the order they were found, to say which is nearest when a piece lacks one. */
  patternOrder: string[];
  /** Each size's outline of it, with its notches (and the marks they are). A size is its place in `sizes`. */
  outlines: (SizedOutline & { notchItems: paper.Item[] })[];
  /** The lines of the sizes' outlines and the marks on them: what's blended into one outline. */
  sourceItems: paper.Item[];
  /** The other lines drawn for one size (pockets, darts, buttonholes, placement lines) inside the piece. */
  markings: SizedMarking[];
}

/**
 * The biggest piece in a layer that has an outline for two or more sizes, with what's needed to
 * blend them. Null when there isn't one: the pattern has fewer than two sizes, or they can't be
 * told apart.
 */
export function blendablePieceOf(layer: paper.Layer): BlendablePiece | null {
  return sizedPiecesOf(layer)[0] ?? null;
}

/** Every piece in a layer that has an outline for two or more sizes (see `blendablePieceOf`), biggest first. */
export function sizedPiecesOf(layer: paper.Layer): BlendablePiece[] {
  const { sizes, keys, strokes, items, looks } = sizedStrokes(layer);
  if (keys.length < 2) return [];
  const { pieces, outlineStrokeIds } = sizeOutlines(strokes, keys, EDIT_PIECE_OPTIONS);
  const options = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72);
  const marks = sizeMarks(strokes, outlineStrokeIds, keys, (s) => !items.get(s.id)?.dashArray?.length, options);
  return pieces
    .filter((p) => p.outlines.length >= 2)
    .sort((a, b) => b.outlines[0].loop.area - a.outlines[0].loop.area)
    .map((piece) => readyToBlend(piece, { sizes, keys, strokes, items, looks }, outlineStrokeIds, marks, options));
}

/** A piece with its sizes in order, its notches and its markings. */
function readyToBlend(
  piece: SizedPiece,
  { sizes, keys, strokes, items, looks }: Omit<ReturnType<typeof sizedStrokes>, "keys"> & { keys: string[] },
  outlineStrokeIds: ReadonlySet<string>,
  marks: ReturnType<typeof sizeMarks>,
  options: ReturnType<typeof scaleMatchOptions>,
): BlendablePiece {
  const hits = piece.outlines.map((o) => notchHits(o.loop, o.size, marks, options));
  const notchIds = new Set(hits.flatMap((h) => h.map((n) => n.id)));
  const sizeOf = (id: string) => keys.indexOf(strokes.find((s) => s.id === id)?.styleKey ?? "");
  const itemsOf = (ids: Iterable<string>) => [...new Set([...ids].map((id) => items.get(id)))].filter((i): i is paper.Item => !!i);

  // The sizes in order, smallest first, by how big their outlines of this piece are.
  const bySmallest = [...piece.outlines].sort((a, b) => a.loop.area - b.loop.area);
  const rankOf = new Map(bySmallest.map((o, rank) => [o.size, rank]));

  const box = piece.outlines[0].loop.bbox;
  const markings = strokes
    .filter((s) => !outlineStrokeIds.has(s.id) && !notchIds.has(s.id) && rankOf.has(keys.indexOf(s.styleKey)))
    .flatMap((s) => {
      const item = items.get(s.id)!;
      const points = item.className === "Path" && s.polylines.length === 1 && !s.polylines[0].closed ? s.polylines[0].points : null;
      const centre = { x: item.bounds.center.x, y: item.bounds.center.y };
      return centre.x >= box.minX && centre.x <= box.maxX && centre.y >= box.minY && centre.y <= box.maxY ? [{ item, size: rankOf.get(keys.indexOf(s.styleKey))!, centre, points }] : [];
    });
  const sizedOutlineIds = piece.outlines.flatMap((o) => o.loop.strokeIds).filter((id) => sizeOf(id) >= 0);
  return {
    // A size told apart by line style has no name of its own: it's named for its place.
    sizes: bySmallest.map((o, rank) => ({ id: sizeIdOf(sizes[o.size]), name: sizes[o.size].style ? numbered(rank + 1) : sizes[o.size].name, style: sizes[o.size].style, look: sizes[o.size].style ? looks.get(sizes[o.size].style!) : undefined })),
    patternOrder: sizes.map(sizeIdOf),
    outlines: piece.outlines.map((o, i) => ({ size: rankOf.get(o.size)!, loop: o.loop, notches: hits[i].map((n) => n.p), notchItems: itemsOf(hits[i].map((n) => n.id)) })),
    sourceItems: itemsOf(new Set([...sizedOutlineIds, ...notchIds].filter((id) => sizeOf(id) >= 0))),
    markings,
  };
}

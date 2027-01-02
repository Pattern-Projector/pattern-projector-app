/**
 * Paper.js adapter for each size's outline of a piece: turns the piece's lines into plain strokes,
 * one line style for each size, and hands them to the geometry that finds the outlines. The sizes
 * aren't set by the person: they're the pattern's layers named like sizes or, without them, the
 * line styles that draw the same piece again and again. A piece puts them in order by how big
 * their outlines are.
 */
import type { SizedOutline } from "@/lib/pattern-geometry/blend-sizes";
import { dashedStyles, type DashedLine } from "@/lib/pattern-geometry/corner-dashes";
import { FIT_SIZES } from "@/lib/pattern-geometry/grade-sizes";
import { DEFAULT_MATCH_OPTIONS, notchHits, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { missedBetween } from "@/lib/pattern-geometry/missed-sizes";
import type { Loop } from "@/lib/pattern-geometry/loops";
import { detectPieces, type StyleInfo } from "@/lib/pattern-geometry/pieces";
import { splitByHand, stylesByPlace } from "@/lib/pattern-geometry/style-places";
import { bboxOf, polygonArea, polylineLength } from "@/lib/pattern-geometry/polygon";
import { guessSizes, sizeIdOf, type PatternSize } from "@/lib/pattern-geometry/sizes";
import { sizeMarks, sizeOutlines, type SizedPiece } from "@/lib/pattern-geometry/size-outlines";
import { chainsOf, LONGEST_STRETCH, stretchStyles, type DashedStretch } from "@/lib/pattern-geometry/solid-stretches";
import type { Point2D, Stroke } from "@/lib/pattern-geometry/types";
import { t } from "@/lib/i18n";
import { historyStamp } from "./history";
import { collectLeafItems, getStrokeStyleKeyAndSummary, itemToPolylines } from "./piece-detect";
import { EDIT_PIECE_OPTIONS, PX_SCALE } from "./piece-plan";
import { styleSizesOf, type OutlineSearch, type SizeOrderPiece } from "./size-order";
import { isLayoutCopy, paperScope, settings } from "./state";
import { styleKeyOf } from "./style-select";

/** A size's name by its place, smallest first. */
const numbered = (n: number) => t("Edit.sizeNumbered").replace("{n}", String(n));

/** What tells one size's lines from the others: its layer or line style, not its name. */
const sizeKeyOf = (size: PatternSize) => `size:${sizeIdOf(size)}`;

/**
 * What a line is drawn like, for telling sizes apart: its colour, width and dashes. `styleKeyOf`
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

/** What a line's drawn in, its colour and width: the start of its style, with blacks that look the same as one. */
const paintOf = (style: string) => inOneBlack(style).split(/:dashed|:solid/)[0];

/** A dashed line as `dashedStyles` takes it, or null for any other. */
function dashedLineOf(item: paper.Item, style: string): DashedLine | null {
  const { length } = item as paper.Path;
  if (!item.dashArray?.length || !style.includes(":dashed") || !(length > 0)) return null;
  return { style, paint: paintOf(style), dashes: item.dashArray.map((n) => n * PX_SCALE), length };
}

/**
 * Gives a dashed line's style among `items`, by what it's drawn in and its dashes: one style however the dashes are
 * stretched to fit each line. Null for anything that isn't a dashed line.
 */
export function dashStyles(items: readonly paper.Item[]): (item: paper.Item) => string | null {
  const lineOf = (item: paper.Item) => {
    const own = ownStyleKeyOf(item);
    return own ? dashedLineOf(item, own) : null;
  };
  const styleOf = dashedStyles(items.flatMap((item) => lineOf(item) ?? []));
  return (item) => {
    const line = lineOf(item);
    return line && styleOf(line).style;
  };
}

/** The styles of the pattern's lines that aren't just what they're drawn like, by the item's id, until its lines change. */
let matched: { stamp: string; styles: ReadonlyMap<number, string> } | null = null;

/** Lines at least this long, in pattern units, say which sizes are beside each other. */
const LONG_ENOUGH_TO_PLACE = 60;

/** Finds the lines that count as another style: ones told apart by how long their dashes are or by where they are, and corner pieces, dashed and solid, which count as the line they're part of. */
function matchStyles(items: readonly paper.Item[]): Map<number, string> {
  const styles = new Map<number, string>();
  const own = new Map(items.map((item) => [item, ownStyleKeyOf(item)!]));
  const lines = items.flatMap((item) => {
    const line = dashedLineOf(item, own.get(item)!);
    return line ? [{ item, line }] : [];
  });
  if (lines.length === 0) return styles;
  const styleOf = dashedStyles(lines.map(({ line }) => line));
  const stretches = lines.flatMap(({ item, line }) => {
    const { style, couldBe, isLikely } = styleOf(line);
    if (style !== line.style) styles.set(item.id, style);
    const gaps = dashesOf(item).gaps.map((n) => n * PX_SCALE);
    return itemToPolylines(item).flatMap((l) => (l.closed ? [] : [{ id: String(item.id), paint: line.paint, points: l.points, style, gaps, length: line.length, couldBe, likeliest: isLikely ? style : undefined }]));
  });
  const solid = items.flatMap((item) => {
    const { length } = item as paper.Path;
    if (item.className !== "Path" || item.dashArray?.length || (item as paper.Path).closed || !(length <= LONGEST_STRETCH)) return [];
    return itemToPolylines(item).map(({ points }) => ({ id: String(item.id), paint: paintOf(own.get(item)!), points, length }));
  });

  // Where the lines are says more, of those that sizes can be drawn in: not a page's grid, in a colour or width no dashed line is.
  const paints = new Set(lines.map(({ line }) => line.paint));
  const known = stretches.filter((s) => !s.couldBe);
  const partOf = stretchStyles(solid, known);
  const chains = chainsOf(known, solid.flatMap((s) => (partOf.has(s.id) ? [{ ...s, style: partOf.get(s.id)!, gaps: [] }] : [])));
  const { lines: byPlace, split, joined } = stylesByPlace(
    items.flatMap((item) => {
      const id = String(item.id);
      const paint = paintOf(own.get(item)!);
      const chain = chains.get(id);
      if (!paints.has(paint) || (!chain && !((item as paper.Path).length >= LONG_ENOUGH_TO_PLACE))) return [];
      const style = partOf.get(id) ?? styles.get(item.id) ?? own.get(item)!;
      return itemToPolylines(item).map(({ points, closed }) => ({ id, points, closed: !!closed, style, paint, dashed: !!item.dashArray?.length || partOf.has(id), chain }));
    }),
  );
  for (const [id, style] of byPlace) styles.set(Number(id), style);
  for (const s of stretches) {
    const placed = byPlace.get(s.id) ?? joined.get(s.style);
    if (s.couldBe) s.couldBe = [...new Set(s.couldBe.flatMap((c) => split.get(c) ?? joined.get(c) ?? c))];
    else if (!placed) s.couldBe = split.get(s.style);
    if (placed) s.style = placed;
    if (placed) styles.set(Number(s.id), placed);
  }
  const sure: DashedStretch[] = stretches.filter((s) => !s.couldBe);
  const unsure = stretches.filter((s) => s.couldBe);
  const placed = stretchStyles(unsure, sure);
  const dashed = [...sure, ...unsure.flatMap((s) => (placed.has(s.id) ? [{ ...s, style: placed.get(s.id)! }] : []))];
  for (const [id, style] of placed) styles.set(Number(id), style);
  for (const [id, style] of stretchStyles(solid.filter((s) => !byPlace.has(s.id)), dashed)) styles.set(Number(id), style);
  return styles;
}

/**
 * Gives a line's style, for telling sizes apart: what it's drawn like (see `ownStyleKeyOf`) and how
 * long its dashes are or, for a corner piece, the style of the line it's part of. For several lines,
 * get this once. A pattern with size layers doesn't need its lines matched. Lines split by hand have
 * their own style: those kept as split or, while picking, those in `splits`.
 */
export function sizeStyles(splits?: SplitLines): (item: paper.Item) => string | null {
  if (guessSizes(settings.patternLayers ?? []).length >= 2) return ownStyleKeyOf;
  const styleOf = stylesAmong("all", () => true);
  return (item) => (splits ? splits.get(item) : (item.data?.[SPLIT_STYLE] as string | undefined)) ?? styleOf(item);
}

/** The lines whose style was split by hand into two sizes, and the style each has instead (see `splitSizeStyle`). */
export type SplitLines = ReadonlyMap<paper.Item, string>;

/** Where a line split by hand keeps its style. It's saved with the pattern. */
const SPLIT_STYLE = "sizeStyle";

/** The pattern's pieces. Not the background: the copies on the fabrics are in it, and they're the same lines again. */
const piecesWithSizes = () => paperScope?.project.layers.filter((l) => l.name !== "Background" && !isLayoutCopy(l) && !l.data?.isHelper) ?? [];

/** Every line of theirs that a size can be drawn in. */
function allSizeLines(): paper.Item[] {
  const leaves: paper.Item[] = [];
  for (const piece of piecesWithSizes()) collectLeafItems(piece, leaves, true);
  return leaves.filter(isSizeLine);
}

/** The lines split by hand so far. */
export const splitLines = (): SplitLines => new Map(allSizeLines().flatMap((i) => (i.data?.[SPLIT_STYLE] ? [[i, i.data[SPLIT_STYLE] as string] as const] : [])));

/** Keeps these lines as the ones split by hand, and no others. */
export function keepSplitLines(splits: SplitLines): void {
  for (const item of allSizeLines()) {
    const style = splits.get(item);
    if (item.data?.[SPLIT_STYLE] === style) continue;
    const { [SPLIT_STYLE]: _, ...rest } = item.data ?? {};
    item.data = style ? { ...rest, [SPLIT_STYLE]: style } : rest;
  }
}

/** What a style split by hand has after the style it was split from. */
const BY_HAND = "@by-hand";

/** The lines split by hand, without those of sizes where neither half is picked any more: picked again, they're one. */
export const withoutUnpicked = (splits: SplitLines, picked: readonly string[]): SplitLines =>
  new Map([...splits].filter(([, style]) => picked.some((p) => p.split(BY_HAND)[0] === style.split(BY_HAND)[0])));

/**
 * Splits the style of two lines tapped on a piece, when they're two sizes drawn the same: gives `splits` with the lines
 * of the second's size added, and their new style. Null when they aren't two sizes.
 */
export function splitSizeStyle(first: paper.Item, second: paper.Item, splits: SplitLines): { splits: SplitLines; style: string } | null {
  const styleOf = sizeStyles(splits);
  const items = allSizeLines().filter((i) => i === first || i === second || ((i as paper.Path).length ?? 0) >= LONG_ENOUGH_TO_PLACE);
  const own = styleOf(second)!;
  const ids = splitByHand(
    items.flatMap((item) => itemToPolylines(item).map(({ points, closed }) => ({ id: String(item.id), points, closed: !!closed, style: styleOf(item)!, paint: "", dashed: !!item.dashArray?.length }))),
    String(first.id),
    String(second.id),
  );
  if (!ids) return null;
  const used = new Set(splits.values());
  let style = `${own}${BY_HAND}`;
  while (used.has(style)) style += BY_HAND;
  return { style, splits: new Map([...splits, ...items.flatMap((i) => (ids.has(String(i.id)) ? [[i, style] as const] : []))]) };
}

/**
 * The same, for the lines of a pattern with size layers that aren't on one: those of a size that was
 * missed when the others got theirs. Null for a size's lines.
 */
export function leftOverStyles(): (item: paper.Item) => string | null {
  const sized = new Set(guessSizes(settings.patternLayers ?? []).map((s) => s.id));
  const isLeft = (item: paper.Item) => !sized.has(item.data?.layer);
  const styleOf = stylesAmong(`not ${[...sized].join(",")}`, isLeft);
  return (item) => (isLeft(item) ? styleOf(item) : null);
}

/** The styles of the lines that `isIn`, matched with each other. `which` tells them from other lines asked for. */
function stylesAmong(which: string, isIn: (item: paper.Item) => boolean): (item: paper.Item) => string | null {
  const pieces = piecesWithSizes();
  // A piece that's worked out again has as many lines as before, but they're new ones.
  const stamp = `${which}:${historyStamp()}:${pieces.map((l) => `${l.id}.${l.children.length}.${l.firstChild?.id}.${l.lastChild?.id}`).join(",")}`;
  if (matched?.stamp !== stamp) matched = { stamp, styles: matchStyles(allSizeLines().filter(isIn)) };
  const { styles } = matched;
  return (item) => styles.get(item.id) ?? ownStyleKeyOf(item);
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
  return linesAmong(leaves);
}

/** The lines among a pattern's items, the same way. */
function linesAmong(leaves: readonly paper.Item[]) {
  const strokes: Stroke[] = [];
  const items = new Map<string, paper.Item>();
  const styles = new Map<string, StyleInfo>();
  const looks = new Map<string, LineLook>();
  // How long each style's dash pattern is, on the first line long enough to tell.
  const periods = new Map<string, number>();
  // The longest line seen of each style: a corner piece has only some of its dashes.
  const longest = new Map<string, number>();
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
    const length = (item as paper.Path).length ?? 0;
    if (length > (longest.get(style) ?? -1)) {
      longest.set(style, length);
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

/** The same, for the lines among the items of a whole pattern. */
export function sizeOrderPieceAmong(leaves: readonly paper.Item[]): SizeOrderPiece {
  const { strokes, styles } = linesAmong(leaves);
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

/** The line marked as the piece's cutting line (keepCuttingLine in alter/dart-geometry.ts), as an outline: the biggest closed line isn't always it. */
function lineSet(strokes: readonly Stroke[], items: ReadonlyMap<string, paper.Item>): Loop | null {
  const stroke = strokes.find((s) => items.get(s.id)?.data?.isCuttingLine);
  const points = stroke?.polylines[0]?.points ?? [];
  if (!stroke || points.length < 3) return null;
  return { points: [...points], strokeIds: [stroke.id], styleKeys: [stroke.styleKey], bridgedGaps: [], area: Math.abs(polygonArea(points)), bbox: bboxOf(points) };
}

/** A piece's outlines, with the line set in place of the one found for its size. */
function withLineSet(piece: SizedPiece, keys: readonly string[], set: Loop | null): SizedPiece {
  return { ...piece, outlines: piece.outlines.map((o) => (set && keys[o.size] === set.styleKeys[0] ? { ...o, loop: set } : o)) };
}

/** One of a piece's sizes, and its outline. */
interface SizeOfPiece {
  /** Null, with no name, when the piece has only one. */
  id: string | null;
  name: string;
  /** The pattern layer it's on, if it has one. */
  layer?: string;
  loop: Loop;
}

/** A piece's lines and its outline in every size, hidden ones too. */
export interface PieceSizes {
  /** Largest first. */
  sizes: SizeOfPiece[];
  /** The names of sizes with lines here, but no outline that closes. */
  unclosed: string[];
  strokes: Stroke[];
  items: ReadonlyMap<string, paper.Item>;
  /** The size something is drawn for, by its place in `sizes`: null for what's shared by all of them, -1 for a size that isn't one of them. */
  sizeOf(item: paper.Item): number | null;
}

/** A size's lines count as part of the piece from this long, in pattern units. */
const LEAST_OF_SIZE = 288;

/** The biggest piece in a layer in each of its sizes (just the one, when it has no more or they can't be told apart), or null when there's none. */
export function pieceSizesOf(layer: paper.Layer): PieceSizes | null {
  const { sizes, keys, strokes, items } = sizedStrokes(layer);
  const sized = keys.length < 2 ? [] : sizeOutlines(strokes, keys, EDIT_PIECE_OPTIONS).pieces.filter((p) => p.outlines.length >= 2);
  if (sized.length === 0) {
    const { pieces } = detectPieces(strokes, [...new Set(strokes.map((s) => s.styleKey))], EDIT_PIECE_OPTIONS);
    const loop = lineSet(strokes, items) ?? pieces.map((p) => p.boundary).sort((a, b) => b.area - a.area)[0];
    return loop ? { sizes: [{ id: null, name: "", loop }], unclosed: [], strokes, items, sizeOf: () => null } : null;
  }
  const { outlines } = withLineSet(sized.sort((a, b) => b.outlines[0].loop.area - a.outlines[0].loop.area)[0], keys, lineSet(strokes, items));
  const placeOf = new Map(outlines.map((o, i) => [keys[o.size], i]));
  const styleOf = new Map(strokes.map((s) => [s.id, s.styleKey]));
  const byLayer = new Map(sizes.flatMap((s, i) => (s.layer ? [[s.layer, keys[i]] as const] : [])));
  const lengthOf = (key: string) => strokes.filter((s) => s.styleKey === key).reduce((sum, s) => sum + s.polylines.reduce((n, l) => n + polylineLength(l.points, l.closed), 0), 0);
  return {
    sizes: outlines.map((o, i) => ({ id: sizeIdOf(sizes[o.size]), name: sizes[o.size].style ? numbered(outlines.length - i) : sizes[o.size].name, layer: sizes[o.size].layer, loop: o.loop })),
    unclosed: keys.flatMap((key, i) => (!placeOf.has(key) && sizes[i].layer && lengthOf(key) >= LEAST_OF_SIZE ? [sizes[i].name] : [])),
    strokes,
    items,
    sizeOf(item) {
      const layerOf = (i: paper.Item): string | undefined => i.data?.layer ?? i.children?.map(layerOf).find(Boolean);
      const own = styleOf.get(String(item.id)) ?? byLayer.get(layerOf(item) ?? "");
      return own === undefined || !keys.includes(own) ? null : (placeOf.get(own) ?? -1);
    },
  };
}

/** The lines a size is drawn with: its own, and those all the sizes share. */
export function strokesOfSize({ sizes, strokes, items, sizeOf }: PieceSizes, size: number): Stroke[] {
  return sizes.length === 1 ? strokes : strokes.filter((s) => [size, null].includes(sizeOf(items.get(s.id)!)));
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
    return missedBetween(from, strokes.filter((s) => !elsewhere.has(s.id)), keys, keysInOrder, FIT_SIZES);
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
  const marks = sizeMarks(strokes, { pieces, outlineStrokeIds }, keys, (s) => !items.get(s.id)?.dashArray?.length, options);
  return pieces
    .filter((p) => p.outlines.length >= 2)
    .sort((a, b) => b.outlines[0].loop.area - a.outlines[0].loop.area)
    .map((piece, i) => readyToBlend(i === 0 ? withLineSet(piece, keys, lineSet(strokes, items)) : piece, { sizes, keys, strokes, items, looks }, outlineStrokeIds, marks, options));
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

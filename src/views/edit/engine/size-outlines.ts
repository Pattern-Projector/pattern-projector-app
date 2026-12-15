/**
 * Paper.js adapter for each size's outline of a piece: turns the piece's lines into plain strokes,
 * one line style for each size, and hands them to the geometry that finds the outlines.
 */
import { guessSizes, type PatternSize } from "@/lib/pattern-geometry/sizes";
import { sizeOutlines, type SizedPiece } from "@/lib/pattern-geometry/size-outlines";
import type { Stroke } from "@/lib/pattern-geometry/types";
import { collectLeafItems, itemToPolylines } from "./piece-detect";
import { EDIT_PIECE_OPTIONS } from "./piece-plan";
import { settings } from "./state";
import { styleKeyOf } from "./style-select";

/** The sizes set for the pattern, or until they're changed, those guessed from its layers. */
export function patternSizes(): PatternSize[] {
  return settings.patternSizes ?? guessSizes(settings.patternLayers ?? []).map((s) => ({ name: s.name, layer: s.id }));
}

/** What tells one size's lines from the others: its layer or line style, not its name, which can be changed. */
const sizeKeyOf = (size: PatternSize) => `size:${size.layer ?? size.style ?? size.name}`;

/**
 * Each piece found in a paper.js layer, with one outline for each of the pattern's sizes (see
 * `sizeOutlines`). Sizes are in the order of `patternSizes()`, and an outline's `size` is its
 * place in that list. A size that's turned off in the Layers tab is still looked at. A line that
 * isn't in a size's layer or style is shared by every size.
 */
export function sizeOutlinesOf(layer: paper.Layer): SizedPiece[] {
  const sizes = patternSizes();
  const byLayer = new Map<string, string>();
  const byStyle = new Map<string, string>();
  for (const size of sizes) {
    if (size.layer) byLayer.set(size.layer, sizeKeyOf(size));
    else if (size.style) byStyle.set(size.style, sizeKeyOf(size));
  }

  const leaves: paper.Item[] = [];
  collectLeafItems(layer, leaves, true);
  const strokes: Stroke[] = [];
  for (const item of leaves) {
    // Text and images aren't lines, the app's own marks have no style, and a fill with no outline isn't a line either.
    const style = styleKeyOf(item);
    if (!style || item.className === "PointText" || item.className === "Raster" || !item.strokeColor || !(item.strokeWidth > 0)) continue;
    const polylines = itemToPolylines(item);
    if (polylines.length === 0) continue;
    const own = typeof item.data?.layer === "string" ? byLayer.get(item.data.layer) : undefined;
    strokes.push({ id: String(item.id), styleKey: own ?? byStyle.get(style) ?? style, polylines });
  }
  return sizeOutlines(strokes, sizes.map(sizeKeyOf), EDIT_PIECE_OPTIONS).pieces;
}

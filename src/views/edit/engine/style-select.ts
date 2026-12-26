import { isHeldLine } from "./clean-up-draft";
import { collectLeafItems, getStrokeStyleKeyAndSummary, getTextStyleKeyAndSummary } from "./piece-detect";

/** Marks of the app's own (seam allowance, notches, grainlines, stamps…), which aren't in a style. */
const OWN_MARKS = ["isHelper", "isSeamAllowance", "isNotch", "isGrainline", "isStamp", "isGuideline", "isPieceLabel", "isCutLabel", "isMarkings"];

function isOwnMark(item: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur.className !== "Layer"; cur = cur.parent) {
    if (OWN_MARKS.some((flag) => cur!.data?.[flag])) return true;
  }
  return false;
}

/** What a line or text is drawn like (colour, width, dashes; or colour, font, size), or null if it has no style. */
export function styleKeyOf(item: paper.Item): string | null {
  if (isOwnMark(item)) return null;
  if (item.className === "PointText") return getTextStyleKeyAndSummary(item as paper.PointText).key;
  if (item.className === "Path" || item.className === "CompoundPath" || item.className === "Shape") {
    return getStrokeStyleKeyAndSummary(item).key;
  }
  return null;
}

/**
 * Picks every line and text drawn in the same style as `item`, in all of `layers`. With `additive`,
 * the other picks stay, and a style that's all picked already is let go instead.
 */
export function pickStyleOf(layers: paper.Layer[], item: paper.Item, additive: boolean): void {
  const key = styleKeyOf(item);
  if (!key) return;
  const same: paper.Item[] = [];
  for (const layer of layers) {
    const leaves: paper.Item[] = [];
    collectLeafItems(layer, leaves);
    for (const leaf of leaves) {
      if (styleKeyOf(leaf) === key && !isHeldLine(leaf)) same.push(leaf);
    }
  }
  // All of them are an unfinished clean-up's: what's picked stays.
  if (same.length === 0) return;
  const letGo = additive && same.every((i) => i.selected);
  if (!additive) item.project.deselectAll();
  for (const i of same) i.selected = !letGo;
}

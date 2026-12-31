/** Selecting everything drawn in the same style: Select's Style mode. */
import { isHeldLine } from "./clean-up-draft";
import { collectLeafItems } from "./piece-detect";
import { dashStyles } from "./size-outlines";
import { styleKeyOf } from "./style-select";

/**
 * Gives what each of `items` is drawn like, as finely as the import view tells styles apart: a line's colour, exact
 * width and dashes, or a filled shape's colour. Null for what has no style.
 */
function drawnLike(items: readonly paper.Item[]): (item: paper.Item) => string | null {
  const dashStyleOf = dashStyles(items);
  return (item) => {
    const key = styleKeyOf(item);
    if (!key || item.className === "PointText") return key;
    if (!item.strokeColor) return item.fillColor ? `fill:${item.fillColor.toCSS(true)}:${item.opacity}` : key;
    return dashStyleOf(item) ?? `${key}:${Math.round(item.strokeWidth * 1000)}:${item.opacity}`;
  };
}

/**
 * Picks every line and text drawn in the same style as `item`, in all of `layers`. With `additive`,
 * the other picks stay, and a style that's all picked already is let go instead.
 */
export function pickStyleOf(layers: paper.Layer[], item: paper.Item, additive: boolean): void {
  const leaves: paper.Item[] = [];
  for (const layer of layers) collectLeafItems(layer, leaves);
  const styleOf = drawnLike(leaves);
  const key = styleOf(item);
  if (!key) return;
  const same = leaves.filter((leaf) => styleOf(leaf) === key && !isHeldLine(leaf));
  // All of them are an unfinished clean-up's: what's picked stays.
  if (same.length === 0) return;
  const letGo = additive && same.every((i) => i.selected);
  if (!additive) item.project.deselectAll();
  for (const i of same) i.selected = !letGo;
}

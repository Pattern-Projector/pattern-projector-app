import { getStrokeStyleKeyAndSummary, getTextStyleKeyAndSummary } from "./piece-detect";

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

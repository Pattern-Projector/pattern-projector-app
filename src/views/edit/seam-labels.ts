/** The letters on a piece's sides while its seam allowance is being set, to match the one in the toolbar. */
import * as Engine from "./engine";
import { looksForLeftovers } from "./alter/held-piece";
import { addHaloText, LABEL_INK } from "./alter/draw";

const NAME = "seamSideLabels";
/** How far in from the line a letter sits, and its size, in screen pixels. */
const INSET = 14;
const SIZE = 13;

function clear() {
  // (Only the seam allowance tool has them: there are none to look for as an alteration's mark is dragged.)
  if (!looksForLeftovers(NAME)) return;
  Engine.paperScope?.project.getItems({ match: (i: paper.Item) => i.name === NAME }).forEach((i) => i.remove());
}

/** Draws the letters for the piece picked in the seam allowance tool, or takes them away. Call again after a zoom. */
export function syncSeamSideLabels() {
  clear();
  const path = Engine.activeSeamAllowancePath;
  const scope = Engine.paperScope;
  if (!scope || !path || path.isDestroyed || Engine.settings.activeTool !== "seam_allowance") return;
  const sides = Engine.seamSides(path);
  if (sides.length < 2) return;
  const group = new scope.Group();
  group.name = NAME;
  group.data = { isHelper: true };
  const inset = INSET / (Engine.settings.zoom || 1);
  for (const side of sides) {
    // The middle of the side's longest curve.
    const curve = side.curves.map((i) => path.curves[i]).sort((a, b) => b.length - a.length)[0];
    const at = curve.getPointAtTime(0.5);
    const normal = curve.getNormalAtTime(0.5);
    // Inside the piece, away from the allowance.
    const toward = at.add(normal.multiply(inset));
    const spot = path.closed && !path.contains(toward) ? at.subtract(normal.multiply(inset)) : toward;
    const text = addHaloText(group, path.localToGlobal(spot).add(new scope.Point(0, SIZE / 3 / (Engine.settings.zoom || 1))), side.letter, SIZE, LABEL_INK);
    // So a press on the letter picks its side.
    text.data = { ...text.data, seamSideCurve: Math.min(...side.curves) };
  }
  (path.parent ?? scope.project.activeLayer).addChild(group);
}

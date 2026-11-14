/**
 * The second part of a princess seam bust adjustment: the centre front is lengthened to match
 * the side front's panel seam. It's cut level at gap 1's height above the waist and gap 2's above
 * that, and each cut opened by its gap (or closed, for a small bust), as in Helen's Closet's
 * tutorial. The edges are joined smoothly across the gaps.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { joinBoundaryPaths, resetAlteredLayer } from "./utils";
import { addHaloText, GUIDE_PURPLE } from "./draw";
import { halfPlane, polygon, replaceOutline, smoothAt, unite, type CentreFrontGaps } from "./bust/princess";

/** The side front's gaps, while the centre front is being chosen and lengthened. */
let pending: CentreFrontGaps | null = null;

export function centreFrontGaps(): CentreFrontGaps | null {
  return pending;
}

export function setCentreFrontGaps(gaps: CentreFrontGaps | null) {
  pending = gaps;
}

function formatLength(px: number): string {
  const sign = px < 0 ? "−" : "+";
  const v = Math.abs(px);
  return alterState.bustSeamAllowanceUnit === "cm" ? `${sign}${((v / 96) * 2.54).toFixed(1)} cm` : `${sign}${(v / 96).toFixed(2)} in`;
}

/** How far down a point is. */
const depth = (p: paper.Point, down: paper.Point) => p.dot(down);

/**
 * Opens the piece by `amount` at `level` (how far down), moving everything above up. Returns the
 * new outline, and where the cut was (its ends), for the guides.
 */
function lengthenAt(layer: paper.Layer, outline: paper.PathItem, level: number, amount: number, down: paper.Point, skip: paper.Item) {
  const scope = Engine.paperScope!;
  const across = new scope.Point(-down.y, down.x);
  const reach = (outline.bounds.width + outline.bounds.height) * 4;
  const centre = outline.bounds.center;
  const at = centre.add(down.multiply(level - depth(centre, down)));
  const line = new scope.Path.Line({ from: at.subtract(across.multiply(reach)), to: at.add(across.multiply(reach)), insert: false });
  const crossings = outline.getIntersections(line).map((h) => h.point).sort((a, b) => a.dot(across) - b.dot(across));
  if (crossings.length < 2) return { outline, ends: null };
  const [left, right] = [crossings[0], crossings[crossings.length - 1]];
  const above = halfPlane(at, across, at.subtract(down), reach);
  const up = down.multiply(-amount);
  const top = outline.intersect(above, { insert: false });
  const bottom = outline.subtract(above, { insert: false });
  top.translate(up);
  const parts = [bottom, top];
  if (amount > 0) parts.push(polygon([left, right, right.add(up), left.add(up)]));
  const result = unite(parts);
  smoothAt(result, [left, right, left.add(up), right.add(up)]);
  // What's above the cut goes up with it.
  for (const item of [...layer.children]) {
    if (item === skip || item.data?.isHelper || item.name === "fabricBoundary") continue;
    if (above.contains(item.bounds.center)) item.translate(up);
  }
  return { outline: result, ends: [left.add(up.multiply(0.5)), right.add(up.multiply(0.5))] as const };
}

/** A guide across a gap, with how much it added. */
function gapGuide(ends: readonly [paper.Point, paper.Point], amount: number) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  const line = new scope.Path.Line(ends[0], ends[1]);
  line.strokeColor = new scope.Color(GUIDE_PURPLE);
  line.dashArray = [4, 4];
  line.strokeWidth = 1.2;
  line.strokeScaling = false;
  line.data = { isHelper: true };
  group.addChild(line);
  addHaloText(group, ends[0].add(ends[1]).divide(2).add(new scope.Point(0, -6 / zoom)), formatLength(amount), 10);
}

/** Lengthens the copy of the centre front by the side front's gaps, from the piece as it was. */
export function lengthenCentreFront() {
  const gaps = pending;
  clearHelpers();
  if (!gaps || !Engine.paperScope?.project) return;
  const { alteredLayer } = resetAlteredLayer();
  const outline = alteredLayer ? joinBoundaryPaths(alteredLayer) : null;
  if (!alteredLayer || !outline || !outline.closed) return;
  const down = new Engine.paperScope.Point(gaps.down.x, gaps.down.y);

  // The waist: the piece's lowest point.
  let waist = -Infinity;
  for (let i = 0; i <= 200; i++) waist = Math.max(waist, depth(outline.getPointAt((outline.length * i) / 200), down));
  const level1 = waist - gaps.fromWaist;
  const first = lengthenAt(alteredLayer, outline, level1, gaps.gap1, down, outline);
  // Gap 2's cut, above gap 1 by the distance between them on the side front (and gap 1 higher).
  const level2 = level1 - Math.max(0, gaps.gap1) - gaps.fromGap1;
  const second = lengthenAt(alteredLayer, first.outline, level2, gaps.gap2, down, outline);
  replaceOutline(outline, second.outline);

  if (first.ends) gapGuide(first.ends, gaps.gap1);
  if (second.ends) gapGuide(second.ends, gaps.gap2);
}

/** The centre front's toolbar hint: how much goes where. */
export function centreFrontSummary(): string {
  if (!pending) return "";
  return t("Bust.centreFrontGaps").replace("{gap1}", formatLength(pending.gap1)).replace("{gap2}", formatLength(pending.gap2));
}

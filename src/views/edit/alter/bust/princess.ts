/**
 * A princess seam bust adjustment, as Helen's Closet's tutorial does it. On the side front:
 *
 * - Line 1 runs level through the bust point, from the side seam to the panel seam. Line 2 runs
 *   down from the bust point to the waist, and Line 3 up from it to the armhole corner, stopping at
 *   the seam line there (the hinge).
 * - Lines 2 and 3 are cut, and Line 1 from the side seam to the bust point. The panel side swings
 *   out about the hinge until the bust point has moved out by the adjustment; the side below
 *   Line 1 turns about the bust point the same, so the gap along Line 2 is even, and a dart opens
 *   at the side seam.
 * - Line 4 is cut level across the panel side, and its lower part moved to line up with the
 *   side's waist: gap 1.
 * - Along the dart's lower leg, through the bust point, to the panel seam, the lower part swings
 *   up to close the dart. The panel seam opens there: gap 2.
 * - The gaps are filled in and the panel seam joined smoothly across them.
 *
 * The centre front is then lengthened by gap 1 and gap 2, at the same heights (centre-front.ts).
 * A small bust adjustment does the same the other way: the pieces overlap and the gaps take away.
 */
import * as Engine from "@/views/edit/engine";
import { alterState } from "../state";
import { joinBoundaryPaths, resetAlteredLayer } from "../utils";
import { insetHinge } from "../draw";
import { drawBustTemplateHelpers } from "./helpers";

/** What the side front's adjustment means for the centre front: two gaps, and where they are. */
export interface CentreFrontGaps {
  /** Gap 1, and how far it is up from the waist. */
  gap1: number;
  fromWaist: number;
  /** Gap 2, and how far it is up from the top of gap 1. */
  gap2: number;
  fromGap1: number;
  /** Which way is down on the side front, so the centre front is lengthened the same way. */
  down: { x: number; y: number };
}

/** Where a line from `from` along `dir` first leaves `outline` (the nearest crossing), or null. */
function rayHit(outline: paper.PathItem, from: paper.Point, dir: paper.Point, reach: number): paper.Point | null {
  const scope = Engine.paperScope!;
  const ray = new scope.Path.Line({ from, to: from.add(dir.normalize(reach)), insert: false });
  const hits = outline.getIntersections(ray).map((h) => h.point).filter((p) => p.getDistance(from) > 1e-3);
  hits.sort((a, b) => a.getDistance(from) - b.getDistance(from));
  return hits[0] ?? null;
}

export function polygon(points: paper.Point[]): paper.Path {
  return new Engine.paperScope!.Path({ segments: points, closed: true, insert: false });
}

/** The side of the line through `at` along `along` that `towards` is on, out to `reach`. */
export function halfPlane(at: paper.Point, along: paper.Point, towards: paper.Point, reach: number): paper.Path {
  const a = along.normalize(reach);
  let n = new Engine.paperScope!.Point(-a.y, a.x);
  if (n.dot(towards.subtract(at)) < 0) n = n.multiply(-1);
  return polygon([at.subtract(a), at.add(a), at.add(a).add(n), at.subtract(a).add(n)]);
}

/** Everything in `parts` as one shape. */
export function unite(parts: paper.PathItem[]): paper.PathItem {
  let result = parts[0];
  for (const part of parts.slice(1)) {
    if (!part.isEmpty()) result = result.unite(part, { insert: false });
  }
  return result;
}

/** The corners at these points made smooth: a gap's edges joined to the seam, as when trued by hand. */
export function smoothAt(shape: paper.PathItem, points: paper.Point[]) {
  const paths = shape.className === "CompoundPath" ? (shape.children as paper.Path[]) : [shape as paper.Path];
  for (const path of paths) {
    for (const seg of path.segments) {
      if (points.some((p) => seg.point.getDistance(p) < 1)) seg.smooth({ type: "catmull-rom" });
    }
  }
}

/** Puts `result` in the outline's place, looking like it. */
export function replaceOutline(outline: paper.Path, result: paper.PathItem) {
  result.strokeColor = outline.strokeColor ? outline.strokeColor.clone() : new Engine.paperScope!.Color("#000000");
  result.strokeWidth = outline.strokeWidth;
  result.dashArray = outline.dashArray;
  result.strokeScaling = false;
  result.fillColor = null;
  result.data = { ...(outline.data || {}) };
  result.insertAbove(outline);
  outline.remove();
}

/**
 * How far to turn `pt` about `hinge` (in degrees) for it to move `by` along `dir` (or back along
 * it, for less than nought), as near as can be.
 */
function turnToMove(pt: paper.Point, hinge: paper.Point, dir: paper.Point, by: number): number {
  const moved = (deg: number) => pt.rotate(deg, hinge).subtract(pt).dot(dir);
  const way = moved(1) * Math.sign(by) > 0 ? 1 : -1;
  let lo = 0;
  let hi = 90;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (Math.abs(moved(way * mid)) < Math.abs(by)) lo = mid;
    else hi = mid;
  }
  return way * lo;
}

/** The last adjustment's gaps, for the centre front (null when there's no adjustment). */
let lastGaps: CentreFrontGaps | null = null;

export function princessCentreFrontGaps(): CentreFrontGaps | null {
  return lastGaps;
}

/**
 * Adjusts the side front by `amountPx` (less than nought for a small bust), from the piece as it
 * was, and shows the template over it. Without the template's bust point and armhole corner on
 * the piece, the piece is left as it is.
 */
export function applyPrincessAdjust(amountPx: number) {
  const scope = Engine.paperScope;
  const t = alterState.bustTemplate;
  lastGaps = null;
  if (!scope?.project || !t) return;
  const { alteredLayer } = resetAlteredLayer();
  // The other styles' pieces above and below the waist aren't used here.
  alterState.upperSectionItems = [];
  alterState.lowerSectionItems = [];
  alterState.movedNodes = [];
  alterState.internalItemBackups = [];
  alterState.lowerItemBackups = [];
  const outline = alteredLayer ? joinBoundaryPaths(alteredLayer) : null;
  if (!alteredLayer || !outline || !outline.closed || Math.abs(amountPx) < 1e-3) {
    drawBustTemplateHelpers();
    return;
  }

  // Across (towards the side seam), down (towards the waist) and out (towards the panel seam).
  const side = t.waistSide.subtract(t.waistCenter).normalize();
  let down = new scope.Point(-side.y, side.x);
  if (down.dot(t.waistCenter.subtract(t.apex)) < 0) down = down.multiply(-1);
  const out = side.multiply(-1);
  const apex = t.apex;
  const reach = (outline.bounds.width + outline.bounds.height) * 4;

  const corner = rayHit(outline, apex, t.armholePoint5.subtract(apex), reach);
  const waist = rayHit(outline, apex, down, reach);
  if (!outline.contains(apex) || !corner || !waist) {
    drawBustTemplateHelpers();
    return;
  }
  const hinge = insetHinge(corner, apex);
  const toCorner = corner.subtract(apex).normalize();

  // The panel side of Lines 2 and 3 (B), the side below Line 1 (C), and the side above it (A).
  const panelSide = polygon([
    apex,
    apex.add(toCorner.multiply(reach)),
    apex.add(toCorner.multiply(reach)).add(out.multiply(2 * reach)),
    apex.add(down.multiply(reach)).add(out.multiply(2 * reach)),
    apex.add(down.multiply(reach)),
  ]);
  const lowerSide = polygon([apex, apex.add(side.multiply(reach)), apex.add(side.multiply(reach)).add(down.multiply(reach)), apex.add(down.multiply(reach))]);
  const b = outline.intersect(panelSide, { insert: false });
  const c = outline.intersect(lowerSide, { insert: false });
  const a = outline.subtract(panelSide, { insert: false }).subtract(lowerSide, { insert: false });

  // 1. The panel side swings out about the hinge; the lower side turns the same about the bust point.
  const turn = turnToMove(apex, hinge, out, amountPx);
  b.rotate(turn, hinge);
  c.rotate(turn, apex);
  const panelApex = apex.rotate(turn, hinge);
  const panelWaist = waist.rotate(turn, hinge);
  const sideWaist = waist.rotate(turn, apex);

  // 2. Line 4, halfway down the panel side: its lower part moves to line up with the side's waist
  // (as it will be once the dart's closed, which turns it back about the bust point).
  const line4 = panelApex.add(panelWaist).divide(2);
  const backDown = down.rotate(-turn).dot(down);
  const gap1 = Math.abs(backDown) > 1e-6 ? (waist.dot(down) - panelWaist.rotate(-turn, apex).dot(down)) / backDown : 0;
  const below4 = halfPlane(line4, side, line4.add(down), reach);
  // Where Line 4 meets the panel seam.
  const line4Panel = rayHit(b, line4, out, reach);
  const bLower = b.intersect(below4, { insert: false });
  const bUpper = b.subtract(below4, { insert: false });
  const shift1 = down.multiply(gap1);
  bLower.translate(shift1);

  const spreading = amountPx > 0;
  const firstParts: paper.PathItem[] = [a, bUpper, bLower, c];
  if (spreading) {
    firstParts.push(
      // Along Line 2 (even, to the waist), and Line 3 (a wedge to the hinge).
      polygon([apex, panelApex, line4, line4.add(shift1), panelWaist.add(shift1), sideWaist]),
      polygon([hinge, apex, panelApex]),
    );
    // Line 4's gap, across the panel side.
    // Line 4's gap, straight across from Line 2 to the panel seam.
    if (gap1 > 0 && line4Panel) firstParts.push(polygon([line4Panel, line4, line4.add(shift1), line4Panel.add(shift1)]));
    // The sliver by the armhole corner, beside the hinge.
    firstParts.push(polygon([corner, hinge, corner.rotate(turn, hinge)]));
  }
  const spread = unite(firstParts);

  // 3. The dart closed: along its lower leg, through the bust point to the panel seam, the lower
  // part swings back up about the bust point.
  const dartLeg = side.rotate(turn);
  const panelAt2 = rayHit(spread, apex, dartLeg.multiply(-1), reach);
  const below2 = halfPlane(apex, dartLeg, apex.add(down), reach);
  const lower = spread.intersect(below2, { insert: false });
  const upper = spread.subtract(below2, { insert: false });
  lower.rotate(-turn, apex);
  const parts: paper.PathItem[] = [upper, lower];
  let gap2 = 0;
  let gap2Points: paper.Point[] = [];
  if (panelAt2) {
    const closedAt2 = panelAt2.rotate(-turn, apex);
    gap2 = panelAt2.getDistance(closedAt2) * Math.sign(amountPx);
    gap2Points = [panelAt2, closedAt2];
    if (spreading) parts.push(polygon([apex, panelAt2, closedAt2]));
  }
  const result = unite(parts);
  // Line 4's gap at the panel seam, where it ended up (below the dart, it swung back up).
  const placed = (p: paper.Point) => (below2.contains(p) ? p.rotate(-turn, apex) : p);
  const gap1Points = line4Panel && gap1 > 0 ? [placed(line4Panel), placed(line4Panel.add(shift1))] : [];
  smoothAt(result, [...gap2Points, ...gap1Points]);
  replaceOutline(outline, result);

  // What's on the piece moves with the part it's on.
  for (const item of [...alteredLayer.children]) {
    if (item === result || item.data?.isHelper || item.name === "fabricBoundary") continue;
    const onPanel = panelSide.contains(item.bounds.center);
    if (onPanel) item.rotate(turn, hinge);
    else if (lowerSide.contains(item.bounds.center)) item.rotate(turn, apex);
    if (onPanel && below4.contains(item.bounds.center)) item.translate(shift1);
    if (below2.contains(item.bounds.center)) item.rotate(-turn, apex);
  }

  // For the centre front: the gaps, and how far up they are, as the tutorial measures them on
  // the side front's panel seam.
  const gap1Height = waist.subtract(line4).dot(down);
  const gap2Height = panelAt2 ? line4.subtract(panelAt2).dot(down) : 0;
  lastGaps = { gap1, fromWaist: gap1Height, gap2, fromGap1: Math.max(0, gap2Height - Math.max(0, gap1)), down: { x: down.x, y: down.y } };

  drawBustTemplateHelpers();
}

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
 * The centre front is lengthened by gap 1 and gap 2, at the same heights (centre-front.ts).
 *
 * A small bust adjustment works on the stitching lines (the seam allowance in from the edge):
 *
 * - Each piece is cut level through the bust and overlapped, so its stitched panel seam comes out
 *   the adjustment shorter. The centre front's cut is as far up its seam as the side front's.
 * - Half the adjustment is taken off each panel seam at the bust, tapering smoothly to nothing at
 *   the waist and the top.
 *
 * Both stitching lines are drawn with their lengths, to check against the pattern.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { alterState, getHelperGroup } from "../state";
import { formatFractionOrDecimal, joinBoundaryPaths, resetAlteredLayer } from "../utils";
import { addHaloText, addHingeMarker, addSpreadWedge, GUIDE_BLUE, guideTint, insetHinge, PIECE_TINTS } from "../draw";
import { centreFrontWaistDepth, dropNear, princessDown, resetCentreFront, shiftAbove } from "../centre-front";
import { drawPrincessTemplates, onEdge } from "./princess-template";
import { alongSeam, alongToLevel, shaveSeam, stitchedSeam, type StitchedSeam } from "./seam-length";

/** What the side front's full bust adjustment means for the centre front: two gaps, and where they are. */
interface CentreFrontGaps {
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

/**
 * The corners at these points (or within `within` of them) made smooth: a gap's edges joined to
 * the seam, as when trued by hand.
 */
export function smoothAt(shape: paper.PathItem, points: paper.Point[], within = 1) {
  const paths = shape.className === "CompoundPath" ? (shape.children as paper.Path[]) : [shape as paper.Path];
  for (const path of paths) {
    for (const seg of path.segments) {
      if (points.some((p) => seg.point.getDistance(p) < within)) seg.smooth({ type: "catmull-rom" });
    }
  }
}

/** Puts `result` in the outline's place, looking like it. */
function replaceOutline(outline: paper.Path, result: paper.PathItem): paper.PathItem {
  // An outline that's the only part of a compound shape (as from a PDF): the whole shape goes.
  const holder = outline.parent;
  const target: paper.Item = holder?.className === "CompoundPath" && holder.children.length === 1 ? holder : outline;
  const path = mainPath(result) ?? result;
  const look = target as paper.PathItem;
  path.strokeColor = look.strokeColor ? look.strokeColor.clone() : new Engine.paperScope!.Color("#000000");
  path.strokeWidth = look.strokeWidth;
  path.dashArray = look.dashArray;
  path.strokeScaling = false;
  path.fillColor = null;
  path.data = { ...(target.data || {}), ...(outline.data || {}) };
  path.insertAbove(target);
  target.remove();
  return path;
}

/** Whether `item` is `target`, or holds it (a compound shape round an outline). */
export function isOrHolds(item: paper.Item, target: paper.Item): boolean {
  return item === target || item.isAncestor(target);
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

/**
 * Where the stitching line pokes out most (furthest from the straight line between its ends,
 * on the outside): the full bust's pivot.
 */
function bulgeIndex(seam: StitchedSeam, out: paper.Point): number {
  const [first, last] = [seam.points[0], seam.points[seam.points.length - 1]];
  const along = last.subtract(first);
  let across = new Engine.paperScope!.Point(-along.y, along.x).normalize();
  if (across.dot(out) < 0) across = across.multiply(-1);
  let best = 0;
  seam.points.forEach((p, i) => {
    if (p.subtract(first).dot(across) > seam.points[best].subtract(first).dot(across)) best = i;
  });
  return best;
}

/**
 * The point on the outline nearest `from`, near `corner`, on the `side` of the line through it
 * along `along` (the armhole, beside the top of the panel seam).
 */
function nearestOnSide(outline: paper.Path, from: paper.Point, corner: paper.Point, along: paper.Point, side: paper.Point): paper.Point {
  const across = new Engine.paperScope!.Point(-along.y, along.x);
  const way = across.dot(side) >= 0 ? 1 : -1;
  const near = from.getDistance(corner) * 4;
  const start = outline.getNearestLocation(corner).offset;
  let best = corner;
  for (let d = -near; d <= near; d += 1) {
    const p = outline.getPointAt((((start + d) % outline.length) + outline.length) % outline.length);
    if (p.subtract(from).dot(across) * way <= 0) continue;
    if (p.getDistance(from) < best.getDistance(from)) best = p;
  }
  return best;
}

/**
 * The side seam taken in by `by` at the waist (towards `inward`), tapering from `from` (where the
 * bust line meets it), and as long as it was. A piece that ends at the waist meets its waist edge
 * there; one that carries on below (a dress) tapers back out to the side seam as far below the
 * waist as `from` is above it. Returns the new outline, and what came off.
 */
function taperSideSeam(outline: paper.Path, from: paper.Point, waist: paper.Point, inward: paper.Point, by: number): { outline: paper.Path; removed: paper.Path } | null {
  const scope = Engine.paperScope!;
  const total = outline.length;
  const wrap = (o: number) => ((o % total) + total) % total;
  const oFrom = outline.getNearestLocation(from).offset;
  const oWaist = outline.getNearestLocation(waist).offset;
  const forward = wrap(oWaist - oFrom);
  const dir = forward <= total / 2 ? 1 : -1;
  const length = dir === 1 ? forward : total - forward;
  if (length < 1 || by <= 0) return null;
  const at = (d: number) => outline.getPointAt(wrap(oFrom + dir * d));
  const tangent = (d: number) => at(d + 4).subtract(at(d - 4)).normalize();
  // A corner at the waist: the piece ends there.
  const endsAtWaist = tangent(length - 6).dot(tangent(length + 6)) < Math.cos((30 * Math.PI) / 180);
  const target = waist.add(inward.multiply(by));
  const newWaist = from.add(target.subtract(from).normalize(length));
  // Where the new seam joins the outline again past the waist: along the waist edge as far in as
  // it's taken in, or back on the side seam below.
  let rejoin = length * 2;
  if (endsAtWaist) {
    let best = Infinity;
    for (let d = length; d < length + by * 3 + 96 && d < total / 2; d += 1) {
      const gapTo = at(d).getDistance(target);
      if (gapTo < best) [best, rejoin] = [gapTo, d];
    }
  }
  rejoin = Math.min(rejoin, total / 2);

  // What came off: the old seam from the bust line past the waist, and back by the new one.
  const steps = Math.max(8, Math.ceil(rejoin / 8));
  const old = Array.from({ length: steps + 1 }, (_, i) => at((rejoin * i) / steps));
  const removed = new scope.Path({ segments: [...old, newWaist], closed: true, insert: false });

  // The rest of the outline, from the rejoin round to the bust line, then the new seam.
  const rest = outline.clone({ insert: false }) as paper.Path;
  const oRejoin = wrap(oFrom + dir * rejoin);
  rest.splitAt(dir === 1 ? oRejoin : oFrom);
  rest.splitAt(total - rejoin)?.remove();
  rest.lastSegment.handleOut = new scope.Point(0, 0);
  rest.firstSegment.handleIn = new scope.Point(0, 0);
  rest.add(newWaist);
  rest.closed = true;
  return { outline: rest, removed };
}

/** Shades a part that was opened, on the pattern. */
function shade(shape: paper.PathItem, color: string = GUIDE_BLUE) {
  guides.push(() => {
    const fill = shape.clone({ insert: false }) as paper.PathItem;
    fill.fillColor = guideTint(0.25, color);
    fill.strokeColor = new Engine.paperScope!.Color(color);
    fill.strokeWidth = 1;
    fill.strokeScaling = false;
    fill.data = { isHelper: true };
    getHelperGroup().addChild(fill);
  });
}

/** A label on the pattern, at a point. */
function labelAt(at: paper.Point, text: string) {
  guides.push(() => addHaloText(getHelperGroup(), at, text, 10));
}

/**
 * The side front's full bust adjustment, by `amountPx`, from its pivot: the point on the panel
 * seam's stitching line `seam` that pokes out most. Returns its gaps, for the centre front, or
 * null when the template isn't on the piece.
 */
function fullBustSideFront(alteredLayer: paper.Layer, outline: paper.Path, amountPx: number, seam: StitchedSeam): CentreFrontGaps | null {
  const scope = Engine.paperScope!;
  const tpl = alterState.bustTemplate!;
  // Across (towards the side seam), down (towards the waist) and out (towards the panel seam).
  const side = tpl.waistSide.subtract(tpl.waistCenter).normalize();
  const down = princessDown();
  const out = side.multiply(-1);
  const reach = (outline.bounds.width + outline.bounds.height) * 4;

  // The pivot, and Line 2 from it down the stitching line to the waist (then on down).
  const pi = bulgeIndex(seam, out);
  const pivot = seam.points[pi];
  const line2 = seam.points.slice(0, pi + 1);
  const waist = line2[0];
  const farDown = waist.add(down.multiply(reach));
  if (line2.length < 2) return null;
  // Line 3, up from the pivot to the top of the panel seam, hinged at the seam line there.
  const corner = tpl.armholePoint5;
  const hinge = insetHinge(corner, pivot);
  const toCorner = corner.subtract(pivot).normalize();
  // From the hinge, straight out to the armhole: the strip keeps the whole tip at the corner, and
  // the armhole bends at the hinge.
  const armhole = nearestOnSide(outline, hinge, corner, toCorner, side);
  const armholeFar = armhole.add(armhole.subtract(hinge).normalize(reach));

  // The panel side of Lines 2 and 3 (B: the strip by the curve), the side below Line 1 (C), and
  // the side above it (A).
  const panelSide = polygon([
    pivot,
    hinge,
    armholeFar,
    armholeFar.add(toCorner.multiply(reach)),
    armholeFar.add(toCorner.multiply(reach)).add(out.multiply(3 * reach)),
    farDown.add(out.multiply(3 * reach)),
    farDown,
    ...line2,
  ]);
  const lowerSide = polygon([pivot, pivot.add(side.multiply(reach)), pivot.add(side.multiply(reach)).add(down.multiply(2 * reach)), farDown, ...line2]);
  const b = outline.intersect(panelSide, { insert: false });
  const c = outline.intersect(lowerSide, { insert: false });
  const a = outline.subtract(panelSide, { insert: false }).subtract(lowerSide, { insert: false });

  // 1. The strip swings out about the hinge until the waist cut is open by the amount; the side
  // below Line 1 turns the same about the pivot, so the cut opens evenly, and a dart opens at the
  // side seam.
  const turn = turnToMove(pivot, hinge, out, amountPx);
  b.rotate(turn, hinge);
  c.rotate(turn, pivot);
  const stripEdge = line2.map((p) => p.rotate(turn, hinge));
  const sideEdge = line2.map((p) => p.rotate(turn, pivot));
  const panelPivot = pivot.rotate(turn, hinge);
  const panelWaist = stripEdge[0];

  // 2. Line 4, halfway down the strip: its lower part moves down to line up with the side's waist
  // (as it will be once the dart's closed, which turns it back about the pivot). That's gap A.
  const line4 = stripEdge[Math.floor(stripEdge.length / 2)];
  const backDown = down.rotate(-turn).dot(down);
  const gap1 = Math.abs(backDown) > 1e-6 ? (waist.dot(down) - panelWaist.rotate(-turn, pivot).dot(down)) / backDown : 0;
  const below4 = halfPlane(line4, side, line4.add(down), reach);
  const line4Panel = rayHit(b, line4, out, reach);
  const bLower = b.intersect(below4, { insert: false });
  const bUpper = b.subtract(below4, { insert: false });
  const shift1 = down.multiply(gap1);
  bLower.translate(shift1);

  // What was opened: along Line 2 (even, to the waist), along Line 3 (a wedge to the hinge), and
  // across the strip at Line 4.
  const strip = stripEdge.map((p) => (below4.contains(p) ? p.add(shift1) : p));
  // A piece that carries on below the waist (a dress) is cut on down to the hem, and opens there too.
  const hem = rayHit(outline, waist, down, reach);
  const below = hem && hem.dot(down) > waist.dot(down) + 1 ? [hem] : [];
  const sideOpen = [...below.map((p) => p.rotate(turn, pivot)), ...sideEdge];
  const stripOpen = [...below.map((p) => p.rotate(turn, hinge).add(shift1)), ...strip];
  const opened: paper.PathItem[] = [polygon([...sideOpen, ...[...stripOpen].reverse()]), polygon([hinge, pivot, panelPivot])];
  const gapA = gap1 > 0 && line4Panel ? polygon([line4Panel, line4, line4.add(shift1), line4Panel.add(shift1)]) : null;
  if (gapA) opened.push(gapA);
  // The sliver at the armhole, beside the hinge.
  const sliver = polygon([armhole, hinge, armhole.rotate(turn, hinge)]);
  const spread = unite([a, bUpper, bLower, c, ...opened, sliver]);

  // 3. The dart closed: along its lower leg, through the pivot to the curve, the lower part swings
  // back up about the pivot. The curve opens a little more there: gap B.
  const dartLeg = side.rotate(turn);
  const panelAt2 = rayHit(spread, pivot, dartLeg.multiply(-1), reach);
  const below2 = halfPlane(pivot, dartLeg, pivot.add(down), reach);
  const lower = spread.intersect(below2, { insert: false });
  const upper = spread.subtract(below2, { insert: false });
  lower.rotate(-turn, pivot);
  const parts: paper.PathItem[] = [upper, lower];
  let gap2 = 0;
  let gapB: paper.Path | null = null;
  let gap2Points: paper.Point[] = [];
  if (panelAt2) {
    const closedAt2 = panelAt2.rotate(-turn, pivot);
    gap2 = panelAt2.getDistance(closedAt2);
    gap2Points = [panelAt2, closedAt2];
    gapB = polygon([pivot, panelAt2, closedAt2]);
    parts.push(gapB);
  }
  const result = unite(parts);
  // Where things ended up: below the dart's lower leg, turned back up.
  const placed = (p: paper.Point) => (below2.contains(p) ? p.rotate(-turn, pivot) : p);
  const placedShape = (shape: paper.PathItem) => {
    const back = shape.intersect(below2, { insert: false });
    back.rotate(-turn, pivot);
    return unite([shape.subtract(below2, { insert: false }), back]);
  };
  const gap1Points = line4Panel && gap1 > 0 ? [placed(line4Panel), placed(line4Panel.add(shift1))] : [];
  smoothAt(result, [...gap2Points, ...gap1Points]);
  // 4. The width the spread added at the waist comes off the side seam: it tapers in from the
  // bust line, the same length as it was.
  const spreadPath = mainPath(result);
  const sideAtBust = spreadPath ? rayHit(spreadPath, pivot, side, reach) : null;
  const tapered = spreadPath && sideAtBust ? taperSideSeam(spreadPath, sideAtBust, tpl.waistSide, out, amountPx) : null;
  if (tapered) {
    shade(tapered.removed);
    labelAt(tpl.waistSide.add(out.multiply(amountPx / 2)).add(down.multiply(-28)), t("Bust.takenInBy").replace("{amount}", formatLength(amountPx)));
  }
  const newOutline = replaceOutline(outline, tapered?.outline ?? result);

  // What's on the piece moves with the part it's on.
  for (const item of [...alteredLayer.children]) {
    if (item === newOutline || item.data?.isHelper || item.name === "fabricBoundary") continue;
    const onPanel = panelSide.contains(item.bounds.center);
    // The grainline goes where its part goes, but keeps its angle (turned back below).
    let turned = 0;
    const turnBy = (deg: number, about: paper.Point) => {
      turned += deg;
      item.rotate(deg, about);
    };
    if (onPanel) turnBy(turn, hinge);
    else if (lowerSide.contains(item.bounds.center)) turnBy(turn, pivot);
    if (onPanel && below4.contains(item.bounds.center)) item.translate(shift1);
    if (below2.contains(item.bounds.center)) turnBy(-turn, pivot);
    if (item.data?.isGrainline) {
      item.rotate(-turned, item.bounds.center);
      Engine.syncGrainlineDataInItem(item);
    }
  }

  // On the pattern: each opening shaded, with how much it is.
  for (const shape of opened.slice(0, 2)) shade(placedShape(shape));
  const along2 = placed(sideEdge[Math.floor(sideEdge.length / 3)].add(strip[strip.length - 1 - Math.floor(sideEdge.length / 3)]).divide(2));
  labelAt(along2.add(side.multiply(28)), t("Bust.spreadBy").replace("{amount}", formatLength(amountPx)));
  if (gapA && line4Panel) {
    shade(placedShape(gapA), PIECE_TINTS[0]);
    labelAt(placed(line4Panel.add(shift1.divide(2))).add(out.multiply(48)), t("Bust.gapA").replace("{amount}", formatLength(gap1)));
  }
  if (gapB && panelAt2) {
    shade(gapB, PIECE_TINTS[0]);
    labelAt(panelAt2.add(out.multiply(48)), t("Bust.gapB").replace("{amount}", formatLength(gap2)));
  }
  guides.push(() => {
    const group = getHelperGroup();
    addHingeMarker(group, hinge, corner, pivot);
    const dot = new scope.Path.Circle(pivot, 3 / (Engine.settings?.zoom || 1));
    dot.fillColor = new scope.Color(PIECE_TINTS[0]);
    dot.data = { isHelper: true };
    group.addChild(dot);
  });
  labelAt(pivot.add(side.multiply(36)), t("Bust.marks.pivot"));

  // For the centre front: the gaps, and how far up they are on the side front's panel seam.
  const gap1Height = waist.subtract(line4.rotate(-turn, hinge)).dot(down);
  const gap2Height = panelAt2 ? line4.rotate(-turn, hinge).subtract(panelAt2).dot(down) : 0;
  return { gap1, fromWaist: gap1Height, gap2, fromGap1: Math.max(0, gap2Height), down: { x: down.x, y: down.y } };
}

/** The centre front lengthened by the side front's gaps, at the same heights. */
function fullBustCentreFront(cf: { layer: paper.Layer; outline: paper.Path }, gaps: CentreFrontGaps) {
  const down = new Engine.paperScope!.Point(gaps.down.x, gaps.down.y);
  const level1 = centreFrontWaistDepth(cf.outline, down) - gaps.fromWaist;
  const first = shiftAbove(cf.layer, cf.outline, level1, gaps.gap1, down, cf.outline);
  // Gap 2's cut, above gap 1 by the distance between them on the side front (and gap 1 higher).
  const level2 = level1 - Math.max(0, gaps.gap1) - gaps.fromGap1;
  const second = shiftAbove(cf.layer, first.outline, level2, gaps.gap2, down, cf.outline);
  replaceOutline(cf.outline, second.outline);
  if (first.ends) gapGuide(first.ends, gaps.gap1, down, t("Bust.gapA").replace("{amount}", formatLength(gaps.gap1)));
  if (second.ends) gapGuide(second.ends, gaps.gap2, down, t("Bust.gapB").replace("{amount}", formatLength(gaps.gap2)));
}

/** The largest path of a shape (a cut can leave a sliver as a second one). */
function mainPath(shape: paper.PathItem): paper.Path | null {
  if (shape.className === "Path") return shape as paper.Path;
  const paths = (shape.children as paper.Path[]).filter((c) => c.className === "Path");
  return paths.sort((a, b) => Math.abs(b.area) - Math.abs(a.area))[0] ?? null;
}

/** A cut across a piece at the bust, overlapped. */
interface Overlapped {
  outline: paper.PathItem;
  /** Where a point above the cut ends up. */
  move: (p: paper.Point) => paper.Point;
  /** The cut's end on the panel seam (between its two edges), and how far they overlap there. */
  panelEnd: paper.Point;
  panelOverlap: number;
  /** The overlap, to shade; and where it hinges, if it does. */
  wedge: paper.Point[];
  hinge?: { at: paper.Point; edge: paper.Point; towards: paper.Point };
}

/** A way of overlapping a piece by some amount (how far, or how far round); with a layer, what's on it moves too. */
type OverlapCut = (layer: paper.Layer | null, amount: number) => Overlapped | null;

/** Where the level line at `level` crosses the outline, nearest the panel seam (by `waist`) first. */
function levelCrossings(outline: paper.PathItem, level: number, down: paper.Point, waist: paper.Point) {
  const scope = Engine.paperScope!;
  let across = new scope.Point(-down.y, down.x);
  const reach = (outline.bounds.width + outline.bounds.height) * 4;
  const centre = outline.bounds.center;
  const at = centre.add(down.multiply(level - centre.dot(down)));
  const line = new scope.Path.Line({ from: at.subtract(across.multiply(reach)), to: at.add(across.multiply(reach)), insert: false });
  const hits = outline.getIntersections(line).map((h) => h.point);
  // Across, away from the panel seam.
  if (hits.length && hits.reduce((sum, p) => sum + p.subtract(waist).dot(across), 0) < 0) across = across.multiply(-1);
  hits.sort((a, b) => a.dot(across) - b.dot(across));
  return { hits, at, across, reach };
}

/** Overlapping evenly, everything above the cut moved down (the centre front). */
function evenCut(outline: paper.Path, level: number, down: paper.Point, waist: paper.Point): OverlapCut | null {
  const { hits, across } = levelCrossings(outline, level, down, waist);
  if (hits.length < 2) return null;
  return (layer, d) => {
    const shifted = shiftAbove(layer, outline, level, -d, down, outline);
    if (!shifted.ends) return null;
    const [a, b] = [...shifted.ends].sort((p, q) => p.dot(across) - q.dot(across));
    const off = down.multiply(d / 2);
    return {
      outline: shifted.outline,
      move: (p) => p.add(down.multiply(d)),
      panelEnd: a,
      panelOverlap: d,
      wedge: [a.subtract(off), b.subtract(off), b.add(off), a.add(off)],
    };
  };
}

/**
 * Overlapping about the side seam's stitching line, as a pivoted slash does: the side seam stays
 * as long, stitched; the panel seam overlaps most (the side front).
 */
function pivotCut(outline: paper.Path, level: number, down: paper.Point, waist: paper.Point): OverlapCut | null {
  const { hits, at, across, reach } = levelCrossings(outline, level, down, waist);
  if (hits.length < 2) return null;
  const panel = hits[0];
  const side = hits[hits.length - 1];
  const hinge = insetHinge(side, panel);
  const above = halfPlane(at, across, at.subtract(down), reach);
  // The way round that takes the panel seam down.
  const way = panel.rotate(1, hinge).subtract(panel).dot(down) > 0 ? 1 : -1;
  const own = outline.segments.map((seg) => seg.point);
  return (layer, deg) => {
    const angle = way * deg;
    const top = outline.intersect(above, { insert: false });
    top.rotate(angle, hinge);
    const sideMoved = side.rotate(angle, hinge);
    // Past the hinge the side seam's edge opens a little: filled, as when done by hand.
    const result = unite([outline.subtract(above, { insert: false }), top, polygon([hinge, side, sideMoved])]);
    dropNear(result, [side, sideMoved], side.getDistance(sideMoved) + 2, [...own, ...own.map((p) => p.rotate(angle, hinge))]);
    if (layer) {
      for (const item of [...layer.children]) {
        if (isOrHolds(item, outline) || item.data?.isHelper || item.name === "fabricBoundary") continue;
        if (above.contains(item.bounds.center)) item.rotate(angle, hinge);
      }
    }
    const moved = panel.rotate(angle, hinge);
    return {
      outline: result,
      move: (p) => p.rotate(angle, hinge),
      panelEnd: panel.add(moved).divide(2),
      panelOverlap: panel.getDistance(moved),
      wedge: [hinge, panel, moved],
      hinge: { at: hinge, edge: side, towards: panel },
    };
  };
}

/**
 * How much to overlap (by `cut`) for the stitched seam to come out `want` shorter, starting from a
 * guess. The seam slants and curves, so it's found by trying.
 */
function solveOverlap(cut: OverlapCut, guess: number, piece: SmallBustPiece, want: number): number {
  const sa = alterState.bustSeamAllowancePx;
  const lost = (a: number) => {
    const o = cut(null, a);
    const path = o ? mainPath(o.outline) : null;
    if (!o || !path) return NaN;
    // Joined smoothly across the overlap, as it will be.
    const top = o.move(piece.top);
    const trued = shaveSeam(path, piece.waist, top, o.panelEnd, 0, o.panelOverlap + TRUE_REACH)?.outline ?? path;
    const seam = stitchedSeam(trued, piece.waist, top, sa, princessDown());
    return seam ? piece.before.length - seam.length : NaN;
  };
  let a0 = guess;
  let l0 = lost(a0);
  if (!Number.isFinite(l0) || l0 < 1e-6) return guess;
  let a1 = (a0 * want) / l0;
  let l1 = lost(a1);
  for (let i = 0; i < 4 && Number.isFinite(l1) && Math.abs(l1 - want) > 0.05 && Math.abs(l1 - l0) > 1e-6; i++) {
    const a2 = a1 + ((want - l1) * (a1 - a0)) / (l1 - l0);
    [a0, l0, a1] = [a1, l1, a2];
    l1 = lost(a1);
  }
  return Number.isFinite(l1) ? a1 : guess;
}

/** How far past the overlap, each side, the panel seam's joined smoothly across it. */
const TRUE_REACH = 24;

/** One piece's small bust adjustment: its panel seam's ends, the level of the bust, and its seam before. */
interface SmallBustPiece {
  layer: paper.Layer;
  outline: paper.Path;
  waist: paper.Point;
  top: paper.Point;
  /** How far down the bust is. */
  level: number;
  before: StitchedSeam;
}

/**
 * Overlaps the piece across the bust (with `cut`) so its stitched panel seam is `overlap` shorter,
 * then takes `shave` off the seam at the bust, tapering smoothly to its ends. Returns the stitched
 * seam after.
 */
function smallBustPiece(piece: SmallBustPiece, cut: OverlapCut | null, guess: number, overlap: number, shave: number, down: paper.Point): StitchedSeam | null {
  const { layer, outline, waist, top, level } = piece;
  let base: paper.Path = outline;
  let topAfter = top;
  let at: paper.Point | null = null;
  let gap = 0;
  if (cut && overlap > 1e-3) {
    const o = cut(layer, solveOverlap(cut, guess, piece, overlap));
    const path = o ? mainPath(o.outline) : null;
    if (o && path) {
      base = path;
      topAfter = o.move(top);
      at = o.panelEnd;
      // Across the overlap, the seam's joined smoothly (trued), as when done by hand.
      gap = o.panelOverlap + TRUE_REACH;
      overlapGuide(o, overlap);
    }
  }
  at ??= levelCrossings(outline, level, down, waist).hits[0] ?? null;
  const shaved = at && (shave > 1e-3 || gap > 0) ? shaveSeam(base, waist, topAfter, at, shave, gap) : null;
  if (shaved && at && shave > 1e-3) takenInGuide(at, shave);
  // The notches and size numbers along the seam go with it.
  if (shaved) moveWithSeam(layer, outline, shaved.nudge);
  const result = shaved?.outline ?? base;
  if (result !== outline) replaceOutline(outline, result);
  return stitchedSeam(result, waist, topAfter, alterState.bustSeamAllowancePx, down);
}

/** Bigger than this, something on a piece isn't a mark by the seam (a grainline, a label). */
const MARK_SIZE = 288;

/** Moves the small things on the piece (notches, size numbers) as the seam beside them moved. */
function moveWithSeam(layer: paper.Layer, outline: paper.Item, nudge: (p: paper.Point) => paper.Point) {
  const visit = (items: paper.Item[]) => {
    for (const item of items) {
      if (isOrHolds(item, outline) || item.data?.isHelper || item.name === "fabricBoundary") continue;
      const small = item.bounds.width < MARK_SIZE && item.bounds.height < MARK_SIZE;
      if (small) {
        const by = nudge(item.bounds.center);
        if (by.length > 1e-3) item.translate(by);
      } else if (item.className === "Group" || item.className === "Layer") {
        visit([...item.children]);
      }
    }
  };
  visit([...layer.children]);
}

/** The panel seams' stitching lines, as they are now, for the guides; and their lengths before. */
let measured: { side: StitchedSeam | null; centre: StitchedSeam | null } = { side: null, centre: null };
let lengthsBefore: { side: number | null; centre: number | null } = { side: null, centre: null };
/** Guides drawn on the pieces once the template's drawn (which clears what was there). */
let guides: (() => void)[] = [];

export function princessSeamLengths(): { side: number; centre: number | null } | null {
  return measured.side ? { side: measured.side.length, centre: measured.centre?.length ?? null } : null;
}

/**
 * Adjusts both pieces, from the pieces as they were, and shows the template over the side front.
 * A full bust spreads by `amountPx`. A small bust (`remove`) takes `amountPx` off each panel seam
 * at the bust, and overlaps each across the bust so its stitched panel seam is the overlap shorter.
 * Without the template on the side front, the pieces are left as they are.
 */
export function applyPrincessAdjust(amountPx: number, remove: boolean) {
  const scope = Engine.paperScope;
  const t = alterState.bustTemplate;
  measured = { side: null, centre: null };
  guides = [];
  if (!scope?.project || !t) return;
  const { alteredLayer } = resetAlteredLayer();
  // The other styles' pieces above and below the waist aren't used here.
  alterState.upperSectionItems = [];
  alterState.lowerSectionItems = [];
  alterState.movedNodes = [];
  alterState.internalItemBackups = [];
  alterState.lowerItemBackups = [];
  const outline = alteredLayer ? joinBoundaryPaths(alteredLayer) : null;
  const cf = resetCentreFront();
  const sa = alterState.bustSeamAllowancePx;
  const down = princessDown();
  // The side front's panel seam runs from the template's waist there to its top.
  const sideTop = t.armholePoint5;
  // Measured once the template's put on the piece.
  const side = outline?.closed && onEdge(outline, t.waistCenter, sideTop) ? stitchedSeam(outline, t.waistCenter, sideTop, sa, down) : null;
  const cfWaist = alterState.cfSeamWaist;
  const cfTop = alterState.cfSeamTop;
  const centre = cf && cfWaist && cfTop && onEdge(cf.outline, cfWaist, cfTop) ? stitchedSeam(cf.outline, cfWaist, cfTop, sa, down) : null;
  measured = { side, centre };
  lengthsBefore = { side: side?.length ?? null, centre: centre?.length ?? null };

  if (alteredLayer && outline?.closed && !remove && amountPx > 1e-3) {
    const gaps = side ? fullBustSideFront(alteredLayer, outline, amountPx, side) : null;
    if (gaps && cf) fullBustCentreFront(cf, gaps);
    // Not measured after: the full bust's seam is matched by its gaps, not its length.
    measured = { side: null, centre: null };
  } else if (alteredLayer && outline?.closed && side && remove && outline.contains(t.apex)) {
    const overlap = alterState.princessOverlapPx;
    const level = t.apex.dot(down);
    const sidePiece = { layer: alteredLayer, outline, waist: t.waistCenter, top: sideTop, level, before: side };
    const pivot = pivotCut(outline, level, down, t.waistCenter);
    // A first guess at how far round: the overlap, over the cut's length.
    const cutLength = levelCrossings(outline, level, down, t.waistCenter).hits.reduce((a, p, i, all) => (i ? Math.max(a, p.getDistance(all[0])) : a), 1);
    measured.side = smallBustPiece(sidePiece, pivot, (overlap / cutLength) * (180 / Math.PI), overlap, amountPx, down);
    if (cf && centre && cfWaist && cfTop) {
      // As far up the centre front's stitching line as the bust is up the side front's.
      const cfLevel = cf.outline.getPointAt(alongSeam(centre, alongToLevel(side, level, down)).raw).dot(down);
      const cfPiece = { layer: cf.layer, outline: cf.outline, waist: cfWaist, top: cfTop, level: cfLevel, before: centre };
      measured.centre = smallBustPiece(cfPiece, evenCut(cf.outline, cfLevel, down, cfWaist), overlap, overlap, amountPx, down);
    }
  }

  // The templates show till there's an adjustment; then just their marks.
  drawPrincessTemplates(amountPx > 1e-3 || (remove && alterState.princessOverlapPx > 1e-3));
  drawPrincessGuides();
}

/** A dashed line on the pattern with a label at its middle, a little to one side. */
function labelledLine(points: paper.Point[], label: string, dash = [4, 4], color: string = GUIDE_BLUE) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  const line = new scope.Path({ segments: points, insert: false });
  line.strokeColor = new scope.Color(color);
  line.dashArray = dash;
  line.strokeWidth = 1.5;
  line.strokeScaling = false;
  line.data = { isHelper: true };
  group.addChild(line);
  const mid = line.getPointAt(line.length / 2);
  const normal = line.getNormalAt(line.length / 2).normalize(16 / zoom);
  addHaloText(group, mid.add(normal), label, 10, color === GUIDE_BLUE ? undefined : color);
}

/** A length in the units the adjustment's in. */
function formatLength(px: number): string {
  const unit = alterState.spreadUnit;
  return `${formatFractionOrDecimal(unit === "cm" ? (px / 96) * 2.54 : px / 96, unit, 16)} ${unit}`;
}

/** A gap the full bust opens across the centre front: its two edges, shaded between, labelled. */
function gapGuide(ends: readonly [paper.Point, paper.Point], amount: number, down: paper.Point, label: string) {
  const half = down.multiply(amount / 2);
  // Where the gap starts and ends, across the piece, with what's added between shaded.
  shade(polygon([ends[0].subtract(half), ends[1].subtract(half), ends[1].add(half), ends[0].add(half)]), PIECE_TINTS[1]);
  guides.push(() => {
    const scope = Engine.paperScope!;
    for (const edge of [half.multiply(-1), half]) {
      const line = new scope.Path.Line(ends[0].add(edge), ends[1].add(edge));
      line.strokeColor = new scope.Color(PIECE_TINTS[1]);
      line.strokeWidth = 1.5;
      line.strokeScaling = false;
      line.data = { isHelper: true };
      getHelperGroup().addChild(line);
    }
  });
  labelAt(ends[0].add(ends[1]).divide(2).add(half).add(down.multiply(14)), label);
}

/** A guide on the overlap, shaded, with how much shorter it makes the stitched seam. */
function overlapGuide(o: Overlapped, amount: number) {
  guides.push(() => {
    const group = getHelperGroup();
    const wedge = addSpreadWedge(group, o.wedge, true, false);
    if (o.hinge) addHingeMarker(group, o.hinge.at, o.hinge.edge, o.hinge.towards);
    addHaloText(group, o.panelEnd.add(wedge.bounds.center).divide(2), t("Bust.shortenedBy").replace("{amount}", formatLength(amount)), 10);
  });
}

/** How much the panel seam's taken in, beside it at the bust. */
function takenInGuide(at: paper.Point, amount: number) {
  guides.push(() => {
    const scope = Engine.paperScope!;
    const zoom = Engine.settings?.zoom || 1;
    addHaloText(getHelperGroup(), at.add(new scope.Point(0, 22 / zoom)), t("Bust.takenInBy").replace("{amount}", formatLength(amount)), 10);
  });
}

/** The stitching lines, measured, and the centre front's panel seam marks. */
function drawPrincessGuides() {
  for (const draw of guides) draw();
  for (const [seam, was, color] of [
    [measured.side, lengthsBefore.side, PIECE_TINTS[0]],
    [measured.centre, lengthsBefore.centre, PIECE_TINTS[1]],
  ] as const) {
    if (!seam || seam.points.length < 2) continue;
    const changed = was !== null && Math.abs(seam.length - was) > 0.5;
    const label = changed
      ? t("Bust.seamLength").replace("{now}", formatLength(seam.length)).replace("{was}", formatLength(was))
      : t("Bust.stitched").replace("{now}", formatLength(seam.length));
    labelledLine(seam.points, label, [6, 3], color);
  }
}

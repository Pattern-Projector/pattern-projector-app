/**
 * A princess seam bust adjustment, as Helen's Closet's tutorial does it, as cuts and moves (parts.ts). On the side front:
 *
 * - One cut runs down from the bust point to the waist, and up from it to the armhole corner, stopping at the seam line
 *   there (the hinge). The side, on its far side, stays where it is.
 * - The strip by the panel seam is cut level with the bust point and again halfway down. Its top swings out about the
 *   hinge until the bust point has moved out by the adjustment, and the rest slides out beside it. The bottom lines up
 *   with the side's waist: gap A, between the lower two, and gap B, between the upper two.
 * - The gaps are filled in and the panel seam joined smoothly across them.
 *
 * (By hand, the side below the bust turns too, which opens a dart at the side seam, and closing that turns it back.)
 *
 * The centre front is lengthened by gap A and gap B, at the same heights.
 *
 * A small bust adjustment works on the stitching lines (the seam allowance in from the edge):
 *
 * - Each piece is cut level through the bust and overlapped. The centre front's cut is as far up its
 *   seam as the side front's.
 * - Half the adjustment is taken off each panel seam at the bust, tapering smoothly to nothing at
 *   the waist and the top. That changes the seams' lengths too, so each is overlapped by what it
 *   needs for both to come out as much shorter as each other.
 *
 * Every size on the pieces is altered the same way, each on its own line (princess-sizes.ts). The guides are for the
 * one being altered.
 *
 * Both stitching lines are drawn with their lengths, to check against the pattern.
 */
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { alterState, getHelperGroup } from "../state";
import { formatFractionOrDecimal, isGrainPart, piecesOf } from "../utils";
import { addHaloText, addHingeMarker, addSpreadWedge, GUIDE_BLUE, guideTint, insetHinge, PIECE_TINTS } from "../draw";
import { centreFrontDown, princessDown, resetCentreFront } from "../centre-front";
import { seamEnd } from "../dart-geometry";
import { type Cut, moveParts, type PartsPlan } from "../parts";
import { pointAt, replaceStretch } from "../true-up";
import { easeInOut, SEAM_STEP, turnToMove } from "./in-parts";
import { drawPrincessTemplates, onEdge } from "./princess-template";
import { freshPiece, isSmallMark, marksOnSizes, otherSizes, type SizeMarks, sizeOwners } from "./princess-sizes";
import { alongSeam, alongToLevel, movedBeside, shaveSeam, stitchedSeam, type MovedBeside, type StitchedSeam } from "./seam-length";

/** What the side front's full bust adjustment means for the centre front: two gaps, and how far up from the waist each was cut. */
interface CentreFrontGaps {
  a: { gap: number; up: number };
  b: { gap: number; up: number };
}

/** The side seam taken in: the new outline, what came off, and how the marks beside the seam move with it. */
interface SideTakenIn {
  outline: paper.Path;
  removed: paper.Path[];
  beside: MovedBeside;
}

/** How far apart the side seam's looked at for the marks beside it, in pattern units. */
const MARK_STEP = 2;

/** Where the panel seam ends on a size's line, and on the side front, where the side seam is at the waist. */
export interface PrincessMarks {
  waist: paper.Point;
  top: paper.Point;
  waistSide?: paper.Point;
}

/** Where a line from `from` along `dir` first leaves `outline` (the nearest crossing), or null. */
function rayHit(outline: paper.PathItem, from: paper.Point, dir: paper.Point, reach: number): paper.Point | null {
  const scope = Engine.paperScope!;
  const ray = new scope.Path.Line({ from, to: from.add(dir.normalize(reach)), insert: false });
  const hits = outline.getIntersections(ray).map((h) => h.point).filter((p) => p.getDistance(from) > 1e-3);
  hits.sort((a, b) => a.getDistance(from) - b.getDistance(from));
  return hits[0] ?? null;
}

function polygon(points: paper.Point[]): paper.Path {
  return new Engine.paperScope!.Path({ segments: points, closed: true, insert: false });
}

/** How far past the gap or overlap at a cut, each side, its seam's trued: no further, as a longer curve would flatten the bust. */
const TRUE_REACH = 24;

/** How much further along than that a seam's trued where a cut's two sides end up beside each other, for each unit, so it doesn't turn sharply. */
const LEANS_OVER = 3;

/** Points each side of where `line` crosses a cut, for truing to stop at. `gap` is how far apart the cut's moved there. */
function trueNear(line: paper.Path, cut: Cut, gap: number): paper.Segment[] {
  const across = new paper.Path({ segments: cut, insert: false });
  const total = line.length;
  const places = line.getIntersections(across).flatMap(({ offset }) => [-1, 1].map((way) => line.getPointAt((offset + way * (Math.abs(gap) + TRUE_REACH) + total) % total)));
  return places.flatMap((at) => pointAt(line, at) ?? []);
}

/** How a size of a piece is cut and moved. Every cut's trued; `gaps` are how far apart (or over each other) each cut's two sides end up. */
interface SizePlan {
  cuts: { cut: Cut; gap: number }[];
  partAt: PartsPlan["partAt"];
  moves: paper.Matrix[];
  overlaps?: boolean;
}

/** Cuts a size's line and moves its parts, in `holder`. What `isOwn` says isn't this size's stays, as the grainline does. */
function moveSize(holder: paper.Group, line: paper.Path, { cuts, ...plan }: SizePlan, isOwn: (item: paper.Item) => boolean = () => true) {
  const keep = cuts.flatMap(({ cut, gap }) => trueNear(line, cut, gap));
  moveParts(holder, { ...plan, cuts: cuts.map(({ cut }) => cut), trues: true, keep, stays: (item) => isGrainPart(item) || !isOwn(item) });
  for (const seg of keep) dropSpare(seg);
}

/** Truing stops this close to the points it's kept to, at most. */
const BESIDE = 1;

/** Takes out a point put on a line for truing to stop at, where the line doesn't need it: on a straight edge, or right beside where truing stopped. */
function dropSpare(seg: paper.Segment) {
  const { previous, next } = seg;
  if (!seg.path || !previous || !next) return;
  if (seg.curve.isStraight() && previous.curve.isStraight() && seg.curve.isCollinear(previous.curve)) {
    seg.remove();
  } else if (previous.point.getDistance(seg.point) < BESIDE) {
    previous.handleOut = seg.handleOut.clone();
    seg.remove();
  } else if (next.point.getDistance(seg.point) < BESIDE) {
    next.handleIn = seg.handleIn.clone();
    seg.remove();
  }
}

/** Draws `line` again as `shape`. */
function redraw(line: paper.Path, shape: paper.Path) {
  if (line === shape) return;
  line.removeSegments();
  line.addSegments(shape.segments.map((seg) => seg.clone()));
}

/** A level line across a piece at `level` (how far down), past both its edges. */
function levelCut(line: paper.Path, level: number, down: paper.Point): Cut {
  const { center, width, height } = line.bounds;
  const across = new paper.Point(-down.y, down.x).multiply((width + height) * 4);
  const at = center.add(down.multiply(level - center.dot(down)));
  return [at.subtract(across), at.add(across)];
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
 * bust line meets it) and as long as it was down to there. A piece that ends at the waist meets its
 * waist edge there; one that carries on below (a dress) curves in and back out (curvedSideSeam).
 */
function taperSideSeam(outline: paper.Path, from: paper.Point, waist: paper.Point, inward: paper.Point, by: number): SideTakenIn | null {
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
  if (!endsAtWaist) return curvedSideSeam(outline, { oFrom, dir, length }, inward, by);
  const target = waist.add(inward.multiply(by));
  const newWaist = from.add(target.subtract(from).normalize(length));
  // Where the new seam joins the outline again: along the waist edge, as far in as it's taken in.
  let rejoin = length * 2;
  let best = Infinity;
  for (let d = length; d < length + by * 3 + 96 && d < total / 2; d += 1) {
    const gapTo = at(d).getDistance(target);
    if (gapTo < best) [best, rejoin] = [gapTo, d];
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
  const places = Array.from({ length: Math.ceil(length / MARK_STEP) + 1 }, (_, i) => Math.min(i * MARK_STEP, length));
  const beside = movedBeside(places.map(at), places.map((d) => from.add(newWaist.subtract(from).multiply(d / length))));
  return { outline: rest, removed: [removed], beside };
}

/** How near the curve drawn through the side seam's new places is to them. */
const SIDE_FIT = 0.25;

/**
 * The side seam of a piece that carries on below the waist, taken in by `by` at the waist. It keeps its own shape,
 * easing in from the bust line to the waist (`length` along it, the way `dir` goes) and out again as far below, so
 * there's no corner. It's as long as it was from the bust line to the waist, and what it gains below comes off the hem
 * (trimHem), so it still matches the back. A piece whose hem comes sooner is still taken in a little there.
 */
function curvedSideSeam(outline: paper.Path, { oFrom, dir, length }: { oFrom: number; dir: 1 | -1; length: number }, inward: paper.Point, by: number): SideTakenIn | null {
  const scope = Engine.paperScope!;
  const total = outline.length;
  const ahead = (o: number) => (((dir * (o - oFrom)) % total) + total) % total;
  const at = (d: number) => outline.getPointAt((((oFrom + dir * d) % total) + total) % total);
  // The hem's corner, if it's before the seam would be back where it was.
  const hem = hemCorner(outline, (((oFrom + dir * length) % total) + total) % total, dir, inward);
  const toHem = hem ? ahead(hem.location.offset) : Infinity;
  const end = Math.min(length * 2, toHem, total / 2);
  const share = (d: number) => easeInOut(Math.max(0, 1 - Math.abs(d - length) / length));
  // Taken in, the seam's a little longer: the waist goes up by that, as when it's turned in from the bust line.
  const up = at(length - 6).subtract(at(length + 6)).normalize();
  // That's gone by the time it's back where it was, or at the hem.
  const raisedBy = (d: number) => (d > length ? easeInOut(Math.max(0, (end - d) / (end - length))) : share(d));
  const steps = Math.max(8, Math.ceil(end / SEAM_STEP));
  const placed = (d: number, raised: number) => at(d).add(inward.multiply(by * share(d))).add(up.multiply(raised * raisedBy(d)));
  const seamBy = (raised: number, to: number) => Array.from({ length: steps + 1 }, (_, i) => placed((to * i) / steps, raised));
  const lengthOf = (points: paper.Point[]) => points.slice(1).reduce((sum, p, i) => sum + p.getDistance(points[i]), 0);
  const was = lengthOf(Array.from({ length: steps + 1 }, (_, i) => at((length * i) / steps)));
  let [low, high] = [-by, by];
  for (let i = 0; i < 20; i++) {
    const raised = (low + high) / 2;
    if (lengthOf(seamBy(raised, length)) > was) low = raised;
    else high = raised;
  }
  const points = seamBy(low, end);

  // At a hem it's still taken in at, it ends on the hem's edge.
  let rejoin = end;
  if (end === toHem) {
    const last = points[points.length - 1];
    for (let d = end; d < Math.min(end + by * 3, total / 2); d += 1) if (at(d).getDistance(last) < at(rejoin).getDistance(last)) rejoin = d;
    points[points.length - 1] = at(rejoin);
  }
  const old = Array.from({ length: steps + 1 }, (_, i) => at((rejoin * i) / steps));
  const removed = new scope.Path({ segments: [...old, ...[...points].reverse()], closed: true, insert: false });
  const seam = new scope.Path({ segments: points, insert: false });
  seam.simplify(SIDE_FIT);
  const result = outline.clone({ insert: false }) as paper.Path;
  if (!replaceStretch(result, at(0), at(length), at(rejoin), seam)) return null;
  const trimmed = hem ? trimHem(result, at(0), at(Math.max(rejoin, toHem)), seam.length - end) : null;
  const places = Array.from({ length: Math.ceil(end / MARK_STEP) + 1 }, (_, i) => Math.min(i * MARK_STEP, end));
  const beside = movedBeside(places.map(at), places.map((d) => placed(d, low)));
  return { outline: result, removed: trimmed ? [removed, trimmed] : [removed], beside };
}

/** The corner at the bottom of the side seam, past `from`: the first where the edge turns across the piece (a slit or a step in the seam doesn't). */
function hemCorner(outline: paper.Path, from: number, dir: 1 | -1, inward: paper.Point): paper.Segment | null {
  const total = outline.length;
  let at = from;
  for (let i = 0; i < outline.segments.length; i++) {
    const corner = seamEnd(outline, at, dir);
    if (!corner) return null;
    const went = (((dir * (corner.location.offset - from)) % total) + total) % total;
    if (went > total / 2 || went < (((dir * (at - from)) % total) + total) % total) return null;
    at = corner.location.offset;
    const next = outline.getPointAt((((at + dir * ON_HEM) % total) + total) % total);
    if (next.subtract(corner.point).normalize().dot(inward) > ACROSS) return corner;
  }
  return null;
}

/** How far past a corner the edge is looked at, and how straight across the piece it has to run to be the hem. */
const ON_HEM = 24;
const ACROSS = 0.7;

/**
 * Takes `extra` off the bottom of the side seam, which runs down from `top` to `corner`, easing to nothing at the other end of
 * the hem (the panel seam, which is matched to the centre front's already). Returns what came off.
 */
function trimHem(outline: paper.Path, top: paper.Point, corner: paper.Point, extra: number): paper.Path | null {
  if (extra < 0.1) return null;
  const total = outline.length;
  const wrap = (o: number) => ((o % total) + total) % total;
  const o = outline.getNearestLocation(corner).offset;
  const back = wrap(outline.getNearestLocation(top).offset - o);
  const way = back < total / 2 ? -1 : 1;
  const end = seamEnd(outline, o, way);
  if (!end) return null;
  const length = wrap(way * (end.location.offset - o));
  const at = (d: number) => outline.getPointAt(wrap(o + way * d));
  const raised = at(-extra);
  const steps = Math.max(8, Math.ceil(length / SEAM_STEP));
  const old = Array.from({ length: steps + 1 }, (_, i) => at((length * i) / steps));
  const points = old.map((p, i) => p.add(raised.subtract(corner).multiply(easeInOut(1 - i / steps))));
  const removed = new Engine.paperScope!.Path({ segments: [...old, ...[...points].reverse()], closed: true, insert: false });
  const line = new Engine.paperScope!.Path({ segments: points, insert: false });
  line.simplify(SIDE_FIT);
  return replaceStretch(outline, raised, corner, end.point.clone(), line) ? removed : null;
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
 * A size of the side front's full bust adjustment, by `amountPx`, from its pivot: the point on the panel
 * seam's stitching line that pokes out most. Returns its gaps, for the centre front, or null when the
 * template isn't on the piece.
 */
function fullBustSideFront({ layer, isOwn }: PrincessPiece, { line, marks, seam }: PrincessSize, amountPx: number): CentreFrontGaps | null {
  const tpl = alterState.bustTemplate!;
  const waistSide = marks.waistSide ?? tpl.waistSide;
  // Across (towards the side seam), down (towards the waist) and out (towards the panel seam).
  const side = tpl.waistSide.subtract(tpl.waistCenter).normalize();
  const down = princessDown();
  const out = side.multiply(-1);
  const reach = (line.bounds.width + line.bounds.height) * 4;

  // The pivot, and the cut from it down the stitching line to the waist (then on down).
  const pi = bulgeIndex(seam, out);
  const pivot = seam.points[pi];
  const toWaist = seam.points.slice(0, pi + 1).reverse();
  const waist = toWaist[toWaist.length - 1];
  const farDown = waist.add(down.multiply(reach));
  if (toWaist.length < 2) return null;
  // Up from the pivot to the top of the panel seam, hinged at the seam line there.
  const corner = marks.top;
  const hinge = insetHinge(corner, pivot);
  const toCorner = corner.subtract(pivot).normalize();
  // From the hinge, straight out to the armhole: the strip keeps the whole tip at the corner, and
  // the armhole bends at the hinge.
  const armhole = nearestOnSide(line, hinge, corner, toCorner, side);
  const armholeFar = armhole.add(armhole.subtract(hinge).normalize(reach));
  const strip = polygon([
    ...[...toWaist].reverse(),
    hinge,
    armholeFar,
    armholeFar.add(toCorner.multiply(reach)),
    armholeFar.add(toCorner.multiply(reach)).add(out.multiply(3 * reach)),
    farDown.add(out.multiply(3 * reach)),
    farDown,
  ]);

  // How the strip's three parts move: the bottom one so its waist stays level with the side's.
  const turn = turnToMove(pivot, [hinge], out.multiply(amountPx));
  const swing = new paper.Matrix().rotate(turn, hinge);
  const slide = swing.transform(pivot).rotate(-turn, pivot).subtract(pivot);
  const level = out.multiply(amountPx);
  const gapA = level.subtract(slide).dot(down);
  // Where the strip's cut, on the seam's edge: halfway down, and level with the bust point once it's swung out.
  const middle = toWaist[Math.ceil((toWaist.length - 1) / 2)];
  const bust = pivot.rotate(-turn, hinge);
  const [atMiddle, atBust] = [middle, bust].map((from) => rayHit(line, from, out, reach));
  const gapB = atBust ? swing.transform(atBust).getDistance(atBust.add(slide)) : 0;
  const hem = rayHit(line, waist, down, reach);

  moveSize(layer, line, {
    cuts: [
      { cut: [armholeFar, hinge, pivot], gap: 0 },
      { cut: [...toWaist, farDown], gap: amountPx },
      { cut: [bust, bust.add(out.multiply(reach))], gap: gapB },
      // The two sides end up apart sideways as well as down, so the seam needs room for both.
      { cut: [middle, middle.add(out.multiply(reach))], gap: LEANS_OVER * level.getDistance(slide) },
    ],
    partAt: (pt) => {
      if (!strip.contains(pt)) return 0;
      if (pt.dot(down) < bust.dot(down)) return 1;
      return pt.dot(down) < middle.dot(down) ? 2 : 3;
    },
    moves: [new paper.Matrix(), swing, new paper.Matrix().translate(slide), new paper.Matrix().translate(level)],
  }, (item) => isOwn(item, line));

  // The width the spread added at the waist comes off the side seam: it tapers in from the
  // bust line, the same length as it was.
  const sideAtBust = rayHit(line, pivot, side, reach);
  const tapered = sideAtBust ? taperSideSeam(line, sideAtBust, waistSide, out, amountPx) : null;
  if (tapered) {
    for (const shape of tapered.removed) shade(shape);
    labelAt(waistSide.add(out.multiply(amountPx / 2)).add(down.multiply(-28)), t("Bust.takenInBy").replace("{amount}", formatLength(amountPx)));
    redraw(line, tapered.outline);
    moveWithSeam({ layer, isOwn }, line, (p) => tapered.beside(p).by);
  }

  // On the pattern: each opening shaded, with how much it is.
  const below = hem && hem.dot(down) > waist.dot(down) + 1 ? [hem] : [];
  const edge = [...toWaist, ...below];
  const moved = edge.map((p) => p.add(p.dot(down) < middle.dot(down) ? slide : level));
  shade(polygon([...edge, ...moved.reverse()]));
  shade(polygon([hinge, pivot, swing.transform(pivot)]));
  const beside = toWaist[Math.floor((toWaist.length * 2) / 3)];
  labelAt(beside.add(level.divide(2)).add(side.multiply(28)), t("Bust.spreadBy").replace("{amount}", formatLength(amountPx)));
  if (gapA > 0 && atMiddle) {
    shade(polygon([middle.add(slide), atMiddle.add(slide), atMiddle.add(level), middle.add(level)]), PIECE_TINTS[0]);
    labelAt(atMiddle.add(slide.add(level).divide(2)).add(out.multiply(48)), t("Bust.gapA").replace("{amount}", formatLength(gapA)));
  }
  if (atBust) {
    shade(polygon([pivot, swing.transform(atBust), atBust.add(slide)]), PIECE_TINTS[0]);
    labelAt(swing.transform(atBust).add(out.multiply(48)), t("Bust.gapB").replace("{amount}", formatLength(gapB)));
  }
  guides.push(() => {
    const group = getHelperGroup();
    addHingeMarker(group, hinge, corner, pivot);
    const dot = new paper.Path.Circle(pivot, 3 / (Engine.settings?.zoom || 1));
    dot.fillColor = new paper.Color(PIECE_TINTS[0]);
    dot.data = { isHelper: true };
    group.addChild(dot);
  });
  labelAt(pivot.add(side.multiply(36)), t("Bust.marks.pivot"));

  const up = (p: paper.Point) => waist.subtract(p).dot(down);
  return { a: { gap: gapA, up: up(middle) }, b: { gap: gapB, up: up(atBust ?? pivot) } };
}

/** A size of the centre front lengthened by the side front's gaps, at the same heights up from its waist. */
function fullBustCentreFront({ layer, down, isOwn }: PrincessPiece, { line, marks }: PrincessSize, { a, b }: CentreFrontGaps) {
  const [levelA, levelB] = [a, b].map(({ up }) => marks.waist.dot(down) - up);
  const ends = [levelA, levelB].map((level) => levelCrossings(line, level, down, marks.waist).hits);
  const upBy = (amount: number) => new paper.Matrix().translate(down.multiply(-amount));
  moveSize(layer, line, {
    cuts: [{ cut: levelCut(line, levelA, down), gap: a.gap }, { cut: levelCut(line, levelB, down), gap: b.gap }],
    partAt: (pt) => (pt.dot(down) >= levelA ? 0 : pt.dot(down) >= levelB ? 1 : 2),
    moves: [upBy(0), upBy(a.gap), upBy(a.gap + b.gap)],
  }, (item) => isOwn(item, line));
  for (const [i, { gap, raised, key }] of [{ gap: a.gap, raised: a.gap / 2, key: "Bust.gapA" as const }, { gap: b.gap, raised: a.gap + b.gap / 2, key: "Bust.gapB" as const }].entries()) {
    const hits = ends[i];
    if (hits.length < 2) continue;
    gapGuide([hits[0], hits[hits.length - 1]].map((p) => p.subtract(down.multiply(raised))) as [paper.Point, paper.Point], gap, down, t(key).replace("{amount}", formatLength(gap)));
  }
}

/** A cut across a piece at the bust, overlapped: how the part above it moves. */
interface Overlapped {
  move: paper.Matrix;
  /** The cut's end on the panel seam (between its two edges), and how far they overlap there. */
  panelEnd: paper.Point;
  panelOverlap: number;
  /** The overlap, to shade; and where it hinges, if it does. */
  wedge: paper.Point[];
  hinge?: { at: paper.Point; edge: paper.Point; towards: paper.Point };
}

/** A way of overlapping a piece by some amount (how far, or how far round). */
type OverlapCut = (amount: number) => Overlapped;

/** Where the level line at `level` crosses the outline, nearest the panel seam (by `waist`) first. */
function levelCrossings(outline: paper.Path, level: number, down: paper.Point, waist: paper.Point) {
  const cut = levelCut(outline, level, down);
  let across = new paper.Point(-down.y, down.x);
  const hits = outline.getIntersections(new paper.Path({ segments: cut, insert: false })).map((h) => h.point);
  // Across, away from the panel seam.
  if (hits.length && hits.reduce((sum, p) => sum + p.subtract(waist).dot(across), 0) < 0) across = across.multiply(-1);
  hits.sort((a, b) => a.dot(across) - b.dot(across));
  return { hits, cut };
}

/** Overlapping evenly, everything above the cut moved down (the centre front). */
function evenCut(outline: paper.Path, level: number, down: paper.Point, waist: paper.Point): OverlapCut | null {
  const { hits } = levelCrossings(outline, level, down, waist);
  if (hits.length < 2) return null;
  const [a, b] = [hits[0], hits[hits.length - 1]];
  return (d) => {
    const by = down.multiply(d);
    return { move: new paper.Matrix().translate(by), panelEnd: a.add(by.divide(2)), panelOverlap: d, wedge: [a, b, b.add(by), a.add(by)] };
  };
}

/**
 * Overlapping about the side seam's stitching line, as a pivoted slash does: the side seam stays
 * as long, stitched; the panel seam overlaps most (the side front).
 */
function pivotCut(outline: paper.Path, level: number, down: paper.Point, waist: paper.Point): OverlapCut | null {
  const { hits } = levelCrossings(outline, level, down, waist);
  if (hits.length < 2) return null;
  const [panel, side] = [hits[0], hits[hits.length - 1]];
  const hinge = insetHinge(side, panel);
  // The way round that takes the panel seam down.
  const way = panel.rotate(1, hinge).subtract(panel).dot(down) > 0 ? 1 : -1;
  return (deg) => {
    const move = new paper.Matrix().rotate(way * deg, hinge);
    const moved = move.transform(panel);
    return {
      move,
      panelEnd: panel.add(moved).divide(2),
      panelOverlap: panel.getDistance(moved),
      wedge: [hinge, panel, moved],
      hinge: { at: hinge, edge: side, towards: panel },
    };
  };
}

/** How near the overlap has to come to the length that's wanted, in pattern units (1/2000 in). */
const CLOSE_ENOUGH = 0.05;

/** One size of a piece's small bust adjustment: its panel seam's ends, the level of the bust, and its seam before. */
interface SmallBustPiece {
  of: PrincessPiece;
  outline: paper.Path;
  waist: paper.Point;
  top: paper.Point;
  /** How far down the bust is. */
  level: number;
  before: StitchedSeam;
  /** How it's overlapped across the bust, and about how much of that makes the seam one unit shorter. */
  cut: OverlapCut | null;
  perUnit: number;
  step: number;
}

/**
 * The piece overlapped across the bust by `by` and then `shave` taken off its panel seam there, tapering smoothly to its ends.
 * Only tried, on a copy of its line, unless it's `forGood`.
 */
function overlappedAndTakenIn(piece: SmallBustPiece, by: number, shave: number, forGood = false) {
  const { outline, waist, level, of } = piece;
  const { down, layer, isOwn } = of;
  const overlapped = piece.cut && by > 1e-3 ? piece.cut(by) : null;
  const line = forGood ? outline : (outline.clone({ insert: false }) as paper.Path);
  const { hits, cut } = levelCrossings(outline, level, down, waist);
  if (overlapped) {
    const plan: SizePlan = {
      cuts: [{ cut, gap: overlapped.panelOverlap }],
      partAt: (pt) => (pt.dot(down) < level ? 1 : 0),
      moves: [new paper.Matrix(), overlapped.move],
      overlaps: true,
    };
    if (forGood) moveSize(layer, line, plan, (item) => isOwn(item, line));
    else moveSize(new paper.Group({ children: [line], insert: false }), line, plan);
  }
  const top = overlapped ? overlapped.move.transform(piece.top) : piece.top;
  const at = overlapped?.panelEnd ?? hits[0] ?? null;
  const shaved = at && shave > 1e-3 ? shaveSeam(line, waist, top, at, shave) : null;
  if (shaved && forGood) {
    redraw(line, shaved.outline);
    // The notches and size numbers along the seam go with it.
    moveWithSeam(of, line, shaved.nudge);
  }
  return { overlapped, at, seam: stitchedSeam(shaved?.outline ?? line, waist, top, alterState.seamAllowancePx, down) };
}

type TakenIn = ReturnType<typeof overlappedAndTakenIn>;

/** How much shorter the stitched panel seam is than it was. Less than nought where it's longer. */
const lostOn = (piece: SmallBustPiece, { seam }: TakenIn) => (seam ? piece.before.length - seam.length : NaN);

/** A piece as it is with the small bust taken off its panel seam and no overlap, and how much shorter that makes the seam. */
interface NotOverlapped {
  piece: SmallBustPiece;
  step: number;
  done: TakenIn;
  alone: number;
}

/**
 * The piece overlapped so its stitched seam comes out `want` shorter once `shave` is taken off it too, which makes a seam
 * that curves out shorter and a straight one longer. The seam slants and curves, so it's found by trying, starting from a guess.
 */
function solveOverlap({ piece, done: uncut, alone }: NotOverlapped, guess: number, want: number, shave: number): { by: number; done: TakenIn } {
  const none = { by: 0, done: uncut };
  if (!piece.cut || want - alone < CLOSE_ENOUGH) return none;
  const attempt = (by: number) => {
    const done = overlappedAndTakenIn(piece, by, shave);
    return { by, done, lost: lostOn(piece, done) };
  };
  let last = { ...none, lost: alone };
  let now = attempt(guess);
  for (let i = 0; i < 6 && Number.isFinite(now.lost) && Math.abs(now.lost - want) > CLOSE_ENOUGH && Math.abs(now.lost - last.lost) > 1e-6; i++) {
    const by = Math.max(0, now.by + ((want - now.lost) * (now.by - last.by)) / (now.lost - last.lost));
    [last, now] = [now, attempt(by)];
  }
  return Number.isFinite(now.lost) ? now : none;
}

/**
 * Overlaps every size of a piece across the bust and takes `shave` off its panel seam there, so the seam's as much shorter as
 * `wanted` says. Returns the stitched seam after, on the size being altered.
 */
function smallBustPieces(pieces: NotOverlapped[], shave: number, wanted: (step: number) => number): StitchedSeam | null {
  let seam: StitchedSeam | null = null;
  // The other sizes need about as much more (or less) than a first guess as the one being altered did, so it's found sooner.
  let off = 1;
  for (const size of pieces) {
    const { piece, alone, step } = size;
    const want = wanted(step);
    const guess = (want - alone) * piece.perUnit;
    const solved = solveOverlap(size, guess * off, want, shave);
    if (step === 0 && solved.by > 0) off = solved.by / guess;
    const done = overlappedAndTakenIn(piece, solved.by, shave, true);
    if (step !== 0) continue;
    if (done.overlapped) overlapGuide(done.overlapped, want);
    if (done.at && shave > 1e-3) takenInGuide(done.at, shave);
    seam = done.seam;
  }
  return seam;
}

/** Moves the small things that go with a size (notches, size numbers) as the seam beside them moved. */
function moveWithSeam({ layer, isOwn }: Pick<PrincessPiece, "layer" | "isOwn">, line: paper.Path, nudge: (p: paper.Point) => paper.Point) {
  const items: paper.Item[] = [];
  piecesOf(layer, items);
  for (const item of items) {
    if (isGrainPart(item) || item === line || item.isAncestor(line) || !isSmallMark(item) || !isOwn(item, line)) continue;
    const by = nudge(item.bounds.center);
    if (by.length > 1e-3) item.translate(by);
  }
}

/** The panel seams' stitching lines, as they are now, for the guides; and their lengths before. */
let measured: { side: StitchedSeam | null; centre: StitchedSeam | null } = { side: null, centre: null };
let lengthsBefore: { side: number | null; centre: number | null } = { side: null, centre: null };
/** Guides drawn on the pieces once the template's drawn (which clears what was there). */
let guides: (() => void)[] = [];
/** Whether there's an adjustment: the templates are only their marks then. */
let adjusted = false;

export function princessSeamLengths(): { side: number; centre: number | null } | null {
  return measured.side ? { side: measured.side.length, centre: measured.centre?.length ?? null } : null;
}

/** Does `work` for a size this many from the one being altered: the guides are only for that one. */
function onlyGuidesFor<T>(step: number, work: () => T): T {
  const kept = guides.length;
  const result = work();
  if (step !== 0) guides.length = kept;
  return result;
}

/** A piece being altered: its cutting line, the other sizes' lines, which way is down, and whether something goes with a size's line. */
interface PrincessPiece {
  layer: paper.Layer;
  outline: paper.Path;
  sizes: paper.Path[];
  down: paper.Point;
  isOwn: (item: paper.Item, line: paper.Path) => boolean;
}

/** A piece ready to be altered. */
function pieceOf({ layer, outline }: { layer: paper.Layer; outline: paper.Path }, down: paper.Point): PrincessPiece {
  const sizes = otherSizes(layer, outline);
  const ownerOf = sizeOwners(layer, [outline, ...sizes]);
  return { layer, outline, sizes, down, isOwn: (item, line) => ownerOf(item, line) === line };
}

/** One size of a piece, and its stitched panel seam. */
interface PrincessSize extends SizeMarks {
  seam: StitchedSeam;
}

/** The size being altered and then the others, each with its marks and its stitched panel seam. */
function everySize({ outline, sizes, down }: PrincessPiece, marks: PrincessMarks, seam: StitchedSeam): PrincessSize[] {
  const others = marksOnSizes(outline, sizes, marks, down).flatMap((size) => {
    const stitched = stitchedSeam(size.line, size.marks.waist, size.marks.top, alterState.seamAllowancePx, down);
    return stitched ? [{ ...size, seam: stitched }] : [];
  });
  return [{ line: outline, marks, step: 0, seam }, ...others];
}

/** The one of these for the same size, going by how many sizes it is from the one being altered (or the nearest there is). */
const sameSize = <T extends { step: number }>(all: T[], step: number): T =>
  all.reduce((best, one) => (Math.abs(one.step - step) < Math.abs(best.step - step) ? one : best));

/** Spreads every size of the side front by `amountPx`, and lengthens the same size of the centre front to match. */
function fullBust(amountPx: number, sideFront: PrincessPiece, sides: PrincessSize[], centreFront: PrincessPiece | null, centres: PrincessSize[]) {
  const spread = sides.flatMap((size) => {
    const gaps = onlyGuidesFor(size.step, () => fullBustSideFront(sideFront, size, amountPx));
    return gaps ? [{ gaps, step: size.step }] : [];
  });
  if (centreFront && spread.length) {
    for (const size of centres) onlyGuidesFor(size.step, () => fullBustCentreFront(centreFront, size, sameSize(spread, size.step).gaps));
  }
  // Not measured after: the full bust's seam is matched by its gaps, not its length.
  measured = { side: null, centre: null };
}

/**
 * Overlaps every size of both pieces at the bust (`level` on the side front), and takes `amountPx` off their panel seams. Both
 * seams come out as much shorter as each other, so they still match: by what's asked, or by more where taking one of them in
 * makes it shorter than that anyway.
 */
function smallBust(amountPx: number, level: number, sideFront: PrincessPiece, sides: PrincessSize[], centreFront: PrincessPiece | null, centres: PrincessSize[]) {
  const ready = (piece: SmallBustPiece): NotOverlapped => {
    const done = overlappedAndTakenIn(piece, 0, amountPx);
    return { piece, step: piece.step, done, alone: lostOn(piece, done) || 0 };
  };
  const sidePieces = sides.map(({ line, marks, seam, step }) => {
    const { down } = sideFront;
    // How far round makes the seam a unit shorter goes by how long the cut is.
    const cutLength = levelCrossings(line, level, down, marks.waist).hits.reduce((a, p, i, all) => (i ? Math.max(a, p.getDistance(all[0])) : a), 1);
    return ready({ of: sideFront, outline: line, ...marks, level, before: seam, cut: pivotCut(line, level, down, marks.waist), perUnit: 180 / Math.PI / cutLength, step });
  });
  const centrePieces = (centreFront ? centres : []).map(({ line, marks, seam, step }) => {
    const { down } = centreFront!;
    // As far up the centre front's stitching line as the bust is up the side front's.
    const cfLevel = line.getPointAt(alongSeam(seam, alongToLevel(sameSize(sides, step).seam, level, sideFront.down)).raw).dot(down);
    return ready({ of: centreFront!, outline: line, ...marks, level: cfLevel, before: seam, cut: evenCut(line, cfLevel, down, marks.waist), perUnit: 1, step });
  });
  const wanted = (step: number) => Math.max(alterState.princessOverlapPx, ...[sidePieces, centrePieces].flatMap((all) => (all.length ? [sameSize(all, step).alone] : [])));
  measured.side = smallBustPieces(sidePieces, amountPx, wanted);
  if (centrePieces.length) measured.centre = smallBustPieces(centrePieces, amountPx, wanted);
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
  const piece = freshPiece();
  const cf = resetCentreFront();
  const sa = alterState.seamAllowancePx;
  const down = princessDown();
  const cfDown = cf ? centreFrontDown(cf) : down;
  // The side front's panel seam runs from the template's waist there to its top.
  const sideMarks = { waist: t.waistCenter, top: t.armholePoint5, waistSide: t.waistSide };
  // Measured once the template's put on the piece.
  const side = piece && onEdge(piece.outline, sideMarks.waist, sideMarks.top) ? stitchedSeam(piece.outline, sideMarks.waist, sideMarks.top, sa, down) : null;
  const cfMarks = alterState.cfSeamWaist && alterState.cfSeamTop ? { waist: alterState.cfSeamWaist, top: alterState.cfSeamTop } : null;
  const centre = cf && cfMarks && onEdge(cf.outline, cfMarks.waist, cfMarks.top) ? stitchedSeam(cf.outline, cfMarks.waist, cfMarks.top, sa, cfDown) : null;
  measured = { side, centre };
  lengthsBefore = { side: side?.length ?? null, centre: centre?.length ?? null };

  const changes = remove ? amountPx > 1e-3 || alterState.princessOverlapPx > 1e-3 : amountPx > 1e-3;
  if (piece && side && changes) {
    const sideFront = pieceOf(piece, down);
    const centreFront = cf && pieceOf(cf, cfDown);
    const sides = everySize(sideFront, sideMarks, side);
    const centres = centreFront && cfMarks && centre ? everySize(centreFront, cfMarks, centre) : [];
    if (!remove) fullBust(amountPx, sideFront, sides, centreFront, centres);
    else if (piece.outline.contains(t.apex)) smallBust(amountPx, t.apex.dot(down), sideFront, sides, centreFront, centres);
  }

  // The templates show till there's an adjustment; then just their marks.
  adjusted = amountPx > 1e-3 || (remove && alterState.princessOverlapPx > 1e-3);
  drawPrincess();
}

/** Draws the templates (or just their marks) and the guides, as last worked out. */
export function drawPrincess() {
  if (!alterState.bustTemplate) return;
  drawPrincessTemplates(adjusted);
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

/**
 * Adding a seam: splits a piece in two along a line that can be shaped like a pen line (points
 * added, moved or taken away, and the line between them bent), to make it from smaller bits of
 * fabric or to colour block it. Seam allowance is added on both sides of the new seam, and
 * notches mark where the two pieces match up.
 *
 * Started as Darts into a seam, it takes in darts at its ends (as in a princess seam from a shoulder
 * and a waist dart, or a yoke from an armhole dart): each piece is cut along its own leg of the
 * dart, so what the dart took up goes between the pieces. A dart that wasn't found can be marked by
 * hand (dart-marker.ts). The seam's own points are put away while it is.
 *
 * Drawing a line to cut on (drawn-cuts.ts) shapes its line with the same points.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { offsetPath } from "@/lib/math/geometry";
import type { SeamPoint } from "./types";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { cuttingLine, formatFractionOrDecimal, isClosedShape, isHiddenSize, joinedOutline, piecesOf, splitPathAtCrossings, useSeamAllowance } from "./utils";
import { openDefinition, type AlterationDef } from "./registry";
import { addHaloText, GUIDE_BLUE, guideTint, PIECE_TINTS } from "./draw";
import { CUT_REACH, defaultSlashLine } from "./slash-spread";
import { drawnCurve, legSegments, STRAIGHT_LEGS, type LegCurve } from "./dart-contour";
import { dartsOn, freshCopy, keepCuttingLine, layerNamed, linesOf, originalOutline, outlineOf, PX_PER_IN, rayHit, toPoint, toXY, type FoundDart } from "./dart-geometry";
import { dartFromMarks, legLines } from "./dart-marks";
import { DartMarker } from "./dart-marker";
import { replaceStretch } from "./true-up";
import { centreLine, readPiece, seamDistances, seamWay, shiftToDistance, snapSeamPoint, type PieceFrame, type SeamDistance, type SeamEdge, type SeamSnap, type SeamWay } from "./seam-place";

/** Which of the two new pieces something goes to. */
type Side = 1 | 2;

/** The seam's points on screen, in screen pixels. */
const POINT_RADIUS = 6.5;
/** A seam longer than this (4 in) gets two notches, a single and a double, so the pieces only go one way round. */
const TWO_NOTCHES_FROM = 4 * 96;
/** The gap left between the two pieces when they're made, past their seam allowances (½ in). */
const PART_GAP = 48;

/** How near the middle of a dart an end of the seam has to be dragged to go onto it. */
const DART_REACH = 0.5 * PX_PER_IN;

/** Started as Darts into a seam: an end of the seam on a dart takes it in. */
let takesDarts = false;
/** The darts on the piece, when it does: those found, and those marked by hand in place of any found there. */
let darts: FoundDart[] = [];
let marked: FoundDart[] = [];
/** The marks for a dart, while one's being marked. */
const marker = new DartMarker();
let marking = false;
/** The seam's been shaped by hand, so marking a dart only moves an end of it. */
let shaped = false;

/** The piece as it was before the seam, to centre it and measure to its edges. */
let piece: PieceFrame | null = null;
/** What the point being dragged has settled on. */
let snapped: SeamSnap | null = null;
/** The edge the toolbar's distance is from. */
let measuredEdge: SeamEdge = "near";

/** The seam split the piece the last time it was worked out (so it can be applied). */
let splitsPiece = false;

export function seamSplitsPiece(): boolean {
  return splitsPiece;
}

function toPath(points: SeamPoint[]): paper.Path {
  const scope = Engine.paperScope!;
  return new scope.Path({
    segments: points.map((p) => new scope.Segment(p.point, p.handleIn, p.handleOut)),
    insert: false,
  });
}

/** The path's points, keeping which of `before`'s were smooth (by where they are). */
function fromPath(path: paper.Path, before: SeamPoint[] = alterState.seamPoints): SeamPoint[] {
  return path.segments.map((s) => ({
    point: s.point.clone(),
    handleIn: s.handleIn.clone(),
    handleOut: s.handleOut.clone(),
    smooth: before.some((b) => b.smooth && b.point.getDistance(s.point) < 1e-6),
  }));
}

/**
 * Curves the line through a smooth point: its handles along the line from the point before it to
 * the one after, each a third of the way to its neighbour. The ends aren't smoothed.
 */
function smoothSeamPoint(index: number) {
  const pts = alterState.seamPoints;
  const p = pts[index];
  const prev = pts[index - 1];
  const next = pts[index + 1];
  if (!p?.smooth || !prev || !next) return;
  const along = next.point.subtract(prev.point);
  if (along.length < 1e-6) return;
  const dir = along.normalize();
  p.handleIn = dir.multiply(-p.point.getDistance(prev.point) / 3);
  p.handleOut = dir.multiply(next.point.getDistance(p.point) / 3);
}

/** After bending: a smooth point's other handle turned to line up with the one bent, keeping its length. */
function keepSmooth(p: SeamPoint | undefined, bent: "in" | "out") {
  if (!p?.smooth) return;
  const moved = bent === "in" ? p.handleIn : p.handleOut;
  const other = bent === "in" ? p.handleOut : p.handleIn;
  if (moved.length < 1e-6) return;
  const lined = moved.normalize(-(other.length > 1e-6 ? other.length : moved.length));
  if (bent === "in") p.handleOut = lined;
  else p.handleIn = lined;
}

/** The seam's line, as a path (not in the pattern). */
function seamPath(): paper.Path {
  return toPath(alterState.seamPoints);
}

/** The middle of a dart at the seam it's on. */
const mouthOf = (d: FoundDart) => toPoint(d.legs[0]).add(toPoint(d.legs[1])).divide(2);

/** The darts the seam takes in: the one at its start and the one at its end. */
function dartsTaken(): (FoundDart | null)[] {
  const pts = alterState.seamPoints;
  if (!takesDarts || pts.length < 2) return [null, null];
  return [pts[0], pts[pts.length - 1]].map((p) => darts.find((d) => mouthOf(d).getDistance(p.point) < 1) ?? null);
}

/** How curved a dart's legs are (dart-contour.ts), worked out once for each. */
const contours = new WeakMap<FoundDart, LegCurve>();
function contourOf(dart: FoundDart): LegCurve {
  const [piece, outline] = [layerNamed(alterState.originalLayerName), originalOutline()];
  if (!contours.has(dart) && piece && outline) contours.set(dart, drawnCurve(piece, outline, dart, true));
  return contours.get(dart) ?? STRAIGHT_LEGS;
}

/**
 * The seam's line for each of the two pieces: the same, but where it takes in a dart, each runs
 * down that piece's own leg, not the dart's middle.
 */
function seamLines(): Record<Side, paper.Path> {
  const seam = seamPath();
  const lines = { 1: seam, 2: seam.clone({ insert: false }) as paper.Path };
  const origin = new Engine.paperScope!.Point(0, 0);
  dartsTaken().forEach((dart, atEnd) => {
    if (!dart) return;
    const mouth = mouthOf(dart);
    // The first piece is on the side the seam's normal points to.
    const normal = seam.getNormalAt(atEnd ? seam.length - 1 : 1);
    const legs = dart.legs.map(toPoint).sort((a, b) => b.subtract(mouth).dot(normal) - a.subtract(mouth).dot(normal));
    for (const side of [1, 2] as Side[]) {
      const end = atEnd ? lines[side].lastSegment : lines[side].firstSegment;
      const next = atEnd ? end.previous : end.next;
      const leg = legs[side - 1];
      // A bend in the line down the dart turns with the leg.
      const turn = mouth.subtract(next.point).getDirectedAngle(leg.subtract(next.point));
      end.point = leg;
      for (const [seg, handle] of [[end, atEnd ? "handleIn" : "handleOut"], [next, atEnd ? "handleOut" : "handleIn"]] as const) {
        if (!seg[handle].isZero()) seg[handle] = seg[handle].rotate(turn, origin);
      }
      // Straight down a dart with contoured legs, it follows the leg's curve.
      const tip = toPoint(dart.point);
      const [atLeg, atTip] = atEnd ? (["handleIn", "handleOut"] as const) : (["handleOut", "handleIn"] as const);
      if (next.point.getDistance(tip) > 1 || !end[atLeg].isZero() || !next[atTip].isZero()) continue;
      const [one, point, two] = legSegments([legs[0], legs[1]], tip, contourOf(dart));
      end[atLeg] = side === 1 ? one.handleOut : two.handleIn;
      next[atTip] = side === 1 ? point.handleIn : point.handleOut;
    }
  });
  return lines;
}

/** Where a line from `from` (inside `box`) along `dir` leaves it. */
function exitPoint(box: paper.Rectangle, from: paper.Point, dir: paper.Point): paper.Point {
  let reach = Infinity;
  if (dir.x > 1e-9) reach = Math.min(reach, (box.right - from.x) / dir.x);
  if (dir.x < -1e-9) reach = Math.min(reach, (box.left - from.x) / dir.x);
  if (dir.y > 1e-9) reach = Math.min(reach, (box.bottom - from.y) / dir.y);
  if (dir.y < -1e-9) reach = Math.min(reach, (box.top - from.y) / dir.y);
  return from.add(dir.multiply(Number.isFinite(reach) ? Math.max(0, reach) : 0));
}

/** How far round a rectangle's edge a point on it is, clockwise from the top left. */
function roundEdge(box: paper.Rectangle, p: paper.Point): number {
  const off = [Math.abs(p.y - box.top), Math.abs(p.x - box.right), Math.abs(p.y - box.bottom), Math.abs(p.x - box.left)];
  const edge = off.indexOf(Math.min(...off));
  if (edge === 0) return p.x - box.left;
  if (edge === 1) return box.width + (p.y - box.top);
  if (edge === 2) return box.width + box.height + (box.right - p.x);
  return 2 * box.width + box.height + (box.bottom - p.y);
}

/** The line carried on straight from both its ends to the edge of `box` (which it's inside). */
export function reachEdges(line: paper.Path, box: paper.Rectangle): paper.Path {
  const long = line.clone({ insert: false }) as paper.Path;
  long.insert(0, exitPoint(box, line.firstSegment.point, line.getTangentAt(0).multiply(-1)));
  long.add(exitPoint(box, line.lastSegment.point, line.getTangentAt(line.length)));
  return long;
}

/** The two areas a line divides `box` into: the line, carried to the box's edge, closed round each way. */
function sidesOf(line: paper.Path, box: paper.Rectangle): [paper.Path, paper.Path] {
  const long = reachEdges(line, box);
  const around = 2 * (box.width + box.height);
  const from = roundEdge(box, long.lastSegment.point);
  const to = roundEdge(box, long.firstSegment.point);
  const corners = [box.topLeft, box.topRight, box.bottomRight, box.bottomLeft];
  const mod = (n: number) => ((n % around) + around) % around;
  const area = (way: 1 | -1) => {
    const path = long.clone({ insert: false }) as paper.Path;
    const gap = mod(way * (to - from));
    corners
      .map((c) => ({ c, along: mod(way * (roundEdge(box, c) - from)) }))
      .filter((x) => x.along > 1e-6 && x.along < gap)
      .sort((a, b) => a.along - b.along)
      .forEach(({ c }) => path.add(c));
    path.closed = true;
    return path;
  };
  return [area(1), area(-1)];
}

/** The line moved `distance` to one side (negative: the other), curves and all. */
function offsetLine(line: paper.Path, distance: number): paper.Path {
  const moved = Engine.editLinesToPath(offsetPath(Engine.pathToEditLines(line), distance, false), false);
  moved.remove();
  return moved;
}

/** Each side of the seam, without and with seam allowance (reaching over the seam), and the seam carried to the edges. */
interface SeamAreas {
  plain: Record<Side, paper.Path>;
  withAllowance: Record<Side, paper.Path>;
  long: paper.Path;
  sideAt: (pt: paper.Point) => Side;
}

function seamAreas(seam: paper.Path, piece: paper.Rectangle, allowance: number): SeamAreas {
  const box = piece.unite(seam.bounds).expand(Math.max(piece.width, piece.height) + 4 * allowance + 200);
  const [a, b] = sidesOf(seam, box);
  const half = seam.length / 2;
  const mid = seam.getPointAt(half);
  const [one, two] = a.contains(mid.add(seam.getNormalAt(half))) ? [a, b] : [b, a];
  const plain = { 1: one, 2: two };
  let withAllowance = plain;
  if (allowance > 0) {
    // Each side's allowance is the seam moved over into the other side.
    const plus = offsetLine(seam, allowance);
    const minus = offsetLine(seam, -allowance);
    const plusInTwo = plus.length > 0 && two.contains(plus.getPointAt(plus.length / 2));
    const containing = (line: paper.Path) => sidesOf(line, box).find((s) => s.contains(mid)) ?? null;
    const oneSA = containing(plusInTwo ? plus : minus);
    const twoSA = containing(plusInTwo ? minus : plus);
    if (oneSA && twoSA) withAllowance = { 1: oneSA, 2: twoSA };
  }
  return { plain, withAllowance, long: reachEdges(seam, box), sideAt: (pt) => (one.contains(pt) ? 1 : 2) };
}

function markSide(item: paper.Item, side: Side) {
  item.data = { ...(item.data || {}), seamSide: side };
}


/** The part of `shape` inside `area`, styled like it, put where it was. */
function clipTo(shape: paper.PathItem, area: paper.Path, side: Side): paper.PathItem | null {
  const part = shape.intersect(area, { insert: false });
  if (part.isEmpty() || Math.abs((part as paper.Path).area ?? 0) < 1) return null;
  part.strokeColor = shape.strokeColor;
  part.strokeWidth = shape.strokeWidth;
  part.dashArray = shape.dashArray;
  part.strokeScaling = false;
  part.fillColor = null;
  // Still the same size's line, and still hidden if that size is.
  part.data = { ...(shape.data || {}), seamSide: side };
  part.visible = shape.visible;
  part.insertAbove(shape);
  return part;
}

/**
 * A piece drawn as separate lines (with small gaps at the corners, so no closed outline) gets one
 * closed outline in place of those lines, so the seam can split it. Lines that turn at a gap are
 * carried on to where they cross; lines that run on are joined straight across. Returns the
 * outline, or null if the lines don't go round a piece.
 */
function closeDrawnOutline(items: paper.Item[]): paper.Path | null {
  const joined = joinedOutline(items.filter((i): i is paper.Path => i.className === "Path" && !isHiddenSize(i)));
  if (!joined) return null;
  const { outline, ring } = joined;
  const [{ source: main }] = [...ring].sort((a, b) => b.source.length - a.source.length);
  outline.strokeColor = main.strokeColor;
  outline.strokeWidth = main.strokeWidth;
  outline.dashArray = main.dashArray;
  outline.strokeScaling = main.strokeScaling;
  outline.fillColor = null;
  outline.data = { ...(main.data || {}) };
  outline.insertAbove(main);
  for (const { source } of ring) {
    items.splice(items.indexOf(source), 1);
    source.remove();
  }
  items.push(outline);
  return outline;
}

/** The size (pattern layer) a line is in, if it's in one. */
function sizeOf(item: paper.Item): string {
  for (let at: paper.Item | null = item; at; at = at.parent) if (at.data?.layer) return at.data.layer;
  return "";
}

/**
 * The cutting lines among closed shapes: the one set, or the biggest, of each size, leaving out shapes far smaller
 * than the piece (a pocket box). The first is the biggest of the sizes shown.
 */
function cuttingLines(shapes: paper.PathItem[]): paper.PathItem[] {
  const area = (i: paper.Item) => i.bounds.width * i.bounds.height;
  const bySize = new Map<string, paper.PathItem>();
  const isSet = (i: paper.Item) => Number(!!i.data?.isCuttingLine);
  for (const shape of [...shapes].sort((a, b) => isSet(b) - isSet(a) || area(b) - area(a))) {
    if (!bySize.has(sizeOf(shape))) bySize.set(sizeOf(shape), shape);
  }
  const all = [...bySize.values()];
  return all.filter((s) => area(s) >= area(all[0]) / 2).sort((a, b) => Number(isHiddenSize(a)) - Number(isHiddenSize(b)));
}

/**
 * Splits what's in `layer` along the seam: the outline (with seam allowance added along the seam)
 * and lines inside it are cut, and everything else goes to the side it's on. Each item is marked
 * with its side. The seam line is drawn on both, dashed, with notches on their new edges.
 * Returns whether the seam crossed the piece. `seams` are its line for each side, the same line
 * unless it takes in a dart.
 */
function splitLayer(layer: paper.Layer, seam: paper.Path, seams: Record<Side, paper.Path>, darts: FoundDart[], allowance: number, tint: boolean): boolean {
  const scope = Engine.paperScope!;
  const bounds = Engine.getLayerContentBounds(layer);
  if (!bounds || seam.length < 1) return false;
  const areas = seamAreas(seam, bounds, allowance);
  const areasOf = darts.length ? { 1: seamAreas(seams[1], bounds, allowance), 2: seamAreas(seams[2], bounds, allowance) } : { 1: areas, 2: areas };

  // The legs of a dart taken in are the new edges.
  const cutOn = darts.length ? outlineOf(layer) : null;
  if (cutOn) for (const leg of darts.flatMap((dart) => legLines(layer, cutOn, dart))) leg.remove();

  const items: paper.Item[] = [];
  for (const child of [...layer.children]) piecesOf(child, items);
  const crossing = (item: paper.Item) =>
    (item.className === "Path" || item.className === "CompoundPath") && (item as paper.PathItem).getIntersections(areas.long).length > 0;
  // The outermost outlines crossed are the cutting lines: they get the seam allowance.
  const outermost = () => cuttingLines(items.filter((i): i is paper.PathItem => isClosedShape(i) && crossing(i)));
  // Drawn as separate lines, it's joined up first, even if something closed (a label's box, a letter) is crossed too.
  if (outlineOf(layer)?.parent === null) closeDrawnOutline(items);
  const outlines = outermost();
  const [outline] = outlines;
  if (!outline) {
    for (const item of items) markSide(item, areas.sideAt(item.bounds.center));
    return false;
  }

  // A dart cut into the outline as a V is filled in: there's seam allowance along its legs now.
  for (const dart of darts) {
    const tip = toPoint(dart.point);
    const [a, b] = dart.legs.map(toPoint);
    for (const line of outlines) {
      if (!(line instanceof scope.Path) || line.getNearestPoint(tip).getDistance(tip) > 1) continue;
      replaceStretch(line, a, tip, b, new scope.Path.Line({ from: a, to: b, insert: false }));
    }
  }

  // The seam line inside the piece, for stitching along and putting the notches on.
  const inPiece = (long: paper.Path) => {
    const inside = long.intersect(outline, { trace: false, insert: false });
    return (inside.className === "CompoundPath" ? [...inside.children] : [inside]) as paper.Path[];
  };
  const longest = (lines: paper.Path[]) => lines.filter((p) => p.length > 0).sort((a, b) => b.length - a.length)[0];
  const stitchLines = { 1: inPiece(areasOf[1].long), 2: inPiece(areasOf[2].long) };
  const middle = longest(inPiece(areas.long));

  for (const item of items) {
    if (isClosedShape(item) && crossing(item)) {
      for (const side of [1, 2] as Side[]) {
        const part = clipTo(item, (outlines.includes(item) ? areasOf[side].withAllowance : areasOf[side].plain)[side], side);
        if (part && tint && item === outline) {
          part.fillColor = guideTint(0.12, PIECE_TINTS[side - 1]);
          part.data.seamTint = true;
        }
      }
      item.remove();
    } else if (darts.length && item.className === "Path") {
      // Each side's own part of a line, without what's in the dart.
      for (const side of [1, 2] as Side[]) {
        const line = item.clone({ insert: false }) as paper.Path;
        line.insertAbove(item);
        const mine = areasOf[side];
        for (const part of splitPathAtCrossings(line, line.getIntersections(mine.long))) {
          if (mine.sideAt(part.getPointAt(part.length / 2)) === side) markSide(part, side);
          else part.remove();
        }
      }
      item.remove();
    } else if (item.className === "Path" && crossing(item)) {
      const line = item as paper.Path;
      for (const part of splitPathAtCrossings(line, line.getIntersections(areas.long))) {
        markSide(part, areas.sideAt(part.getPointAt(part.length / 2)));
      }
    } else {
      markSide(item, areas.sideAt(item.bounds.center));
    }
  }

  for (const side of [1, 2] as Side[]) {
    const stitch = longest(stitchLines[side]);
    for (const line of stitchLines[side]) {
      const copy = line.clone({ insert: false }) as paper.Path;
      copy.strokeColor = outline.strokeColor ?? new scope.Color("#000000");
      copy.strokeWidth = outline.strokeWidth || 1;
      copy.strokeScaling = false;
      copy.dashArray = [6, 4];
      copy.fillColor = null;
      copy.data = { seamSide: side, isSeamLine: true };
      layer.addChild(copy);
    }
    if (stitch && middle) addSeamNotches(layer, stitch, middle, areasOf[side], allowance, side);
  }
  return true;
}

/**
 * Notches on a new piece's edge along the seam, pointing in: one in the middle of a short seam;
 * on a longer one, a single a third of the way along and a double two thirds along, so the
 * pieces can only be matched one way round. They're spaced along `middle`, the seam's own line, and
 * put on this side's (`stitch`) beside it, so both sides' match.
 */
function addSeamNotches(layer: paper.Layer, stitch: paper.Path, middle: paper.Path, areas: SeamAreas, allowance: number, side: Side) {
  const scope = Engine.paperScope!;
  const marks: Array<[number, number]> = middle.length > TWO_NOTCHES_FROM ? [[1 / 3, 1], [2 / 3, 2]] : [[1 / 2, 1]];
  for (const [along, count] of marks) {
    const at = stitch.getNearestLocation(middle.getPointAt(middle.length * along)).offset;
    const pt = stitch.getPointAt(at);
    const normal = stitch.getNormalAt(at);
    // Into this side's piece, from the seam.
    const inward = areas.sideAt(pt.add(normal)) === side ? normal : normal.multiply(-1);
    const notch = new scope.Group({ insert: false });
    notch.data = { seamSide: side };
    Engine.drawNotchMarks(notch, pt.subtract(inward.multiply(allowance)), stitch.getTangentAt(at), inward, count);
    layer.addChild(notch);
  }
}

/** The seam's two ends while it's a straight line, or null once it's been shaped. */
function straightSeam(): [paper.Point, paper.Point] | null {
  const pts = alterState.seamPoints;
  if (pts.length !== 2 || !pts.every((p) => p.handleIn.isZero() && p.handleOut.isZero())) return null;
  return [pts[0].point, pts[1].point];
}

/** How far a straight seam is from the piece's edges. */
function currentDistances(): SeamDistance[] {
  const ends = straightSeam();
  return piece && ends ? seamDistances(piece, ...ends) : [];
}

const pxPerUnit = () => (alterState.seamAllowanceUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);

/** A distance on the seam as it's written: to a sixteenth of an inch, or in cm. */
export function formatSeamDistance(value: number): string {
  return formatFractionOrDecimal(value, alterState.seamAllowanceUnit, 16);
}

/** The distance from the seam to an edge: a thin line with a tick at the edge, and how far beside it. */
function drawDistance(group: paper.Group, { edge, length, from, to }: SeamDistance) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const across = to.subtract(from).normalize(6 / zoom).rotate(90, new scope.Point(0, 0));
  for (const line of [new scope.Path.Line(from, to), new scope.Path.Line(to.subtract(across), to.add(across))]) {
    line.strokeColor = new scope.Color(GUIDE_BLUE);
    line.strokeWidth = 1;
    line.strokeScaling = false;
    line.data = { isHelper: true };
    group.addChild(line);
  }
  const sideways = Math.abs(to.x - from.x) > Math.abs(to.y - from.y);
  const middle = from.add(to).divide(2);
  const text = `${formatSeamDistance(length / pxPerUnit())} ${alterState.seamAllowanceUnit}`;
  const label = addHaloText(group, middle.add(sideways ? [0, -6 / zoom] : [8 / zoom, 4 / zoom]), text, 12, undefined, sideways ? "center" : "left");
  label.data = { isHelper: true, seamEdge: edge };
}

/** What the dragged point settled on, named beside it, and the centre line if it's on that. */
function drawSnap(group: paper.Group, { kind, at, line }: SeamSnap) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  if (line) {
    const guide = new scope.Path.Line(...line);
    guide.strokeColor = new scope.Color(GUIDE_BLUE);
    guide.strokeWidth = 1;
    guide.strokeScaling = false;
    guide.dashArray = [2, 4];
    guide.data = { isHelper: true };
    group.addChild(guide);
  }
  const names = {
    corner: t("Edit.seamSnapCorner"),
    notch: t("Edit.seamSnapNotch"),
    halfway: t("Edit.seamSnapHalfway"),
    centre: t("Edit.seamSnapCentre"),
    upright: t("Edit.seamSnapUpright"),
    level: t("Edit.seamSnapLevel"),
  };
  addHaloText(group, at.add([12 / zoom, -12 / zoom]), names[kind], 12, undefined, "left");
}

/** Reads the piece again, as it was before the seam (a size can be hidden meanwhile). */
export function readSeamPiece() {
  const layer = Engine.paperScope?.project.layers.find((l) => l.name === alterState.originalLayerName);
  piece = layer ? readPiece(layer) : null;
}

/** Whether the seam can be centred. Darts into a seam goes by the darts instead. */
export function canCentreSeam(): boolean {
  return alterState.mode === "add_seam" && !takesDarts && !!piece;
}

/** Makes the seam a straight line through the centre of the piece, whatever shape it was. */
export function centreSeam(way: SeamWay) {
  readSeamPiece();
  if (!piece) return;
  const none = () => new Engine.paperScope!.Point(0, 0);
  alterState.seamPoints = centreLine(piece, way, CUT_REACH / (Engine.settings.zoom || 1)).map((point) => ({ point, handleIn: none(), handleOut: none() }));
  alterState.selectedSeamPoint = null;
  refreshAddSeam();
}

/** Which way the seam's centred on the piece, or null if it isn't. */
export function seamCentred(): SeamWay | null {
  const ends = straightSeam();
  const [near, far] = currentDistances();
  if (!piece || !ends || !near || !far || Math.abs(near.length - far.length) > 0.1) return null;
  const run = ends[1].subtract(ends[0]).normalize();
  const way = seamWay(piece, ...ends);
  return Math.abs(run.dot(way === "upright" ? piece.right : piece.down)) < 1e-3 ? way : null;
}

/** The distance the toolbar shows, in the seam allowance's unit: which edge it's from, and the most it can be. Null unless the seam's a straight line across the piece. */
export function seamDistance(): { edge: SeamEdge; way: SeamWay; value: number; most: number } | null {
  const ends = straightSeam();
  const distances = currentDistances();
  const shown = distances.find((d) => d.edge === measuredEdge);
  if (!piece || !ends || !shown) return null;
  return {
    edge: measuredEdge,
    way: seamWay(piece, ...ends),
    value: shown.length / pxPerUnit(),
    most: distances.reduce((sum, d) => sum + d.length, 0) / pxPerUnit(),
  };
}

/** Moves the whole seam, at its angle, to be this far from the edge the toolbar's distance is from. */
export function setSeamDistance(value: number) {
  const ends = straightSeam();
  if (!piece || !ends) return;
  const shift = shiftToDistance(piece, ...ends, measuredEdge, value * pxPerUnit());
  for (const p of alterState.seamPoints) p.point = p.point.add(shift);
  refreshAddSeam();
}

/** Has the toolbar's distance be from this edge. */
export function measureSeamFrom(edge: SeamEdge) {
  measuredEdge = edge;
}

/** The line being shaped, dashed. */
function drawSeamLine(group: paper.Group): paper.Path {
  const scope = Engine.paperScope!;
  const line = seamPath();
  line.strokeColor = new scope.Color(GUIDE_BLUE);
  line.strokeWidth = 2;
  line.dashArray = [6, 4];
  line.strokeScaling = false;
  line.data = { isHelper: true };
  group.addChild(line);
  return line;
}

/** The points of the line being shaped, to drag. The one picked is heavier. */
function drawSeamPoints(group: paper.Group) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  if (snapped) drawSnap(group, snapped);
  alterState.seamPoints.forEach((p, i) => {
    const handle = new scope.Path.Circle(p.point, POINT_RADIUS / zoom);
    // Clear, so the line under it shows; nearly invisible, not none, so it can still be picked up.
    handle.fillColor = new scope.Color(1, 1, 1, 0.01);
    handle.strokeColor = new scope.Color(GUIDE_BLUE);
    // The selected point has a heavier ring, as it can't be filled in.
    handle.strokeWidth = i === alterState.selectedSeamPoint ? 4 : 2;
    handle.strokeScaling = false;
    handle.data = { isHelper: true, isSeamPoint: i };
    group.addChild(handle);
  });
}

/** The line being shaped for another alteration, and its points. */
export function drawShapedLine(group: paper.Group) {
  if (alterState.seamPoints.length < 2) return;
  drawSeamLine(group);
  drawSeamPoints(group);
}

/** How to shape a straight line: written beside the first part of it, clear of the seam's distances. */
export function drawShapeHint(group: paper.Group) {
  const ends = straightSeam();
  const line = seamPath();
  if (!ends || line.length <= 0) return;
  const zoom = Engine.settings?.zoom || 1;
  const upright = Math.abs(ends[1].y - ends[0].y) > Math.abs(ends[1].x - ends[0].x);
  addHaloText(group, line.getPointAt(line.length / 4).add(upright ? [10 / zoom, 0] : [0, -10 / zoom]), t("Edit.seamLineHint"), 10, undefined, upright ? "left" : "center");
}

/** The seam's line and its points, or the dart being marked. */
function drawSeamHelpers() {
  clearHelpers();
  const group = getHelperGroup();
  drawSeamLine(group);
  const at = pieceToMark();
  if (at) {
    marker.drawShape(group, at, false);
    marker.drawMarks(group, t(marker.dart(at.outline) ? "Edit.seamDartMarked" : "Dart.putOnDart"));
    group.bringToFront();
    return;
  }
  if (straightSeam()) {
    drawShapeHint(group);
    for (const distance of currentDistances()) drawDistance(group, distance);
  }
  drawSeamPoints(group);
  group.bringToFront();
}

/** Works the split out again from the piece as it was, and shows it. */
function refreshAddSeam() {
  if (!Engine.paperScope?.project || alterState.mode !== "add_seam") return;
  const { alteredLayer } = freshCopy();
  splitsPiece = !!alteredLayer && alterState.seamPoints.length >= 2 && splitLayer(alteredLayer, seamPath(), seamLines(), dartsTaken().filter((d): d is FoundDart => !!d), alterState.seamAllowancePx, true);
  drawSeamHelpers();
}

/** The piece to mark a dart on, while one's being marked. */
function pieceToMark() {
  const piece = marking ? layerNamed(alterState.originalLayerName) : null;
  const outline = piece && outlineOf(piece);
  return outline ? { piece, outline } : null;
}

export const isMarkingSeamDart = () => marking;

/** Shows marks to put on a dart that wasn't found, for the seam to take in. */
export function markSeamDart() {
  marker.clear();
  marker.putTemplate();
  marking = true;
  alterState.selectedSeamPoint = null;
  drawSeamHelpers();
}

/** Puts the marks away. The dart they were on is taken in: by a new line through it, or, once the seam's been shaped, by the end nearest it. */
export function finishSeamDart() {
  const at = pieceToMark();
  const dart = at && marker.dart(at.outline);
  marking = false;
  marker.clear();
  if (at && dart) {
    const isElsewhere = (d: FoundDart) => mouthOf(d).getDistance(mouthOf(dart)) > DART_REACH && toPoint(d.point).getDistance(toPoint(dart.point)) > DART_REACH;
    marked = [...marked.filter(isElsewhere), dart];
    darts = [...darts.filter(isElsewhere), dart];
    const through = shaped ? null : seamThroughDarts(at.outline, dart);
    if (through) alterState.seamPoints = through;
    else {
      const mouth = mouthOf(dart);
      const taken = dartsTaken();
      const pts = alterState.seamPoints;
      const ends = [0, pts.length - 1].filter((_, i) => !taken[i]);
      const [nearest] = (ends.length ? ends : [0, pts.length - 1]).sort((a, b) => pts[a].point.getDistance(mouth) - pts[b].point.getDistance(mouth));
      moveSeamPoint(nearest, mouth);
    }
  }
  refreshAddSeam();
}

/**
 * The seam through the darts drawn on the piece: down the first, through both points and up the
 * second, curving between them. The two are the nearest that don't point the same way; with only
 * one to go by, the seam goes straight on from its point to the edge. Null with no darts. It goes
 * through `by`, if that's given.
 */
function seamThroughDarts(outline: paper.PathItem | null, by?: FoundDart): SeamPoint[] | null {
  const tip = (d: FoundDart) => toPoint(d.point);
  const into = (d: FoundDart) => tip(d).subtract(mouthOf(d)).normalize();
  const none = () => new Engine.paperScope!.Point(0, 0);
  const corner = (point: paper.Point): SeamPoint => ({ point, handleIn: none(), handleOut: none() });
  const pairs = darts
    .flatMap((a, i) => darts.slice(i + 1).map((b) => [a, b] as const))
    .filter((pair) => !by || pair.includes(by))
    .filter(([a, b]) => into(a).dot(into(b)) < 0.5)
    .sort(([a, b], [c, d]) => tip(a).getDistance(tip(b)) - tip(c).getDistance(tip(d)));
  if (pairs.length) {
    const [a, b] = pairs[0];
    const third = tip(a).getDistance(tip(b)) / 3;
    return [
      corner(mouthOf(a)),
      { ...corner(tip(a)), handleOut: into(a).multiply(third) },
      { ...corner(tip(b)), handleIn: into(b).multiply(third) },
      corner(mouthOf(b)),
    ];
  }
  const only = by ?? darts[0];
  // From just past its point, which is on the outline when the dart's a V cut into it.
  const far = only && outline?.className === "Path" ? rayHit(outline as paper.Path, tip(only).add(into(only)), into(only)) : null;
  return far ? [corner(mouthOf(only)), corner(tip(only)), corner(far)] : null;
}

/** Whether it's Darts into a seam, not Add a seam. */
export const seamTakesDarts = () => takesDarts;

/** Whether it's Darts into a seam, with no dart on the piece to take in. */
export function seamHasNoDarts(): boolean {
  return alterState.mode === "add_seam" && takesDarts && dartsTaken().every((d) => !d);
}

/** Starts with a straight line across the piece, like slash and spread's, to shape, or a line through its darts. */
function startAddSeam(points?: SeamPoint[], savedDarts: SavedDart[] = []) {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  const layer = scope.project.layers.find((l) => l.name === alterState.alteredLayerName);
  const outline = savedDarts.length && layer ? outlineOf(layer) : null;
  marked = outline ? savedDarts.flatMap(({ tip, legs }) => dartFromMarks(outline, { tip: toPoint(tip), legs: [toPoint(legs[0]), toPoint(legs[1])] }, true) ?? []) : [];
  const isMarked = (d: FoundDart) => marked.some((m) => mouthOf(m).getDistance(mouthOf(d)) <= DART_REACH || toPoint(m.point).getDistance(toPoint(d.point)) <= DART_REACH);
  darts = takesDarts && layer ? [...dartsOn(layer).filter((d) => !isMarked(d)), ...marked] : [];
  shaped = !!points;
  points ??= (takesDarts && layer && seamThroughDarts(cuttingLine(layer) ?? joinedOutline(linesOf(layer))?.outline ?? null)) || undefined;
  const line = points ? null : defaultSlashLine(layer ? Engine.getLayerContentBounds(layer) : null);
  shapeLine(points ?? (line ? straightPoints(line.start, line.end) : []));
  readSeamPiece();
  refreshAddSeam();
}

/** What's under `pt` on the seam: one of its points, the line between two of them, or its distance from an edge. */
type SeamHit = { kind: "point"; index: number } | { kind: "line"; curve: number } | { kind: "distance"; edge: SeamEdge };

export function seamHitAt(pt: paper.Point, tolerance: number): SeamHit | null {
  let best = -1;
  let bestDist = tolerance;
  alterState.seamPoints.forEach((p, i) => {
    const d = p.point.getDistance(pt);
    if (d <= bestDist) {
      best = i;
      bestDist = d;
    }
  });
  if (best >= 0) return { kind: "point", index: best };
  if (alterState.seamPoints.length < 2) return null;
  const near = seamPath().getNearestLocation(pt);
  if (near?.curve && near.point.getDistance(pt) <= tolerance) return { kind: "line", curve: near.curve.index };
  const label = getHelperGroup().children.find((c) => c.data?.seamEdge && c.bounds.expand(tolerance).contains(pt));
  return label ? { kind: "distance", edge: label.data.seamEdge } : null;
}

/** Moves a point of the seam to `pt`, or to what it settles on within `tolerance` of there. */
export function moveSeamPoint(index: number, pt: paper.Point, tolerance = 0) {
  const p = alterState.seamPoints[index];
  if (!p) return;
  const isEnd = index === 0 || index === alterState.seamPoints.length - 1;
  const dart = takesDarts && isEnd ? darts.find((d) => mouthOf(d).getDistance(pt) < DART_REACH) : undefined;
  snapped = !dart && piece && tolerance > 0 ? snapSeamPoint(piece, pt, straightNeighbours(index), tolerance) : null;
  p.point = dart ? mouthOf(dart) : (snapped?.at ?? pt).clone();
  shaped = true;
  // The line stays smooth through it, and through smooth points either side.
  for (const i of [index - 1, index, index + 1]) smoothSeamPoint(i);
  openDefinition()?.refresh();
}

/** The points either side of one of the seam's that a straight line joins it to. */
function straightNeighbours(index: number): paper.Point[] {
  const path = seamPath();
  const pts = alterState.seamPoints;
  if (pts[index].smooth) return [];
  return [index - 1, index + 1]
    .filter((i) => pts[i] && !pts[i].smooth && !path.curves[Math.min(i, index)].hasHandles())
    .map((i) => pts[i].point);
}

/** A point of the seam has been let go: what it settled on isn't shown any more. */
export function dropSeamPoint() {
  if (!snapped) return;
  snapped = null;
  openDefinition()?.drawGuides?.();
}

/** Bends the line between two of the seam's points (the `curve`th) so it goes through `pt`. */
export function bendSeamThrough(curve: number, pt: paper.Point) {
  const path = seamPath();
  if (!path.curves[curve]) return;
  Engine.bendCurveThrough(path.curves[curve], pt);
  shaped = true;
  alterState.seamPoints = fromPath(path);
  keepSmooth(alterState.seamPoints[curve], "out");
  keepSmooth(alterState.seamPoints[curve + 1], "in");
  openDefinition()?.refresh();
}

/**
 * Adds a point to the line where `pt` is nearest, and picks it. It's a smooth point: the line
 * curves smoothly through it (unlike the pen's points, which make a corner) as it's moved.
 */
export function addSeamPoint(pt: paper.Point) {
  const path = seamPath();
  const loc = path.getNearestLocation(pt);
  if (!loc) return;
  const seg = path.divideAt(loc) ? path.segments.findIndex((s) => s.point.getDistance(loc.point) < 1e-6) : -1;
  if (seg < 0) return;
  shaped = true;
  alterState.seamPoints = fromPath(path);
  alterState.seamPoints[seg].smooth = true;
  smoothSeamPoint(seg);
  alterState.selectedSeamPoint = seg;
  openDefinition()?.refresh();
}

/** Picks a point of the seam (to delete), or none. */
export function selectSeamPoint(index: number | null) {
  alterState.selectedSeamPoint = index;
  openDefinition()?.drawGuides?.();
}

/** A seam keeps at least its two ends. */
export function canRemoveSeamPoint(): boolean {
  return alterState.selectedSeamPoint !== null && alterState.seamPoints.length > 2;
}

/** Takes the picked point out of the seam. */
export function removeSeamPoint() {
  if (!canRemoveSeamPoint()) return;
  const index = alterState.selectedSeamPoint!;
  shaped = true;
  alterState.seamPoints.splice(index, 1);
  alterState.selectedSeamPoint = null;
  for (const i of [index - 1, index]) smoothSeamPoint(i);
  openDefinition()?.refresh();
}

type SavedSeamPoint = { x: number; y: number; inX: number; inY: number; outX: number; outY: number; smooth?: boolean };

function saveSeamPoints(points: SeamPoint[]): SavedSeamPoint[] {
  return points.map((p) => ({ x: p.point.x, y: p.point.y, inX: p.handleIn.x, inY: p.handleIn.y, outX: p.handleOut.x, outY: p.handleOut.y, smooth: !!p.smooth }));
}

function loadSeamPoints(saved: SavedSeamPoint[] | undefined): SeamPoint[] | undefined {
  const scope = Engine.paperScope!;
  return saved?.map((p) => ({
    point: new scope.Point(p.x, p.y),
    handleIn: new scope.Point(p.inX, p.inY),
    handleOut: new scope.Point(p.outX, p.outY),
    smooth: !!p.smooth,
  }));
}

/** A name no piece has: "Front part 1", "Front part 1 (2)"… */
function partName(piece: string, n: number): string {
  const taken = new Set(Engine.paperScope!.project.layers.map((l) => l.name));
  const base = t("Edit.seamPartName").replace("{piece}", piece).replace("{n}", String(n));
  let name = base;
  for (let k = 2; taken.has(name); k++) name = `${base} (${k})`;
  return name;
}

function overlap(a: paper.PathItem, b: paper.PathItem): boolean {
  if (!a.bounds.intersects(b.bounds)) return false;
  return a.getIntersections(b).length > 0 || a.contains(b.interiorPoint) || b.contains(a.interiorPoint);
}

/** Moves `second` along `away` until its cutting line is clear of `first`'s, then by the gap. */
function moveApart(first: paper.Layer, second: paper.Layer, away: paper.Point) {
  const a = cuttingLine(first);
  const b = cuttingLine(second);
  if (a && b) {
    const step = Math.max(4, alterState.seamAllowancePx / 4);
    const limit = a.bounds.width + a.bounds.height + b.bounds.width + b.bounds.height;
    for (let moved = 0; moved < limit && overlap(a, b); moved += step) second.translate(away.multiply(step));
  }
  second.translate(away.multiply(PART_GAP));
}

/**
 * Makes the two pieces: the split's first side stays in the altered piece, the second goes to a
 * new piece just above it, moved a little away so they don't overlap.
 */
function makeParts(): paper.Layer[] | null {
  const scope = Engine.paperScope;
  if (alterState.mode !== "add_seam" || !scope?.project) return null;
  refreshAddSeam();
  const layer = scope.project.layers.find((l) => l.name === alterState.alteredLayerName);
  const original = alterState.originalLayerName;
  if (!layer || !original || !splitsPiece) return null;
  clearHelpers();

  const second = new scope.Layer({ insert: false });
  scope.project.insertLayer(layer.index + 1, second);
  const items: paper.Item[] = [];
  for (const child of [...layer.children]) piecesOf(child, items);
  const outlines: paper.PathItem[] = [];
  for (const item of items) {
    const { seamSide, seamTint, ...data } = item.data || {};
    item.data = data;
    // The tints were only to tell the two apart.
    if (seamTint) {
      (item as paper.PathItem).fillColor = null;
      outlines.push(item as paper.PathItem);
    }
    if (seamSide === 2) second.addChild(item);
  }

  for (const line of outlines) keepCuttingLine(line.layer, line);

  // Away from the first, across the seam, until they don't overlap at all, then a gap more.
  const seam = seamPath();
  const half = seam.length / 2;
  const normal = seam.getNormalAt(half);
  const secondCentre = Engine.getLayerContentBounds(second)?.center ?? seam.getPointAt(half);
  const away = secondCentre.subtract(seam.getPointAt(half)).dot(normal) >= 0 ? normal : normal.multiply(-1);
  moveApart(layer, second, away);

  layer.name = partName(original, 1);
  second.name = partName(original, 2);
  const from = scope.project.layers.find((l) => l.name === original);
  for (const part of [layer, second]) {
    part.visible = true;
    if (from) Engine.copyPieceLayers(from, part);
  }
  alterState.alteredLayerName = layer.name;
  return [layer, second];
}

/** A dart marked by hand, by its tip and the ends of its legs. */
interface SavedDart {
  tip: { x: number; y: number };
  legs: [{ x: number; y: number }, { x: number; y: number }];
}

interface SeamSettings {
  seamPoints: SavedSeamPoint[];
  seamAllowance: string;
  seamAllowanceUnit: "in" | "cm";
  /** Started as Darts into a seam: its ends take in the darts they're on. */
  darts?: boolean;
  /** The darts that were marked by hand. */
  marked?: SavedDart[];
}

function seamSettings(): SeamSettings {
  const byHand = marked.map((d): SavedDart => ({ tip: toXY(toPoint(d.point)), legs: [toXY(toPoint(d.legs[0])), toXY(toPoint(d.legs[1]))] }));
  return { seamPoints: saveSeamPoints(alterState.seamPoints), seamAllowance: alterState.seamAllowanceStr, seamAllowanceUnit: alterState.seamAllowanceUnit, ...(takesDarts ? { darts: true } : {}), ...(byHand.length ? { marked: byHand } : {}) };
}

/** Forgets the line being shaped. */
export function resetShapedLine() {
  piece = null;
  snapped = null;
  shapeLine([]);
}

/** Shapes a line from these points. */
export function shapeLine(points: SeamPoint[]) {
  alterState.seamPoints = points;
  alterState.selectedSeamPoint = null;
}

/** A straight line's points, to shape. */
export function straightPoints(...ends: paper.PointLike[]): SeamPoint[] {
  const { Point } = Engine.paperScope!;
  return ends.map((end) => ({ point: new Point(end), handleIn: new Point(0, 0), handleOut: new Point(0, 0) }));
}

export const addSeam: AlterationDef<SeamSettings> = {
  version: 1,
  step: false,
  start(saved, preset) {
    takesDarts = saved ? !!saved.darts : preset === "darts";
    if (saved) useSeamAllowance(saved.seamAllowance, saved.seamAllowanceUnit);
    startAddSeam(saved ? loadSeamPoints(saved.seamPoints) : undefined, saved?.marked);
  },
  // Saved before the registry: the same, kept beside the record's other fields.
  upgrade: (old) => ({
    seamPoints: (old.seamPoints as SavedSeamPoint[] | undefined) ?? [],
    seamAllowance: typeof old.seamAllowanceStr === "string" ? old.seamAllowanceStr : "5/8 in",
    seamAllowanceUnit: old.seamAllowanceUnit === "cm" ? "cm" : "in",
  }),
  refresh: refreshAddSeam,
  drawGuides: drawSeamHelpers,
  isReady: () => splitsPiece && !marking,
  current: seamSettings,
  finish() {
    const pieces = makeParts();
    if (!pieces) return null;
    return { pieces, settings: seamSettings() };
  },
  reset() {
    resetShapedLine();
    takesDarts = marking = shaped = false;
    darts = marked = [];
    marker.clear();
    measuredEdge = "near";
  },
  // Only a dart being marked has these: the seam's own points are shaped by its presses.
  handles: () => (marking ? marker.handles() : []),
  moveHandle(key, pt) {
    const at = pieceToMark();
    if (at) marker.drag(at, key, pt);
    drawSeamHelpers();
  },
  dropHandle() {
    if (marker.drop(pieceToMark(), darts)) drawSeamHelpers();
  },
  template: marker.template(pieceToMark, () => drawSeamHelpers(), () => drawSeamHelpers()),
};

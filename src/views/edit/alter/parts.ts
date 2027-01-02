/**
 * Cutting a piece into parts and moving each its own way, as when it's slashed and spread by
 * hand. Lines open where a cut crosses them; elsewhere they stay joined, stretching between parts
 * (the hinges). An alteration says where its cuts are, which part a point is in, and how each
 * part moves; this does the rest.
 */
import paper from "paper";
import { closeOverlap, middleOfOverlap } from "./close-overlap";
import { closeUp, overlapsAt, trueSeam } from "./true-up";
import { isHiddenSize } from "./utils";

/** A cut, as the points it runs through: its two ends, and any corners between them. Lines that cross it open there. */
export type Cut = paper.Point[];

export interface PartsPlan {
  cuts: Cut[];
  /** Which part a point is in, as an index into `moves`. */
  partAt(pt: paper.Point): number;
  /** Which part a label or a notch goes with, if not the one its middle is in. */
  partOfMark?(pt: paper.Point): number;
  /** How each part moves. */
  moves: paper.Matrix[];
  /**
   * Parts that stretch as they move, so they stay joined to the ones beside them: where each point of
   * one goes, by its index in `moves`. Labels and notches in it move without changing shape.
   */
  stretches?: Record<number, (pt: paper.Point) => paper.Point>;
  /** How far a label or a notch in a part that stretches turns with it, in degrees. Left out, they only move. */
  markTurns?(pt: paper.Point): number;
  /** Where parts meet without opening: lines that cross one get a point there, to bend at. */
  bends?: Cut[];
  /** Things that stay where they are, like the grainline. */
  stays?(item: paper.Item): boolean;
  /**
   * The parts overlap at the cuts (they're moved together, not apart): where a line opened, it's
   * joined again halfway, not doubled back on itself.
   */
  overlaps?: boolean;
  /**
   * Seams are trued at the cuts: joined halfway where the parts overlap, and drawn smoothly across
   * where they opened. Not when an opening is kept, as for a dart: it can say so cut by cut.
   */
  trues?: boolean | ((cut: Cut) => boolean);
  /** Points that truing stops at, as it does at a corner: a dart's legs. */
  keep?: paper.Segment[];
}

/** The two points a line opened into at a cut. */
interface Pair {
  seg: paper.Segment;
  twin: paper.Segment;
  cut: Cut;
}

function isMark(item: paper.Item): boolean {
  const d = item.data || {};
  return !!(d.isNotch || d.isGrainline || d.isArrowGroup || d.isStamp);
}

/** A closed shape smaller than this each way is a letter or a printed dot, not a line of the piece: half an inch. */
const LETTER = 48;

/** Marks moved whole (with the part their middle is in), not point by point. */
function isWhole(item: paper.Item): boolean {
  if (isMark(item)) return true;
  if (((item.className === "Path" && (item as paper.Path).closed) || item.className === "CompoundPath") && Math.max(item.bounds.width, item.bounds.height) < LETTER) return true;
  return item.className !== "Group" && item.className !== "Layer" && item.className !== "Path" && item.className !== "CompoundPath";
}

/** What's in `item`: its lines (in compound shapes too), and its marks. Not helpers, or a size that's hidden, which is left as it was. */
function collect(item: paper.Item, lines: paper.Path[], marks: paper.Item[]) {
  if (item.data?.isHelper || item.name === "fabricBoundary" || isHiddenSize(item)) return;
  if (item.className === "Shape" && !isMark(item)) {
    // A rectangle or circle, as an SVG has them: a line like any other once it's altered.
    const line = (item as paper.Shape).toPath(true);
    item.remove();
    lines.push(line);
  } else if (isWhole(item)) {
    marks.push(item);
  } else if (item.className === "Path") {
    lines.push(item as paper.Path);
  } else {
    for (const child of [...(item.children ?? [])]) collect(child, lines, marks);
  }
}

/**
 * A straight line can carry a fill that never shows, as an SVG <line> does by default. Taken off
 * before it's cut, so it doesn't turn solid once it bends.
 */
function dropHiddenFill(line: paper.Path) {
  if (!line.closed && line.segments.length === 2 && !line.hasHandles()) line.fillColor = null;
}

/** How near a printed line has to be to a cut to lie on it, and how long it is at least: not a notch that happens to be near. */
const ON_CUT = 6;
const PRINTED_LENGTH = 48;

/**
 * A printed line along a straight cut, such as a lengthen or shorten line, is on both edges once
 * it's cut: `line` goes with one side, and the copy returned with the other. Null if it isn't on one.
 */
function onBothEdges(line: paper.Path, plan: PartsPlan, parts: Map<paper.Segment, number>): paper.Path | null {
  if (line.closed || line.segments.length < 2 || line.length < PRINTED_LENGTH) return null;
  for (const cut of plan.cuts) {
    const along = new paper.Path.Line({ from: cut[0], to: cut[cut.length - 1], insert: false });
    if (cut.some((pt) => along.getNearestPoint(pt).getDistance(pt) > 0.01)) continue;
    const feet = line.segments.map((seg) => along.getNearestPoint(seg.point));
    if (feet.some((foot, i) => foot.getDistance(line.segments[i].point) > ON_CUT)) continue;
    const across = along.getNormalAt(0);
    const [one, other] = [1, -1].map((way) => feet.map((foot) => plan.partAt(foot.add(across.multiply(way)))));
    if (one.every((part, i) => part === other[i])) continue;
    const copy = line.clone() as paper.Path;
    line.segments.forEach((seg, i) => parts.set(seg, one[i]));
    copy.segments.forEach((seg, i) => parts.set(seg, other[i]));
    return copy;
  }
  return null;
}

/**
 * Opens a line where it crosses a cut: two points where there was none, one ending the line on
 * one side, the other starting it again on the other. Returns which part each new point goes with.
 */
function openAt(line: paper.Path, cut: Cut, plan: PartsPlan, parts: Map<paper.Segment, number>, pairs: Pair[]) {
  const cutLine = new paper.Path({ segments: cut, insert: false });
  const offsets = line.getIntersections(cutLine).map((loc) => loc.offset).sort((a, b) => b - a);
  for (const offset of offsets) {
    const len = line.length;
    if (!line.closed && (offset < 0.5 || offset > len - 0.5)) continue;
    const near = (d: number) => line.getPointAt(line.closed ? (offset + d + len) % len : Math.min(len, Math.max(0, offset + d)));
    const [before, after] = [plan.partAt(near(-0.5)), plan.partAt(near(0.5))];
    // Only where it goes from one part to another, not where it touches, or crosses past the end of the cut.
    if (before === after) continue;
    const at = line.getPointAt(offset);
    const seg = line.divideAt(offset) ?? line.segments.find((s) => s.point.getDistance(at) < 1e-6);
    if (!seg) continue;
    const twin = new paper.Segment(seg.point.clone(), new paper.Point(0, 0), seg.handleOut.clone());
    seg.handleOut = new paper.Point(0, 0);
    line.insert(seg.index + 1, twin);
    parts.set(seg, before);
    parts.set(twin, after);
    pairs.push({ seg, twin, cut });
  }
}

/** Puts a point on a line where it crosses a bend, if there isn't one there. */
function bendAt(line: paper.Path, bend: Cut) {
  const offsets = line.getIntersections(new paper.Path({ segments: bend, insert: false })).map((loc) => loc.offset).sort((a, b) => b - a);
  for (const offset of offsets) {
    const at = line.getPointAt(offset);
    if (at && !line.segments.some((seg) => seg.point.getDistance(at) < 0.5)) line.divideAt(offset);
  }
}

/** Where a part takes a point: as it moves or, if it stretches, as that says. Null if the part has no move. */
export function moverOf(plan: PartsPlan, part: number): ((pt: paper.Point) => paper.Point) | null {
  const m = plan.moves[part];
  return plan.stretches?.[part] ?? (m ? (pt) => m.transform(pt) : null);
}

/** Where a handle off a point goes. */
function moved(to: (pt: paper.Point) => paper.Point, pt: paper.Point, handle: paper.Point): paper.Point {
  return handle.isZero() ? handle : to(pt.add(handle)).subtract(to(pt));
}

/** Cuts what's in `layer` along the plan's cuts and moves each part. */
export function moveParts(layer: paper.Group, plan: PartsPlan) {
  const lines: paper.Path[] = [];
  const marks: paper.Item[] = [];
  for (const child of [...layer.children]) collect(child, lines, marks);

  for (const mark of marks) {
    if (plan.stays?.(mark)) continue;
    const middle = mark.bounds.center;
    const part = (plan.partOfMark ?? plan.partAt)(middle);
    const stretch = plan.stretches?.[part];
    if (stretch) {
      mark.rotate(plan.markTurns?.(middle) ?? 0, middle);
      mark.translate(stretch(middle).subtract(middle));
    }
    else if (plan.moves[part]) mark.transform(plan.moves[part]);
  }

  const parts = new Map<paper.Segment, number>();
  const pairs: Pair[] = [];
  /** Lines closed up while they're worked on, and where each starts. */
  const closedUp: { line: paper.Path; start: paper.Segment; at: paper.Point }[] = [];
  for (const line of lines) {
    if (plan.stays?.(line)) continue;
    dropHiddenFill(line);
    const start = line.firstSegment;
    const isClosedUp = !parts.has(start) && closeUp(line);
    if (!parts.has(line.firstSegment)) {
      const copy = onBothEdges(line, plan, parts);
      if (copy) lines.push(copy);
      else {
        for (const cut of plan.cuts) openAt(line, cut, plan, parts, pairs);
        for (const bend of plan.bends ?? []) bendAt(line, bend);
      }
    }
    // Worked out for every point before any moves.
    const to = line.segments.map((seg) => {
      const to = moverOf(plan, parts.get(seg) ?? plan.partAt(seg.point));
      return to ? { point: to(seg.point), handleIn: moved(to, seg.point, seg.handleIn), handleOut: moved(to, seg.point, seg.handleOut) } : null;
    });
    line.segments.forEach((seg, i) => {
      const p = to[i];
      if (!p) return;
      seg.point = p.point;
      seg.handleIn = p.handleIn;
      seg.handleOut = p.handleOut;
    });
    if (isClosedUp) closedUp.push({ line, start, at: start.point.clone() });
  }

  // Once everything has moved: an overlap can run from one line onto the next.
  for (const { seg, twin, cut } of plan.overlaps || plan.trues ? pairs : []) {
    const trues = typeof plan.trues === "function" ? plan.trues(cut) : !!plan.trues;
    if (!trues && !plan.overlaps) continue;
    const [one, other] = [seg, twin].map((s) => plan.moves[parts.get(s)!] ?? new paper.Matrix());
    const turned = turnedApart(one, other);
    // Truing the one before can have replaced this one.
    if (!seg.path || seg.path !== twin.path) continue;
    const [last, first] = seg.next === twin ? [seg, twin] : [twin, seg];
    if (trues && !overlapsAt(last, first)) trueSeam(last, first, turned, plan.keep);
    else {
      const [toOne, toOther] = [seg, twin].map((s) => moverOf(plan, parts.get(s)!) ?? ((pt: paper.Point) => pt));
      closeOverlap(seg, twin, middleOfOverlap(cut, toOne, toOther), trues ? turned : null, plan.keep);
    }
  }
  // Drawn as they were: open, and starting at the same place.
  for (const { line, start, at } of closedUp) if (line.closed) line.splitAt(start.path === line ? start.location : line.getNearestLocation(at));
}

/** How far two parts turned from each other, in degrees. */
export function turnedApart(one: paper.Matrix, other: paper.Matrix): number {
  const by = Math.abs(one.rotation - other.rotation) % 360;
  return Math.min(by, 360 - by);
}

/** The move that takes `a` to `a2` and turns about it so `b` lands on `b2` (both kept the same distance apart). */
export function turnAndMove(a: paper.Point, b: paper.Point, a2: paper.Point, b2: paper.Point): paper.Matrix {
  const turn = b2.subtract(a2).angle - b.subtract(a).angle;
  return new paper.Matrix().translate(a2.subtract(a)).rotate(turn, a);
}

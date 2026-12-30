/**
 * Cutting a piece into parts and moving each its own way, as when it's slashed and spread by
 * hand. Lines open where a cut crosses them; elsewhere they stay joined, stretching between parts
 * (the hinges). An alteration says where its cuts are, which part a point is in, and how each
 * part moves; this does the rest.
 */
import paper from "paper";
import { closeOverlap, middleOfOverlap } from "./close-overlap";

/** A straight cut from one end to the other. Lines that cross it open there. */
interface Cut {
  from: paper.Point;
  to: paper.Point;
}

export interface PartsPlan {
  cuts: Cut[];
  /** Which part a point is in, as an index into `moves`. */
  partAt(pt: paper.Point): number;
  /** How each part moves. */
  moves: paper.Matrix[];
  /** Things that stay where they are, like the grainline. */
  stays?(item: paper.Item): boolean;
  /**
   * The parts overlap at the cuts (they're moved together, not apart): where a line opened, it's
   * joined again halfway, not doubled back on itself.
   */
  overlaps?: boolean;
  /** Seams are trued where parts overlap. Not when the alteration does its own. */
  trues?: boolean;
}

/** The two points a line opened into at a cut. */
interface Pair {
  seg: paper.Segment;
  twin: paper.Segment;
  cut: Cut;
}

/** Marks moved whole (with the part their middle is in), not point by point. */
function isWhole(item: paper.Item): boolean {
  const d = item.data || {};
  if (d.isNotch || d.isGrainline || d.isArrowGroup || d.isStamp) return true;
  return item.className !== "Group" && item.className !== "Layer" && item.className !== "Path" && item.className !== "CompoundPath";
}

/** What's in `item`: its lines (in compound shapes too), and its marks. Helpers aren't. */
function collect(item: paper.Item, lines: paper.Path[], marks: paper.Item[]) {
  if (item.data?.isHelper || item.name === "fabricBoundary") return;
  if (isWhole(item)) {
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
export function dropHiddenFill(line: paper.Path) {
  if (!line.closed && line.segments.length === 2 && !line.hasHandles()) line.fillColor = null;
}

/** Which side of a cut a point is on (above or below nought). */
function sideOf(cut: Cut, pt: paper.Point): number {
  const along = cut.to.subtract(cut.from);
  const off = pt.subtract(cut.from);
  return along.x * off.y - along.y * off.x;
}

/**
 * Opens a line where it crosses a cut: two points where there was none, one ending the line on
 * one side, the other starting it again on the other. Returns which part each new point goes with.
 */
function openAt(line: paper.Path, cut: Cut, plan: PartsPlan, parts: Map<paper.Segment, number>, pairs: Pair[]) {
  const cutLine = new paper.Path.Line({ from: cut.from, to: cut.to, insert: false });
  const offsets = line.getIntersections(cutLine).map((loc) => loc.offset).sort((a, b) => b - a);
  for (const offset of offsets) {
    const len = line.length;
    if (!line.closed && (offset < 0.5 || offset > len - 0.5)) continue;
    const near = (d: number) => line.getPointAt(line.closed ? (offset + d + len) % len : Math.min(len, Math.max(0, offset + d)));
    const before = near(-0.5);
    const after = near(0.5);
    // Only where it crosses, not where it touches.
    if (sideOf(cut, before) > 0 === sideOf(cut, after) > 0) continue;
    const at = line.getPointAt(offset);
    const seg = line.divideAt(offset) ?? line.segments.find((s) => s.point.getDistance(at) < 1e-6);
    if (!seg) continue;
    const twin = new paper.Segment(seg.point.clone(), new paper.Point(0, 0), seg.handleOut.clone());
    seg.handleOut = new paper.Point(0, 0);
    line.insert(seg.index + 1, twin);
    parts.set(seg, plan.partAt(before));
    parts.set(twin, plan.partAt(after));
    pairs.push({ seg, twin, cut });
  }
}

/** Where a point moves to, and a handle off it. */
function moved(m: paper.Matrix, pt: paper.Point, handle: paper.Point): paper.Point {
  return handle.isZero() ? handle : m.transform(pt.add(handle)).subtract(m.transform(pt));
}

/** Cuts what's in `layer` along the plan's cuts and moves each part. */
export function moveParts(layer: paper.Layer, plan: PartsPlan) {
  const lines: paper.Path[] = [];
  const marks: paper.Item[] = [];
  for (const child of [...layer.children]) collect(child, lines, marks);

  for (const mark of marks) {
    if (plan.stays?.(mark)) continue;
    const m = plan.moves[plan.partAt(mark.bounds.center)];
    if (m) mark.transform(m);
  }

  const parts = new Map<paper.Segment, number>();
  const pairs: Pair[] = [];
  for (const line of lines) {
    if (plan.stays?.(line)) continue;
    dropHiddenFill(line);
    for (const cut of plan.cuts) openAt(line, cut, plan, parts, pairs);
    // Worked out for every point before any moves.
    const to = line.segments.map((seg) => {
      const m = plan.moves[parts.get(seg) ?? plan.partAt(seg.point)];
      return m ? { point: m.transform(seg.point), handleIn: moved(m, seg.point, seg.handleIn), handleOut: moved(m, seg.point, seg.handleOut) } : null;
    });
    line.segments.forEach((seg, i) => {
      const p = to[i];
      if (!p) return;
      seg.point = p.point;
      seg.handleIn = p.handleIn;
      seg.handleOut = p.handleOut;
    });
  }

  // Once everything has moved: an overlap can run from one line onto the next.
  if (!plan.overlaps) return;
  for (const { seg, twin, cut } of pairs) {
    const [one, other] = [seg, twin].map((s) => plan.moves[parts.get(s)!] ?? new paper.Matrix());
    const middle = middleOfOverlap([cut.from, cut.to], (pt) => one.transform(pt), (pt) => other.transform(pt));
    closeOverlap(seg, twin, middle, !!plan.trues);
  }
}

/** The move that takes `a` to `a2` and turns about it so `b` lands on `b2` (both kept the same distance apart). */
export function turnAndMove(a: paper.Point, b: paper.Point, a2: paper.Point, b2: paper.Point): paper.Matrix {
  const turn = b2.subtract(a2).angle - b.subtract(a).angle;
  return new paper.Matrix().translate(a2.subtract(a)).rotate(turn, a);
}

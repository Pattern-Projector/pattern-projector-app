/**
 * Placing a straight seam on a piece: through its centre, how far it is from the piece's edges, and
 * what its points settle on as they're dragged. The piece is read once, as it was before the seam
 * (`readPiece`), and everything here goes by that.
 *
 * Up and down follow the piece's grainline, so a piece lying at a slant is halved along its grain.
 */
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { cornersOf, DEFAULT_MATCH_OPTIONS, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { stretchesOf } from "@/lib/pattern-geometry/stretches";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { linesOf } from "./dart-geometry";
import { closedOutlines, joinedOutline } from "./utils";

/** Which way a seam runs: up and down (along the grain), or across. */
export type SeamWay = "upright" | "level";
/** An edge of the piece a seam's measured from: the left or top one, or the right or bottom one. */
export type SeamEdge = "near" | "far";

type SnapKind = "corner" | "notch" | "halfway" | "centre" | "upright" | "level";

/** What a dragged point settled on, to show: with the line it's on, for the piece's centre. */
export interface SeamSnap {
  kind: SnapKind;
  at: paper.Point;
  line?: [paper.Point, paper.Point];
}

export interface PieceFrame {
  outline: Point2D[];
  /** One unit to the right, and one down, along the piece's own grain. */
  right: paper.Point;
  down: paper.Point;
  marks: { kind: SnapKind; at: paper.Point }[];
}

/** A distance from the seam to an edge: how far, and the two ends of the line that shows it. */
export interface SeamDistance {
  edge: SeamEdge;
  length: number;
  from: paper.Point;
  to: paper.Point;
}

/** A grainline further than this off upright or level (in degrees) is on the bias: the piece's own sides are followed instead. */
const MOST_TILT = 30;
/** How far apart two of the outline's points can be, measured across, and still be on the same straight side. */
const SAME_SIDE = 0.5;

/** How far the piece's grainline is from upright or level, whichever is nearer (in degrees). */
function tiltOf(layer: paper.Layer): number {
  const grain = Engine.getGrainline(layer);
  if (!grain) return 0;
  const angle = grain.b.subtract(grain.a).angle;
  const tilt = angle - Math.round(angle / 90) * 90;
  return Math.abs(tilt) <= MOST_TILT ? tilt : 0;
}

/**
 * The outline to measure from: the piece's stitching line where the app added its seam allowance,
 * otherwise its cutting line, or its separate lines joined.
 */
function measuredOutline(layer: paper.Layer): paper.Path | null {
  const shapes = closedOutlines(layer);
  const shape = shapes.find((s) => !s.data?.isSeamAllowance) ?? shapes[0];
  if (!shape) return joinedOutline(linesOf(layer))?.outline ?? null;
  if (shape.className === "Path") return shape as paper.Path;
  return ([...shape.children] as paper.Path[]).sort((a, b) => b.bounds.area - a.bounds.area)[0] ?? null;
}

export function readPiece(layer: paper.Layer): PieceFrame | null {
  const path = measuredOutline(layer);
  if (!path || path.segments.length < 2) return null;
  const flat = path.clone({ insert: false }) as paper.Path;
  flat.flatten(0.25);
  const outline = flat.segments.map(({ point }) => ({ x: point.x, y: point.y }));
  const tilt = tiltOf(layer);
  const at = (p: Point2D) => new paper.Point(p.x, p.y);
  const options = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72);
  const notches = layer
    .getItems({ match: (i: paper.Item) => i.className === "Group" && !!i.data?.isNotch })
    .map((notch) => Engine.notchPlacement(notch)?.at)
    .filter((p): p is paper.Point => !!p);
  return {
    outline,
    right: new paper.Point({ angle: tilt, length: 1 }),
    down: new paper.Point({ angle: tilt + 90, length: 1 }),
    marks: [
      ...cornersOf(outline, options).map((p) => ({ kind: "corner" as const, at: at(p) })),
      ...notches.map((p) => ({ kind: "notch" as const, at: p })),
      ...stretchesOf(outline, true, options).map((s) => ({ kind: "halfway" as const, at: at(s.middle) })),
    ],
  };
}

const along = (p: Point2D, dir: paper.Point) => p.x * dir.x + p.y * dir.y;

/** The least and most of the outline in a direction. */
function extent(outline: readonly Point2D[], dir: paper.Point): [number, number] {
  let least = Infinity;
  let most = -Infinity;
  for (const p of outline) {
    const s = along(p, dir);
    least = Math.min(least, s);
    most = Math.max(most, s);
  }
  return [least, most];
}

/** The line through the middle of the piece's full width (or height), from one edge to the other and `past` them. */
export function centreLine(piece: PieceFrame, way: SeamWay, past: number): [paper.Point, paper.Point] {
  const { outline } = piece;
  const [run, across] = way === "upright" ? [piece.down, piece.right] : [piece.right, piece.down];
  const [least, most] = extent(outline, across);
  const centre = (least + most) / 2;
  // Where it crosses the outline: the first and the last, if it goes in and out more than once.
  const crossings: number[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const [da, db] = [along(a, across) - centre, along(b, across) - centre];
    if (da > 0 === db > 0) return;
    const u = da / (da - db);
    crossings.push(along(a, run) + (along(b, run) - along(a, run)) * u);
  });
  const [from, to] = crossings.length ? [Math.min(...crossings), Math.max(...crossings)] : extent(outline, run);
  const at = (s: number) => across.multiply(centre).add(run.multiply(s));
  return [at(from - past), at(to + past)];
}

/** Which way is far (right or down) from a straight seam, square to it. */
function farSide(piece: PieceFrame, a: paper.Point, b: paper.Point): paper.Point {
  const run = b.subtract(a).normalize();
  const square = new paper.Point(-run.y, run.x);
  const facing = seamWay(piece, a, b) === "upright" ? piece.right : piece.down;
  return square.dot(facing) < 0 ? square.multiply(-1) : square;
}

/** Which way a straight seam runs, more or less. */
export function seamWay(piece: PieceFrame, a: paper.Point, b: paper.Point): SeamWay {
  const run = b.subtract(a);
  return Math.abs(run.dot(piece.down)) > Math.abs(run.dot(piece.right)) ? "upright" : "level";
}

/**
 * How far a straight seam is from the piece's edge on each side, square to it: to where the piece
 * reaches furthest, so the two are the same when it's in the centre. Empty when the seam isn't
 * between them.
 */
export function seamDistances(piece: PieceFrame, a: paper.Point, b: paper.Point): SeamDistance[] {
  if (a.getDistance(b) < 1) return [];
  const far = farSide(piece, a, b);
  const run = b.subtract(a).normalize();
  const middle = along(a.add(b).divide(2), run);
  const seam = along(a, far);
  const [least, most] = extent(piece.outline, far);
  if (seam <= least || seam >= most) return [];
  return ([["near", least], ["far", most]] as const).map(([edge, reach]) => {
    // Shown as near the seam's middle as the piece reaches that far.
    let best = Infinity;
    piece.outline.forEach((p, i) => {
      if (Math.abs(along(p, far) - reach) > SAME_SIDE) return;
      const q = piece.outline[(i + 1) % piece.outline.length];
      const s = along(p, run);
      const e = Math.abs(along(q, far) - reach) > SAME_SIDE ? s : along(q, run);
      const nearest = Math.max(Math.min(s, e), Math.min(Math.max(s, e), middle));
      if (Math.abs(nearest - middle) < Math.abs(best - middle)) best = nearest;
    });
    const at = (d: number) => far.multiply(d).add(run.multiply(best));
    return { edge, length: Math.abs(reach - seam), from: at(seam), to: at(reach) };
  });
}

/** How far a straight seam has to move to be `length` from an edge. */
export function shiftToDistance(piece: PieceFrame, a: paper.Point, b: paper.Point, edge: SeamEdge, length: number): paper.Point {
  const far = farSide(piece, a, b);
  const [least, most] = extent(piece.outline, far);
  const to = edge === "near" ? least + length : most - length;
  return far.multiply(to - along(a, far));
}

/**
 * Where a dragged point settles, within `tolerance` of `pt`: on a corner, a notch or halfway along
 * an edge; otherwise in line with the piece's centre, or level with or straight above or below a
 * point next to it (`neighbours`).
 */
export function snapSeamPoint(piece: PieceFrame, pt: paper.Point, neighbours: paper.Point[], tolerance: number): SeamSnap | null {
  let mark: SeamSnap | null = null;
  for (const m of piece.marks) {
    const d = m.at.getDistance(pt);
    if (d <= tolerance && (!mark || d < mark.at.getDistance(pt))) mark = { kind: m.kind, at: m.at.clone() };
  }
  if (mark) return mark;

  let at = pt;
  let snap: SeamSnap | null = null;
  // Each way on its own, so a point can settle both level with one thing and in line with another.
  for (const [way, across] of [["upright", piece.right], ["level", piece.down]] as const) {
    const [least, most] = extent(piece.outline, across);
    const centre = (least + most) / 2;
    const here = along(pt, across);
    // A seam in line with its other end and with the centre is shown as centred.
    const places = [{ kind: "centre" as SnapKind, s: centre }, ...neighbours.map((n) => ({ kind: way as SnapKind, s: along(n, across) }))];
    let best: (typeof places)[number] | null = null;
    for (const place of places) {
      const off = Math.abs(place.s - here);
      if (off <= tolerance && (!best || off < Math.abs(best.s - here) - 1e-3)) best = place;
    }
    if (!best) continue;
    at = at.add(across.multiply(best.s - here));
    if (best.kind === "centre") snap = { kind: "centre", at, line: centreLine(piece, way, 0) };
    else if (snap?.kind !== "centre") snap = { kind: best.kind, at };
  }
  return snap && { ...snap, at };
}

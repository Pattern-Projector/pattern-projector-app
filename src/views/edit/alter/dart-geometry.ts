/** What adding a dart and moving one share: finding darts on a piece, its cutting line, and a dart's cap. */
import * as Engine from "@/views/edit/engine";
import { findDarts } from "@/lib/pattern-geometry/darts";
import { cuttingLine, isGrainPart } from "./utils";

export const PX_PER_IN = 96;

/** A dart already drawn on the piece. */
export type FoundDart = ReturnType<typeof findDarts>[number];

export function layerNamed(name: string | null): paper.Layer | null {
  return (name && Engine.paperScope?.project.layers.find((l) => l.name === name)) || null;
}

export const toPoint = (p: { x: number; y: number }) => new Engine.paperScope!.Point(p.x, p.y);
export const toXY = (p: paper.Point) => ({ x: p.x, y: p.y });

/** A piece's lines that could be a dart's legs: not its guides, grainline or notches. */
export function linesOf(layer: paper.Layer): paper.Path[] {
  return layer.getItems({
    class: Engine.paperScope!.Path,
    match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper && !isGrainPart(i) && !i.data?.isNotch && !i.parent?.data?.isNotch,
  }) as paper.Path[];
}

/** The piece's cutting line, when it's one closed line. */
export function outlineOf(layer: paper.Layer): paper.Path | null {
  const line = cuttingLine(layer);
  return line && line.className === "Path" ? (line as paper.Path) : null;
}

/** Every dart drawn on a piece. */
export function dartsOn(layer: paper.Layer): FoundDart[] {
  const lines = linesOf(layer).map((path) => {
    const flat = path.clone({ insert: false }) as paper.Path;
    if (flat.hasHandles()) flat.flatten(1);
    return { points: flat.segments.map((s) => toXY(s.point)), closed: path.closed };
  });
  return findDarts(lines);
}

/**
 * Where the seam beyond the leg the dart is pressed toward meets the fold of the dart, unfolded:
 * the cap's point. Folded closed and pressed, the cutting line across the dart follows that seam
 * on until the fold; the fold is the middle of the dart, so the cap's point is on its middle line.
 */
export function capPoint(tip: paper.Point, legs: [paper.Point, paper.Point], toward: 0 | 1, seamAway: paper.Point): paper.Point {
  const leg = legs[toward];
  const uA = leg.subtract(tip).normalize();
  const uB = legs[1 - toward].subtract(tip).normalize();
  const middle = uA.add(uB).normalize();
  // The fold, with the dart closed: the middle line turned over onto the pressed side.
  const fold = uA.multiply(2 * uA.dot(middle)).subtract(middle);
  const cross = (a: paper.Point, b: paper.Point) => a.x * b.y - a.y * b.x;
  const d = leg.subtract(tip);
  const den = cross(fold, seamAway);
  // When the seam runs along the fold, straight across the dart instead.
  let reach = d.length / Math.max(uA.dot(middle), 0.2);
  if (Math.abs(den) > 1e-9) {
    const r = cross(d, seamAway) / den;
    if (r > 0) reach = r;
  }
  return tip.add(middle.multiply(reach));
}

/** Whether `pt` is on the straight line from `a` to `b`. */
export function onLeg(pt: paper.Point, a: paper.Point, b: paper.Point): boolean {
  const leg = new Engine.paperScope!.Path.Line({ from: a, to: b, insert: false });
  return leg.getNearestPoint(pt).getDistance(pt) < 2;
}


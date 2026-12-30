/**
 * Lines to cut on that are drawn by hand (cut-lines.ts), for one that wasn't found. A line is shaped as
 * a seam being added is (add-seam.ts), and carries on straight from its ends to the outline. It's the
 * same line on every size.
 */
import * as Engine from "@/views/edit/engine";
import { lineOf, pointOn, positionOn, stretchOf } from "@/lib/pattern-geometry/along";
import { cutOffPart, otherSide, type CutOption } from "@/lib/pattern-geometry/cut-options";
import type { SizedCut, SizeToCut } from "@/lib/pattern-geometry/cut-sizes";
import { pointInPolygon, signedArea } from "@/lib/pattern-geometry/polygon";
import type { Point2D, Stroke } from "@/lib/pattern-geometry/types";
import { reachEdges } from "./add-seam";
import { toPoint, toXY } from "./dart-geometry";
import type { SeamPoint } from "./types";

export interface DrawnCut {
  /** Tells it from the lines on the pattern, where those go by their ids. */
  id: string;
  points: SeamPoint[];
  /** What's cut off is on the side its normal points away from, not the side it points to. */
  isTurned: boolean;
  /** Its side has been chosen, by Swap side. Until then, it cuts off the smaller part of the piece, as a line that's found does. */
  isSideChosen: boolean;
}

/** One as saved: each point and its handles as places, and a place on the side that's kept. */
export interface SavedDrawnCut {
  points: { at: Point2D; handleIn: Point2D; handleOut: Point2D; smooth: boolean }[];
  keep: Point2D;
}

/** How far from the line the place on the side that's kept is, in pattern units. */
const BESIDE = 1;

let made = 0;
const newId = () => `drawn-${++made}`;

export const drawnCut = (points: SeamPoint[]): DrawnCut => ({ id: newId(), points, isTurned: false, isSideChosen: false });

const pathOf = (points: readonly SeamPoint[]) => new Engine.paperScope!.Path({ segments: points.map((p) => new Engine.paperScope!.Segment(p.point, p.handleIn, p.handleOut)), insert: false });

/** The line carried on past the piece, and how far along it the drawn part starts and ends. */
function reaching(points: readonly SeamPoint[], outlines: readonly paper.Path[]): { line: paper.Path; from: number; to: number } {
  const line = pathOf(points);
  const box = outlines.reduce((all, o) => all.unite(o.bounds), line.bounds).expand(200);
  const long = reachEdges(line, box);
  const from = long.firstCurve.length;
  return { line: long, from, to: from + line.length };
}

/** The line as the pattern's own lines are, to draw the new outline with. */
export function asPatternLine({ id, points }: DrawnCut, sizes: readonly SizeToCut[]): { stroke: Stroke; item: paper.Path } {
  const item = reaching(points, outlinesOf(sizes)).line;
  return { stroke: { id, styleKey: id, polylines: Engine.itemToPolylines(item) }, item };
}

const outlinesOf = (sizes: readonly SizeToCut[]) => sizes.map(({ loop }) => new Engine.paperScope!.Path({ segments: loop.points.map(toPoint), closed: true, insert: false }));

/** Where the line crosses each size: the stretch inside the piece that's most of what was drawn. Null on a size it doesn't cross. */
export function cutsDrawn({ id, points, isTurned }: DrawnCut, sizes: readonly SizeToCut[]): SizedCut {
  if (points.length < 2 || pathOf(points).length < 1) return sizes.map(() => null);
  const outlines = outlinesOf(sizes);
  const { line, from, to } = reaching(points, outlines);
  line.flatten(0.05);
  const along = lineOf(line.segments.map((s) => toXY(s.point)), false);
  return sizes.map(({ loop }, size) => {
    const places = line.getIntersections(outlines[size]).map((c) => c.offset).sort((a, b) => a - b);
    const drawnPart = ([a, b]: number[]) => Math.min(b, to) - Math.max(a, from);
    const [stretch] = places
      .slice(1)
      .map((b, i) => [places[i], b])
      .filter(([a, b]) => b - a > 1 && pointInPolygon(pointOn(along, (a + b) / 2), loop.points))
      .sort((a, b) => drawnPart(b) - drawnPart(a));
    // What's inside can all be past the ends of what was drawn: it's beside the piece.
    if (!stretch || drawnPart(stretch) <= 0) return null;
    const across = stretchOf(along, stretch[0], stretch[1]).points;
    const round = lineOf([...loop.points], true);
    const start = positionOn(round, across[0]).at;
    const end = positionOn(round, across[across.length - 1]).at;
    const cut = { points: across, strokeIds: [id], asOutline: true, from: start, to: end > start ? end : end + round.total, share: 0 };
    const off = cutOffPart(cut, loop.points);
    const option: CutOption = { ...cut, share: Math.abs(signedArea(off) / signedArea(loop.points)) };
    const middle = (stretch[0] + stretch[1]) / 2;
    const beside = line.getPointAt(middle).add(line.getNormalAt(middle).multiply(BESIDE));
    return pointInPolygon(beside, off) === isTurned ? otherSide(option, loop.points) : option;
  });
}

/** Where it cuts each size once it's been drawn or moved, turned to cut off the smaller part unless its side's been chosen. */
export function followDrawn(cut: DrawnCut, sizes: readonly SizeToCut[]): SizedCut {
  const cuts = cutsDrawn(cut, sizes);
  const first = cuts.find((c) => c !== null);
  if (cut.isSideChosen || !first || first.share <= 0.5) return cuts;
  cut.isTurned = !cut.isTurned;
  return cuts.map((c, i) => c && otherSide(c, sizes[i].loop.points));
}

export function saveDrawn({ points, isTurned }: DrawnCut): SavedDrawnCut {
  const line = pathOf(points);
  const half = line.length / 2;
  return {
    points: points.map((p) => ({ at: toXY(p.point), handleIn: toXY(p.point.add(p.handleIn)), handleOut: toXY(p.point.add(p.handleOut)), smooth: !!p.smooth })),
    keep: toXY(line.getPointAt(half).add(line.getNormalAt(half).multiply(isTurned ? BESIDE : -BESIDE))),
  };
}

export function loadDrawn({ points, keep }: SavedDrawnCut): DrawnCut {
  const loaded = points.map((p): SeamPoint => {
    const point = toPoint(p.at);
    return { point, handleIn: toPoint(p.handleIn).subtract(point), handleOut: toPoint(p.handleOut).subtract(point), smooth: p.smooth };
  });
  const line = pathOf(loaded);
  const half = line.length / 2;
  const isTurned = toPoint(keep).subtract(line.getPointAt(half)).dot(line.getNormalAt(half)) > 0;
  return { ...drawnCut(loaded), isTurned, isSideChosen: true };
}

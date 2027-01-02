/** What the dart tools and the tummy adjustment share: finding darts on a piece, its cutting line, and a dart's cap. */
import * as Engine from "@/views/edit/engine";
import { findDarts } from "@/lib/pattern-geometry/darts";
import { chosenLine, CORNER_REACH, cuttingLine, isGrainPart, isHiddenSize, joinedOutline, resetAlteredLayer } from "./utils";
import { alterState } from "./state";
import { heldOutline, takeUntouched } from "./held-piece";
import { CORNER_TURN, replaceStretch, seamNear } from "./true-up";

export const PX_PER_IN = 96;

/** A dart already drawn on the piece. */
export type FoundDart = ReturnType<typeof findDarts>[number];

export function layerNamed(name: string | null): paper.Layer | null {
  return (name && Engine.paperScope?.project.layers.find((l) => l.name === name)) || null;
}

export const toPoint = (p: { x: number; y: number }) => new Engine.paperScope!.Point(p.x, p.y);
export const toXY = (p: paper.Point) => ({ x: p.x, y: p.y });

/** A piece's lines that could be a dart's legs: not its guides, grainline, notches or hidden sizes. */
export function linesOf(layer: paper.Layer): paper.Path[] {
  return layer.getItems({
    class: Engine.paperScope!.Path,
    match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper && !isGrainPart(i) && !i.data?.isNotch && !i.parent?.data?.isNotch && !isHiddenSize(i),
  }) as paper.Path[];
}

/** The lines that go round a piece, joined as a copy drawn like the longest of them; null if they don't go round one. */
function joinedLines(layer: paper.Layer) {
  const joined = joinedOutline(linesOf(layer));
  if (joined) {
    const { source } = joined.ring[0];
    joined.outline.strokeColor = source.strokeColor;
    joined.outline.strokeWidth = source.strokeWidth;
    joined.outline.strokeScaling = source.strokeScaling;
    joined.outline.dashArray = source.dashArray;
    joined.outline.data = { ...source.data };
  }
  return joined;
}

/**
 * The piece's cutting line: its closed line, or, where it's drawn as open lines (as from a PDF),
 * those lines joined as a copy that isn't on the piece (no parent). The bigger of the two, as a
 * logo or a letter can be closed. Of a compound shape, it's the biggest part.
 */
export function outlineOf(layer: paper.Layer): paper.Path | null {
  const chosen = chosenLine(layer);
  if (chosen) return chosen;
  const closed = biggestPart(cuttingLine(layer));
  const joined = joinedLines(layer)?.outline;
  if (joined && (!closed || joined.bounds.area > closed.bounds.area)) return joined;
  return closed;
}

/** The biggest closed line of a shape: itself, or a part of a compound one. */
function biggestPart(shape: paper.PathItem | null): paper.Path | null {
  const parts = (shape?.className === "CompoundPath" ? shape.children : shape ? [shape] : []) as paper.Path[];
  return parts.filter((p) => p.closed).sort((a, b) => b.bounds.area - a.bounds.area)[0] ?? null;
}

/**
 * The piece as it was, copied to be altered (resetAlteredLayer). A cutting line that's one part of a
 * compound shape is made a line of its own, as the shape's other parts are, so it can be changed
 * and its colour copied. A filled shape is left whole: its parts are holes in it.
 */
export function freshCopy(...names: Parameters<typeof resetAlteredLayer>): ReturnType<typeof resetAlteredLayer> {
  if (names.length === 0) {
    const [origLayer, alteredLayer] = [layerNamed(alterState.originalLayerName), layerNamed(alterState.alteredLayerName)];
    if (takeUntouched(alteredLayer, origLayer)) return { origLayer, alteredLayer };
  }
  const copy = resetAlteredLayer(...names);
  const shape = copy.alteredLayer && outlineOf(copy.alteredLayer)?.parent;
  if (shape?.className === "CompoundPath" && !shape.fillColor) {
    for (const part of [...shape.children] as paper.Path[]) {
      part.insertBelow(shape);
      part.style = shape.style;
      part.opacity = shape.opacity;
      part.data = { ...shape.data };
    }
    shape.remove();
  }
  return copy;
}

/** The cutting line of the piece being altered, as it was. */
export function originalOutline(): paper.Path | null {
  const original = layerNamed(alterState.originalLayerName);
  return original && heldOutline(original, outlineOf);
}

/** The cutting line as one line on the piece, put in place of its open lines if it's drawn as those. */
export function joinOutline(layer: paper.Layer): paper.Path | null {
  const outline = outlineOf(layer);
  if (!outline || outline.parent) return outline;
  const { ring } = joinedLines(layer)!;
  outline.insertAbove(ring[0].source);
  ring.forEach(({ source }) => source.remove());
  return outline;
}

/**
 * Marks the line an alteration was made on as the cutting line, where the app would take another for it now: some of
 * the piece's other lines can seem to go round it once it's changed. Otherwise it's left to be found as usual.
 */
export function keepCuttingLine(layer: paper.Layer, line: paper.PathItem) {
  const found = outlineOf(layer);
  if (found !== line && found?.parent !== line) line.data = { ...line.data, isCuttingLine: true };
}

/**
 * replaceStretch on the piece's cutting line (`outline`, from outlineOf). Drawn as open lines, the
 * seam passing `through` is changed, and both ends of the stretch have to be on it.
 */
export function replaceSeam(layer: paper.Layer, outline: paper.Path, from: paper.Point, through: paper.Point, to: paper.Point, line: paper.Path): boolean {
  if (outline.parent) return replaceStretch(outline, from, through, to, line);
  const seam = seamNear(linesOf(layer), through, true);
  const on = (p: paper.Point) => seam!.getNearestPoint(p).getDistance(p) < 1;
  return !!seam && on(from) && on(to) && replaceStretch(seam, from, through, to, line);
}

/** Moves a corner of a cutting line drawn as open lines: the ends that meet there, or the point on one line. */
export function moveCorner(layer: paper.Layer, from: paper.Point, to: paper.Point) {
  const by = to.subtract(from);
  for (const { source } of joinedLines(layer)?.ring ?? []) {
    const ends = [source.firstSegment, source.lastSegment];
    for (const seg of source.segments) {
      if (seg.point.getDistance(from) < (ends.includes(seg) ? CORNER_REACH : 0.5)) seg.point = seg.point.add(by);
    }
  }
}

/** Whether a closed line turns at one of its points sharply enough to be a corner of the piece. */
export function isCorner(outline: paper.Path, seg: paper.Segment): boolean {
  const len = outline.length;
  const at = seg.location.offset;
  const before = outline.getTangentAt((at - 0.5 + len) % len);
  const after = outline.getTangentAt((at + 0.5) % len);
  return !!before && !!after && Math.abs(before.getDirectedAngle(after)) > CORNER_TURN;
}

/**
 * The end of the seam that runs from `from` (an offset along the closed `outline`) one way along
 * it: its first point where it turns at a corner. Null if there's none.
 */
export function seamEnd(outline: paper.Path, from: number, way: 1 | -1): paper.Segment | null {
  const len = outline.length;
  const wrap = (o: number) => ((o % len) + len) % len;
  const ahead = (o: number) => wrap(way * (o - from));
  const sorted = outline.segments.filter((s) => ahead(s.location.offset) > 0.5).sort((a, b) => ahead(a.location.offset) - ahead(b.location.offset));
  return sorted.find((seg) => isCorner(outline, seg)) ?? null;
}

/** Whether a line is a dart's legs drawn by the app, in one line from leg to point to leg. */
const isOurLegs = (line: paper.Path) => !!line.data?.isDartLegs && !line.closed && line.segments.length === 3;
/** The same, with a curve to them. */
export const isCurvedLegs = (line: paper.Path) => isOurLegs(line) && line.hasHandles();

/** Every dart drawn on a piece. Legs the app drew are a dart however short, wide or curved it is, and come first, the newest before the others: a dart that was just added is the one to move. */
export function dartsOn(layer: paper.Layer): FoundDart[] {
  const all = linesOf(layer);
  const ours = all.filter(isOurLegs).map((path): FoundDart => {
    const [a, tip, b] = path.segments.map((s) => toXY(s.point));
    return { point: tip, legs: [a, b], drawn: "v" };
  });
  const lines = all.filter((path) => !isOurLegs(path)).map((path) => {
    const flat = path.clone({ insert: false }) as paper.Path;
    if (flat.hasHandles()) flat.flatten(1);
    return { points: flat.segments.map((s) => toXY(s.point)), closed: path.closed };
  });
  return [...ours.reverse(), ...findDarts(lines)];
}

/**
 * Where the seam beyond the leg the dart is pressed toward meets the fold of the dart, unfolded:
 * the cap's point. Folded closed and pressed, the cutting line across the dart follows that seam
 * on until the fold; the fold is the middle of the dart, so the cap's point is on its middle line. `along` is
 * the way the leg runs where it meets the seam, when it isn't straight from the tip.
 */
export function capPoint(tip: paper.Point, legs: [paper.Point, paper.Point], toward: 0 | 1, seamAway: paper.Point, along?: paper.Point): paper.Point {
  const leg = legs[toward];
  const uA = leg.subtract(tip).normalize();
  const uB = legs[1 - toward].subtract(tip).normalize();
  const middle = uA.add(uB).normalize();
  const way = along?.normalize() ?? uA;
  // The seam beyond the leg, turned over it onto the dart as it's unfolded, and where that meets the middle.
  const turned = way.multiply(2 * way.dot(seamAway)).subtract(seamAway);
  const d = leg.subtract(tip);
  const den = turned.cross(middle);
  // When the seam runs along the fold, straight across the dart instead.
  let reach = d.length / Math.max(uA.dot(middle), 0.2);
  if (Math.abs(den) > 1e-9) {
    const r = d.subtract(turned.multiply(d.cross(middle) / den)).dot(middle);
    if (r > 0) reach = r;
  }
  return tip.add(middle.multiply(reach));
}

/** Whether `pt` is on the straight line from `a` to `b`, or `within` this of it. */
export function onLeg(pt: paper.Point, a: paper.Point, b: paper.Point, within = 2): boolean {
  const leg = new Engine.paperScope!.Path.Line({ from: a, to: b, insert: false });
  return leg.getNearestPoint(pt).getDistance(pt) < within;
}

/** How far inside the piece's edge a dart that would run past it stops. */
const SHORT_OF_EDGE = 0.25 * PX_PER_IN;

/**
 * Where a dart's point goes when it's asked to be at `to`, straight on from `setOut`: there, or as far that way as stays on the
 * piece. `setOut` can be a little off the piece, when a step before this one moved its seam. Null if none of the way is on it.
 */
export function furthestPoint(outline: paper.Path, setOut: paper.Point, to: paper.Point): paper.Point | null {
  const from = outline.contains(setOut) ? setOut : outline.getNearestPoint(setOut);
  const way = to.subtract(from);
  const line = new Engine.paperScope!.Path.Line({ from, to, insert: false });
  // Not by where it sets out: that's the seam it's on, which can be drawn twice.
  const edge = Math.min(...outline.getIntersections(line).map((hit) => hit.point.getDistance(from)).filter((d) => d > SHORT_OF_EDGE));
  const at = edge < way.length ? from.add(way.normalize(Math.max(edge - SHORT_OF_EDGE, edge / 2))) : to;
  return outline.contains(at) ? at : null;
}

/** Where a line from `from` going `dir` first meets `outline`. */
export function rayHit(outline: paper.Path, from: paper.Point, dir: paper.Point): paper.Point | null {
  const ray = new Engine.paperScope!.Path.Line({ from, to: from.add(dir.normalize(100000)), insert: false });
  const hits = outline.getIntersections(ray).map((h) => h.point);
  return hits.sort((a, b) => a.getDistance(from) - b.getDistance(from))[0] ?? null;
}

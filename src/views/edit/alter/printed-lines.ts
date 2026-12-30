/**
 * The lines printed on a piece that a lengthen or shorten can go on: finding the piece's own
 * lengthen or shorten line, the line a tap is on, and a cut along either that reaches across the piece.
 */
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import type { PieceSizes } from "@/views/edit/engine/size-outlines";
import type { XY } from "./saved-points";
import { chosenLine, cuttingLine, findCentreFrontSide, isGrainPart, isHiddenSize, joinedOutline } from "./utils";

/**
 * A piece turned by `turn` degrees (about the origin), with its outline's edges and the side its
 * centre is on as turned. Up is towards the top of the turned piece.
 */
export interface Frame {
  turn: number;
  bounds: paper.Rectangle;
  centre: "left" | "right" | null;
}

/** A printed lengthen or shorten line, or a pair of them, as how far down the grain frame its top and bottom are. */
interface Band {
  top: number;
  bottom: number;
}

/**
 * The piece's edges, of the sizes shown: its cutting line, or where that isn't one closed line (open
 * lines that branch, as at two hem lengths), the lines it's drawn with, less its printed lines.
 */
export interface Shape {
  bounds: paper.Rectangle;
  lines: paper.PathItem[];
}

/** What a piece's places are measured from: its edges as it lies, and as it stands on its grainline. */
export interface PiecePlace {
  shape: Shape;
  screen: Frame;
  grain: Frame;
  /** Its printed lengthen and shorten lines in the grain frame, from the bottom up. */
  bands: Band[];
}

export const ORIGIN = new paper.Point(0, 0);
export const turned = (p: XY, by: number) => new paper.Point(p.x, p.y).rotate(by, ORIGIN);

/**
 * How far to turn a piece so its grainline runs down the page: the end that goes down is the lower
 * one, or for a level grainline the one on the right. None without a grainline.
 */
function grainTurn(piece: paper.Layer): number {
  const grain = Engine.getGrainline(piece);
  if (!grain) return 0;
  let d = grain.b.subtract(grain.a);
  if (d.length < 1) return 0;
  const level = Math.abs(d.y) <= d.length * Math.sin((10 * Math.PI) / 180);
  if (level ? d.x < 0 : d.y < 0) d = d.multiply(-1);
  return 90 - d.angle;
}

const unite = (rects: paper.Rectangle[]) => rects.reduce((a, b) => a.unite(b));
const distanceTo = (shape: Shape, p: paper.Point) => Math.min(...shape.lines.map((l) => l.getNearestPoint(p).getDistance(p)));

function frameOf(shape: Shape, turn: number, side: ReturnType<typeof findCentreFrontSide>): Frame {
  const bounds = unite(
    shape.lines.map((line) => {
      const copy = line.clone({ insert: false }) as paper.PathItem;
      copy.rotate(turn, ORIGIN);
      return copy.bounds;
    }),
  );
  const towards = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[side];
  const x = turned({ x: towards[0], y: towards[1] }, turn).x;
  return { turn, bounds, centre: x > 0.5 ? "right" : x < -0.5 ? "left" : null };
}

/** Bands this close together, in pattern units, are one: the two lines of a lengthen or shorten mark. */
export const PAIR_GAP = 96;
/** How near the piece's edge a printed line's ends are: to its seam line inside a seam allowance. */
const EDGE_REACH = 96;
/** Pieces of one printed line, drawn in parts with a gap (round a label, say), this near each other end to end. */
const PART_GAP = 24;

/** A level straight part of a line in the grain frame: how far down it is, and where it starts and ends across. */
interface Stretch {
  y: number;
  from: number;
  to: number;
}

/** The piece's lines of the sizes shown. */
const shownLines = (piece: paper.Layer) =>
  piece.getItems({
    match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && i.name !== "fabricBoundary" && !isGrainPart(i) && !isHiddenSize(i),
  }) as paper.Path[];

/** A straight open line square to the grain (turned by `turn`), as a stretch, or null. */
function levelStretch(line: paper.Path, turn: number): Stretch | null {
  if (line.closed || line.segments.length < 2 || line.length < 48) return null;
  const [first, last] = [line.firstSegment.point, line.lastSegment.point];
  const [a, b] = [turned(first, turn), turned(last, turn)];
  if (Math.abs(b.y - a.y) > 0.14 * Math.abs(b.x - a.x)) return null;
  if (line.segments.some((s) => s.point.getDistance(first.add(s.point.subtract(first).project(last.subtract(first)))) > 2)) return null;
  return { y: (a.y + b.y) / 2, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) };
}

/** Whether lines joined end to end go round more than one size, or round one and back along another. */
function mixesSizes({ outline, ring }: NonNullable<ReturnType<typeof joinedOutline>>): boolean {
  return new Set(ring.map(({ source }) => source.data?.layer)).size > 1 || Math.abs(outline.area) < outline.bounds.area * 0.25;
}

/** The outline of the largest size shown. Null if the sizes can't be told apart: the one outline found could be the smallest, and a cut across it would miss the rest. */
function largestShown(piece: paper.Layer, known?: PieceSizes): paper.Path | null {
  // A hidden piece's lines aren't looked at, and it's hidden while it's altered.
  const { visible } = piece;
  piece.visible = true;
  const found = known ?? Engine.pieceSizesOf(piece);
  piece.visible = visible;
  if (!found || found.sizes.length < 2) return null;
  const size = found.sizes.find(({ loop }) => loop.strokeIds.every((id) => !isHiddenSize(found.items.get(id)!)));
  return size ? new paper.Path({ segments: size.loop.points.map(({ x, y }) => [x, y]), closed: true, insert: false }) : null;
}

/** `found` is the piece's sizes, if they're already known: they take a while to find. */
function shapeOf(piece: paper.Layer, turn: number, found?: PieceSizes): Shape | null {
  const drawn = shownLines(piece).filter((l) => l.length > 1);
  if (!drawn.length) return null;
  const all = unite(drawn.map((l) => l.bounds));
  const chosen = chosenLine(piece);
  if (chosen) return { bounds: chosen.bounds, lines: [chosen] };
  const closed = cuttingLine(piece);
  const ring = joinedOutline(drawn);
  const joined = ring && ((mixesSizes(ring) && largestShown(piece, found)) || ring.outline);
  const outline = joined && (!closed || joined.bounds.area > closed.bounds.area) ? joined : closed;
  // A closed line that's most of the piece is its cutting line, not a mark drawn closed.
  if (outline && outline.bounds.area >= all.area * 0.25) return { bounds: outline.bounds, lines: [outline] };
  const lines = drawn.filter((l) => !levelStretch(l, turn));
  return lines.length ? { bounds: unite(lines.map((l) => l.bounds)), lines } : null;
}

/**
 * The piece's printed lengthen and shorten lines: straight open lines square to its grain that
 * reach from edge to edge, as far down the grain frame as they are, from the bottom up. A line
 * drawn in parts counts as one, and only the sizes shown count.
 */
function printedBands(piece: paper.Layer, shape: Shape, frame: Frame): Band[] {
  const parts: Stretch[] = [];
  for (const line of shownLines(piece)) {
    const part = levelStretch(line, frame.turn);
    const middle = part && line.getPointAt(line.length / 2);
    if (part && middle && distanceTo(shape, middle) >= 4) parts.push(part);
  }
  // Parts at the same depth that meet, end to end, are one line.
  const whole: Stretch[] = [];
  for (const part of parts.sort((m, n) => m.from - n.from)) {
    const joined = whole.find((w) => Math.abs(w.y - part.y) < 1.5 && part.from <= w.to + PART_GAP);
    if (joined) joined.to = Math.max(joined.to, part.to);
    else whole.push({ ...part });
  }
  const nearEdge = (x: number, y: number) => distanceTo(shape, turned({ x, y }, -frame.turn)) <= EDGE_REACH;
  const ys = whole.filter((w) => w.to - w.from >= 0.3 * frame.bounds.width && nearEdge(w.from, w.y) && nearEdge(w.to, w.y)).map((w) => w.y);
  const bands: Band[] = [];
  for (const y of ys.sort((m, n) => n - m)) {
    const last = bands[bands.length - 1];
    if (last && last.top - y <= PAIR_GAP) last.top = y;
    else bands.push({ top: y, bottom: y });
  }
  return bands;
}

export function placeOf(piece: paper.Layer, found?: PieceSizes): PiecePlace | null {
  const turn = grainTurn(piece);
  const shape = shapeOf(piece, turn, found);
  if (!shape || shape.bounds.width < 1 || shape.bounds.height < 1) return null;
  const side = findCentreFrontSide(piece);
  const grain = frameOf(shape, turn, side);
  return { shape, screen: frameOf(shape, 0, side), grain, bands: printedBands(piece, shape, grain) };
}

/** A straight cut, from one end to the other. */
interface Cut {
  start: paper.Point;
  end: paper.Point;
}

/** The line through two points, from just before the piece to just past it, or null where it misses the piece. */
export function reachAcross(shape: Shape, from: XY, to: XY): Cut | null {
  const start = new paper.Point(from.x, from.y);
  const dir = new paper.Point(to.x, to.y).subtract(start).normalize();
  if (!dir.length) return null;
  const far = (shape.bounds.width + shape.bounds.height) * 2;
  const line = new paper.Path.Line({ from: start.subtract(dir.multiply(far)), to: start.add(dir.multiply(far)), insert: false });
  const along = shape.lines.flatMap((l) => l.getIntersections(line)).map((loc) => loc.point.subtract(start).dot(dir));
  if (along.length < 2) return null;
  // Enough past each edge to grab its end, and never far off the piece when zoomed out.
  const reach = Math.min(96, 32 / (Engine.settings?.zoom || 1));
  const at = (d: number) => start.add(dir.multiply(d));
  return { start: at(Math.min(...along) - reach), end: at(Math.max(...along) + reach) };
}

/** A cut across the piece along a line on it, drawn from the left, or from the top if it's upright. */
function cutAlong(place: PiecePlace, a: paper.Point, b: paper.Point): Cut | null {
  const d = b.subtract(a);
  const back = d.x < -1e-6 || (Math.abs(d.x) <= 1e-6 && d.y < 0);
  return back ? reachAcross(place.shape, b, a) : reachAcross(place.shape, a, b);
}

/** What patterns call it, in the languages they're often printed in. */
const LENGTHEN_WORDS = /lengthen|shorten|verlänger|kürzen|rallong|raccourci|alarg|acort|allung|accorci|verleng|inkort/i;
/** How far a label can be from the line it names, in pattern units. */
const LABEL_REACH = 144;
/** How far off its band, in pattern units, a lengthen line's points can be: it can be drawn a little off level. */
const ON_BAND = 4;

const nearestBand = (bands: Band[], distance: (b: Band) => number) => [...bands].sort((m, n) => distance(m) - distance(n))[0] as Band | undefined;

/** The piece's lengthen or shorten line, if one's labelled. */
function labelledBand(piece: paper.Layer, { grain, bands }: PiecePlace): Band | undefined {
  const labels = (piece.getItems({ match: (i: paper.Item) => i.className === "PointText" && LENGTHEN_WORDS.test((i as paper.PointText).content) }) as paper.PointText[])
    .map((l) => turned(l.bounds.center, grain.turn).y);
  const toLabel = (b: Band) => Math.min(...labels.map((y) => Math.max(b.top - y, y - b.bottom, 0)));
  return nearestBand(bands.filter((b) => labels.length > 0 && toLabel(b) <= LABEL_REACH), toLabel);
}

/** Tells whether a line is the piece's labelled lengthen or shorten line, or one of the two it's drawn as. */
export function isLengthenLine(piece: paper.Layer, found?: PieceSizes): (line: readonly XY[]) => boolean {
  const place = placeOf(piece, found);
  const band = place && labelledBand(piece, place);
  if (!band) return () => false;
  return (line) => line.every((p) => {
    const { y } = turned(p, place.grain.turn);
    return y >= band.top - ON_BAND && y <= band.bottom + ON_BAND;
  });
}

/**
 * The piece's printed lengthen or shorten line: the one labelled so, or else two lines close
 * together (nearest the piece's middle, and not by its hem). A single line with no label could be
 * the waist or hip, so it isn't taken for one. Of two lines, it's the upper one.
 */
export function printedCut(piece: paper.Layer): Cut | null {
  const place = placeOf(piece);
  if (!place) return null;
  const { turn, bounds } = place.grain;
  const margin = bounds.height * 0.1;
  const band =
    labelledBand(piece, place) ??
    nearestBand(
      place.bands.filter((b) => b.bottom - b.top > 4 && b.top > bounds.top + margin && b.bottom < bounds.bottom - margin),
      (b) => Math.abs((b.top + b.bottom) / 2 - bounds.center.y),
    );
  if (!band) return null;
  // Along the line as it's drawn, which can be a little off level.
  const line = shownLines(piece)
    .filter((l) => Math.abs((levelStretch(l, turn)?.y ?? Infinity) - band.top) < 1.5)
    .sort((m, n) => n.length - m.length)[0];
  return line ? cutAlong(place, line.firstSegment.point, line.lastSegment.point) : null;
}

/** The straight lines printed on a piece that a lengthen can go along: not its edges, nor ones that run more along the grain than across it. */
export function linesAcross(piece: paper.Layer): { a: paper.Point; b: paper.Point }[] {
  const place = placeOf(piece);
  if (!place) return [];
  const grain = Engine.getGrainline(piece) ? place.grain.turn : null;
  return Engine.getStraightLines(piece).filter(({ a, b, outline }) => {
    // A line from edge to edge ends on the outline, as a side of it does, but its middle isn't on it.
    if (outline && distanceTo(place.shape, a.add(b).divide(2)) < 4) return false;
    if (grain === null) return true;
    const d = b.subtract(a).rotate(grain, ORIGIN);
    return Math.abs(d.x) >= Math.abs(d.y);
  });
}

/** The cut along the printed line a point is on, and how far from it the point is. Null if it isn't on one. */
export function cutOnLineAt(piece: paper.Layer, pt: paper.Point, tolerance: number): (Cut & { distance: number }) | null {
  const place = placeOf(piece);
  if (!place) return null;
  const near = linesAcross(piece)
    .map(({ a, b }) => {
      const along = b.subtract(a);
      const share = Math.max(0, Math.min(1, pt.subtract(a).dot(along) / along.dot(along)));
      return { a, b, distance: a.add(along.multiply(share)).getDistance(pt) };
    })
    .filter((l) => l.distance <= tolerance)
    .sort((m, n) => m.distance - n.distance)[0];
  const cut = near && cutAlong(place, near.a, near.b);
  return cut ? { ...cut, distance: near.distance } : null;
}

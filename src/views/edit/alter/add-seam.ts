/**
 * Adding a seam: splits a piece in two along a line that can be shaped like a pen line (points
 * added, moved or taken away, and the line between them bent), to make it from smaller bits of
 * fabric or to colour block it. Seam allowance is added on both sides of the new seam, and
 * notches mark where the two pieces match up.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { offsetPath } from "@/lib/math/geometry";
import type { SeamPoint } from "./types";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { resetAlteredLayer, splitPathAtCrossings } from "./utils";
import { addHaloText, GUIDE_BLUE, guideTint, PIECE_TINTS } from "./draw";
import { defaultSlashLine } from "./slash-spread";

/** Which of the two new pieces something goes to. */
type Side = 1 | 2;

/** The seam's points on screen, in screen pixels. */
const POINT_RADIUS = 6.5;
/** A seam longer than this (4 in) gets two notches, a single and a double, so the pieces only go one way round. */
const TWO_NOTCHES_FROM = 4 * 96;
/** The gap left between the two pieces when they're made, past their seam allowances (½ in). */
const PART_GAP = 48;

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
function reachEdges(line: paper.Path, box: paper.Rectangle): paper.Path {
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

/** What's in a piece, item by item: groups are opened up, except notches, grainlines and stamps. */
function piecesOf(item: paper.Item, out: paper.Item[]) {
  const d = item.data || {};
  if (d.isHelper || item.name === "fabricBoundary") return;
  const whole = d.isNotch || d.isGrainline || d.isArrowGroup || d.isStamp;
  if ((item.className === "Group" || item.className === "Layer") && !whole) {
    for (const child of [...(item.children ?? [])]) piecesOf(child, out);
  } else {
    out.push(item);
  }
}

function markSide(item: paper.Item, side: Side) {
  item.data = { ...(item.data || {}), seamSide: side };
}

function isClosedShape(item: paper.Item): item is paper.PathItem {
  return (item.className === "Path" && (item as paper.Path).closed) || item.className === "CompoundPath";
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
  part.data = { seamSide: side };
  part.insertAbove(shape);
  return part;
}

/** How far apart two lines' ends can be, with the gap between them still at a corner of the piece. */
const CORNER_REACH = 40;

/** The lines that go round a piece, end to end (each turned to run the same way round), from the longest; null if they don't close up. */
function ringOfLines(lines: paper.Path[]): { source: paper.Path; line: paper.Path }[] | null {
  const [first] = [...lines].sort((a, b) => b.length - a.length);
  if (!first) return null;
  const ring = [{ source: first, line: first.clone({ insert: false }) as paper.Path }];
  const used = new Set([first]);
  for (;;) {
    const tail = ring[ring.length - 1].line.lastSegment.point;
    if (ring.length >= 3 && tail.getDistance(ring[0].line.firstSegment.point) <= CORNER_REACH) return ring;
    let best: { source: paper.Path; flip: boolean } | null = null;
    let bestDist = CORNER_REACH;
    for (const source of lines) {
      if (used.has(source)) continue;
      for (const flip of [false, true]) {
        const d = (flip ? source.lastSegment : source.firstSegment).point.getDistance(tail);
        if (d <= bestDist) {
          best = { source, flip };
          bestDist = d;
        }
      }
    }
    if (!best) return null;
    used.add(best.source);
    const line = best.source.clone({ insert: false }) as paper.Path;
    if (best.flip) line.reverse();
    ring.push({ source: best.source, line });
  }
}

/** Where two straight lines meeting at a gap would cross if carried on, or null (a curve, or lines running on, not turning). */
function cornerBetween(a: paper.Path, b: paper.Path): paper.Point | null {
  const end = a.lastSegment;
  const start = b.firstSegment;
  if (!end.handleIn.isZero() || !start.handleOut.isZero()) return null;
  const da = a.getTangentAt(a.length);
  const db = b.getTangentAt(0);
  const cross = da.x * db.y - da.y * db.x;
  if (Math.abs(cross) < 0.2) return null;
  const gap = start.point.subtract(end.point);
  const along = (gap.x * db.y - gap.y * db.x) / cross;
  const meet = end.point.add(da.multiply(along));
  return meet.getDistance(end.point) <= CORNER_REACH * 2 && meet.getDistance(start.point) <= CORNER_REACH * 2 ? meet : null;
}

/**
 * A piece drawn as separate lines (with small gaps at the corners, so no closed outline) gets one
 * closed outline in place of those lines, so the seam can split it. Lines that turn at a gap are
 * carried on to where they cross; lines that run on are joined straight across. Returns the
 * outline, or null if the lines don't go round a piece.
 */
function closeDrawnOutline(items: paper.Item[]): paper.Path | null {
  const scope = Engine.paperScope!;
  const lines = items.filter(
    (i): i is paper.Path => i.className === "Path" && !(i as paper.Path).closed && (i as paper.Path).length > 20 && !i.data?.isNotch && !i.data?.isGrainline,
  );
  const ring = ringOfLines(lines);
  if (!ring) return null;
  // Carry each corner's two lines on to where they cross.
  ring.forEach(({ line }, i) => {
    const next = ring[(i + 1) % ring.length].line;
    const meet = cornerBetween(line, next);
    if (!meet) return;
    line.lastSegment.point = meet;
    next.firstSegment.point = meet.clone();
  });
  const outline = new scope.Path({ insert: false });
  for (const { line } of ring) {
    for (const seg of line.segments) {
      const last = outline.lastSegment;
      if (last && last.point.getDistance(seg.point) < 1e-6) last.handleOut = seg.handleOut.clone();
      else outline.add(new scope.Segment(seg.point, seg.handleIn, seg.handleOut));
    }
  }
  const [head, tail] = [outline.firstSegment, outline.lastSegment];
  if (outline.segments.length > 1 && head.point.getDistance(tail.point) < 1e-6) {
    head.handleIn = tail.handleIn.clone();
    tail.remove();
  }
  outline.closed = true;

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

/**
 * Splits what's in `layer` along the seam: the outline (with seam allowance added along the seam)
 * and lines inside it are cut, and everything else goes to the side it's on. Each item is marked
 * with its side. The seam line is drawn on both, dashed, with notches on their new edges.
 * Returns whether the seam crossed the piece.
 */
function splitLayer(layer: paper.Layer, seam: paper.Path, allowance: number, tint: boolean): boolean {
  const scope = Engine.paperScope!;
  const bounds = Engine.getLayerContentBounds(layer);
  if (!bounds || seam.length < 1) return false;
  const areas = seamAreas(seam, bounds, allowance);

  const items: paper.Item[] = [];
  for (const child of [...layer.children]) piecesOf(child, items);
  const crossing = (item: paper.Item) =>
    (item.className === "Path" || item.className === "CompoundPath") && (item as paper.PathItem).getIntersections(areas.long).length > 0;
  // The outermost outline crossed is the cutting line: it gets the seam allowance.
  const outermost = () =>
    items
      .filter((i) => isClosedShape(i) && crossing(i))
      .sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height)[0] as paper.PathItem | undefined;
  let outline = outermost();
  if (!outline) {
    closeDrawnOutline(items);
    outline = outermost();
  }
  if (!outline) {
    for (const item of items) markSide(item, areas.sideAt(item.bounds.center));
    return false;
  }

  // The seam line inside the piece, for stitching along and putting the notches on.
  const inside = areas.long.intersect(outline, { trace: false, insert: false });
  const stitchLines = (inside.className === "CompoundPath" ? [...inside.children] : [inside]) as paper.Path[];

  for (const item of items) {
    if (isClosedShape(item) && crossing(item)) {
      for (const side of [1, 2] as Side[]) {
        const part = clipTo(item, (item === outline ? areas.withAllowance : areas.plain)[side], side);
        if (part && tint && item === outline) {
          part.fillColor = guideTint(0.12, PIECE_TINTS[side - 1]);
          part.data.seamTint = true;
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

  const stitch = stitchLines.filter((p) => p.length > 0).sort((a, b) => b.length - a.length)[0];
  for (const side of [1, 2] as Side[]) {
    for (const line of stitchLines) {
      const copy = line.clone({ insert: false }) as paper.Path;
      copy.strokeColor = outline.strokeColor ?? new scope.Color("#000000");
      copy.strokeWidth = outline.strokeWidth || 1;
      copy.strokeScaling = false;
      copy.dashArray = [6, 4];
      copy.fillColor = null;
      copy.data = { seamSide: side, isSeamLine: true };
      layer.addChild(copy);
    }
    if (stitch) addSeamNotches(layer, stitch, areas, allowance, side);
  }
  return true;
}

/**
 * Notches on a new piece's edge along the seam, pointing in: one in the middle of a short seam;
 * on a longer one, a single a third of the way along and a double two thirds along, so the
 * pieces can only be matched one way round.
 */
function addSeamNotches(layer: paper.Layer, stitch: paper.Path, areas: SeamAreas, allowance: number, side: Side) {
  const scope = Engine.paperScope!;
  const marks: Array<[number, number]> = stitch.length > TWO_NOTCHES_FROM ? [[1 / 3, 1], [2 / 3, 2]] : [[1 / 2, 1]];
  for (const [along, count] of marks) {
    const at = stitch.length * along;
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

/** The seam's line and its points, to drag. The point picked is filled in. */
function drawSeamHelpers() {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  clearHelpers();
  const group = getHelperGroup();
  const line = seamPath();
  line.strokeColor = new scope.Color(GUIDE_BLUE);
  line.strokeWidth = 2;
  line.dashArray = [6, 4];
  line.strokeScaling = false;
  line.data = { isHelper: true };
  group.addChild(line);
  // Until it's been shaped: how to shape it, beside its middle.
  const straight = alterState.seamPoints.length === 2 && alterState.seamPoints.every((p) => p.handleIn.isZero() && p.handleOut.isZero());
  if (straight && line.length > 0) {
    const half = line.length / 2;
    addHaloText(group, line.getPointAt(half).add(line.getNormalAt(half).multiply(-14 / zoom)), t("Edit.seamLineHint"), 10);
  }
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
  group.bringToFront();
}

/** Works the split out again from the piece as it was, and shows it. */
export function refreshAddSeam() {
  if (!Engine.paperScope?.project || alterState.mode !== "add_seam") return;
  const { alteredLayer } = resetAlteredLayer();
  splitsPiece = !!alteredLayer && alterState.seamPoints.length >= 2 && splitLayer(alteredLayer, seamPath(), alterState.bustSeamAllowancePx, true);
  drawSeamHelpers();
}

/** Starts with a straight line across the piece, like slash and spread's, to shape. */
export function startAddSeam(points?: SeamPoint[]) {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  const layer = scope.project.layers.find((l) => l.name === alterState.alteredLayerName);
  const line = points ? null : defaultSlashLine(layer ? Engine.getLayerContentBounds(layer) : null);
  const zero = () => new scope.Point(0, 0);
  alterState.seamPoints = points ?? (line ? [line.start, line.end].map((point) => ({ point, handleIn: zero(), handleOut: zero() })) : []);
  alterState.selectedSeamPoint = null;
  refreshAddSeam();
}

/** What's under `pt` on the seam: one of its points, or the line between two of them. */
type SeamHit = { kind: "point"; index: number } | { kind: "line"; curve: number };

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
  return near?.curve && near.point.getDistance(pt) <= tolerance ? { kind: "line", curve: near.curve.index } : null;
}

export function moveSeamPoint(index: number, pt: paper.Point) {
  const p = alterState.seamPoints[index];
  if (!p) return;
  p.point = pt.clone();
  // The line stays smooth through it, and through smooth points either side.
  for (const i of [index - 1, index, index + 1]) smoothSeamPoint(i);
  refreshAddSeam();
}

/** Bends the line between two of the seam's points (the `curve`th) so it goes through `pt`. */
export function bendSeamThrough(curve: number, pt: paper.Point) {
  const path = seamPath();
  if (!path.curves[curve]) return;
  Engine.bendCurveThrough(path.curves[curve], pt);
  alterState.seamPoints = fromPath(path);
  keepSmooth(alterState.seamPoints[curve], "out");
  keepSmooth(alterState.seamPoints[curve + 1], "in");
  refreshAddSeam();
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
  alterState.seamPoints = fromPath(path);
  alterState.seamPoints[seg].smooth = true;
  smoothSeamPoint(seg);
  alterState.selectedSeamPoint = seg;
  refreshAddSeam();
}

/** Picks a point of the seam (to delete), or none. */
export function selectSeamPoint(index: number | null) {
  alterState.selectedSeamPoint = index;
  drawSeamHelpers();
}

/** A seam keeps at least its two ends. */
export function canRemoveSeamPoint(): boolean {
  return alterState.mode === "add_seam" && alterState.selectedSeamPoint !== null && alterState.seamPoints.length > 2;
}

/** Takes the picked point out of the seam. */
export function removeSeamPoint() {
  if (!canRemoveSeamPoint()) return;
  const index = alterState.selectedSeamPoint!;
  alterState.seamPoints.splice(index, 1);
  alterState.selectedSeamPoint = null;
  for (const i of [index - 1, index]) smoothSeamPoint(i);
  refreshAddSeam();
}

type SavedSeamPoint = { x: number; y: number; inX: number; inY: number; outX: number; outY: number; smooth?: boolean };

function saveSeamPoints(points: SeamPoint[]): SavedSeamPoint[] {
  return points.map((p) => ({ x: p.point.x, y: p.point.y, inX: p.handleIn.x, inY: p.handleIn.y, outX: p.handleOut.x, outY: p.handleOut.y, smooth: !!p.smooth }));
}

export function loadSeamPoints(saved: SavedSeamPoint[] | undefined): SeamPoint[] | undefined {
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

/** A piece's cutting line: its biggest closed outline. */
function cuttingLine(layer: paper.Layer): paper.PathItem | null {
  const shapes = layer.getItems({
    match: (i: paper.Item) => isClosedShape(i) && !i.data?.isNotch && !i.parent?.data?.isNotch && i.parent?.className !== "CompoundPath",
  }) as paper.PathItem[];
  return shapes.sort((a, b) => b.bounds.area - a.bounds.area)[0] ?? null;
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
    const step = Math.max(4, alterState.bustSeamAllowancePx / 4);
    const limit = a.bounds.width + a.bounds.height + b.bounds.width + b.bounds.height;
    for (let moved = 0; moved < limit && overlap(a, b); moved += step) second.translate(away.multiply(step));
  }
  second.translate(away.multiply(PART_GAP));
}

/**
 * Makes the two pieces: the split's first side stays in the altered piece, the second goes to a
 * new piece just above it, moved a little away so they don't overlap. Both remember the piece
 * they came from, to change or undo the seam.
 */
export function commitAddSeam(): boolean {
  const scope = Engine.paperScope;
  if (alterState.mode !== "add_seam" || !scope?.project) return false;
  refreshAddSeam();
  const layer = scope.project.layers.find((l) => l.name === alterState.alteredLayerName);
  const original = alterState.originalLayerName;
  if (!layer || !original || !splitsPiece) return false;
  clearHelpers();

  const second = new scope.Layer({ insert: false });
  scope.project.insertLayer(layer.index + 1, second);
  const items: paper.Item[] = [];
  for (const child of [...layer.children]) piecesOf(child, items);
  for (const item of items) {
    const { seamSide, seamTint, ...data } = item.data || {};
    item.data = data;
    // The tints were only to tell the two apart.
    if (seamTint) (item as paper.PathItem).fillColor = null;
    if (seamSide === 2) second.addChild(item);
  }

  // Away from the first, across the seam, until they don't overlap at all, then a gap more.
  const seam = seamPath();
  const half = seam.length / 2;
  const normal = seam.getNormalAt(half);
  const secondCentre = Engine.getLayerContentBounds(second)?.center ?? seam.getPointAt(half);
  const away = secondCentre.subtract(seam.getPointAt(half)).dot(normal) >= 0 ? normal : normal.multiply(-1);
  moveApart(layer, second, away);

  layer.name = partName(original, 1);
  second.name = partName(original, 2);
  const record = {
    type: "add_seam",
    originalLayerName: original,
    parts: [layer.name, second.name],
    seamPoints: saveSeamPoints(alterState.seamPoints),
    seamAllowanceStr: alterState.bustSeamAllowanceStr,
    seamAllowanceUnit: alterState.bustSeamAllowanceUnit,
  };
  for (const part of [layer, second]) {
    part.visible = true;
    part.data = { ...(part.data || {}), isAlteredLayer: true, alterationRecord: record };
  }
  alterState.alteredLayerName = layer.name;
  return true;
}

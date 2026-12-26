/**
 * What to keep along with a size. When someone picks the lines of one size and shows only those,
 * the grainlines, the fold marks and the edges every size shares go with it, even when they're
 * drawn in another size's style. Text is kept by the caller: it has no lines to sort.
 */
import { findGrainlineCandidates, pickGrainline } from "./annotations";
import { alongShare, DEFAULT_PIECE_OPTIONS, detectPieces, type DetectedPiece, type PieceOptions } from "./pieces";
import { bboxContainsPoint, bboxOfRuns, distanceToPolygon, pointInPolygon, pointToSegment, polygonCentroid, polylineLength, samplePolyline } from "./polygon";
import { lineOf, positionOn, stretchOf } from "./along";
import type { OpenChain } from "./loops";
import type { Point2D, Stroke } from "./types";

interface ExtrasToKeep {
  /** How many pieces the size's lines made (with its shared edges), so a result can be judged against it. */
  pieceCount: number;
  /** Those pieces, their outlines closed with the shared edges. */
  pieces: DetectedPiece[];
  /** The brackets that say a piece's edge goes on the fold. */
  foldMarkIds: string[];
  /** Each piece's grainline, with its arrowheads. */
  grainlineIds: string[];
  /** Each grainline candidate and why it was kept or dropped: for checking against real patterns. */
  grainlineReport: string[];
  /** Lines that close the size's outline where it's open: an edge all the sizes share, drawn once. */
  sharedEdgeIds: string[];
}

/** How close a line must pass to a loose end of the size's outline to count as joined to it. */
const JOIN_TOLERANCE = 8;
/** A shared edge is straight: it isn't much longer than the way straight from its start to its end. */
const MAX_WANDER = 1.25;
/** The stretch of it that closes the size is at least this much of it: a line across the whole pattern (a guide, a page edge) isn't one size's edge. */
const MIN_STRETCH_SHARE = 0.5;

/** A piece cut short at a line inside it has at least this much of its outline along the whole piece's: all but that line. */
const CUT_SHORT_SHARE = 0.5;
/** The whole piece is at least this many times the area of the part. */
const WHOLE_AREA_RATIO = 1.02;
/** Where a piece's lines carry on past its outline, the gap that kept the rest from closing can be this many times the usual. */
const WIDE_GAP = 2;

/** A grainline's ends are at least this much of its piece's diagonal in from the piece's edge. */
const GRAINLINE_CLEARANCE = 0.02;

/** Whether two segments cross each other (touching at an end doesn't count). */
function segmentsCross(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const side = (p: Point2D, q: Point2D, r: Point2D) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

const dist = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * A fold mark: a bracket, `[` or `]`, drawn as a long line with a short tick across each end, both
 * ticks on the same side. It says the piece's edge beside it goes on the fold.
 */
function isFoldMark(stroke: Stroke): boolean {
  if (stroke.polylines.length !== 1) return false;
  const [run] = stroke.polylines;
  if (run.closed || run.points.length !== 4) return false;
  const [p0, p1, p2, p3] = run.points;
  const a = { x: p1.x - p0.x, y: p1.y - p0.y };
  const b = { x: p2.x - p1.x, y: p2.y - p1.y };
  const c = { x: p3.x - p2.x, y: p3.y - p2.y };
  const la = Math.hypot(a.x, a.y);
  const lb = Math.hypot(b.x, b.y);
  const lc = Math.hypot(c.x, c.y);
  if (la < 1 || lc < 1 || lb < 3 * Math.max(la, lc)) return false;
  const across = (u: Point2D, lu: number) => Math.abs(u.x * b.x + u.y * b.y) / (lu * lb) <= 0.25;
  // The ticks point back at each other along the line, so they sit on the same side of it.
  return across(a, la) && across(c, lc) && a.x * c.x + a.y * c.y < 0;
}

/** The two ends of a line drawn as one run of points, or null if it's closed or in several runs. */
function endsOf(stroke: Stroke): { a: Point2D; b: Point2D; length: number } | null {
  if (stroke.polylines.length !== 1) return null;
  const [run] = stroke.polylines;
  if (run.closed || run.points.length < 2) return null;
  return { a: run.points[0], b: run.points[run.points.length - 1], length: polylineLength(run.points, false) };
}

/** A shared edge's stretch between two loose ends, as it's drawn (it can bend a little), from one end to the other. */
function stretchBetween(edge: Stroke, [a, b]: [Point2D, Point2D]): Point2D[] {
  const line = lineOf(edge.polylines[0].points, false);
  const { points } = stretchOf(line, positionOn(line, a).at, positionOn(line, b).at);
  return [a, ...points.slice(1, -1), b];
}

/** Whether `part` is `whole` cut short at a line inside it (a lengthen line): within it, and mostly along its outline. */
function isCutShort(part: DetectedPiece, whole: DetectedPiece, tolerance: number): boolean {
  const outline = whole.boundary.points;
  return (
    whole.boundary.area >= WHOLE_AREA_RATIO * part.boundary.area &&
    part.boundary.points.every((p) => pointInPolygon(p, outline) || distanceToPolygon(p, outline) <= tolerance) &&
    alongShare(part.boundary, [whole.boundary], tolerance) >= CUT_SHORT_SHARE
  );
}

/** Outlines this close in area, and this much along each other, are the same piece found twice. */
const SAME_PIECE_AREA = 0.95;
const SAME_PIECE_ALONG = 0.9;

function isSamePiece(a: DetectedPiece, b: DetectedPiece, tolerance: number): boolean {
  const [small, large] = [a.boundary, b.boundary].sort((x, y) => x.area - y.area);
  return small.area >= SAME_PIECE_AREA * large.area && alongShare(small, [large], tolerance) >= SAME_PIECE_ALONG;
}

/**
 * The pieces, with any that was cut short at a line inside it swapped for the whole piece, if it's
 * in `found`. One that's a piece of its own (see `isDrawnOver`) is kept beside it. An outline
 * round two or more of the pieces isn't a whole piece: it's left out.
 */
function withWholePieces(pieces: readonly DetectedPiece[], found: readonly DetectedPiece[], tolerance: number): DetectedPiece[] {
  const wholeOf = new Map<DetectedPiece, DetectedPiece>();
  for (const whole of found) {
    const parts = pieces.filter((p) => isCutShort(p, whole, tolerance));
    if (parts.length === 1) wholeOf.set(parts[0], whole);
  }
  const out: DetectedPiece[] = pieces.filter((p) => !wholeOf.has(p));
  for (const [part, whole] of wholeOf) {
    // Listed once, though it's the whole of several parts, or was found by itself.
    if (!out.some((p) => isSamePiece(p, whole, tolerance))) out.push(whole);
    if (isDrawnOver(part, whole, tolerance)) out.push(part);
  }
  return out;
}

/** A line inside a piece that strays this much of its length from straight is the edge of a smaller piece drawn over it, not a lengthen line. */
const BENT_SHARE = 0.1;

/** Whether the edge of a part that isn't the whole piece's bends: the part is a piece of its own, drawn over the whole and sharing its other sides. */
function isDrawnOver(part: DetectedPiece, whole: DetectedPiece, tolerance: number): boolean {
  const { points } = part.boundary;
  const round = samplePolyline([...points, points[0]], 200).slice(0, -1);
  const own = round.map((p) => distanceToPolygon(p, whole.boundary.points) > tolerance);
  // The longest run of it away from the whole's outline, starting from a point on that.
  const start = own.indexOf(false);
  if (start < 0) return false;
  let edge: Point2D[] = [];
  let run: Point2D[] = [];
  for (let i = 1; i <= round.length; i++) {
    const at = (start + i) % round.length;
    if (own[at]) run.push(round[at]);
    else run = [];
    if (run.length > edge.length) edge = run;
  }
  if (edge.length < 3) return false;
  const [a, b] = [edge[0], edge[edge.length - 1]];
  return Math.max(...edge.map((p) => Math.sqrt(pointToSegment(p, a, b).distSq))) >= BENT_SHARE * dist(a, b);
}

/** The places on a piece's outline where a line carries on past it, to a loose end well outside it. */
function placesCarriedPast(piece: DetectedPiece, chains: readonly OpenChain[], options: PieceOptions): Point2D[] {
  const outline = piece.boundary.points;
  const { overlapTolerance, closeTolerance } = options.loop;
  const places: Point2D[] = [];
  for (const { points } of chains) {
    const ends = [points[0], points[points.length - 1]];
    ends.forEach((on, i) => {
      const off = ends[1 - i];
      if (distanceToPolygon(on, outline) > overlapTolerance || pointInPolygon(off, outline) || distanceToPolygon(off, outline) < closeTolerance) return;
      if (places.every((p) => dist(p, on) > overlapTolerance)) places.push(on);
    });
  }
  return places;
}

/** A size's pieces, each closed with the edges every size shares where its own lines leave it open, and those edges. */
function closePieces(strokes: readonly Stroke[], sizeStyleKeys: readonly string[], options: PieceOptions) {
  const sizeKeys = new Set(sizeStyleKeys);
  const first = detectPieces(strokes, sizeStyleKeys, options);
  let pieces = first.pieces;

  // The loose ends of the size's outlines: where it's open, and the two sides of each gap that was
  // closed with a straight line. A line that runs from one to another could be the edge it's missing.
  const loose: Point2D[] = [
    ...first.pieces.flatMap((p) => p.outlines.flatMap((l) => l.bridgedGaps.flatMap((g) => [g.a, g.b]))),
    ...first.openChains.flatMap((c) => [c.points[0], c.points[c.points.length - 1]]),
  ];
  const sharedEdgeIds: string[] = [];
  if (loose.length >= 2) {
    // The sizes often meet the edge partway along it, so it only has to pass by two loose ends. The
    // stretch of it between them is what would close the outline.
    const passesNear = (stroke: Stroke, p: Point2D) =>
      stroke.polylines[0].points.some((a, i, pts) => i + 1 < pts.length && pointToSegment(p, a, pts[i + 1]).distSq <= JOIN_TOLERANCE ** 2);
    const bridges = new Map<string, Stroke>();
    for (const s of strokes) {
      if (sizeKeys.has(s.styleKey) || isFoldMark(s)) continue;
      const ends = endsOf(s);
      if (!ends || ends.length > MAX_WANDER * dist(ends.a, ends.b)) continue;
      // Only a loose end in the line's box (grown by how close it has to pass) can be near it.
      const box = bboxOfRuns(s.polylines);
      const near = loose.filter((p) => bboxContainsPoint(box, p, JOIN_TOLERANCE) && passesNear(s, p));
      let best: [Point2D, Point2D] | null = null;
      for (const p of near) {
        for (const q of near) {
          if (dist(p, q) > JOIN_TOLERANCE && (!best || dist(p, q) > dist(best[0], best[1]))) best = [p, q];
        }
      }
      if (best && dist(best[0], best[1]) >= MIN_STRETCH_SHARE * ends.length) bridges.set(s.id, { ...s, styleKey: sizeStyleKeys[0], polylines: [{ points: stretchBetween(s, best), closed: false }] });
    }
    if (bridges.size > 0) {
      // Try them as part of the size: the ones that end up in an outline are the edge it was missing.
      // Only the pieces they close are new, or the whole of one cut short at a line inside it. The
      // other pieces that closed without them stay as they were, as trying again with more lines
      // can come out differently (a piece taking another's line).
      const closed = detectPieces(strokes.map((s) => bridges.get(s.id) ?? s), sizeStyleKeys, options);
      const overlapsFound = (p: DetectedPiece) =>
        first.pieces.some((f) => pointInPolygon(polygonCentroid(p.boundary.points), f.boundary.points) || pointInPolygon(polygonCentroid(f.boundary.points), p.boundary.points));
      const closedByEdge = closed.pieces.filter((p) => p.outlines.some((l) => l.strokeIds.some((id) => bridges.has(id))));
      // One with no line of its own is a strip beside a piece already found, up to another size's line.
      const inFound = new Set(first.pieces.flatMap((p) => p.outlines.flatMap((l) => l.strokeIds)));
      const hasOwnLine = (p: DetectedPiece) => p.boundary.strokeIds.some((id) => !bridges.has(id) && !inFound.has(id));
      const added = closedByEdge.filter((p) => !overlapsFound(p) && hasOwnLine(p));
      const used = new Set(closed.pieces.flatMap((p) => p.outlines.flatMap((l) => l.strokeIds)));
      for (const id of bridges.keys()) if (used.has(id)) sharedEdgeIds.push(id);
      // Both sides of a piece cut short carry on past it. A whole piece's don't, and another size's
      // line beside it isn't more of it.
      const fuller = closedByEdge.filter((whole) =>
        first.pieces.some((p) => isCutShort(p, whole, options.loop.overlapTolerance) && placesCarriedPast(p, first.openChains, options).length >= 2),
      );
      pieces = [...withWholePieces(first.pieces, fuller, options.loop.overlapTolerance), ...added];
    }
  }
  // A piece whose lines carry on past it was closed by a line inside it, as the rest has too wide a
  // gap to close: tried again across wider gaps, with the size's own lines only.
  if (pieces.some((p) => placesCarriedPast(p, first.openChains, options).length > 0)) {
    const wide = { ...options, loop: { ...options.loop, closeTolerance: WIDE_GAP * options.loop.closeTolerance } };
    pieces = withWholePieces(pieces, detectPieces(strokes, sizeStyleKeys, wide).pieces, options.loop.overlapTolerance);
  }
  return { pieces, sharedEdgeIds, openChains: first.openChains };
}

/**
 * The same, with the piece under one that was closed by itself: a panel drawn over a front shares
 * its side and hem, which are followed round the panel, so the front is left open. It closes with
 * the panel's own edge left out.
 */
function closeOverlapping(strokes: readonly Stroke[], sizeStyleKeys: readonly string[], options: PieceOptions) {
  const closed = closePieces(strokes, sizeStyleKeys, options);
  const tolerance = options.loop.overlapTolerance;
  const pieces = [...closed.pieces];
  const sharedEdgeIds = new Set(closed.sharedEdgeIds);
  for (const part of closed.pieces) {
    if (placesCarriedPast(part, closed.openChains, options).length === 0 || closed.pieces.some((p) => isCutShort(part, p, tolerance))) continue;
    const ids = [...new Set(part.boundary.strokeIds)];
    if (ids.length < 2) continue;
    for (const id of ids) {
      const without = closePieces(strokes.filter((s) => s.id !== id), sizeStyleKeys, options);
      const whole = without.pieces.find((p) => isCutShort(part, p, tolerance) && isDrawnOver(part, p, tolerance));
      if (!whole || pieces.some((p) => isSamePiece(p, whole, tolerance)) || closed.pieces.some((p) => p !== part && isCutShort(p, whole, tolerance))) continue;
      pieces.push(whole);
      for (const edge of without.sharedEdgeIds) if (whole.boundary.strokeIds.includes(edge)) sharedEdgeIds.add(edge);
      break;
    }
  }
  return { pieces, sharedEdgeIds: [...sharedEdgeIds] };
}

/**
 * The fold marks, grainlines and shared edges to keep when only the lines in `sizeStyleKeys` are
 * shown. The pieces are worked out from the size's own lines, so other sizes can't get in the way,
 * and a shared edge counts only if adding it to those lines closes a piece's outline.
 */
export function findExtrasToKeep(
  strokes: readonly Stroke[],
  sizeStyleKeys: readonly string[],
  options: PieceOptions = DEFAULT_PIECE_OPTIONS,
): ExtrasToKeep {
  const sizeKeys = new Set(sizeStyleKeys);
  const foldMarkIds = strokes.filter(isFoldMark).map((s) => s.id);
  const { pieces, sharedEdgeIds } = closeOverlapping(strokes, sizeStyleKeys, options);

  // Fold marks are lines inside a piece too, but they aren't its grainline.
  const outlineIds = new Set([...pieces.flatMap((p) => p.outlines.flatMap((l) => l.strokeIds)), ...foldMarkIds]);
  // The size's own lines (and the edges that close it): a grainline doesn't cross any of them.
  const sizeSegments: [Point2D, Point2D][] = strokes
    .filter((s) => sizeKeys.has(s.styleKey) || sharedEdgeIds.includes(s.id))
    .flatMap((s) => s.polylines.flatMap((run) => run.points.slice(1).map((p, i): [Point2D, Point2D] => [run.points[i], p])));
  const grainlineIds = new Set<string>();
  const grainlineReport: string[] = [];
  for (const piece of pieces) {
    const { bbox } = piece.boundary;
    const clearance = GRAINLINE_CLEARANCE * Math.hypot(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
    const candidates = findGrainlineCandidates(piece, strokes, [], outlineIds).filter((c) => {
      const near = Math.min(distanceToPolygon(c.start, piece.boundary.points), distanceToPolygon(c.end, piece.boundary.points)) < clearance;
      // Segments can only cross where their boxes overlap.
      const [x0, x1] = c.start.x < c.end.x ? [c.start.x, c.end.x] : [c.end.x, c.start.x];
      const [y0, y1] = c.start.y < c.end.y ? [c.start.y, c.end.y] : [c.end.y, c.start.y];
      const crosses = sizeSegments.some(
        ([p, q]) =>
          Math.max(p.x, q.x) >= x0 && Math.min(p.x, q.x) <= x1 && Math.max(p.y, q.y) >= y0 && Math.min(p.y, q.y) <= y1 && segmentsCross(c.start, c.end, p, q),
      );
      grainlineReport.push(
        `${c.strokeId} score ${c.score.toFixed(2)} length ${Math.round(dist(c.start, c.end))} arrows ${c.arrows} piece ${pieces.indexOf(piece)}: ${near ? "too near the edge" : crosses ? "crosses the size" : "ok"}`,
      );
      return !near && !crosses;
    });
    const best = pickGrainline(candidates);
    if (!best) continue;
    for (const id of [best.strokeId, ...(best.extraStrokeIds ?? []), ...best.arrowStrokeIds]) grainlineIds.add(id);
  }
  return { pieceCount: pieces.length, pieces, foldMarkIds, grainlineIds: [...grainlineIds], grainlineReport, sharedEdgeIds };
}

/**
 * What to keep along with a size. When someone picks the lines of one size and shows only those,
 * the grainlines, the fold marks and the edges every size shares go with it, even when they're
 * drawn in another size's style. Text is kept by the caller: it has no lines to sort.
 */
import { findGrainlineCandidates, pickGrainline } from "./annotations";
import { DEFAULT_PIECE_OPTIONS, detectPieces, type DetectedPiece, type PieceOptions } from "./pieces";
import { bboxContainsPoint, bboxOfRuns, distanceToPolygon, pointInPolygon, pointToSegment, polygonCentroid, polylineLength } from "./polygon";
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
  const foldMarks = new Set(foldMarkIds);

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
      if (sizeKeys.has(s.styleKey) || foldMarks.has(s.id)) continue;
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
      if (best && dist(best[0], best[1]) >= MIN_STRETCH_SHARE * ends.length) bridges.set(s.id, { ...s, styleKey: sizeStyleKeys[0], polylines: [{ points: best, closed: false }] });
    }
    if (bridges.size > 0) {
      // Try them as part of the size: the ones that end up in an outline are the edge it was missing.
      // Only the pieces they close are new. The pieces that closed without them stay as they were,
      // as trying again with more lines can come out differently (a piece taking another's line).
      const closed = detectPieces(strokes.map((s) => bridges.get(s.id) ?? s), sizeStyleKeys, options);
      const overlapsFound = (p: DetectedPiece) =>
        first.pieces.some((f) => pointInPolygon(polygonCentroid(p.boundary.points), f.boundary.points) || pointInPolygon(polygonCentroid(f.boundary.points), p.boundary.points));
      const added = closed.pieces.filter((p) => p.outlines.some((l) => l.strokeIds.some((id) => bridges.has(id))) && !overlapsFound(p));
      const used = new Set(closed.pieces.flatMap((p) => p.outlines.flatMap((l) => l.strokeIds)));
      for (const id of bridges.keys()) if (used.has(id)) sharedEdgeIds.push(id);
      pieces = [...first.pieces, ...added];
    }
  }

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

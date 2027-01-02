/**
 * What to keep along with a size. When someone picks the lines of one size and shows only those,
 * the grainlines, the fold marks and the edges every size shares go with it, even when they're
 * drawn in another size's style. Text is kept by the caller: it has no lines to sort.
 */
import { findGrainlineCandidates, pickGrainline } from "./annotations";
import { alongShare, DEFAULT_PIECE_OPTIONS, detectPieces, type DetectedPiece, type PieceOptions } from "./pieces";
import { bboxContainsPoint, bboxesOverlap, bboxOf, bboxOfRuns, distanceToPolygon, pointInPolygon, pointToSegment, polygonArea, polygonCentroid, polylineLength, samplePolyline } from "./polygon";
import { lineOf, pointOn, positionOn, stretchOf, type Line } from "./along";
import { unit, type OpenChain } from "./loops";
import { distanceToLines } from "./near-lines";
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

/** Two lines are one that carries on when they're this near the same way (the cosine of 5 degrees). */
const SAME_WAY = 0.996;

/** The straight lines among these, each with those it carries on into (over the joins of pages, often) as one, from end to end. */
function straightLines(edges: readonly Stroke[], tolerance: number): { points: Point2D[]; parts: Stroke[] }[] {
  const cellOf = (p: Point2D) => [Math.floor(p.x / tolerance), Math.floor(p.y / tolerance)];
  const byEnd = new Map<string, { stroke: Stroke; from: Point2D[] }[]>();
  for (const stroke of edges) {
    const { points } = stroke.polylines[0];
    for (const from of [points, [...points].reverse()]) {
      const key = cellOf(from[0]).join();
      byEnd.set(key, [...(byEnd.get(key) ?? []), { stroke, from }]);
    }
  }
  const way = (points: readonly Point2D[]) => unit(points[points.length - 1].x - points[0].x, points[points.length - 1].y - points[0].y);
  /** Those that are in a line already: another can carry on into them too, but they don't start one. */
  const taken = new Set<string>();
  /** The line that carries on from the end of these points: in the same style if there is one, as each size can draw part of an edge they share. */
  const next = (points: readonly Point2D[], parts: readonly Stroke[]) => {
    let inAnother: { stroke: Stroke; from: Point2D[] } | null = null;
    const [end, along] = [points[points.length - 1], way(points)];
    const [cx, cy] = cellOf(end);
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const other of byEnd.get(`${x},${y}`) ?? []) {
          if (parts.includes(other.stroke) || dist(other.from[0], end) > tolerance) continue;
          const on = way(other.from);
          if (on.x * along.x + on.y * along.y < SAME_WAY) continue;
          if (parts.some((s) => s.styleKey === other.stroke.styleKey)) return other;
          inAnother ??= other;
        }
      }
    }
    return inAnother;
  };
  const lines: { points: Point2D[]; parts: Stroke[] }[] = [];
  for (const stroke of edges) {
    if (taken.has(stroke.id)) continue;
    taken.add(stroke.id);
    const line = { points: [...stroke.polylines[0].points], parts: [stroke] };
    for (let end = 0; end < 2; end++) {
      for (let on = next(line.points, line.parts); on; on = next(line.points, line.parts)) {
        taken.add(on.stroke.id);
        line.points.push(...on.from);
        line.parts.push(on.stroke);
      }
      line.points.reverse();
    }
    lines.push(line);
  }
  return lines;
}

/** Adds the stretch of a line between two places along it, as the parts it's drawn in, each to its stroke (`strokeOf`) by id. */
function addStretch(filled: Map<string, Stroke>, line: Line, parts: readonly Stroke[], from: number, to: number, strokeOf: (part: Stroke) => Stroke = (part) => part) {
  for (const part of parts) {
    const ends = endsOf(part)!;
    const [a, b] = [ends.a, ends.b].map((p) => positionOn(line, p).at).sort((x, y) => x - y);
    const [first, last] = [Math.max(a, from), Math.min(b, to)];
    if (last - first < 1e-6) continue;
    const stroke = strokeOf(part);
    filled.set(stroke.id, { ...stroke, polylines: [...(filled.get(stroke.id)?.polylines ?? []), { points: stretchOf(line, first, last).points, closed: false }] });
  }
}

/**
 * The stretches of other lines that fill gaps in a size's own: where its line runs along a shared one, stops at a loose end, and
 * another of its loose ends is further along. Sizes that share an edge are often drawn in part each, or stop at a page's edge.
 * Each is the shared line, by its id, with only those stretches of it.
 */
function gapsFilled(strokes: readonly Stroke[], sizeKeys: ReadonlySet<string>, loose: readonly Point2D[], own: (p: Point2D) => number, options: PieceOptions): Map<string, Stroke> {
  const { edgeJoin, overlapTolerance } = options.loop;
  const box = bboxOf(loose);
  const straight = strokes.filter((s) => {
    if (sizeKeys.has(s.styleKey) || isFoldMark(s)) return false;
    const ends = endsOf(s);
    if (!ends || ends.length < JOIN_TOLERANCE || ends.length > MAX_WANDER * dist(ends.a, ends.b)) return false;
    const b = bboxOfRuns(s.polylines);
    return b.minX <= box.maxX + JOIN_TOLERANCE && b.maxX >= box.minX - JOIN_TOLERANCE && b.minY <= box.maxY + JOIN_TOLERANCE && b.maxY >= box.minY - JOIN_TOLERANCE;
  });
  const filled = new Map<string, Stroke>();
  for (const { points, parts } of straightLines(straight, edgeJoin)) {
    const reach = bboxOf(points);
    const near = loose.filter((p) => bboxContainsPoint(reach, p, JOIN_TOLERANCE));
    if (near.length < 2) continue;
    const line = lineOf(points, false);
    const at = near.map((p) => positionOn(line, p)).filter((q) => q.distance <= JOIN_TOLERANCE).map((q) => q.at).sort((a, b) => a - b);
    const isOwn = (to: number) => to >= 0 && to <= line.total && own(pointOn(line, to)) <= overlapTolerance;
    for (let i = 0; i + 1 < at.length; i++) {
      const [from, to] = [at[i], at[i + 1]];
      if (to - from <= JOIN_TOLERANCE) continue;
      const steps = Math.ceil((to - from) / JOIN_TOLERANCE);
      if (Array.from({ length: steps - 1 }, (_, k) => from + ((k + 1) * (to - from)) / steps).filter((d) => d - from > JOIN_TOLERANCE && to - d > JOIN_TOLERANCE).some(isOwn)) continue;
      // Most of a line from one loose end to another is a whole edge, as one drawn in one go is (see `closePieces`).
      const isEdge = to - from >= MIN_STRETCH_SHARE * line.total;
      const runsUpTo = isEdge || [1, 2, 3].every((k) => isOwn(from - k * JOIN_TOLERANCE)) || [1, 2, 3].every((k) => isOwn(to + k * JOIN_TOLERANCE));
      if (!runsUpTo) continue;
      addStretch(filled, line, parts, from, to);
    }
  }
  return filled;
}

/** A shared line that turns this sharply (the cosine of 30 degrees) is two edges that meet at a corner... */
const TURNS_AT = 0.866;
/** ...unless it has more corners than this: an outline or a drawing, not the edges of one. */
const MOST_CORNERS = 3;
/** An outline closed round a corner is at least this round (1 is a circle): a strip between two sizes' lines is long and thin. */
const LEAST_ROUND = 0.15;

/** A line in the stretches between its corners, each drawn as a line of its own. */
function edgesOf(stroke: Stroke): Stroke[] {
  const { points } = stroke.polylines[0];
  const corners = points.flatMap((p, i) => {
    if (i === 0 || i === points.length - 1) return [];
    const [a, b] = [unit(p.x - points[i - 1].x, p.y - points[i - 1].y), unit(points[i + 1].x - p.x, points[i + 1].y - p.y)];
    return a.x * b.x + a.y * b.y < TURNS_AT ? [i] : [];
  });
  if (corners.length > MOST_CORNERS) return [];
  const ends = [0, ...corners, points.length - 1];
  return ends.slice(1).map((to, i) => ({ ...stroke, id: `${stroke.id}#${i}`, polylines: [{ points: points.slice(ends[i], to + 1), closed: false }] }));
}

/** Where two lines meet, as how far along each: at the end of one that's on the other, or null. */
function meetingPlace(a: Line, b: Line): { a: number; b: number } | null {
  const ends = [0, a.total].map((at) => ({ a: at, on: positionOn(b, pointOn(a, at)) })).map(({ a: at, on }) => ({ a: at, b: on.at, distance: on.distance }));
  const others = [0, b.total].map((at) => ({ b: at, on: positionOn(a, pointOn(b, at)) })).map(({ b: at, on }) => ({ a: on.at, b: at, distance: on.distance }));
  const best = [...ends, ...others].reduce((x, y) => (y.distance < x.distance ? y : x));
  return best.distance <= JOIN_TOLERANCE ? best : null;
}

/**
 * The stretches of two shared edges that close a size round the corner where they meet (a hem and a centre front, each drawn
 * once), by the lines' ids: its line is open from partway along one to partway along the other. Another size's lines (`allSizes`
 * has every size's style) aren't shared, and would close a strip between the two.
 */
function cornersFilled(strokes: readonly Stroke[], allSizes: ReadonlySet<string>, chains: readonly OpenChain[], options: PieceOptions): Map<string, Stroke> {
  const filled = new Map<string, Stroke>();
  const open = chains.map(({ points }) => points).filter((points) => dist(points[0], points[points.length - 1]) > JOIN_TOLERANCE && polylineLength(points, false) >= options.minPieceSize);
  if (open.length === 0) return filled;
  const byId = new Map(strokes.map((s) => [s.id, s]));
  const reach = bboxOf(open.flat());
  const straight = strokes.flatMap((s) => {
    if (allSizes.has(s.styleKey) || isFoldMark(s) || !endsOf(s) || !bboxesOverlap(bboxOfRuns(s.polylines), reach, JOIN_TOLERANCE)) return [];
    return edgesOf(s).filter((edge) => {
      const { a, b, length } = endsOf(edge)!;
      return length >= JOIN_TOLERANCE && length <= MAX_WANDER * dist(a, b);
    });
  });
  const lines = straightLines(straight, options.loop.edgeJoin).map(({ points, parts }) => ({ line: lineOf(points, false), parts, box: bboxOf(points) }));
  for (const points of open) {
    /** The lines that pass one of its ends, and where. */
    const by = (p: Point2D) =>
      lines.filter(({ box }) => bboxContainsPoint(box, p, JOIN_TOLERANCE)).map((l) => ({ ...l, ...positionOn(l.line, p) })).filter(({ distance }) => distance <= JOIN_TOLERANCE);
    const [starts, ends] = [points[0], points[points.length - 1]].map(by);
    let best: { off: number; stretches: { line: Line; parts: Stroke[]; from: number; to: number }[] } | null = null;
    for (const a of starts) {
      for (const b of ends) {
        const meet = a.line === b.line ? null : meetingPlace(a.line, b.line);
        if (!meet) continue;
        const stretches = [{ ...a, from: a.at, to: meet.a }, { ...b, from: b.at, to: meet.b }];
        // As with one edge (see `closePieces`), most of each line is the stretch that closes the size.
        if (stretches.some(({ line, from, to }) => Math.abs(to - from) < Math.max(JOIN_TOLERANCE, MIN_STRETCH_SHARE * line.total))) continue;
        const off = a.distance + b.distance;
        if (best && best.off <= off) continue;
        const [first, second] = stretches.map(({ line, from, to }) => stretchOf(line, from, to).points);
        const round = [...points, ...second, ...[...first].reverse()];
        if (4 * Math.PI * polygonArea(round) < LEAST_ROUND * polylineLength(round, true) ** 2) continue;
        best = { off, stretches };
      }
    }
    for (const { line, parts, from, to } of best?.stretches ?? []) addStretch(filled, line, parts, Math.min(from, to), Math.max(from, to), (part) => byId.get(part.id.slice(0, part.id.lastIndexOf("#")))!);
  }
  return filled;
}

/** A piece closed by filling gaps is drawn this much in the size's own lines, or it's a strip between those and another size's. */
const MIN_OWN_SHARE = 0.6;

/** A size's pieces, each closed with the edges every size shares where its own lines leave it open, and those edges. */
function closePieces(strokes: readonly Stroke[], sizeStyleKeys: readonly string[], allSizes: ReadonlySet<string>, options: PieceOptions) {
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
    /** How far a place is from the size's own lines, when it's near one. */
    const own = distanceToLines(strokes.filter((s) => sizeKeys.has(s.styleKey)).flatMap((s) => s.polylines.map((l) => (l.closed ? [...l.points, l.points[0]] : l.points))), JOIN_TOLERANCE);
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
    // Try them as part of the size: the ones that end up in an outline are the edge it was missing.
    // Only the pieces they close are new, or the whole of one cut short at a line inside it. The
    // other pieces that closed without them stay as they were, as trying again with more lines
    // can come out differently (a piece taking another's line).
    const tryWith = (lines: ReadonlyMap<string, Stroke>, isItsOwn: (p: DetectedPiece) => boolean = () => true) => {
      const found = pieces;
      const closed = detectPieces(strokes.map((s) => lines.get(s.id) ?? s), sizeStyleKeys, options);
      const overlapsFound = (p: DetectedPiece) =>
        found.some((f) => pointInPolygon(polygonCentroid(p.boundary.points), f.boundary.points) || pointInPolygon(polygonCentroid(f.boundary.points), p.boundary.points));
      const closedByEdge = closed.pieces.filter((p) => p.outlines.some((l) => l.strokeIds.some((id) => lines.has(id))) && isItsOwn(p));
      // One with no line of its own is a strip beside a piece already found, up to another size's line.
      const inFound = new Set(found.flatMap((p) => p.outlines.flatMap((l) => l.strokeIds)));
      const hasOwnLine = (p: DetectedPiece) => p.boundary.strokeIds.some((id) => !lines.has(id) && !inFound.has(id));
      const added = closedByEdge.filter((p) => !overlapsFound(p) && hasOwnLine(p));
      // Both sides of a piece cut short carry on past it. A whole piece's don't, and another size's
      // line beside it isn't more of it.
      const fuller = closedByEdge.filter((whole) =>
        found.some((p) => isCutShort(p, whole, options.loop.overlapTolerance) && placesCarriedPast(p, first.openChains, options).length >= 2),
      );
      pieces = [...withWholePieces(found, fuller, options.loop.overlapTolerance), ...added];
      return { all: closed.pieces, better: [...fuller, ...added] };
    };
    const keep = (from: readonly DetectedPiece[], lines: ReadonlyMap<string, Stroke>) => {
      const used = new Set(from.flatMap((p) => p.outlines.flatMap((l) => l.strokeIds)));
      for (const id of lines.keys()) if (used.has(id) && !sharedEdgeIds.includes(id)) sharedEdgeIds.push(id);
    };
    if (bridges.size > 0) keep(tryWith(bridges).all, bridges);
    // Then what's still open, with the gaps in its lines filled. A line drawn over the size's own isn't an edge it's missing, and
    // following that one instead can lead away from the gap.
    const filled = new Map([...bridges].filter(([, s]) => !samplePolyline(s.polylines[0].points, 16).every((p) => own(p) <= options.loop.overlapTolerance)));
    const gaps = gapsFilled(strokes, sizeKeys, loose, own, options);
    for (const [id, stroke] of gaps) if (!filled.has(id)) filled.set(id, { ...stroke, styleKey: sizeStyleKeys[0] });
    const isItsOwn = ({ boundary: { points } }: DetectedPiece) => {
      const round = samplePolyline([...points, points[0]], 200);
      return round.filter((p) => own(p) <= options.loop.overlapTolerance).length >= MIN_OWN_SHARE * round.length;
    };
    if (gaps.size > 0) keep(tryWith(filled, isItsOwn).better, filled);
    // Then what's open from one shared edge to another, round the corner where they meet.
    const isFound = ({ points }: OpenChain) => pieces.some((p) => samplePolyline(points, 9).slice(1, -1).every((q) => distanceToPolygon(q, p.boundary.points) <= options.loop.overlapTolerance));
    const stillOpen = allSizes.size > 0 ? first.openChains.filter((c) => !isFound(c)) : [];
    const corners = new Map([...cornersFilled(strokes, allSizes, stillOpen, options)].map(([id, s]) => [id, { ...s, styleKey: sizeStyleKeys[0] }] as const));
    if (corners.size > 0) keep(tryWith(corners).better, corners);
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
 * A panel's own edge is drawn in a line at least this much of the way round the panel. Each line tried means finding every piece
 * again, and an outline can have hundreds of tiny ones, each dash drawn as a line.
 */
const OWN_EDGE_SHARE = 0.05;

/**
 * The same, with the piece under one that was closed by itself: a panel drawn over a front shares
 * its side and hem, which are followed round the panel, so the front is left open. It closes with
 * the panel's own edge left out.
 */
function closeOverlapping(strokes: readonly Stroke[], sizeStyleKeys: readonly string[], allSizes: ReadonlySet<string>, options: PieceOptions) {
  const closed = closePieces(strokes, sizeStyleKeys, allSizes, options);
  const tolerance = options.loop.overlapTolerance;
  const pieces = [...closed.pieces];
  const sharedEdgeIds = new Set(closed.sharedEdgeIds);
  const strokeOf = new Map(strokes.map((s) => [s.id, s]));
  const lengthOf = (id: string) => strokeOf.get(id)!.polylines.reduce((sum, l) => sum + polylineLength(l.points, l.closed), 0);
  for (const part of closed.pieces) {
    if (placesCarriedPast(part, closed.openChains, options).length === 0 || closed.pieces.some((p) => isCutShort(part, p, tolerance))) continue;
    const ids = [...new Set(part.boundary.strokeIds)];
    if (ids.length < 2) continue;
    const least = OWN_EDGE_SHARE * polylineLength(part.boundary.points, true);
    for (const id of ids) {
      if (lengthOf(id) < least) continue;
      const without = closePieces(strokes.filter((s) => s.id !== id), sizeStyleKeys, allSizes, options);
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
 * and a shared edge counts only if adding it to those lines closes a piece's outline. Two shared edges that meet at a corner
 * are only looked for given the styles of every size (`allSizes`), as they can't be told from another size's corner without.
 */
export function findExtrasToKeep(
  strokes: readonly Stroke[],
  sizeStyleKeys: readonly string[],
  options: PieceOptions = DEFAULT_PIECE_OPTIONS,
  allSizes: readonly string[] = [],
): ExtrasToKeep {
  const sizeKeys = new Set(sizeStyleKeys);
  const foldMarkIds = strokes.filter(isFoldMark).map((s) => s.id);
  const { pieces, sharedEdgeIds } = closeOverlapping(strokes, sizeStyleKeys, new Set(allSizes), options);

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

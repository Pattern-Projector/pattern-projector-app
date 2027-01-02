/**
 * Finding a pattern's pieces: which line style(s) are the cut lines, which outlines are the same
 * piece in different sizes, and which piece everything else (text, markings) belongs to.
 */
import { closeAlongLoop, DEFAULT_LOOP_OPTIONS, scaleLoopOptions, type Loop, type LoopOptions, type OpenChain } from "./loops";
import { loopsAtCrossings } from "./crossings";
import { findOutlines } from "./outline-network";
import { bboxOf, bboxContainsPoint, distanceToPolygon, fractionInside, pointInPolygon, polygonArea, polygonCentroid, polylineLength, samplePolyline, type BBox } from "./polygon";
import type { Point2D, Stroke } from "./types";

export interface StyleInfo {
  key: string;
  dashed: boolean;
  /**
   * How long one run of the dash pattern is, in drawing units (the longest, where the dashes of one
   * line differ from path to path). Lines in dashes stop and start in a corner's gap, up to this far apart.
   */
  dashPeriod?: number;
  /** Whether its lines' dashes aren't all about as long: several sizes can be drawn in it. */
  mixedDashes?: boolean;
}

export interface PieceOptions {
  loop: LoopOptions;
  /** Outlines smaller than this (in square units) aren't pieces: notch boxes, small marks. */
  minPieceArea: number;
  /** ...or whose longer side is shorter than this: grid squares, small test squares, notch boxes. */
  minPieceSize: number;
  /** The shorter side of the smallest page printed on: two matching upright outlines smaller than this can be pieces. */
  minPageSide: number;
  /** Two outlines are the same piece in different sizes if the smaller is at least this much of the larger. */
  sizeAreaRatio: number;
  /** ...or their boxes overlap at least this much (intersection over union). */
  sizeOverlapRatio: number;
  /**
   * Close a dashed line's outlines across the usual gaps first, and across wide ones only in what's left: a gap as
   * wide as a long dash can reach the next piece. For lines that are all one size's.
   */
  smallGapsFirst?: boolean;
}

/**
 * In points (1/72 in): the smallest piece is about 1 in², and 1.5 in along its longer side. The
 * smallest page is a letter or A4 sheet, less its margins: 6.5 in.
 */
export const DEFAULT_PIECE_OPTIONS: PieceOptions = {
  loop: DEFAULT_LOOP_OPTIONS,
  minPieceArea: 72 * 72,
  minPieceSize: 1.5 * 72,
  minPageSide: 6.5 * 72,
  sizeAreaRatio: 0.6,
  sizeOverlapRatio: 0.75,
};

export function scalePieceOptions(o: PieceOptions, k: number): PieceOptions {
  return {
    loop: scaleLoopOptions(o.loop, k),
    minPieceArea: o.minPieceArea * k * k,
    minPieceSize: o.minPieceSize * k,
    minPageSide: o.minPageSide * k,
    sizeAreaRatio: o.sizeAreaRatio,
    sizeOverlapRatio: o.sizeOverlapRatio,
  };
}

export interface DetectedPiece {
  id: string;
  /** The outermost outline: everything inside it belongs to the piece. */
  boundary: Loop;
  /** Every size's outline (the boundary included), largest first. */
  outlines: Loop[];
  /** Set when the piece sits inside another piece (a pocket drawn on a front, say). */
  parentId?: string;
  /** The stitching line, when it's drawn inside the cut line (seam allowance included). */
  stitchLine?: Loop;
}

export interface PieceDetection {
  pieces: DetectedPiece[];
  /** Cut lines that never closed into an outline. */
  openChains: OpenChain[];
}

function bboxIoU(a: BBox, b: BBox): number {
  const ix = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const iy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const inter = ix * iy;
  const areaA = (a.maxX - a.minX) * (a.maxY - a.minY);
  const areaB = (b.maxX - b.minX) * (b.maxY - b.minY);
  const union = areaA + areaB - inter;
  return union > 0 ? inter / union : 0;
}

/** Whether two outlines (of different styles) look like the same piece in two sizes. */
function isSamePieceOtherSize(a: Loop, b: Loop, options: PieceOptions = DEFAULT_PIECE_OPTIONS): boolean {
  const [big, small] = a.area >= b.area ? [a, b] : [b, a];
  if (big.area <= 0) return false;
  if (bboxIoU(big.bbox, small.bbox) >= options.sizeOverlapRatio) return true;
  const c = polygonCentroid(small.points);
  return small.area / big.area >= options.sizeAreaRatio && bboxContainsPoint(big.bbox, c) && pointInPolygon(c, big.points);
}

/**
 * Whether one outline lies inside another, touching it in places (a stitching line along a fold).
 * Its outline is looked at, not its centre, which can be in a dart.
 */
function isInside(inner: Loop, outer: Loop, tolerance: number): boolean {
  const b = outer.bbox;
  if (inner.bbox.minX < b.minX - tolerance || inner.bbox.minY < b.minY - tolerance) return false;
  if (inner.bbox.maxX > b.maxX + tolerance || inner.bbox.maxY > b.maxY + tolerance) return false;
  const pts = samplePolyline([...inner.points, inner.points[0]], 64);
  const inside = pts.filter((pt) => pointInPolygon(pt, outer.points) || distanceToPolygon(pt, outer.points) <= tolerance);
  return inside.length >= pts.length * 0.95;
}

/** A piece with this much of its outline along bigger pieces' outlines is a leftover between them. */
const LEFTOVER_SHARE = 0.6;
/** For an outline drawn as one closed line, which is a piece of its own (a front on a back it shares its sides with): with this much, it's the bigger one drawn again. */
const DRAWN_AGAIN_SHARE = 0.95;
/** An outline and a closed line this close in area can be the same. */
const SAME_AREA = 0.98;

/** How much of an outline (as a share of points round it) lies along any of the others. */
export function alongShare(l: Loop, others: readonly Loop[], tolerance: number): number {
  const pts = samplePolyline([...l.points, l.points[0]], 64);
  const along = pts.filter((pt) => others.some((o) => distanceToPolygon(pt, o.points) <= tolerance));
  return along.length / pts.length;
}

/** Whether an outline goes all the way round a closed line, and nowhere else. */
function followsLine(l: Loop, line: readonly Point2D[], tolerance: number): boolean {
  const area = polygonArea(line);
  if (Math.min(area, l.area) < SAME_AREA * Math.max(area, l.area)) return false;
  return samplePolyline([...l.points, l.points[0]], 64).every((pt) => distanceToPolygon(pt, line) <= tolerance);
}

/** Whether an outline is big enough to be a piece. */
function isPieceSized(l: Loop, options: PieceOptions): boolean {
  const longer = Math.max(l.bbox.maxX - l.bbox.minX, l.bbox.maxY - l.bbox.minY);
  return l.area >= options.minPieceArea && longer >= options.minPieceSize;
}

/** Whether a new outline is only part of one already found (a line drawn across a piece). */
function isWithinFound(l: Loop, found: readonly Loop[]): boolean {
  const c = polygonCentroid(l.points);
  return found.some((f) => f.area > l.area && bboxContainsPoint(f.bbox, c) && pointInPolygon(c, f.points));
}

/**
 * Outlines from open lines that cross instead of meeting: sides that run on past a corner, or a
 * fold line drawn across them. `keep` says which are pieces. Returns them and the lines left open.
 */
function closeAtCrossings(
  chains: OpenChain[],
  found: readonly Loop[],
  options: PieceOptions,
  keep: (l: Loop, lengths: Map<number, number>) => boolean = () => true,
): { loops: Loop[]; open: OpenChain[] } {
  const loops: Loop[] = [];
  const used = new Set<number>();
  for (const { loop, lengths } of loopsAtCrossings(chains, options.loop.crossingSlack)) {
    if (!isPieceSized(loop, options) || isWithinFound(loop, found) || !keep(loop, lengths)) continue;
    loops.push(loop);
    for (const c of lengths.keys()) used.add(c);
  }
  return { loops, open: chains.filter((_, i) => !used.has(i)) };
}

/** A line in dashes can stop short of where the next one starts by a little more than one run of its dash pattern. */
const DASH_GAP_REACH = 1.25;
/** A gap wider than the usual that takes up this much of an outline's width isn't a corner: the line has jumped across to its neighbour. */
const MAX_GAP_SHARE_OF_WIDTH = 0.4;

/**
 * The options for a style drawn in dashes: a gap in its line, at a corner or along a side, can be
 * as long as one run of its dash pattern (a corner drawn in long dashes has long gaps). Null when
 * that is no wider than the usual.
 */
function dashOptions(options: PieceOptions, style: StyleInfo | undefined): PieceOptions | null {
  const period = style?.dashed ? (style.dashPeriod ?? 0) * DASH_GAP_REACH : 0;
  const { gapTolerance, cornerGapTolerance } = options.loop;
  if (period <= Math.min(gapTolerance, cornerGapTolerance)) return null;
  return { ...options, loop: { ...options.loop, gapTolerance: Math.max(gapTolerance, period), cornerGapTolerance: Math.max(cornerGapTolerance, period) } };
}

/**
 * The outlines in the strokes of one style, closing up what's nearly closed. A style drawn in long
 * dashes closes across the wider gaps its dashes leave at corners. Sizes drawn side by side in one
 * style are close enough for that to join them up into thin slivers between them, so an outline
 * that a wide gap spans a good part of the width of isn't taken.
 */
function loopsForStyle(strokes: readonly Stroke[], options: PieceOptions, style?: StyleInfo) {
  const wide = dashOptions(options, style);
  const near = wide && options.smallGapsFirst ? withoutPages(findOutlines(strokes, options.loop).loops.filter((l) => isPieceSized(l, options)), options) : [];
  const closed = new Set(near.flatMap((l) => l.strokeIds));
  const { loops, openChains } = findOutlines(closed.size > 0 ? strokes.filter((s) => !closed.has(s.id)) : strokes, (wide ?? options).loop);
  const usual = options.loop.cornerGapTolerance;
  const isSliver = (l: Loop) => {
    const width = (2 * l.area) / polylineLength(l.points, true);
    return l.bridgedGaps.some((g) => g.length > usual && g.length >= MAX_GAP_SHARE_OF_WIDTH * width);
  };
  // Nor are pages.
  return { loops: [...near, ...withoutPages(loops.filter((l) => isPieceSized(l, options) && !(wide && isSliver(l))), options)], openChains };
}

/**
 * Finds the outlines of the pieces drawn with the given cut line styles. Outlines of different
 * styles that are the same piece in different sizes are grouped into one piece.
 */
export function detectPieces(
  strokes: readonly Stroke[],
  cutStyleKeys: readonly string[],
  options: PieceOptions = DEFAULT_PIECE_OPTIONS,
  styleInfo: readonly StyleInfo[] = [],
): PieceDetection {
  const chosen = new Set(cutStyleKeys);
  const byStyle = new Map<string, Stroke[]>();
  for (const s of strokes) {
    if (!chosen.has(s.styleKey)) continue;
    const list = byStyle.get(s.styleKey);
    if (list) list.push(s);
    else byStyle.set(s.styleKey, [s]);
  }

  // Each style on its own first, so sizes don't run into each other where they cross.
  const loops: Loop[] = [];
  let leftover: OpenChain[] = [];
  const infoOf = new Map(styleInfo.map((st) => [st.key, st]));
  for (const [key, list] of byStyle) {
    const r = loopsForStyle(list, options, infoOf.get(key));
    // One at a time: a pattern can have more lines than a call can take arguments.
    for (const l of r.loops) loops.push(l);
    for (const c of r.openChains) leftover.push(c);
  }
  // Then what's left of all of them together: sizes often share a stretch (a fold, a centre front).
  if (leftover.length > 0 && byStyle.size > 1) {
    const pooled = findOutlines(
      leftover.map((c, i) => ({
        id: `chain${i}`,
        styleKey: c.styleKeys[0],
        polylines: [{ points: c.points, closed: false }],
      })),
      options.loop,
    );
    // Only outlines of their own: not a strip between sizes inside a piece already found.
    const own = pooled.loops.filter((l) => isPieceSized(l, options) && !isWithinFound(l, loops));
    for (const l of own) {
      const src = l.strokeIds.map((id) => leftover[Number(id.slice(5))]);
      loops.push({
        ...l,
        strokeIds: [...new Set(src.flatMap((c) => c.strokeIds))],
        styleKeys: [...new Set(src.flatMap((c) => c.styleKeys))],
        // They name the lines put together here, not the pattern's.
        runs: undefined,
      });
    }
    const usedChains = new Set(own.flatMap((l) => l.strokeIds));
    leftover = leftover.filter((_, i) => !usedChains.has(`chain${i}`));
  }
  // Still open with both ends on another style's outline: closed along it (a shared fold line).
  if (leftover.length > 0 && loops.length > 0) {
    leftover = leftover.filter((chain) => {
      const host = loops
        .filter((l) => !chain.styleKeys.some((k) => l.styleKeys.includes(k)))
        .map((l) => closeAlongLoop(chain, l, options.loop))
        .filter((l): l is Loop => !!l && isPieceSized(l, options))
        .sort((x, y) => x.area - y.area)[0];
      if (!host) return true;
      loops.push(host);
      return false;
    });
  }
  // Still open: lines that cross instead of meeting at a corner.
  if (leftover.length > 1) {
    const crossed = closeAtCrossings(leftover, loops, options);
    for (const l of crossed.loops) loops.push(l);
    leftover = crossed.open;
  }

  // Group sizes: largest first, joined only with outlines of styles not already in the group.
  loops.sort((a, b) => b.area - a.area);
  const parent = loops.map((_, i) => i);
  const styles = loops.map((l) => new Set(l.styleKeys));
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let i = 0; i < loops.length; i++) {
    for (let j = i + 1; j < loops.length; j++) {
      const ri = find(i);
      const rj = find(j);
      if (ri === rj) continue;
      if ([...styles[rj]].some((k) => styles[ri].has(k))) continue;
      if (!isSamePieceOtherSize(loops[i], loops[j], options)) continue;
      parent[rj] = ri;
      for (const k of styles[rj]) styles[ri].add(k);
    }
  }

  const groups = new Map<number, Loop[]>();
  loops.forEach((l, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(l);
    else groups.set(r, [l]);
  });
  return { pieces: piecesOfGroups([...groups.values()], strokes, options), openChains: leftover };
}

/** The pieces, in reading order, from each one's outlines in every size, largest first: with the ones inside others, and without what's left over between them. */
function piecesOfGroups(groups: readonly Loop[][], strokes: readonly Stroke[], options: PieceOptions): DetectedPiece[] {
  const pieces: DetectedPiece[] = groups.map((outlines, i) => ({
    id: `piece${i + 1}`,
    boundary: outlines[0],
    outlines,
  }));

  // A piece inside another piece's outline.
  for (const p of pieces) {
    let best: DetectedPiece | null = null;
    for (const q of pieces) {
      if (q === p || q.boundary.area <= p.boundary.area) continue;
      if (best && q.boundary.area >= best.boundary.area) continue;
      if (isInside(p.boundary, q.boundary, options.loop.overlapTolerance)) best = q;
    }
    if (best) p.parentId = best.id;
  }
  // An outline that runs mostly along bigger pieces' outlines is a leftover between them (a strip
  // between two sizes' lines, a sliver by a dart), not a piece of its own like a pocket. One drawn
  // as a single closed line isn't between lines.
  const closedLines = new Map(strokes.flatMap((s) => (s.polylines.length === 1 && s.polylines[0].closed ? [[s.id, s.polylines[0].points] as const] : [])));
  const isOneClosedLine = (l: Loop) => l.strokeIds.some((id) => closedLines.has(id) && followsLine(l, closedLines.get(id)!, options.loop.overlapTolerance));
  const bySize = [...pieces].sort((a, b) => b.boundary.area - a.boundary.area);
  const overlaps = (a: BBox, b: BBox) => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
  const kept = pieces.filter((p) => {
    const bigger = bySize.filter((q) => q !== p && q.boundary.area > p.boundary.area && overlaps(q.boundary.bbox, p.boundary.bbox));
    const lines = bigger.flatMap((q) => q.outlines);
    return lines.length === 0 || alongShare(p.boundary, lines, options.loop.overlapTolerance) < (isOneClosedLine(p.boundary) ? DRAWN_AGAIN_SHARE : LEFTOVER_SHARE);
  });
  pieces.length = 0;
  for (const p of kept) pieces.push(p);

  // Reading order: top to bottom, left to right (rows about a piece's height apart).
  pieces.sort((a, b) => {
    const rowH = Math.min(a.boundary.bbox.maxY - a.boundary.bbox.minY, b.boundary.bbox.maxY - b.boundary.bbox.minY) / 2;
    if (Math.abs(a.boundary.bbox.minY - b.boundary.bbox.minY) > rowH) return a.boundary.bbox.minY - b.boundary.bbox.minY;
    return a.boundary.bbox.minX - b.boundary.bbox.minX;
  });

  return pieces;
}

/**
 * The pieces, with one that's another in a different size joined to it when every line of one is in the other: sizes in one
 * style that run along the same line. A line goes to one piece, so as two pieces one would be left with no outline. Only
 * pieces with one outline each: otherwise their styles have told the sizes apart. Not for looking for one size's outlines.
 */
export function joinSizesOfOneLine(pieces: readonly DetectedPiece[], options: PieceOptions = DEFAULT_PIECE_OPTIONS): DetectedPiece[] {
  const hasLinesOf = (a: Loop, b: Loop) => b.strokeIds.every((id) => a.strokeIds.includes(id));
  // Each joined piece's outlines, by the id of the largest, and which one each of the others went to.
  const outlinesOf = new Map<string, Loop[]>();
  const joinedTo = new Map<string, string>();
  for (const { id, boundary } of pieces.filter((p) => p.outlines.length === 1).sort((a, b) => b.boundary.area - a.boundary.area)) {
    const isSize = (l: Loop) => (hasLinesOf(l, boundary) || hasLinesOf(boundary, l)) && isSamePieceOtherSize(l, boundary, options);
    const larger = [...outlinesOf].find(([, outlines]) => outlines.some(isSize));
    if (larger) {
      larger[1].push(boundary);
      joinedTo.set(id, larger[0]);
    } else outlinesOf.set(id, [boundary]);
  }
  return pieces
    .filter((p) => !joinedTo.has(p.id))
    .map((p) => ({ ...p, outlines: outlinesOf.get(p.id) ?? p.outlines, ...(p.parentId ? { parentId: joinedTo.get(p.parentId) ?? p.parentId } : {}) }));
}

/** At least this share of the pieces come in two or more sizes, or what they were told apart by isn't sizes. */
const IN_SIZES_SHARE = 0.5;

/**
 * The pieces from outlines found one size at a time and grouped (see `sizeOutlines`), with those found by line style that
 * aren't one of them. A size that was found apart joins the piece it's over. Null when most have only one size.
 */
export function piecesInSizes(
  found: readonly { outlines: readonly { size: number; loop: Loop }[] }[],
  strokes: readonly Stroke[],
  sizeLines: ReadonlySet<string>,
  byStyle: PieceDetection,
  options: PieceOptions = DEFAULT_PIECE_OPTIONS,
): PieceDetection | null {
  let groups = found.map((p) => [...p.outlines]).sort((a, b) => b.length - a.length);
  for (let before = 0; before !== groups.length; ) {
    before = groups.length;
    const joined: typeof groups = [];
    for (const own of groups) {
      const piece = joined.find((g) => !g.some((o) => own.some((q) => q.size === o.size)) && g.some((o) => own.some((q) => isSamePieceOtherSize(o.loop, q.loop, options))));
      if (piece) piece.push(...own);
      else joined.push(own);
    }
    groups = joined;
  }
  const loops = groups.map((g) => g.map((o) => o.loop).sort((a, b) => b.area - a.area));
  const pieces = piecesOfGroups(loops, strokes, options);
  if (pieces.length === 0 || pieces.filter((p) => p.outlines.length > 1).length < IN_SIZES_SHARE * pieces.length) return null;
  return { pieces: withPiecesByStyle(pieces, byStyle, sizeLines, options), openChains: byStyle.openChains };
}

/**
 * The pieces of a pattern with a layer for each size: each size's lines are put together on their
 * own, whatever they're drawn in, so sizes in much the same dashes don't run into each other.
 * `byStyle` is what was found by line style: a piece drawn in one size, on some other layer, is
 * kept from it. Null when fewer than two of the layers have lines.
 */
export function detectPiecesByLayer(
  strokes: readonly Stroke[],
  sizeLayers: readonly string[],
  byStyle: PieceDetection,
  options: PieceOptions = DEFAULT_PIECE_OPTIONS,
): PieceDetection | null {
  const sizes = new Set(sizeLayers);
  const sized = strokes.filter((s) => s.layer !== undefined && sizes.has(s.layer));
  const layers = new Map<string, StyleInfo>();
  for (const { layer, dashPeriod = 0 } of sized) {
    const longest = Math.max(dashPeriod, layers.get(layer!)?.dashPeriod ?? 0);
    layers.set(layer!, { key: layer!, dashed: longest > 0, dashPeriod: longest });
  }
  if (layers.size < 2) return null;
  const found = detectPieces(sized.map((s) => ({ ...s, styleKey: s.layer! })), [...layers.keys()], { ...options, smallGapsFirst: true }, [...layers.values()]);
  if (found.pieces.length === 0) return null;

  // Back to the styles the lines are drawn in.
  const styleOf = new Map(sized.map((s) => [s.id, s.styleKey]));
  const drawnIn = (l: Loop): Loop => ({ ...l, styleKeys: [...new Set(l.strokeIds.map((id) => styleOf.get(id)!))] });
  const pieces = found.pieces.map((p): DetectedPiece => {
    const outlines = p.outlines.map(drawnIn);
    return { ...p, outlines, boundary: outlines[p.outlines.indexOf(p.boundary)] };
  });
  return { pieces: withPiecesByStyle(pieces, byStyle, new Set(styleOf.keys()), options), openChains: found.openChains };
}

/** Pieces found by their sizes, whose lines are `sizeLines`, with those found by line style that aren't one of them. */
function withPiecesByStyle(pieces: readonly DetectedPiece[], byStyle: PieceDetection, sizeLines: ReadonlySet<string>, options: PieceOptions): DetectedPiece[] {
  // The rest: not one in the sizes' own lines, which has been looked for better here, unless it's somewhere nothing was found.
  const outlines = pieces.flatMap((p) => p.outlines);
  const isOfSizes = (p: DetectedPiece) => p.boundary.strokeIds.filter((id) => sizeLines.has(id)).length * 2 >= p.boundary.strokeIds.length;
  const isFound = (p: DetectedPiece) => outlines.some((l) => isSamePieceOtherSize(l, p.boundary, options)) || (isOfSizes(p) && isWithinFound(p.boundary, outlines));
  const rest = byStyle.pieces.filter((p) => !isFound(p));
  const kept = new Set(rest.map((p) => p.id));
  const restId = (id: string) => `${id}-by-style`;
  const parentOf = (p: DetectedPiece) =>
    p.parentId && kept.has(p.parentId)
      ? restId(p.parentId)
      : pieces.filter((q) => isInside(p.boundary, q.boundary, options.loop.overlapTolerance)).sort((a, b) => a.boundary.area - b.boundary.area)[0]?.id;
  return [...pieces, ...rest.map((p) => ({ ...p, id: restId(p.id), parentId: parentOf(p) }))];
}

interface CutStyleGuess {
  /** The most likely cut line style first; any others are other sizes. Empty when nothing closes. */
  styleKeys: string[];
  /** How sure (0 to 1): the share of the main style's line length that went into outlines. */
  confidence: number;
}

/**
 * Whether an outline runs across and down the drawing all the way round (nearly all its length):
 * a page border or a grid of them, which may have a crop mark or two across a corner.
 */
function isUpright(l: Loop): boolean {
  let along = 0;
  let total = 0;
  const n = l.points.length;
  for (let i = 0; i < n; i++) {
    const a = l.points[i];
    const b = l.points[(i + 1) % n];
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const len = Math.hypot(dx, dy);
    total += len;
    if (Math.min(dx, dy) <= UPRIGHT_SLANT * len) along += len;
  }
  return total > 0 && along >= UPRIGHT_SHARE * total;
}

/** A segment this little off across or down (as a share of its length) runs across or down. */
const UPRIGHT_SLANT = 0.01;
/** ...and this much of an outline's length runs across or down for it to be upright. */
const UPRIGHT_SHARE = 0.9;
/** A page is at most this many times as long as it is wide; a facing or a band can be much longer. */
const MAX_PAGE_RATIO = 3;
/** Two outlines this close in width and height (as a share) are the same size. */
const SAME_SIZE = 0.02;

/** Whether one outline lies mostly over another: one piece in two sizes, or a line drawn again. Pages lie side by side. */
function isOver(a: Loop, b: Loop): boolean {
  return bboxContainsPoint(a.bbox, bboxCentre(b.bbox)) && bboxContainsPoint(b.bbox, bboxCentre(a.bbox));
}

const bboxCentre = (b: BBox): Point2D => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });

/**
 * A style's outlines less any that are pages, not pieces: upright outlines all the same size (the
 * border printed on each page, or the squares of the grid a pattern is drawn on). Three alike side
 * by side are a grid; two only if they're the size and shape of a page (two pieces can be the same
 * rectangle, like a pair of facings). Outlines over each other count once. The pages at the ends
 * of a row or column can be a little wider or taller than the rest: they line up with a page.
 */
function withoutPages(loops: readonly Loop[], options: PieceOptions): Loop[] {
  const upright = loops.filter(isUpright);
  const w = (l: Loop) => l.bbox.maxX - l.bbox.minX;
  const h = (l: Loop) => l.bbox.maxY - l.bbox.minY;
  const near = (a: number, b: number) => Math.abs(a - b) <= SAME_SIZE * Math.max(a, b);
  const isPageSized = (l: Loop) => Math.min(w(l), h(l)) >= options.minPageSide;
  const isPageShaped = (l: Loop) => isPageSized(l) && Math.max(w(l), h(l)) <= MAX_PAGE_RATIO * Math.min(w(l), h(l));
  const same = (a: number, b: number) => Math.abs(a - b) <= options.loop.pageLine;
  const linesUp = (a: BBox, b: BBox) => (same(a.minY, b.minY) && same(a.maxY, b.maxY)) || (same(a.minX, b.minX) && same(a.maxX, b.maxX));
  const pages = new Set<Loop>();
  for (const a of upright) {
    if (pages.has(a)) continue;
    const alike = upright.filter((b) => near(w(a), w(b)) && near(h(a), h(b)));
    const places: Loop[] = [];
    for (const b of alike) if (!places.some((p) => isOver(p, b))) places.push(b);
    if (places.length >= 3 || (places.length === 2 && isPageShaped(a))) for (const b of alike) pages.add(b);
  }
  const inGrid = [...pages].filter(isPageSized);
  for (const l of upright) if (isPageSized(l) && inGrid.some((p) => linesUp(l.bbox, p.bbox))) pages.add(l);
  return pages.size === 0 ? [...loops] : loops.filter((l) => !pages.has(l));
}

/** This many dashed styles that draw the same piece are its sizes, though the likeliest cut line isn't one of them. */
const DASHED_SIZES_AT_LEAST = 3;

/**
 * Guesses the cut line style(s): the style whose lines close into the most (and largest) outlines,
 * then the styles whose outlines are mostly the same pieces in other sizes. Dashed styles aren't
 * taken as other sizes of a solid cut line (they're usually stitching lines), unless `dashedSizes`:
 * a pattern can draw its sizes in solid, long dashes, dots and so on, and it's one piece's, so one
 * matching outline is enough. The style with the most outlines can then be one the pieces with no
 * sizes are drawn in, or the edges of the pages (in two styles, one of them dashed), so when it has
 * no more than those the sizes are the styles that match each other, if each is one size's: a style
 * whose dashes aren't all as long (`mixedDashes`) that draws a piece more than once has several.
 */
export function guessCutStyles(
  strokes: readonly Stroke[],
  styles: readonly StyleInfo[],
  options: PieceOptions = DEFAULT_PIECE_OPTIONS,
  dashedSizes = false,
): CutStyleGuess {
  const byStyle = new Map<string, Stroke[]>();
  for (const s of strokes) {
    const list = byStyle.get(s.styleKey);
    if (list) list.push(s);
    else byStyle.set(s.styleKey, [s]);
  }
  const dashed = new Map(styles.map((s) => [s.key, s.dashed]));
  const infoOf = new Map(styles.map((st) => [st.key, st]));

  const all = strokes.flatMap((s) => s.polylines.flatMap((p) => p.points));
  const drawing = all.length ? bboxOf(all) : null;
  const drawingArea = drawing ? (drawing.maxX - drawing.minX) * (drawing.maxY - drawing.minY) : 0;

  interface Scored {
    key: string;
    loops: Loop[];
    score: number;
    closedShare: number;
  }
  const scored: Scored[] = [];
  const openChains: OpenChain[] = [];
  const ownChains = new Map<string, OpenChain[]>();
  for (const [key, list] of byStyle) {
    const totalLen = list.reduce((s, st) => s + st.polylines.reduce((t, p) => t + polylineLength(p.points, p.closed), 0), 0);
    if (totalLen <= 0) continue;
    const r = loopsForStyle(list, options, infoOf.get(key));
    for (const c of r.openChains) openChains.push(c);
    ownChains.set(key, r.openChains);
    // A frame round the whole drawing isn't a piece.
    const loops = r.loops.filter((l) => !drawingArea || l.area < 0.8 * drawingArea);
    if (loops.length === 0) continue;
    const area = loops.reduce((s, l) => s + l.area, 0);
    // How much of the style's lines made outlines: all but what was left open. (Lines drawn twice
    // and lines inside a piece count as used; the length round the outlines wouldn't count them.)
    const openLen = r.openChains.reduce((s, c) => s + polylineLength(c.points), 0);
    const closedShare = Math.max(0, Math.min(1, 1 - openLen / totalLen));
    scored.push({ key, loops, score: area * Math.sqrt(loops.length) * closedShare, closedShare });
  }
  scored.sort((a, b) => b.score - a.score);
  const main = scored[0] as Scored | undefined;
  const keys = main ? [main.key] : [];
  const mainDashed = !!main && !!dashed.get(main.key);
  const mainLoops = main?.loops ?? [];
  const isSizeOf = (of: readonly Loop[], other: Scored) => {
    const matched = other.loops.filter((l) => of.some((m) => isSamePieceOtherSize(m, l, options))).length;
    // One match is enough when looking at one piece's sizes (`dashedSizes`), where the main style can hold two of them.
    return matched / other.loops.length >= 0.5 && matched >= (dashedSizes ? 1 : Math.min(2, of.length));
  };
  // Each like any of those before it: the smallest size can be too far from the largest.
  const alikeFrom = (first: Scored, among: readonly Scored[]) => {
    const family = [first];
    for (const s of family) family.push(...among.filter((o) => !family.includes(o) && isSizeOf(s.loops, o)));
    return family;
  };
  if (main && dashedSizes) keys.push(...alikeFrom(main, scored).slice(1).map((s) => s.key));
  else keys.push(...scored.slice(1).filter((o) => (mainDashed || !dashed.get(o.key)) && isSizeOf(mainLoops, o)).map((o) => o.key));
  const areaOf = (family: readonly Scored[]) => family.reduce((sum, s) => sum + s.loops.reduce((a, l) => a + l.area, 0), 0);
  const hasSeveralSizes = ({ key, loops }: Scored) => infoOf.get(key)?.mixedDashes && loops.some((a, i) => loops.slice(i + 1).some((b) => isSamePieceOtherSize(a, b, options)));
  if (main && dashedSizes && keys.length >= DASHED_SIZES_AT_LEAST && keys.some((k) => dashed.get(k))) {
    // A small picture of the pattern can have its sizes too, in thinner lines, and score more for a frame drawn in one of them. The
    // sizes are the ones that draw the most of what they share.
    const sharedArea = (family: readonly Scored[]) =>
      areaOf(family.map((s) => ({ ...s, loops: s.loops.filter((l) => family.some((o) => o !== s && o.loops.some((m) => isSamePieceOtherSize(l, m, options)))) })));
    const rest = scored.filter((s) => !keys.includes(s.key));
    const own = scored.filter((s) => keys.includes(s.key));
    const [other] = rest
      .map((s) => alikeFrom(s, rest))
      .filter((f) => f.length >= keys.length && f.some((s) => dashed.get(s.key)) && !f.some(hasSeveralSizes))
      .sort((a, b) => sharedArea(b) - sharedArea(a));
    if (other && sharedArea(other) > sharedArea(own)) return { styleKeys: other.map((s) => s.key), confidence: Math.max(...other.map((s) => s.closedShare)) };
  }
  if (dashedSizes && (keys.length < DASHED_SIZES_AT_LEAST || !keys.some((k) => dashed.get(k)))) {
    // Each dashed style's outlines, with those its lines close by crossing.
    const others = [...ownChains].flatMap(([key, chains]): Scored[] => {
      if (!dashed.get(key)) return [];
      const closed = scored.find((s) => s.key === key) ?? { key, loops: [], score: 0, closedShare: 0 };
      const loops = [...closed.loops, ...closeAtCrossings(chains, closed.loops, options).loops];
      return loops.length > 0 ? [{ ...closed, loops }] : [];
    });
    // The one that draws the most: a small picture of the pattern can have its sizes too.
    const alike = others.map((s) => alikeFrom(s, others)).filter((f) => f.length >= Math.max(DASHED_SIZES_AT_LEAST, keys.length + 1) && !f.some(hasSeveralSizes)).sort((a, b) => areaOf(b) - areaOf(a))[0];
    if (alike) return { styleKeys: alike.map((s) => s.key), confidence: Math.max(...alike.map((s) => s.closedShare)) };
  }
  // Pieces drawn in lines that cross instead of meeting, often in more than one style (a solid
  // outline closed by a dashed fold line): their styles are cut lines too. Mostly solid, so
  // stitching lines crossing each other don't count.
  const crossed = closeAtCrossings(
    openChains,
    scored.filter((s) => keys.includes(s.key)).flatMap((s) => s.loops),
    options,
    (l, lengths) => {
      if (drawingArea && l.area >= 0.8 * drawingArea) return false;
      let solid = 0;
      let all = 0;
      for (const [c, len] of lengths) {
        all += len;
        if (!openChains[c].styleKeys.some((k) => dashed.get(k))) solid += len;
      }
      return solid >= 0.5 * all;
    },
  );
  for (const k of crossed.loops.flatMap((l) => l.styleKeys)) if (!keys.includes(k)) keys.push(k);
  if (main) return { styleKeys: keys, confidence: main.closedShare };
  // Only crossing lines close: how much of those lines went into outlines.
  const usedLen = crossed.loops.reduce((s, l) => s + polylineLength(l.points, true), 0);
  const openLen = openChains.filter((c) => !crossed.open.includes(c)).reduce((s, c) => s + polylineLength(c.points), 0);
  return { styleKeys: keys, confidence: openLen > 0 ? Math.min(1, usedLen / openLen) : 0 };
}

export interface PieceItem {
  id: string;
  /** Points along it (for a line) or its corners and centre (for text); at least one. */
  points: Point2D[];
}

/**
 * Which piece each item belongs to: the smallest piece with an outline that holds most of it (so a
 * notch across the cut line still counts). A piece joined from shapes side by side holds what's in
 * any of them. Items in no piece map to null.
 */
export function assignItemsToPieces(items: readonly PieceItem[], pieces: readonly DetectedPiece[]): Map<string, string | null> {
  const result = new Map<string, string | null>();
  const bySize = [...pieces].sort((a, b) => a.boundary.area - b.boundary.area);
  for (const item of items) {
    const found = bySize.find((p) =>
      p.outlines.some((o) => item.points.some((pt) => bboxContainsPoint(o.bbox, pt, 1)) && fractionInside(item.points, o.points, o.bbox) >= 0.5),
    );
    result.set(item.id, found?.id ?? null);
  }
  return result;
}

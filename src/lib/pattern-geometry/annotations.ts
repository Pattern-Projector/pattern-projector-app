/**
 * Naming pieces from text inside them, reading "Cut 2 / on fold" notes, and finding each piece's
 * grainline among the lines inside its outline.
 */
import { bboxContainsPoint, bboxOf, bboxOfRuns, bboxesOverlap, pointInPolygon, pointToSegment, polylineLength, type BBox } from "./polygon";
import { isCutNote } from "./cut-notes";
import type { DetectedPiece } from "./pieces";
import type { Point2D, Stroke } from "./types";

export interface PatternTextItem {
  id: string;
  text: string;
  styleKey: string;
  point: Point2D;
  fontSize: number;
  fontFamily?: string;
}

/** A text style the pieces can be named from. */
export interface NameStyle {
  key: string;
  fontFamily: string;
  fontSize: number;
}

export interface DetectedGrainline {
  strokeId: string;
  /** The other half, for a grainline drawn as two lines with a gap between them. */
  extraStrokeIds?: string[];
  /** Separate small strokes (arrowheads) that belong to this grainline. */
  arrowStrokeIds: string[];
  start: Point2D;
  end: Point2D;
  arrows: "none" | "start" | "end" | "both";
  score: number;
}

const NON_NAME_PATTERNS = [
  /^fold\s*line$/i,
  /^(fold\s*\/\s*)?grain\s*line\b/i,
  /^fa\s?denlauf$/i,
  /^direction\s+of\s+greatest\s+stretch/i,
  /^straight\s+of\s+grain$/i,
  /^(lengthen\s*(or|\/)\s*shorten|shorten\s*(or|\/)\s*lengthen)/i,
  /\bseam\s+allowance/i,
  /\bcut(ting)?\s+line\b|^cut\s+here\b/i,
  /\.indd\b|www\.|https?:\/\/|©|copyright|^#/i,
  /^(place\s+)?(on\s+)?(the\s+)?fold$/i,
  /test\s+square|square\s+test/i,
  /^sizes?\b/i,
  // Where a printed page goes: "B6", "B6 B7", "11A 11A", "row: 1, col: 1", "Page 3".
  /^([a-z]\d{1,2}|\d{1,2}[a-z])(\s+([a-z]\d{1,2}|\d{1,2}[a-z]))*$/i,
  /^row\W*\d+\W+col/i,
  /^page\s+\d+/i,
];

/** True when a string looks like it could be a piece's name rather than a size number or instruction. */
function isLikelyPieceNameText(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2 || s.length > 60) return false;
  if (!/[a-zA-Z\u00C0-\u024F]/.test(s)) return false;
  if (/^(xxs|xs|s|m|l|xl|xxl|2xl|3xl|4xl|5xl|\d+(\s*[-/]\s*\d+)*)$/i.test(s)) return false;
  if (isCutNote(s)) return false;
  for (const re of NON_NAME_PATTERNS) {
    if (re.test(s)) return false;
  }
  return true;
}

/** Which smallest piece contains `pt`, or null. */
export function findContainingPieceId(pt: Point2D, pieces: readonly DetectedPiece[]): string | null {
  const bySize = [...pieces].sort((a, b) => a.boundary.area - b.boundary.area);
  for (const p of bySize) {
    if (bboxContainsPoint(p.boundary.bbox, pt, 1) && pointInPolygon(pt, p.boundary.points)) {
      return p.id;
    }
  }
  return null;
}

/**
 * The texts without repeats: the same words in the same style at the same spot, once. Stitched
 * pages that overlap carry each label in the overlap on both pages.
 */
function withoutRepeats(texts: readonly PatternTextItem[]): PatternTextItem[] {
  const kept: PatternTextItem[] = [];
  for (const t of texts) {
    const words = t.text.replace(/\s+/g, " ").trim();
    const near = Math.max(t.fontSize || 12, 4) * 0.5;
    const repeat = kept.some((k) =>
      k.styleKey === t.styleKey &&
      k.text.replace(/\s+/g, " ").trim() === words &&
      Math.hypot(k.point.x - t.point.x, k.point.y - t.point.y) <= near);
    if (!repeat) kept.push(t);
  }
  return kept;
}

/** A text's words, without extra spaces. */
const wordsOf = (t: PatternTextItem) => t.text.replace(/\s+/g, " ").trim();

/** Words on this many pieces or more, and on more than half of them, are the pattern's and not a piece's. */
const MIN_REPEATED_PIECES = 3;

/** Words printed on most of the pieces, such as the pattern's title or its maker. Takes each piece's texts. */
export function findRepeatedWords(textsByPiece: readonly (readonly PatternTextItem[])[]): Set<string> {
  const counts = new Map<string, number>();
  for (const texts of textsByPiece) {
    for (const words of new Set(texts.map((t) => wordsOf(t).toLowerCase()))) counts.set(words, (counts.get(words) ?? 0) + 1);
  }
  const withText = textsByPiece.filter((texts) => texts.length > 0).length;
  return new Set([...counts].filter(([, n]) => n >= MIN_REPEATED_PIECES && n > withText / 2).map(([words]) => words));
}

/** Below this share of texts that read like names, a style is for sizes or notes. */
const MIN_NAME_SHARE = 0.5;

/**
 * The text styles that could be the pieces' names, best first. Takes each piece's texts. Prefers a
 * style that appears roughly once per piece, has larger type, reads like a name rather than a size
 * number or cutting note, and says something different on each piece.
 */
export function rankNameStyles(textsByPiece: readonly (readonly PatternTextItem[])[]): string[] {
  const repeated = findRepeatedWords(textsByPiece);
  const byStyle = new Map<string, { names: string[]; count: number; fontSizeSum: number; nameLikeCount: number }>();

  for (const pieceTexts of textsByPiece) {
    const texts = withoutRepeats(pieceTexts).filter((t) => t.text.trim());
    for (const key of new Set(texts.map((t) => t.styleKey))) {
      const all = texts.filter((t) => t.styleKey === key);
      // A title above each piece's name doesn't count against the name's style.
      const own = all.filter((t) => !repeated.has(wordsOf(t).toLowerCase()));
      const inStyle = own.length > 0 ? own : all;
      const entry = byStyle.get(key) ?? { names: [], count: 0, fontSizeSum: 0, nameLikeCount: 0 };
      byStyle.set(key, entry);
      entry.names.push((nameInStyle(inStyle, key, repeated) ?? "").toLowerCase());
      entry.count += inStyle.length;
      for (const t of inStyle) {
        entry.fontSizeSum += Math.max(1, t.fontSize || 12);
        if (isLikelyPieceNameText(t.text)) entry.nameLikeCount++;
      }
    }
  }

  const scored: { key: string; score: number; nameShare: number; pieces: number }[] = [];
  for (const [key, stats] of byStyle) {
    if (stats.nameLikeCount === 0) continue;
    const pieces = stats.names.length;
    const nameShare = stats.nameLikeCount / stats.count;
    // Best when each piece gets ~1–2 labels of this style.
    const locality = 1 / (1 + Math.max(0, stats.count / pieces - 1.5));
    // Two pieces can both be "Front", so repeats only lower the score.
    const different = new Set(stats.names).size / pieces;
    scored.push({ key, nameShare, pieces, score: pieces * different ** 2 * locality * nameShare * Math.sqrt(stats.fontSizeSum / stats.count) });
  }
  scored.sort((a, b) => b.score - a.score);
  // Only what's worth offering: mostly names, and on more than one piece if there are several.
  const minPieces = textsByPiece.length > 2 ? 2 : 1;
  const likely = scored.filter((s) => s.nameShare >= MIN_NAME_SHARE && s.pieces >= minPieces);
  return (likely.length > 0 ? likely : scored.slice(0, 1)).map((s) => s.key);
}

/** The name printed on a piece in the given style, or null if it has no text in that style. */
export function nameInStyle(
  textsInPiece: readonly PatternTextItem[],
  styleKey: string,
  repeatedWords: ReadonlySet<string> = new Set(),
): string | null {
  const matching = withoutRepeats(textsInPiece).filter((t) => t.styleKey === styleKey && wordsOf(t).length > 0);
  const preferred = matching.filter((t) => isLikelyPieceNameText(t.text));
  const named = preferred.length > 0 ? preferred : matching;
  const own = named.filter((t) => !repeatedWords.has(wordsOf(t).toLowerCase()));
  // Sort top-to-bottom; if two lines of the same label sit close together, join them.
  const [first, second] = (own.length > 0 ? own : named).sort((a, b) => a.point.y - b.point.y || a.point.x - b.point.x);
  if (!first) return null;
  if (second) {
    const lineGap = Math.hypot(second.point.x - first.point.x, second.point.y - first.point.y);
    const joined = `${wordsOf(first)} ${wordsOf(second)}`;
    if (lineGap <= Math.max(first.fontSize, 14) * 3 && joined.length <= 48) return joined;
  }
  return wordsOf(first);
}

/** More texts than this are too many to choose one piece's name from. */
const MAX_POSSIBLE_NAMES = 6;

/** The texts on a piece that could be its name, largest first. */
export function possibleNames(textsInPiece: readonly PatternTextItem[], repeatedWords: ReadonlySet<string>): string[] {
  const likely = textsInPiece
    .filter((t) => isLikelyPieceNameText(t.text) && !repeatedWords.has(wordsOf(t).toLowerCase()))
    .sort((a, b) => b.fontSize - a.fontSize);
  // A name on two lines is offered whole, before its lines.
  const names = likely.flatMap((t) => [nameInStyle(likely, t.styleKey) ?? [], wordsOf(t)].flat());
  return [...new Set(names)].slice(0, MAX_POSSIBLE_NAMES);
}

/** Names on small pieces are often printed smaller: this much smaller or larger is still the same kind of text. */
const MAX_SIZE_RATIO = 1.7;

/**
 * The name printed on a piece in the given style. If it has no text in that style, the text that
 * reads like a name in the same font at the closest size, if one is close. Null if there's neither.
 */
export function nameLikeStyle(
  textsInPiece: readonly PatternTextItem[],
  style: NameStyle,
  repeatedWords: ReadonlySet<string> = new Set(),
): string | null {
  const exact = nameInStyle(textsInPiece, style.key, repeatedWords);
  if (exact) return exact;
  const ratio = (t: PatternTextItem) => Math.max(t.fontSize / style.fontSize, style.fontSize / t.fontSize);
  const [closest] = textsInPiece
    .filter((t) =>
      t.fontFamily === style.fontFamily && ratio(t) <= MAX_SIZE_RATIO &&
      isLikelyPieceNameText(t.text) && !repeatedWords.has(wordsOf(t).toLowerCase()))
    .sort((a, b) => ratio(a) - ratio(b));
  return closest ? nameInStyle(textsInPiece, closest.styleKey, repeatedWords) : null;
}

/**
 * Picks a name for one piece from the texts inside it: the one in `nameStyle` or close to it, or else the
 * largest name-like text inside the piece that isn't on most of the others too. With no style, or
 * no such text, the piece is numbered.
 */
export function pickPieceName(
  textsInPiece: readonly PatternTextItem[],
  nameStyle: NameStyle | null,
  index: number,
  fallbackPrefix = "Piece",
  repeatedWords: ReadonlySet<string> = new Set(),
): string {
  const numbered = `${fallbackPrefix} ${index + 1}`;
  if (!nameStyle) return numbered;
  const inStyle = nameLikeStyle(textsInPiece, nameStyle, repeatedWords);
  if (inStyle) return inStyle;
  const [largest] = textsInPiece
    .filter((t) => isLikelyPieceNameText(t.text) && !repeatedWords.has(wordsOf(t).toLowerCase()))
    .sort((a, b) => (b.fontSize || 12) - (a.fontSize || 12));
  return largest ? wordsOf(largest) : numbered;
}

function minDistanceToPolygonEdges(p: Point2D, poly: readonly Point2D[]): number {
  let minSq = Infinity;
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dSq = pointToSegment(p, a, b).distSq;
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

interface ShaftCandidate {
  strokeId: string;
  extraStrokeIds?: string[];
  start: Point2D;
  end: Point2D;
  length: number;
  builtInStartArrow: boolean;
  builtInEndArrow: boolean;
}

function extractShaftFromPoints(strokeId: string, pts: readonly Point2D[]): ShaftCandidate | null {
  if (pts.length < 2) return null;
  const totalLen = polylineLength(pts, false);
  if (totalLen <= 1e-3) return null;

  // Case 1: The whole polyline is one straight segment.
  const p0 = pts[0];
  const pN = pts[pts.length - 1];
  const chord = Math.hypot(pN.x - p0.x, pN.y - p0.y);
  if (chord / totalLen >= 0.985) {
    let maxDevSq = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const dSq = pointToSegment(pts[i], p0, pN).distSq;
      if (dSq > maxDevSq) maxDevSq = dSq;
    }
    if (Math.sqrt(maxDevSq) <= Math.max(2, chord * 0.015)) {
      return {
        strokeId,
        start: p0,
        end: pN,
        length: chord,
        builtInStartArrow: false,
        builtInEndArrow: false,
      };
    }
  }

  // Case 2: A straight shaft segment with short arrow barbs attached at one or both ends.
  let longestIdx = -1;
  let longestLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const segLen = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (segLen > longestLen) {
      longestLen = segLen;
      longestIdx = i;
    }
  }
  if (longestIdx >= 0 && longestLen >= totalLen * 0.42 && pts.length <= 12) {
    const start = pts[longestIdx];
    const end = pts[longestIdx + 1];
    const beforeLen = polylineLength(pts.slice(0, longestIdx + 1), false);
    const afterLen = polylineLength(pts.slice(longestIdx + 1), false);
    const maxBarb = Math.max(longestLen * 0.65, 36);
    if (beforeLen <= maxBarb && afterLen <= maxBarb) {
      return {
        strokeId,
        start,
        end,
        length: longestLen,
        builtInStartArrow: longestIdx > 0 && beforeLen > 1,
        builtInEndArrow: longestIdx + 1 < pts.length - 1 && afterLen > 1,
      };
    }
  }

  return null;
}

/** Lines the person chose as grainlines, or said aren't grainlines, by stroke id. */
export interface GrainlineChoices {
  chosen: readonly string[];
  removed: readonly string[];
}

/** Every stroke a grainline candidate is made of (two for a grainline drawn in two halves). */
function grainlineStrokeIds(gl: Pick<DetectedGrainline, "strokeId" | "extraStrokeIds">): string[] {
  return [gl.strokeId, ...(gl.extraStrokeIds ?? [])];
}

/** Whether every line of `candidate` belongs to `grainline`, e.g. one half of a split grainline. */
export function isPartOfGrainline(
  candidate: Pick<DetectedGrainline, "strokeId" | "extraStrokeIds">,
  grainline: Pick<DetectedGrainline, "strokeId" | "extraStrokeIds"> | null,
): boolean {
  if (!grainline) return false;
  const ids = new Set(grainlineStrokeIds(grainline));
  return grainlineStrokeIds(candidate).every((id) => ids.has(id));
}

/**
 * The most likely grainline inside `piece`: a line the person chose, otherwise the best scoring
 * candidate (see findGrainlineCandidates) that they haven't removed.
 */
export function detectGrainlineForPiece(
  piece: DetectedPiece,
  strokes: readonly Stroke[],
  textsInPiece: readonly PatternTextItem[] = [],
  excludedStrokeIds: ReadonlySet<string> = new Set(),
  choices?: GrainlineChoices,
): DetectedGrainline | null {
  return pickGrainline(findGrainlineCandidates(piece, strokes, textsInPiece, excludedStrokeIds), choices);
}

/** Picks a piece's grainline from its candidates (best first), following the person's choices. */
export function pickGrainline(
  candidates: readonly DetectedGrainline[],
  choices?: GrainlineChoices,
): DetectedGrainline | null {
  const chosen = new Set(choices?.chosen ?? []);
  const removed = new Set(choices?.removed ?? []);
  const picked = candidates.find((c) => grainlineStrokeIds(c).some((id) => chosen.has(id)));
  if (picked) return picked;
  return candidates.find(
    (c) => c.score >= MIN_GRAINLINE_SCORE && !grainlineStrokeIds(c).some((id) => removed.has(id)),
  ) ?? null;
}

/** How far apart two lines' ends are, in pattern units, before they're different lines and not one drawn twice. */
const DIFFERENT_ENDS = 4;

/**
 * Whether `b` lies over `a` along the same line but ends somewhere else, as a line does that's drawn once for each
 * size (a length to cut at, or a hem). A grainline is drawn once for the piece.
 */
function isAnotherSizeOf(a: ShaftCandidate, b: ShaftCandidate): boolean {
  if (a.strokeId === b.strokeId) return false;
  if (Math.min(a.length, b.length) < Math.max(a.length, b.length) / 2) return false;
  const ux = (a.end.x - a.start.x) / a.length;
  const uy = (a.end.y - a.start.y) / a.length;
  const place = (p: Point2D) => ({ along: (p.x - a.start.x) * ux + (p.y - a.start.y) * uy, off: Math.abs((p.y - a.start.y) * ux - (p.x - a.start.x) * uy) });
  const [p, q] = [place(b.start), place(b.end)];
  if (p.off > DIFFERENT_ENDS || q.off > DIFFERENT_ENDS) return false;
  const from = Math.min(p.along, q.along);
  const to = Math.max(p.along, q.along);
  const shared = Math.min(to, a.length) - Math.max(from, 0);
  return shared > Math.min(a.length, b.length) / 2 && (Math.abs(from) > DIFFERENT_ENDS || Math.abs(to - a.length) > DIFFERENT_ENDS);
}

/** Below this score a straight line is only a grainline if the person chooses it. */
const MIN_GRAINLINE_SCORE = 0.45;

/**
 * Straight interior lines inside `piece` that could be its grainline, best first. Excludes cut
 * line strokes. Scores lines by length, distance from the cut boundary, arrowheads at their ends,
 * alignment with any "Grainline" label, and whether they are the sole interior line.
 */
export function findGrainlineCandidates(
  piece: DetectedPiece,
  strokes: readonly Stroke[],
  textsInPiece: readonly PatternTextItem[] = [],
  excludedStrokeIds: ReadonlySet<string> = new Set(),
): DetectedGrainline[] {
  const bbox = piece.boundary.bbox;
  const diag = Math.hypot(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
  if (diag <= 10) return [];

  const minShaftLen = Math.max(18, Math.min(diag * 0.025, 32));
  const maxShaftLen = diag * 0.96;
  const boundaryClearance = Math.max(2.5, diag * 0.006);
  const maxShortStrokeLen = Math.max(64, diag * 0.22);

  const candidates: ShaftCandidate[] = [];
  const shortStrokes: { id: string; points: Point2D[]; length: number; box: BBox }[] = [];

  for (const s of strokes) {
    if (excludedStrokeIds.has(s.id)) continue;
    // Quick bbox check against piece bbox: a line whose box is clear of the piece's has no point in it.
    if (!bboxesOverlap(bboxOfRuns(s.polylines), bbox)) continue;
    const allPts = s.polylines.flatMap((pl) => pl.points);
    if (allPts.length < 2) continue;
    if (!allPts.some((p) => bboxContainsPoint(bbox, p))) continue;

    // A single stroke might have 1 long shaft subpath + 1-2 short arrowhead subpaths
    let strokeShaft: ShaftCandidate | null = null;
    const otherSubpaths: Point2D[][] = [];

    for (const pl of s.polylines) {
      if (pl.closed) {
        const len = polylineLength(pl.points, true);
        if (len > 2 && len <= maxShortStrokeLen) {
          otherSubpaths.push(pl.points);
        }
        continue;
      }
      const shaft = extractShaftFromPoints(s.id, pl.points);
      if (shaft && shaft.length >= minShaftLen && shaft.length <= maxShaftLen) {
        if (!strokeShaft || shaft.length > strokeShaft.length) {
          strokeShaft = shaft;
        }
      } else {
        const len = polylineLength(pl.points, false);
        if (len > 1 && len <= maxShortStrokeLen) {
          otherSubpaths.push(pl.points);
        }
      }
    }

    if (strokeShaft) {
      const mid = {
        x: (strokeShaft.start.x + strokeShaft.end.x) * 0.5,
        y: (strokeShaft.start.y + strokeShaft.end.y) * 0.5,
      };
      if (
        pointInPolygon(strokeShaft.start, piece.boundary.points) &&
        pointInPolygon(strokeShaft.end, piece.boundary.points) &&
        pointInPolygon(mid, piece.boundary.points)
      ) {
        // Check if other subpaths on the same stroke are arrowheads at its ends
        const arrowRadius = Math.max(24, Math.min(48, strokeShaft.length * 0.38));
        for (const sp of otherSubpaths) {
          const nearStart = sp.every((p) => Math.hypot(p.x - strokeShaft!.start.x, p.y - strokeShaft!.start.y) <= arrowRadius);
          const nearEnd = sp.every((p) => Math.hypot(p.x - strokeShaft!.end.x, p.y - strokeShaft!.end.y) <= arrowRadius);
          if (nearStart) strokeShaft.builtInStartArrow = true;
          if (nearEnd) strokeShaft.builtInEndArrow = true;
        }
        candidates.push(strokeShaft);
      }
    }

    // Also record any short interior stroke (including short straight barbs that might have been
    // extracted as a small shaft candidate) so it can be matched as an arrowhead on a longer shaft.
    const totalStrokeLen = s.polylines.reduce((acc, pl) => acc + polylineLength(pl.points, pl.closed), 0);
    if (
      totalStrokeLen > 1 &&
      totalStrokeLen <= maxShortStrokeLen &&
      allPts.every((p) => bboxContainsPoint(bbox, p) && pointInPolygon(p, piece.boundary.points))
    ) {
      shortStrokes.push({
        id: s.id,
        points: allPts,
        length: totalStrokeLen,
        box: bboxOf(allPts),
      });
    }
  }

  // Filter out candidates whose endpoints sit on the piece boundary (darts, seam lines, lengthen lines)
  const interiorCandidates = candidates.filter((c) => {
    const dStart = minDistanceToPolygonEdges(c.start, piece.boundary.points);
    const dEnd = minDistanceToPolygonEdges(c.end, piece.boundary.points);
    return dStart > boundaryClearance && dEnd > boundaryClearance;
  });

  if (interiorCandidates.length === 0) return [];

  // Also synthesize merged candidates for grainlines split into two colinear halves with a gap in the middle
  const baseCount = interiorCandidates.length;
  for (let i = 0; i < baseCount; i++) {
    const a = interiorCandidates[i];
    const ux = (a.end.x - a.start.x) / a.length;
    const uy = (a.end.y - a.start.y) / a.length;
    for (let j = i + 1; j < baseCount; j++) {
      const b = interiorCandidates[j];
      if (b.strokeId === a.strokeId) continue;
      const oux = (b.end.x - b.start.x) / b.length;
      const ouy = (b.end.y - b.start.y) / b.length;
      if (Math.abs(ux * oux + uy * ouy) < 0.992) continue;
      // Check perpendicular distance from b's endpoints to a's infinite line
      const perp1 = Math.abs((b.start.x - a.start.x) * -uy + (b.start.y - a.start.y) * ux);
      const perp2 = Math.abs((b.end.x - a.start.x) * -uy + (b.end.y - a.start.y) * ux);
      if (perp1 > 4 || perp2 > 4) continue;

      const pts = [
        { p: a.start, arrow: a.builtInStartArrow, owner: "a" },
        { p: a.end, arrow: a.builtInEndArrow, owner: "a" },
        { p: b.start, arrow: b.builtInStartArrow, owner: "b" },
        { p: b.end, arrow: b.builtInEndArrow, owner: "b" },
      ].map((entry) => ({
        ...entry,
        proj: (entry.p.x - a.start.x) * ux + (entry.p.y - a.start.y) * uy,
      }));
      pts.sort((x, y) => x.proj - y.proj);
      // Must be two non-overlapping segments [a, a, b, b] or [b, b, a, a]
      if (pts[0].owner !== pts[1].owner || pts[2].owner !== pts[3].owner) continue;
      const gap = pts[2].proj - pts[1].proj;
      const span = pts[3].proj - pts[0].proj;
      if (gap < 1 || gap > Math.min(diag * 0.25, span * 0.6)) continue;
      const gapMid = {
        x: (pts[1].p.x + pts[2].p.x) * 0.5,
        y: (pts[1].p.y + pts[2].p.y) * 0.5,
      };
      if (!pointInPolygon(gapMid, piece.boundary.points)) continue;

      interiorCandidates.push({
        strokeId: a.strokeId,
        extraStrokeIds: [b.strokeId],
        start: pts[0].p,
        end: pts[3].p,
        length: span,
        builtInStartArrow: pts[0].arrow,
        builtInEndArrow: pts[3].arrow,
      });
    }
  }

  const grainTexts = textsInPiece.filter((t) =>
    /\b(grain|grainline|straight\s+of\s+grain|droit\s+fil|fadenlauf)\b/i.test(t.text),
  );

  const scored: DetectedGrainline[] = [];
  /** Which of them are drawn once for each size, or joined from halves that are. */
  const forEachSize = new Set<number>();
  const whole = interiorCandidates.slice(0, baseCount);
  const perSize = new Set(whole.filter((c) => whole.some((other) => isAnotherSizeOf(c, other))).map((c) => c.strokeId));

  for (const c of interiorCandidates) {
    let hasStartArrow = c.builtInStartArrow;
    let hasEndArrow = c.builtInEndArrow;
    const arrowStrokeIds: string[] = [...(c.extraStrokeIds ?? [])];
    const arrowRadius = Math.max(24, Math.min(48, c.length * 0.4));
    const tipSnapRadius = Math.max(12, Math.min(24, c.length * 0.2));

    for (const sh of shortStrokes) {
      if (
        sh.id === c.strokeId ||
        c.extraStrokeIds?.includes(sh.id) ||
        sh.length > Math.max(48, c.length * 0.75)
      ) {
        continue;
      }
      // A line with a point this close to a tip has its box (grown by as much) round the tip.
      const nearStart =
        bboxContainsPoint(sh.box, c.start, tipSnapRadius) &&
        sh.points.some((p) => Math.hypot(p.x - c.start.x, p.y - c.start.y) <= tipSnapRadius) &&
        sh.points.every((p) => Math.hypot(p.x - c.start.x, p.y - c.start.y) <= arrowRadius);
      const nearEnd =
        bboxContainsPoint(sh.box, c.end, tipSnapRadius) &&
        sh.points.some((p) => Math.hypot(p.x - c.end.x, p.y - c.end.y) <= tipSnapRadius) &&
        sh.points.every((p) => Math.hypot(p.x - c.end.x, p.y - c.end.y) <= arrowRadius);
      if (nearStart || nearEnd) {
        arrowStrokeIds.push(sh.id);
        if (nearStart) hasStartArrow = true;
        if (nearEnd) hasEndArrow = true;
      }
    }

    const arrows: "none" | "start" | "end" | "both" =
      hasStartArrow && hasEndArrow ? "both" : hasStartArrow ? "start" : hasEndArrow ? "end" : "none";

    // Length score: support compact grainlines (3%–88% of piece diagonal) as well as full-length ones
    const lenRatio = c.length / diag;
    const lenScore =
      lenRatio >= 0.12 && lenRatio <= 0.85
        ? 0.5
        : lenRatio >= 0.04 && lenRatio < 0.12
          ? 0.4
          : 0.25;

    // Arrowhead bonus
    const arrowScore = arrows === "both" ? 0.95 : arrows !== "none" ? 0.6 : 0;

    // Axis-aligned bonus (vertical or horizontal within ~2 degrees)
    const dx = Math.abs(c.end.x - c.start.x);
    const dy = Math.abs(c.end.y - c.start.y);
    const axisScore = dx <= c.length * 0.035 || dy <= c.length * 0.035 ? 0.25 : 0;

    // Nearby grainline text bonus
    let textScore = 0;
    for (const gt of grainTexts) {
      const distSq = pointToSegment(gt.point, c.start, c.end).distSq;
      if (Math.sqrt(distSq) <= Math.max(40, c.length * 0.35)) {
        textScore = 0.5;
        break;
      }
    }

    // Sole interior line bonus
    const soleBonus = interiorCandidates.length === 1 ? 0.3 : 0;

    // Penalize paired parallel lines of nearly equal length without arrows (lengthen/shorten lines)
    let parallelTwinPenalty = 0;
    if (arrows === "none") {
      const ux = (c.end.x - c.start.x) / c.length;
      const uy = (c.end.y - c.start.y) / c.length;
      for (const other of interiorCandidates) {
        if (other === c) continue;
        const oux = (other.end.x - other.start.x) / other.length;
        const ouy = (other.end.y - other.start.y) / other.length;
        const dot = Math.abs(ux * oux + uy * ouy);
        const lenDiff = Math.abs(c.length - other.length) / Math.max(c.length, other.length);
        const midDist = Math.hypot(
          (c.start.x + c.end.x - other.start.x - other.end.x) * 0.5,
          (c.start.y + c.end.y - other.start.y - other.end.y) * 0.5,
        );
        if (dot >= 0.98 && lenDiff <= 0.1 && midDist <= diag * 0.08) {
          parallelTwinPenalty = 0.45;
          break;
        }
      }
    }

    const score = lenScore + arrowScore + axisScore + textScore + soleBonus - parallelTwinPenalty;
    if (grainlineStrokeIds(c).some((id) => perSize.has(id))) forEachSize.add(scored.length);
    scored.push({
      strokeId: c.strokeId,
      ...(c.extraStrokeIds?.length ? { extraStrokeIds: c.extraStrokeIds } : {}),
      arrowStrokeIds,
      start: c.start,
      end: c.end,
      arrows,
      score,
    });
  }

  // Best first; on a tie, a line drawn once for the piece before one drawn for each size, then the longer line.
  const length = (g: DetectedGrainline) => Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y);
  return scored
    .map((line, i) => ({ line, once: forEachSize.has(i) ? 0 : 1 }))
    .sort((a, b) => b.line.score - a.line.score || b.once - a.once || length(b.line) - length(a.line))
    .map(({ line }) => line);
}

/**
 * Naming pieces from text inside them, reading "Cut 2 / on fold" notes, and finding each piece's
 * grainline among the lines inside its outline.
 */
import { bboxContainsPoint, pointInPolygon, pointToSegment, polylineLength } from "./polygon";
import type { DetectedPiece } from "./pieces";
import type { Point2D, Stroke } from "./types";

export interface PatternTextItem {
  id: string;
  text: string;
  styleKey: string;
  point: Point2D;
  fontSize: number;
}

export interface CutInfo {
  count?: number;
  onFold?: boolean;
  material?: "self" | "lining" | "interfacing";
  raw: string;
}

export interface DetectedGrainline {
  strokeId: string;
  /** Separate small strokes (arrowheads) that belong to this grainline. */
  arrowStrokeIds: string[];
  start: Point2D;
  end: Point2D;
  arrows: "none" | "start" | "end" | "both";
  score: number;
}

const NON_NAME_PATTERNS = [
  /^cut\s+(\d+|one|two|three|four|pair)\b/i,
  /^on\s+fold$/i,
  /^place\s+on\s+fold$/i,
  /^fold\s*line$/i,
  /^grain\s*line$/i,
  /^straight\s+of\s+grain$/i,
  /^lengthen\s+or\s+shorten/i,
  /^seam\s+allowance/i,
  /www\.|https?:\/\/|©|copyright/i,
];

/** True when a string looks like it could be a piece's name rather than a size number or instruction. */
export function isLikelyPieceNameText(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2 || s.length > 60) return false;
  if (!/[a-zA-Z\u00C0-\u024F]/.test(s)) return false;
  if (/^(xxs|xs|s|m|l|xl|xxl|2xl|3xl|4xl|5xl|\d+(\s*[-/]\s*\d+)*)$/i.test(s)) return false;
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
 * Guesses which text style is used for piece names: prefers a style that appears roughly once per
 * piece, has larger type, and reads like a name rather than a size number or cutting note.
 */
export function guessNameStyle(
  texts: readonly PatternTextItem[],
  pieces: readonly DetectedPiece[],
): string | null {
  if (pieces.length === 0 || texts.length === 0) return null;

  const byStyle = new Map<
    string,
    { pieces: Set<string>; countInPieces: number; fontSizeSum: number; nameLikeCount: number }
  >();

  for (const t of texts) {
    if (!t.text.trim()) continue;
    const pieceId = findContainingPieceId(t.point, pieces);
    if (!pieceId) continue;
    const nameLike = isLikelyPieceNameText(t.text);
    let entry = byStyle.get(t.styleKey);
    if (!entry) {
      entry = { pieces: new Set(), countInPieces: 0, fontSizeSum: 0, nameLikeCount: 0 };
      byStyle.set(t.styleKey, entry);
    }
    entry.pieces.add(pieceId);
    entry.countInPieces++;
    entry.fontSizeSum += Math.max(1, t.fontSize || 12);
    if (nameLike) entry.nameLikeCount++;
  }

  let bestKey: string | null = null;
  let bestScore = 0;

  for (const [key, stats] of byStyle) {
    if (stats.nameLikeCount === 0 || stats.pieces.size === 0) continue;
    const avgPerPiece = stats.countInPieces / stats.pieces.size;
    const avgFont = stats.fontSizeSum / stats.countInPieces;
    const nameShare = stats.nameLikeCount / stats.countInPieces;
    // Best when each piece gets ~1–2 labels of this style.
    const locality = 1 / (1 + Math.max(0, avgPerPiece - 1.5));
    const score = stats.pieces.size * locality * nameShare * Math.sqrt(avgFont);
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
    }
  }

  return bestKey;
}

/**
 * Picks a name for one piece from the texts inside it, preferring `nameStyleKey` when given and
 * falling back to the largest name-like text inside the piece.
 */
export function pickPieceName(
  textsInPiece: readonly PatternTextItem[],
  nameStyleKey: string | null,
  index: number,
  fallbackPrefix = "Piece",
): string {
  const clean = (s: string) => s.replace(/\s+/g, " ").trim();

  if (nameStyleKey) {
    const matching = textsInPiece.filter((t) => t.styleKey === nameStyleKey && clean(t.text).length > 0);
    const preferred = matching.filter((t) => isLikelyPieceNameText(t.text));
    const pool = preferred.length > 0 ? preferred : matching;
    if (pool.length === 1) {
      return clean(pool[0].text);
    }
    if (pool.length > 1) {
      // Sort top-to-bottom; if two lines of the same label sit close together, join them.
      const sorted = [...pool].sort((a, b) => a.point.y - b.point.y || a.point.x - b.point.x);
      const first = sorted[0];
      const second = sorted[1];
      const lineGap = Math.hypot(second.point.x - first.point.x, second.point.y - first.point.y);
      if (lineGap <= Math.max(first.fontSize, 14) * 3) {
        const joined = `${clean(first.text)} ${clean(second.text)}`.trim();
        if (joined.length <= 48) return joined;
      }
      return clean(first.text);
    }
  }

  const candidates = textsInPiece
    .filter((t) => isLikelyPieceNameText(t.text))
    .sort((a, b) => (b.fontSize || 12) - (a.fontSize || 12));
  if (candidates.length > 0) {
    return clean(candidates[0].text);
  }

  return `${fallbackPrefix} ${index + 1}`;
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  pair: 2,
  three: 3,
  four: 4,
};

/** Reads cutting notes like "Cut 2", "Cut 1 on fold", "Cut 2 lining" from the texts inside a piece. */
export function parseCutInfo(textsInPiece: readonly PatternTextItem[]): CutInfo | null {
  for (const item of textsInPiece) {
    const raw = item.text.replace(/\s+/g, " ").trim();
    if (!raw) continue;
    const cutMatch = raw.match(/\bcut\s+(\d+|one|two|pair|three|four)\b/i);
    const foldMatch = /\b(on\s+fold|place\s+on\s+fold)\b/i.test(raw);
    if (!cutMatch && !foldMatch) continue;

    const info: CutInfo = { raw };
    if (cutMatch) {
      const tok = cutMatch[1].toLowerCase();
      info.count = WORD_NUMBERS[tok] ?? parseInt(tok, 10);
    }
    if (foldMatch) info.onFold = true;
    if (/\blining\b/i.test(raw)) info.material = "lining";
    else if (/\b(interfacing|fusible)\b/i.test(raw)) info.material = "interfacing";
    else if (cutMatch) info.material = "self";
    return info;
  }
  return null;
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

  // Case 2: A long straight segment with 1–2 short arrow barbs attached at its ends.
  let longestIdx = -1;
  let longestLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const segLen = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (segLen > longestLen) {
      longestLen = segLen;
      longestIdx = i;
    }
  }
  if (longestIdx >= 0 && longestLen >= totalLen * 0.72 && pts.length <= 7) {
    const start = pts[longestIdx];
    const end = pts[longestIdx + 1];
    const beforeLen = polylineLength(pts.slice(0, longestIdx + 1), false);
    const afterLen = polylineLength(pts.slice(longestIdx + 1), false);
    const maxBarb = longestLen * 0.2;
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

/**
 * Finds the most likely grainline inside `piece` among `strokes` (excluding cut line strokes).
 * Scores straight interior lines by length, distance from the cut boundary, arrowheads at their
 * ends, alignment with any "Grainline" label, and whether they are the sole interior line.
 */
export function detectGrainlineForPiece(
  piece: DetectedPiece,
  strokes: readonly Stroke[],
  textsInPiece: readonly PatternTextItem[] = [],
  excludedStrokeIds: ReadonlySet<string> = new Set(),
): DetectedGrainline | null {
  const bbox = piece.boundary.bbox;
  const diag = Math.hypot(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
  if (diag <= 10) return null;

  const minShaftLen = diag * 0.1;
  const maxShaftLen = diag * 0.96;
  const boundaryClearance = Math.max(3, diag * 0.008);

  const candidates: ShaftCandidate[] = [];
  const shortStrokes: { id: string; points: Point2D[]; length: number }[] = [];

  for (const s of strokes) {
    if (excludedStrokeIds.has(s.id)) continue;
    // Quick bbox check against piece bbox
    const allPts = s.polylines.flatMap((pl) => pl.points);
    if (allPts.length < 2) continue;
    if (!allPts.some((p) => bboxContainsPoint(bbox, p))) continue;

    // A single stroke might have 1 long shaft subpath + 1-2 short arrowhead subpaths
    let strokeShaft: ShaftCandidate | null = null;
    const otherSubpaths: Point2D[][] = [];

    for (const pl of s.polylines) {
      if (pl.closed) {
        const len = polylineLength(pl.points, true);
        if (len > 2 && len <= diag * 0.18) {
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
        if (len > 1 && len <= diag * 0.18) {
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
        const arrowRadius = Math.max(16, strokeShaft.length * 0.12);
        for (const sp of otherSubpaths) {
          const nearStart = sp.every((p) => Math.hypot(p.x - strokeShaft!.start.x, p.y - strokeShaft!.start.y) <= arrowRadius);
          const nearEnd = sp.every((p) => Math.hypot(p.x - strokeShaft!.end.x, p.y - strokeShaft!.end.y) <= arrowRadius);
          if (nearStart) strokeShaft.builtInStartArrow = true;
          if (nearEnd) strokeShaft.builtInEndArrow = true;
        }
        candidates.push(strokeShaft);
      }
    } else if (otherSubpaths.length > 0) {
      const pts = otherSubpaths.flat();
      if (pts.every((p) => bboxContainsPoint(bbox, p) && pointInPolygon(p, piece.boundary.points))) {
        shortStrokes.push({
          id: s.id,
          points: pts,
          length: otherSubpaths.reduce((acc, sp) => acc + polylineLength(sp, false), 0),
        });
      }
    }
  }

  // Filter out candidates whose endpoints sit on the piece boundary (darts, seam lines, lengthen lines)
  const interiorCandidates = candidates.filter((c) => {
    const dStart = minDistanceToPolygonEdges(c.start, piece.boundary.points);
    const dEnd = minDistanceToPolygonEdges(c.end, piece.boundary.points);
    return dStart > boundaryClearance && dEnd > boundaryClearance;
  });

  if (interiorCandidates.length === 0) return null;

  const grainTexts = textsInPiece.filter((t) =>
    /\b(grain|grainline|straight\s+of\s+grain|droit\s+fil|fadenlauf)\b/i.test(t.text),
  );

  let best: DetectedGrainline | null = null;

  for (const c of interiorCandidates) {
    let hasStartArrow = c.builtInStartArrow;
    let hasEndArrow = c.builtInEndArrow;
    const arrowStrokeIds: string[] = [];
    const arrowRadius = Math.max(16, c.length * 0.12);

    for (const sh of shortStrokes) {
      if (sh.id === c.strokeId || sh.length > c.length * 0.35) continue;
      const nearStart = sh.points.every((p) => Math.hypot(p.x - c.start.x, p.y - c.start.y) <= arrowRadius);
      const nearEnd = sh.points.every((p) => Math.hypot(p.x - c.end.x, p.y - c.end.y) <= arrowRadius);
      if (nearStart || nearEnd) {
        arrowStrokeIds.push(sh.id);
        if (nearStart) hasStartArrow = true;
        if (nearEnd) hasEndArrow = true;
      }
    }

    const arrows: "none" | "start" | "end" | "both" =
      hasStartArrow && hasEndArrow ? "both" : hasStartArrow ? "start" : hasEndArrow ? "end" : "none";

    // Length score: ideal grainline is 20%–85% of the piece diagonal
    const lenRatio = c.length / diag;
    const lenScore = lenRatio >= 0.2 && lenRatio <= 0.85 ? 0.5 : 0.25;

    // Arrowhead bonus
    const arrowScore = arrows === "both" ? 0.9 : arrows !== "none" ? 0.5 : 0;

    // Axis-aligned bonus (vertical or horizontal within ~2 degrees)
    const dx = Math.abs(c.end.x - c.start.x);
    const dy = Math.abs(c.end.y - c.start.y);
    const axisScore = dx <= c.length * 0.035 || dy <= c.length * 0.035 ? 0.25 : 0;

    // Nearby grainline text bonus
    let textScore = 0;
    for (const gt of grainTexts) {
      const distSq = pointToSegment(gt.point, c.start, c.end).distSq;
      if (Math.sqrt(distSq) <= Math.max(36, c.length * 0.25)) {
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
    if (score >= 0.45 && (!best || score > best.score)) {
      best = {
        strokeId: c.strokeId,
        arrowStrokeIds,
        start: c.start,
        end: c.end,
        arrows,
        score,
      };
    }
  }

  return best;
}

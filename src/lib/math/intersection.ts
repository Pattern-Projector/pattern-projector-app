import { Point } from "@/lib/canvas-utils";
import type { EditLine, EditText, EditStamp, EditFoldLine } from "./geometry";
import { findClosestT, getBezierPoint } from "./bezier";
import { getMirroredElements, getPieceBounds } from "./geometry";

export function isPointInPolygon(pt: Point, polygon: Point[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
export function isPointInPiece(
  pt: Point,
  piece: { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[]; foldLine?: EditFoldLine | null }
): boolean {
  let foldLine = piece.foldLine;
  if (
    foldLine &&
    foldLine.lineIndex !== undefined &&
    foldLine.lineIndex >= 0 &&
    foldLine.lineIndex < piece.lines.length
  ) {
    const l = piece.lines[foldLine.lineIndex];
    foldLine = { x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2, lineIndex: foldLine.lineIndex };
  }

  if (foldLine) {
    // Check fold line proximity
    const t = findClosestT(foldLine as any, pt);
    const closest = getBezierPoint(foldLine as any, t);
    if (Math.hypot(pt.x - closest.x, pt.y - closest.y) <= 25) {
      return true;
    }

    const mirrored = getMirroredElements(piece, foldLine);
    if (isPointInPieceDirect(pt, mirrored)) {
      return true;
    }

    // Check combined boundary of original + mirrored paths
    const combinedLines = [...piece.lines, ...mirrored.lines];
    if (isPointInPieceDirect(pt, { lines: combinedLines, texts: [], stamps: [] })) {
      return true;
    }
  }

  return isPointInPieceDirect(pt, piece);
}
function isPointInPieceDirect(
  pt: Point,
  piece: { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[] }
): boolean {
  const bounds = getPieceBounds(piece);
  const margin = 20;
  if (
    pt.x < bounds.minX - margin ||
    pt.x > bounds.maxX + margin ||
    pt.y < bounds.minY - margin ||
    pt.y > bounds.maxY + margin
  ) {
    return false;
  }

  // 1. Check if inside closed path polygons
  const nonGrainlines = piece.lines.filter((l) => !l.isGrainline);
  if (nonGrainlines.length > 0) {
    const visited = new Set<number>();
    for (let i = 0; i < nonGrainlines.length; i++) {
      if (visited.has(i)) continue;
      const { path, isClosed } = findConnectedPath(nonGrainlines, i);
      path.forEach((l) => {
        const idx = nonGrainlines.indexOf(l);
        if (idx >= 0) visited.add(idx);
      });

      if (isClosed && path.length >= 3) {
        const poly: Point[] = [];
        path.forEach((l) => {
          if (l.cx1 !== undefined && l.cy1 !== undefined) {
            for (let step = 0; step <= 8; step++) {
              poly.push(getBezierPoint(l, step / 8));
            }
          } else {
            poly.push({ x: l.x1, y: l.y1 });
            poly.push({ x: l.x2, y: l.y2 });
          }
        });
        if (isPointInPolygon(pt, poly)) {
          return true;
        }
      }
    }
  }

  // 2. Check proximity to any line (within 20px)
  for (const line of piece.lines) {
    const t = findClosestT(line, pt);
    const closest = getBezierPoint(line, t);
    if (Math.hypot(pt.x - closest.x, pt.y - closest.y) <= 20) {
      return true;
    }
  }

  // 3. Check proximity to texts
  for (const txt of piece.texts) {
    const w = Math.max(20, txt.text.length * txt.fontSize * 0.6);
    const h = txt.fontSize * 1.2;
    if (
      pt.x >= txt.x - w / 2 - 10 &&
      pt.x <= txt.x + w / 2 + 10 &&
      pt.y >= txt.y - h / 2 - 10 &&
      pt.y <= txt.y + h / 2 + 10
    ) {
      return true;
    }
  }

  // 4. Check proximity to stamps
  for (const stamp of piece.stamps) {
    const half = stamp.size / 2 + 10;
    if (
      pt.x >= stamp.x - half &&
      pt.x <= stamp.x + half &&
      pt.y >= stamp.y - half &&
      pt.y <= stamp.y + half
    ) {
      return true;
    }
  }

  return false;
}
export function findConnectedPath(lines: EditLine[], hitIndex: number): { path: EditLine[], isClosed: boolean } {
  if (hitIndex < 0 || hitIndex >= lines.length) return { path: [], isClosed: false };
  
  const EPSILON = 10.0; // max pixel distance to consider endpoints connected
  const isConnected = (p1: Point, p2: Point) => Math.hypot(p1.x - p2.x, p1.y - p2.y) < EPSILON;
  
  const hitLine = lines[hitIndex];
  const visited = new Set<number>();
  visited.add(hitIndex);
  
  let rightPath: EditLine[] = [];
  let rightEnd = { x: hitLine.x2, y: hitLine.y2 };
  
  // Walk forwards
  while (true) {
    let nextIndex = -1;
    let nextReversed = false;
    for (let i = 0; i < lines.length; i++) {
      if (visited.has(i)) continue;
      const candidate = lines[i];
      if (isConnected(rightEnd, { x: candidate.x1, y: candidate.y1 })) {
        nextIndex = i; nextReversed = false; break;
      } else if (isConnected(rightEnd, { x: candidate.x2, y: candidate.y2 })) {
        nextIndex = i; nextReversed = true; break;
      }
    }
    if (nextIndex === -1) break;
    
    visited.add(nextIndex);
    const nextLine = lines[nextIndex];
    if (nextReversed) {
      rightPath.push({ ...nextLine, x1: nextLine.x2, y1: nextLine.y2, x2: nextLine.x1, y2: nextLine.y1, cx1: nextLine.cx2, cy1: nextLine.cy2, cx2: nextLine.cx1, cy2: nextLine.cy1 });
      rightEnd = { x: nextLine.x1, y: nextLine.y1 };
    } else {
      rightPath.push(nextLine);
      rightEnd = { x: nextLine.x2, y: nextLine.y2 };
    }
  }

  let leftPath: EditLine[] = [];
  let leftEnd = { x: hitLine.x1, y: hitLine.y1 };
  
  // Walk backwards
  while (true) {
    let nextIndex = -1;
    let nextReversed = false;
    for (let i = 0; i < lines.length; i++) {
      if (visited.has(i)) continue;
      const candidate = lines[i];
      if (isConnected(leftEnd, { x: candidate.x2, y: candidate.y2 })) {
        nextIndex = i; nextReversed = false; break;
      } else if (isConnected(leftEnd, { x: candidate.x1, y: candidate.y1 })) {
        nextIndex = i; nextReversed = true; break;
      }
    }
    if (nextIndex === -1) break;
    
    visited.add(nextIndex);
    const nextLine = lines[nextIndex];
    if (nextReversed) {
      // It was connected at candidate.x1, so candidate goes x1 -> x2. 
      // But we are walking left, so the new line should flow into the current leftEnd.
      leftPath.unshift({ ...nextLine, x1: nextLine.x1, y1: nextLine.y1, x2: nextLine.x2, y2: nextLine.y2 });
      leftEnd = { x: nextLine.x2, y: nextLine.y2 };
    } else {
      // It was connected at candidate.x2, so candidate goes x2 -> x1.
      leftPath.unshift({ ...nextLine, x1: nextLine.x2, y1: nextLine.y2, x2: nextLine.x1, y2: nextLine.y1, cx1: nextLine.cx2, cy1: nextLine.cy2, cx2: nextLine.cx1, cy2: nextLine.cy1 });
      leftEnd = { x: nextLine.x1, y: nextLine.y1 };
    }
  }
  
  const fullPath = [...leftPath, hitLine, ...rightPath];
  const isClosed = fullPath.length > 2 && isConnected(leftEnd, rightEnd);
  
  return { path: fullPath, isClosed };
}

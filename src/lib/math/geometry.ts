import { Point } from "@/lib/canvas-utils";
import { getBezierNormal } from "./bezier";

export interface EditNotch { t: number; type: 1 | 2 | 3; }
export interface EditLine {
  x1: number; y1: number;
  x2: number; y2: number;
  cx1?: number; cy1?: number;
  cx2?: number; cy2?: number;
  notches?: EditNotch[];
  isGrainline?: boolean;
  grainlineArrows?: "start" | "end" | "both";
  grainlineLabel?: string;
  pathId?: string;
  isSeamAllowance?: boolean;
  points?: { x: number; y: number }[];
}

/**
 * REMINDER:
 * Display scale is standard 96 CSS pixels per inch (PPI).
 * Calibration rectifies the pattern image to true 1:1 physical scale (96 DPI).
 * Do NOT shrink or resize the rectified coordinates to arbitrary viewport dimensions.
 */
const CSS_PPI = 96;


export function parseDistanceToPixels(
  input: string, 
  fabric?: { unit?: 'in' | 'cm' | 'mm' | 'pt' | 'px' },
  _viewWidth?: number,
  _viewHeight?: number
): number {
  let val = 0;
  const str = input.toLowerCase().trim();
  let unit = fabric?.unit || 'in';
  
  const match = str.match(/^([\d./]+)\s*(in|cm|mm|pt|px)?$/);
  if (match) {
    const numStr = match[1];
    if (match[2]) unit = match[2] as any;
    
    if (numStr.includes('/')) {
      const parts = numStr.split('/');
      val = parseFloat(parts[0]) / parseFloat(parts[1]);
    } else {
      val = parseFloat(numStr);
    }
  } else {
    val = parseFloat(str);
  }
  if (isNaN(val)) return 0;
  
  if (unit === 'px') return val;
  if (unit === 'pt') return (val / 72) * CSS_PPI;
  let physicalInches = val;
  if (unit === 'cm') physicalInches = val / 2.54;
  else if ((unit as string) === 'mm') physicalInches = val / 25.4;
  
  return physicalInches * CSS_PPI;
}

/** How far a corner's point can reach (in multiples of the allowance) before it's cut square. */
const MITER_LIMIT = 2.5;

export function offsetPath(path: EditLine[], distancesPx: number | number[], isClosed: boolean): EditLine[] {
  if (path.length === 0) return [];
  
  const getDist = (i: number) => {
    return Array.isArray(distancesPx) ? (distancesPx[i] || 0) : distancesPx as number;
  };

  if (path.length === 1 && !isClosed) {
    const curr = path[0];
    const d = getDist(0);
    const n = getBezierNormal(curr, 0.5);
    const isBezier = curr.cx1 !== undefined;
    if (isBezier) {
      return [{
        x1: curr.x1 + n.x * d, y1: curr.y1 + n.y * d,
        x2: curr.x2 + n.x * d, y2: curr.y2 + n.y * d,
        cx1: curr.cx1! + n.x * d, cy1: curr.cy1! + n.y * d,
        cx2: curr.cx2! + n.x * d, cy2: curr.cy2! + n.y * d
      }];
    }
    return [{
      x1: curr.x1 + n.x * d, y1: curr.y1 + n.y * d,
      x2: curr.x2 + n.x * d, y2: curr.y2 + n.y * d
    }];
  }

  let isClockwise = false;
  if (isClosed) {
    let area = 0;
    for (let i = 0; i < path.length; i++) {
      const l1 = path[i];
      area += (l1.x2 - l1.x1) * (l1.y2 + l1.y1);
    }
    isClockwise = area < 0;
  }
  
  const dist = (i: number) => isClockwise ? -getDist(i) : getDist(i);

  const intersect = (p1: Point, v1: Point, p2: Point, v2: Point): Point => {
    const det = v1.x * v2.y - v1.y * v2.x;
    if (Math.abs(det) < 1e-6) return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const t = (dx * v2.y - dy * v2.x) / det;
    return { x: p1.x + v1.x * t, y: p1.y + v1.y * t };
  };

  const offsetLines: EditLine[] = [];
  const corners: Array<{ in: Point; out: Point }> = [];

  for (let i = 0; i < path.length + (isClosed ? 0 : 1); i++) {
    if (i === 0 && !isClosed) {
      const curr = path[0];
      const d = dist(0);
      const n = getBezierNormal(curr, 0);
      const p = { x: curr.x1 + n.x * d, y: curr.y1 + n.y * d };
      corners.push({ in: p, out: p });
      continue;
    }
    if (i === path.length && !isClosed) {
      const prev = path[path.length - 1];
      const d = dist(path.length - 1);
      const n = getBezierNormal(prev, 1);
      const p = { x: prev.x2 + n.x * d, y: prev.y2 + n.y * d };
      corners.push({ in: p, out: p });
      continue;
    }

    const currIdx = i % path.length;
    const prevIdx = (i - 1 + path.length) % path.length;

    const curr = path[currIdx];
    const prev = path[prevIdx];

    const currStartNormal = getBezierNormal(curr, 0);
    const prevEndNormal = getBezierNormal(prev, 1);

    const dCurr = dist(currIdx);
    const dPrev = dist(prevIdx);

    // Offset points
    const pPrev = { x: prev.x2 + prevEndNormal.x * dPrev, y: prev.y2 + prevEndNormal.y * dPrev };
    const pCurr = { x: curr.x1 + currStartNormal.x * dCurr, y: curr.y1 + currStartNormal.y * dCurr };

    // Tangents
    const tPrev = { x: prevEndNormal.y, y: -prevEndNormal.x };
    const tCurr = { x: currStartNormal.y, y: -currStartNormal.x };

    // Intersect the two offset lines, cutting sharp convex corners square at the miter limit.
    const det = tPrev.x * tCurr.y - tPrev.y * tCurr.x;
    const sameDir = tPrev.x * tCurr.x + tPrev.y * tCurr.y > 0;
    if (Math.abs(det) < 0.08 && sameDir) {
      if (Math.abs(dPrev - dCurr) < 1e-3) {
        const mid = { x: (pPrev.x + pCurr.x) / 2, y: (pPrev.y + pCurr.y) / 2 };
        corners.push({ in: mid, out: mid });
      } else {
        corners.push({ in: pPrev, out: pCurr });
      }
      continue;
    }

    const rawMiter = intersect(pPrev, tPrev, pCurr, tCurr);
    const cornerPt = { x: curr.x1, y: curr.y1 };
    const maxMiterDist = Math.max(Math.abs(dPrev), Math.abs(dCurr)) * MITER_LIMIT;
    const miterDist = Math.hypot(rawMiter.x - cornerPt.x, rawMiter.y - cornerPt.y);
    const signPrev = dPrev >= 0 ? 1 : -1;
    const nPrev = { x: prevEndNormal.x * signPrev, y: prevEndNormal.y * signPrev };
    const isConvex = tCurr.x * nPrev.x + tCurr.y * nPrev.y < 0;

    if (miterDist > maxMiterDist && maxMiterDist > 0) {
      if (isConvex) {
        const bx = (rawMiter.x - cornerPt.x) / miterDist;
        const by = (rawMiter.y - cornerPt.y) / miterDist;
        const dotPrev = tPrev.x * bx + tPrev.y * by;
        const dotCurr = tCurr.x * bx + tCurr.y * by;
        if (Math.abs(dotPrev) < 0.05 || Math.abs(dotCurr) < 0.05) {
          corners.push({ in: pPrev, out: pCurr });
        } else {
          const kPrev = (maxMiterDist - ((pPrev.x - cornerPt.x) * bx + (pPrev.y - cornerPt.y) * by)) / dotPrev;
          const kCurr = (maxMiterDist - ((pCurr.x - cornerPt.x) * bx + (pCurr.y - cornerPt.y) * by)) / dotCurr;
          corners.push({
            in: { x: pPrev.x + tPrev.x * kPrev, y: pPrev.y + tPrev.y * kPrev },
            out: { x: pCurr.x + tCurr.x * kCurr, y: pCurr.y + tCurr.y * kCurr },
          });
        }
      } else if (Math.abs(det) < 0.15) {
        corners.push({ in: pPrev, out: pCurr });
      } else {
        corners.push({ in: rawMiter, out: rawMiter });
      }
    } else {
      corners.push({ in: rawMiter, out: rawMiter });
    }
  }

  // Collapse short segments whose offset inverted backward between close nodes.
  for (let i = 0; i < path.length; i++) {
    const curr = path[i];
    const origDx = curr.x2 - curr.x1;
    const origDy = curr.y2 - curr.y1;
    const origLen = Math.hypot(origDx, origDy);
    if (origLen < 1e-6) continue;
    const prevIdx = (i - 1 + path.length) % path.length;
    const nextIdx = (i + 1) % path.length;
    const maxNeighborDist = Math.max(
      Math.abs(dist(i)),
      isClosed || i > 0 ? Math.abs(dist(prevIdx)) : 0,
      isClosed || i < path.length - 1 ? Math.abs(dist(nextIdx)) : 0,
    );
    if (origLen >= maxNeighborDist * 2) continue;
    const startCorner = corners[i];
    const endCorner = isClosed ? corners[(i + 1) % corners.length] : corners[i + 1];
    const offDx = endCorner.in.x - startCorner.out.x;
    const offDy = endCorner.in.y - startCorner.out.y;
    if (offDx * origDx + offDy * origDy < 0) {
      const mid = {
        x: (startCorner.out.x + endCorner.in.x) / 2,
        y: (startCorner.out.y + endCorner.in.y) / 2,
      };
      const startShared = startCorner.in === startCorner.out;
      const endShared = endCorner.in === endCorner.out;
      startCorner.out = mid;
      if (startShared) startCorner.in = mid;
      endCorner.in = mid;
      if (endShared) endCorner.out = mid;
    }
  }

  for (let i = 0; i < path.length; i++) {
    const curr = path[i];
    const d = dist(i);
    const startCorner = corners[i];
    const endCorner = isClosed ? corners[(i + 1) % corners.length] : corners[i + 1];

    const isBezier = curr.cx1 !== undefined && curr.cy1 !== undefined && curr.cx2 !== undefined && curr.cy2 !== undefined;
    if (isBezier) {
      const n1 = getBezierNormal(curr, 0.33);
      const n2 = getBezierNormal(curr, 0.66);
      offsetLines.push({
        x1: startCorner.out.x, y1: startCorner.out.y,
        x2: endCorner.in.x, y2: endCorner.in.y,
        cx1: curr.cx1! + n1.x * d, cy1: curr.cy1! + n1.y * d,
        cx2: curr.cx2! + n2.x * d, cy2: curr.cy2! + n2.y * d
      });
    } else {
      offsetLines.push({
        x1: startCorner.out.x, y1: startCorner.out.y,
        x2: endCorner.in.x, y2: endCorner.in.y
      });
    }
    if (endCorner.in !== endCorner.out) {
      offsetLines.push({
        x1: endCorner.in.x, y1: endCorner.in.y,
        x2: endCorner.out.x, y2: endCorner.out.y
      });
    }
  }
  return offsetLines;
}
























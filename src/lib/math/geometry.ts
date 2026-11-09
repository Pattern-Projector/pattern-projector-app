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
  settings?: { fabricDimensions?: { unit?: 'in' | 'cm' | 'mm' | 'pt' | 'px' } },
  _viewWidth?: number,
  _viewHeight?: number
): number {
  let val = 0;
  const str = input.toLowerCase().trim();
  let unit = settings?.fabricDimensions?.unit || 'in';
  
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
  const miters: Point[] = [];
  
  for (let i = 0; i < path.length + (isClosed ? 0 : 1); i++) {
    if (i === 0 && !isClosed) {
      const curr = path[0];
      const d = dist(0);
      const n = getBezierNormal(curr, 0);
      miters.push({ x: curr.x1 + n.x * d, y: curr.y1 + n.y * d });
      continue;
    }
    if (i === path.length && !isClosed) {
      const prev = path[path.length - 1];
      const d = dist(path.length - 1);
      const n = getBezierNormal(prev, 1);
      miters.push({ x: prev.x2 + n.x * d, y: prev.y2 + n.y * d });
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
    
    // Intersect the two offset lines, with a miter limit to prevent extreme spikes
    const rawMiter = intersect(pPrev, tPrev, pCurr, tCurr);
    const cornerPt = { x: curr.x1, y: curr.y1 };
    const maxMiterDist = Math.max(Math.abs(dCurr), Math.abs(dPrev)) * 2.5;
    const miterDist = Math.hypot(rawMiter.x - cornerPt.x, rawMiter.y - cornerPt.y);
    if (miterDist > maxMiterDist && maxMiterDist > 0) {
      const avgX = (pPrev.x + pCurr.x) / 2;
      const avgY = (pPrev.y + pCurr.y) / 2;
      const dirX = avgX - cornerPt.x;
      const dirY = avgY - cornerPt.y;
      const dirLen = Math.hypot(dirX, dirY);
      const targetLen = Math.max(Math.abs(dCurr), Math.abs(dPrev));
      if (dirLen > 1e-4) {
        miters.push({
          x: cornerPt.x + (dirX / dirLen) * targetLen,
          y: cornerPt.y + (dirY / dirLen) * targetLen
        });
      } else {
        miters.push({ x: avgX, y: avgY });
      }
    } else {
      miters.push(rawMiter);
    }
  }
  
  for (let i = 0; i < path.length; i++) {
    const curr = path[i];
    const d = dist(i);
    const startMiter = miters[i];
    const endMiter = miters[i + 1] || miters[0];
    
    const isBezier = curr.cx1 !== undefined && curr.cy1 !== undefined && curr.cx2 !== undefined && curr.cy2 !== undefined;
    if (isBezier) {
      const n1 = getBezierNormal(curr, 0.33);
      const n2 = getBezierNormal(curr, 0.66);
      offsetLines.push({
        x1: startMiter.x, y1: startMiter.y,
        x2: endMiter.x, y2: endMiter.y,
        cx1: curr.cx1! + n1.x * d, cy1: curr.cy1! + n1.y * d,
        cx2: curr.cx2! + n2.x * d, cy2: curr.cy2! + n2.y * d
      });
    } else {
      offsetLines.push({
        x1: startMiter.x, y1: startMiter.y,
        x2: endMiter.x, y2: endMiter.y
      });
    }
  }
  return offsetLines;
}
























import { Point, Matrix3x3, getPerspectiveTransform, transformPoint, isQuadConvex, matTranslate, matRotate, mmul } from "@/lib/canvas-utils";
import { getBezierNormal } from "./bezier";
import { findConnectedPath } from "./intersection";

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
export interface EditText { x: number; y: number; text: string; fontSize: number; rotation: number; }
export interface EditStamp { x: number; y: number; icon: string; size: number; rotation: number; svgData?: string; }
export interface EditFoldLine { x1: number; y1: number; x2: number; y2: number; lineIndex?: number; }
export interface PatternGroup {
  id: string; name: string; visible: boolean; x: number; y: number; rotation: number; scaleX: number; scaleY: number;
  clipSrc?: string; fileData?: File | null; foldLine?: EditFoldLine | null;
  lines: EditLine[]; texts: EditText[]; stamps: EditStamp[];
}
export function getPathLines(lines: EditLine[], target: number | string): EditLine[] {
  if (typeof target === "string") {
    return lines.filter(l => l.pathId === target);
  }
  if (target < 0 || target >= lines.length) return [];
  const line = lines[target];
  if (line.pathId) {
    return lines.filter(l => l.pathId === line.pathId);
  }
  return findConnectedPath(lines, target).path;
}

export function getPathVertices(pathLines: EditLine[]): Point[] {
  const vertices: Point[] = [];
  const EPSILON = 2.0;
  const isDuplicate = (p: Point) => vertices.some(v => Math.hypot(v.x - p.x, v.y - p.y) < EPSILON);

  pathLines.forEach(l => {
    const p1 = { x: l.x1, y: l.y1 };
    const p2 = { x: l.x2, y: l.y2 };
    if (!isDuplicate(p1)) vertices.push(p1);
    if (!isDuplicate(p2)) vertices.push(p2);
  });

  return vertices;
}

export function movePathVertex(lines: EditLine[], oldPt: Point, newPt: Point) {
  const EPSILON = 2.0;
  const dx = newPt.x - oldPt.x;
  const dy = newPt.y - oldPt.y;
  lines.forEach(l => {
    if (Math.hypot(l.x1 - oldPt.x, l.y1 - oldPt.y) < EPSILON) {
      l.x1 = newPt.x;
      l.y1 = newPt.y;
      if (l.cx1 !== undefined && l.cy1 !== undefined) {
        l.cx1 += dx;
        l.cy1 += dy;
      }
    }
    if (Math.hypot(l.x2 - oldPt.x, l.y2 - oldPt.y) < EPSILON) {
      l.x2 = newPt.x;
      l.y2 = newPt.y;
      if (l.cx2 !== undefined && l.cy2 !== undefined) {
        l.cx2 += dx;
        l.cy2 += dy;
      }
    }
  });
}

export function movePathLines(pathLines: EditLine[], dx: number, dy: number) {
  pathLines.forEach(l => {
    l.x1 += dx;
    l.y1 += dy;
    l.x2 += dx;
    l.y2 += dy;
    if (l.cx1 !== undefined && l.cy1 !== undefined) {
      l.cx1 += dx;
      l.cy1 += dy;
    }
    if (l.cx2 !== undefined && l.cy2 !== undefined) {
      l.cx2 += dx;
      l.cy2 += dy;
    }
  });
}

/**
 * REMINDER:
 * Display scale is standard 96 CSS pixels per inch (PPI).
 * Calibration rectifies the pattern image to true 1:1 physical scale (96 DPI).
 * Do NOT shrink or resize the rectified coordinates to arbitrary viewport dimensions.
 */
export const CSS_PPI = 96;

export function getPpi(
  _settings?: { fabricDimensions?: { unit?: 'in' | 'cm' | 'mm' | 'pt' | 'px' } },
  _viewWidth?: number,
  _viewHeight?: number
): number {
  return CSS_PPI;
}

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


/**
 * REMINDER:
 * The calibration quad `pts` represents a physical rectangle of `width x height` in `unit`.
 * In standard CSS coordinates, 1 inch = 96px (CSS_PPI = 96).
 * We rectify `pts` into a fixed rectangle [0, 0] -> [targetW, targetH] in document space,
 * where targetW = widthInInches * 96 and targetH = heightInInches * 96.
 * This coordinate system is completely independent of dynamic viewport dimensions so that drawings
 * never shift relative to the background image when resizing or reopening patterns.
 */
export function getRectifyMatrix(
  pts: Point[], 
  width: number, 
  height: number, 
  unit: "in" | "cm" = "in",
  _viewWidth?: number,
  _viewHeight?: number
): Matrix3x3 | null {
  if (!pts || pts.length < 4 || !isQuadConvex(pts)) return null;

  const w = width > 0 ? width : 24;
  const h = height > 0 ? height : 16;
  const widthInInches = unit === "cm" ? w / 2.54 : w;
  const heightInInches = unit === "cm" ? h / 2.54 : h;

  const targetW = widthInInches * CSS_PPI;
  const targetH = heightInInches * CSS_PPI;

  const dst: Point[] = [
    { x: 0, y: 0 },
    { x: targetW, y: 0 },
    { x: targetW, y: targetH },
    { x: 0, y: targetH }
  ];

  return getPerspectiveTransform(pts, dst);
}

export function getImageQuadCoords(
  pts: Point[],
  containerWidth: number,
  containerHeight: number,
  imgWidth: number,
  imgHeight: number,
  rotation: number = 0
): Point[] {
  if (pts.length < 4 || containerWidth <= 0 || containerHeight <= 0 || imgWidth <= 0 || imgHeight <= 0) {
    return pts;
  }

  const cx = containerWidth / 2;
  const cy = containerHeight / 2;
  const rad = (-rotation * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  const scale = Math.min(containerWidth / imgWidth, containerHeight / imgHeight);
  const drawnW = imgWidth * scale;
  const drawnH = imgHeight * scale;
  const offsetX = (containerWidth - drawnW) / 2;
  const offsetY = (containerHeight - drawnH) / 2;

  return pts.map((p) => {
    let ux = p.x;
    let uy = p.y;
    if (rotation !== 0) {
      const dx = p.x - cx;
      const dy = p.y - cy;
      ux = cx + dx * cosA - dy * sinA;
      uy = cy + dx * sinA + dy * cosA;
    }
    return {
      x: (ux - offsetX) / scale,
      y: (uy - offsetY) / scale,
    };
  });
}

export function getWarpBounds(
  imageWidth: number,
  imageHeight: number,
  sourceQuad: Point[],
  targetWidth: number,
  targetHeight: number
): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } {
  if (sourceQuad.length < 4 || imageWidth <= 0 || imageHeight <= 0) {
    return { minX: 0, minY: 0, maxX: targetWidth, maxY: targetHeight, width: targetWidth, height: targetHeight };
  }

  const dstCorners: Point[] = [
    { x: 0, y: 0 },
    { x: targetWidth, y: 0 },
    { x: targetWidth, y: targetHeight },
    { x: 0, y: targetHeight }
  ];
  const matForward = getPerspectiveTransform(sourceQuad, dstCorners);

  const imgCorners: Point[] = [
    { x: 0, y: 0 },
    { x: imageWidth, y: 0 },
    { x: imageWidth, y: imageHeight },
    { x: 0, y: imageHeight }
  ];

  const transformedCorners = imgCorners.map(p => transformPoint(p, matForward));
  const valid = transformedCorners.every(p => isFinite(p.x) && isFinite(p.y));

  if (!valid) {
    return { minX: 0, minY: 0, maxX: targetWidth, maxY: targetHeight, width: targetWidth, height: targetHeight };
  }

  let minX = Math.floor(Math.min(...transformedCorners.map(p => p.x)));
  let minY = Math.floor(Math.min(...transformedCorners.map(p => p.y)));
  let maxX = Math.ceil(Math.max(...transformedCorners.map(p => p.x)));
  let maxY = Math.ceil(Math.max(...transformedCorners.map(p => p.y)));

  const maxSpanX = targetWidth * 4;
  const maxSpanY = targetHeight * 4;
  minX = Math.max(-maxSpanX, minX);
  minY = Math.max(-maxSpanY, minY);
  maxX = Math.min(targetWidth + maxSpanX, maxX);
  maxY = Math.min(targetHeight + maxSpanY, maxY);

  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);

  return { minX, minY, maxX, maxY, width, height };
}

export function warpImageToCanvas(
  image: CanvasImageSource,
  sourceQuad: Point[],
  targetWidth: number,
  targetHeight: number,
  canvas: HTMLCanvasElement,
  bounds?: { minX: number; minY: number; maxX: number; maxY: number },
  gridCols = 16,
  gridRows = 16
) {
  const b = bounds || { minX: 0, minY: 0, maxX: targetWidth, maxY: targetHeight };
  const spanX = Math.max(1, b.maxX - b.minX);
  const spanY = Math.max(1, b.maxY - b.minY);

  const maxDim = 2560;
  const bufferScale = Math.min(1, maxDim / Math.max(spanX, spanY));
  const bufW = Math.max(1, Math.round(spanX * bufferScale));
  const bufH = Math.max(1, Math.round(spanY * bufferScale));

  if (canvas.width !== bufW || canvas.height !== bufH) {
    canvas.width = bufW;
    canvas.height = bufH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, bufW, bufH);

  if (sourceQuad.length < 4) {
    ctx.drawImage(image, 0, 0, bufW, bufH);
    return;
  }

  const dstCorners: Point[] = [
    { x: 0, y: 0 },
    { x: targetWidth, y: 0 },
    { x: targetWidth, y: targetHeight },
    { x: 0, y: targetHeight }
  ];
  const matWorldToImage = getPerspectiveTransform(dstCorners, sourceQuad);

  const dx = spanX / gridCols;
  const dy = spanY / gridRows;

  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      const wx0 = b.minX + c * dx;
      const wy0 = b.minY + r * dy;
      const wx1 = b.minX + (c + 1) * dx;
      const wy1 = b.minY + (r + 1) * dy;

      const p00 = transformPoint({ x: wx0, y: wy0 }, matWorldToImage);
      const p10 = transformPoint({ x: wx1, y: wy0 }, matWorldToImage);
      const p11 = transformPoint({ x: wx1, y: wy1 }, matWorldToImage);
      const p01 = transformPoint({ x: wx0, y: wy1 }, matWorldToImage);

      const d00 = { x: (wx0 - b.minX) * bufferScale, y: (wy0 - b.minY) * bufferScale };
      const d10 = { x: (wx1 - b.minX) * bufferScale, y: (wy0 - b.minY) * bufferScale };
      const d11 = { x: (wx1 - b.minX) * bufferScale, y: (wy1 - b.minY) * bufferScale };
      const d01 = { x: (wx0 - b.minX) * bufferScale, y: (wy1 - b.minY) * bufferScale };

      drawAffineTriangle(ctx, image, p00, p10, p01, d00, d10, d01);
      drawAffineTriangle(ctx, image, p10, p11, p01, d10, d11, d01);
    }
  }
}

function drawAffineTriangle(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  s0: Point, s1: Point, s2: Point,
  d0: Point, d1: Point, d2: Point
) {
  const denom = s0.x * (s1.y - s2.y) - s1.x * (s0.y - s2.y) + s2.x * (s0.y - s1.y);
  if (Math.abs(denom) <= 1e-6) return;

  const a = (d0.x * (s1.y - s2.y) + d1.x * (s2.y - s0.y) + d2.x * (s0.y - s1.y)) / denom;
  const b = (d0.y * (s1.y - s2.y) + d1.y * (s2.y - s0.y) + d2.y * (s0.y - s1.y)) / denom;
  const c = (d0.x * (s2.x - s1.x) + d1.x * (s0.x - s2.x) + d2.x * (s1.x - s0.x)) / denom;
  const d = (d0.y * (s2.x - s1.x) + d1.y * (s0.x - s2.x) + d2.y * (s1.x - s0.x)) / denom;
  const e = (d0.x * (s1.x * s2.y - s2.x * s1.y) + d1.x * (s2.x * s0.y - s0.x * s2.y) + d2.x * (s0.x * s1.y - s1.x * s0.y)) / denom;
  const f = (d0.y * (s1.x * s2.y - s2.x * s1.y) + d1.y * (s2.x * s0.y - s0.x * s2.y) + d2.y * (s0.x * s1.y - s1.x * s0.y)) / denom;

  const cx = (d0.x + d1.x + d2.x) / 3;
  const cy = (d0.y + d1.y + d2.y) / 3;
  const expand = (p: Point): Point => {
    const vx = p.x - cx;
    const vy = p.y - cy;
    const len = Math.hypot(vx, vy);
    if (len < 1e-3) return p;
    return { x: p.x + (vx / len) * 0.75, y: p.y + (vy / len) * 0.75 };
  };
  const cd0 = expand(d0);
  const cd1 = expand(d1);
  const cd2 = expand(d2);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cd0.x, cd0.y);
  ctx.lineTo(cd1.x, cd1.y);
  ctx.lineTo(cd2.x, cd2.y);
  ctx.closePath();
  ctx.clip();

  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

export function getRotationMatrix(rot: number, cx: number, cy: number): Matrix3x3 {
  if (!rot) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const T1 = matTranslate(cx, cy);
  const R = matRotate(rot);
  const T2 = matTranslate(-cx, -cy);
  return mmul(T1, mmul(R, T2));
}

export interface PieceBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
}

export function getPieceBounds(piece: { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[] }): PieceBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includePoint = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  const group = piece as any;
  if (group.clipSrc) {
    const svgMatch = group.clipSrc.match(/viewBox=["']\s*[\-\d\.]+[,\s]+[\-\d\.]+[,\s]+([\-\d\.]+)[,\s]+([\-\d\.]+)\s*["']/);
    if (svgMatch) {
      includePoint(0, 0);
      includePoint(parseFloat(svgMatch[1]), parseFloat(svgMatch[2]));
    } else {
      const wMatch = group.clipSrc.match(/width=["']([\d\.]+)["']/);
      const hMatch = group.clipSrc.match(/height=["']([\d\.]+)["']/);
      if (wMatch && hMatch) {
        includePoint(0, 0);
        includePoint(parseFloat(wMatch[1]), parseFloat(hMatch[1]));
      }
    }
  }

  piece.lines.forEach((l) => {
    includePoint(l.x1, l.y1);
    includePoint(l.x2, l.y2);
    if (l.cx1 !== undefined && l.cy1 !== undefined) includePoint(l.cx1, l.cy1);
    if (l.cx2 !== undefined && l.cy2 !== undefined) includePoint(l.cx2, l.cy2);
  });

  piece.texts.forEach((t) => {
    const w = Math.max(20, t.text.length * t.fontSize * 0.6);
    const h = t.fontSize * 1.2;
    includePoint(t.x - w / 2, t.y - h / 2);
    includePoint(t.x + w / 2, t.y + h / 2);
  });

  piece.stamps.forEach((s) => {
    const half = s.size / 2;
    includePoint(s.x - half, s.y - half);
    includePoint(s.x + half, s.y + half);
  });

  if (!isFinite(minX) || !isFinite(minY)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, cx: 0, cy: 0, width: 0, height: 0 };
  }

  const width = maxX - minX;
  const height = maxY - minY;
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: minX + width / 2,
    cy: minY + height / 2,
    width,
    height
  };
}

export function mirrorPieceElements(
  piece: { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[] },
  axis: "horizontal" | "vertical" = "horizontal",
  center?: { x: number; y: number }
) {
  const bounds = getPieceBounds(piece);
  if (bounds.width === 0 && bounds.height === 0 && !center) return;

  const cx = center ? center.x : bounds.cx;
  const cy = center ? center.y : bounds.cy;

  piece.lines.forEach((line) => {
    if (axis === "horizontal") {
      line.x1 = 2 * cx - line.x1;
      line.x2 = 2 * cx - line.x2;
      if (line.cx1 !== undefined) line.cx1 = 2 * cx - line.cx1;
      if (line.cx2 !== undefined) line.cx2 = 2 * cx - line.cx2;
      if (line.points) {
        line.points.forEach(p => { p.x = 2 * cx - p.x; });
      }
    } else {
      line.y1 = 2 * cy - line.y1;
      line.y2 = 2 * cy - line.y2;
      if (line.cy1 !== undefined) line.cy1 = 2 * cy - line.cy1;
      if (line.cy2 !== undefined) line.cy2 = 2 * cy - line.cy2;
      if (line.points) {
        line.points.forEach(p => { p.y = 2 * cy - p.y; });
      }
    }
  });

  piece.texts.forEach((text) => {
    if (axis === "horizontal") {
      text.x = 2 * cx - text.x;
      text.rotation = (360 - text.rotation) % 360;
    } else {
      text.y = 2 * cy - text.y;
      text.rotation = (180 - text.rotation + 360) % 360;
    }
  });

  piece.stamps.forEach((stamp) => {
    if (axis === "horizontal") {
      stamp.x = 2 * cx - stamp.x;
      stamp.rotation = (360 - stamp.rotation) % 360;
    } else {
      stamp.y = 2 * cy - stamp.y;
      stamp.rotation = (180 - stamp.rotation + 360) % 360;
    }
  });
}

export function rotatePoint(p: Point, angleDeg: number, center: Point): Point {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos
  };
}

export function rotatePieceElements(
  piece: { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[] },
  angleDeg: number,
  center?: Point
) {
  if (angleDeg === 0) return;
  const bounds = getPieceBounds(piece);
  const c: Point = center || { x: bounds.cx, y: bounds.cy };

  piece.lines.forEach((line) => {
    const p1 = rotatePoint({ x: line.x1, y: line.y1 }, angleDeg, c);
    line.x1 = p1.x;
    line.y1 = p1.y;

    const p2 = rotatePoint({ x: line.x2, y: line.y2 }, angleDeg, c);
    line.x2 = p2.x;
    line.y2 = p2.y;

    if (line.cx1 !== undefined && line.cy1 !== undefined) {
      const c1 = rotatePoint({ x: line.cx1, y: line.cy1 }, angleDeg, c);
      line.cx1 = c1.x;
      line.cy1 = c1.y;
    }
    if (line.cx2 !== undefined && line.cy2 !== undefined) {
      const c2 = rotatePoint({ x: line.cx2, y: line.cy2 }, angleDeg, c);
      line.cx2 = c2.x;
      line.cy2 = c2.y;
    }
    
    if (line.points) {
      line.points.forEach(p => {
        const rp = rotatePoint(p, angleDeg, c);
        p.x = rp.x;
        p.y = rp.y;
      });
    }
  });

  piece.texts.forEach((text) => {
    const p = rotatePoint({ x: text.x, y: text.y }, angleDeg, c);
    text.x = p.x;
    text.y = p.y;
    text.rotation = (text.rotation + angleDeg + 360) % 360;
  });

  piece.stamps.forEach((stamp) => {
    const p = rotatePoint({ x: stamp.x, y: stamp.y }, angleDeg, c);
    stamp.x = p.x;
    stamp.y = p.y;
    stamp.rotation = (stamp.rotation + angleDeg + 360) % 360;
  });
}

export function getGrainlineAngle(line: EditLine): number {
  return (Math.atan2(line.y2 - line.y1, line.x2 - line.x1) * 180) / Math.PI;
}

export function movePieceElements(
  piece: { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[]; foldLine?: EditFoldLine | null },
  dx: number,
  dy: number
) {
  piece.lines.forEach((l) => {
    l.x1 += dx;
    l.y1 += dy;
    l.x2 += dx;
    l.y2 += dy;
    if (l.cx1 !== undefined && l.cy1 !== undefined) {
      l.cx1 += dx;
      l.cy1 += dy;
    }
    if (l.cx2 !== undefined && l.cy2 !== undefined) {
      l.cx2 += dx;
      l.cy2 += dy;
    }
  });

  if (piece.foldLine) {
    piece.foldLine.x1 += dx;
    piece.foldLine.y1 += dy;
    piece.foldLine.x2 += dx;
    piece.foldLine.y2 += dy;
  }

  piece.texts.forEach((t) => {
    t.x += dx;
    t.y += dy;
  });

  piece.stamps.forEach((s) => {
    s.x += dx;
    s.y += dy;
  });
}


export function reflectPointAcrossLine(
  pt: Point,
  line: { x1: number; y1: number; x2: number; y2: number }
): Point {
  const dx = line.x2 - line.x1;
  const dy = line.y2 - line.y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return { x: 2 * line.x1 - pt.x, y: 2 * line.y1 - pt.y };
  }
  const t = ((pt.x - line.x1) * dx + (pt.y - line.y1) * dy) / lenSq;
  const projX = line.x1 + t * dx;
  const projY = line.y1 + t * dy;
  return {
    x: 2 * projX - pt.x,
    y: 2 * projY - pt.y,
  };
}

export function reflectLineAcrossFold(
  line: EditLine,
  foldLine: { x1: number; y1: number; x2: number; y2: number }
): EditLine {
  const p1 = reflectPointAcrossLine({ x: line.x1, y: line.y1 }, foldLine);
  const p2 = reflectPointAcrossLine({ x: line.x2, y: line.y2 }, foldLine);
  const mirrored: EditLine = {
    x1: p1.x,
    y1: p1.y,
    x2: p2.x,
    y2: p2.y,
    pathId: line.pathId ? `${line.pathId}_mirrored` : undefined,
    isGrainline: line.isGrainline,
    grainlineArrows: line.grainlineArrows,
    grainlineLabel: line.grainlineLabel,
  };

  if (line.cx1 !== undefined && line.cy1 !== undefined) {
    const c1 = reflectPointAcrossLine({ x: line.cx1, y: line.cy1 }, foldLine);
    mirrored.cx1 = c1.x;
    mirrored.cy1 = c1.y;
  }
  if (line.cx2 !== undefined && line.cy2 !== undefined) {
    const c2 = reflectPointAcrossLine({ x: line.cx2, y: line.cy2 }, foldLine);
    mirrored.cx2 = c2.x;
    mirrored.cy2 = c2.y;
  }
  if (line.notches && line.notches.length > 0) {
    mirrored.notches = line.notches.map((n) => ({ ...n }));
  }

  return mirrored;
}

export function getMirroredElements(
  piece: { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[] },
  foldLine: { x1: number; y1: number; x2: number; y2: number }
): { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[] } {
  const foldAngle = (Math.atan2(foldLine.y2 - foldLine.y1, foldLine.x2 - foldLine.x1) * 180) / Math.PI;

  const lines = piece.lines.map((l) => reflectLineAcrossFold(l, foldLine));

  const texts: EditText[] = [];

  const stamps = piece.stamps.map((s) => {
    const p = reflectPointAcrossLine({ x: s.x, y: s.y }, foldLine);
    const newRot = (2 * foldAngle - s.rotation + 360) % 360;
    return {
      ...s,
      x: p.x,
      y: p.y,
      rotation: newRot,
    };
  });

  return { lines, texts, stamps };
}

export function getUnfoldedPieceBounds(
  piece: { lines: EditLine[]; texts: EditText[]; stamps: EditStamp[]; foldLine?: EditFoldLine | null }
): PieceBounds {
  const primaryBounds = getPieceBounds(piece);
  if (!piece.foldLine) return primaryBounds;
  const mirrored = getMirroredElements(piece, piece.foldLine);
  const mirroredBounds = getPieceBounds(mirrored);
  const minX = Math.min(primaryBounds.minX, mirroredBounds.minX);
  const maxX = Math.max(primaryBounds.maxX, mirroredBounds.maxX);
  const minY = Math.min(primaryBounds.minY, mirroredBounds.minY);
  const maxY = Math.max(primaryBounds.maxY, mirroredBounds.maxY);
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}





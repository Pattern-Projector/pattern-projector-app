export interface Point {
  x: number;
  y: number;
}

/** A straight line on screen, drawn with a colour ("#rrggbb"), a width and an opacity. */
export interface ScreenLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  opacity: number;
}

/** 3x3 Row-major matrix [c00, c01, c02, c10, c11, c12, c20, c21, c22] */
export type Matrix3x3 = number[];

/** Solves Ax = b for an 8x8 system using Gaussian elimination with partial pivoting. */
export function solve8x8(a: number[][], b: number[]): number[] | null {
  const n = 8;
  for (let i = 0; i < n; i++) {
    let max = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(a[j][i]) > Math.abs(a[max][i])) max = j;
    [a[i], a[max]] = [a[max], a[i]];
    [b[i], b[max]] = [b[max], b[i]];
    if (Math.abs(a[i][i]) < 1e-10) return null;
    for (let j = i + 1; j < n; j++) {
      const f = a[j][i] / a[i][i];
      b[j] -= f * b[i];
      for (let k = i; k < n; k++) a[j][k] -= f * a[i][k];
    }
  }
  const x = new Array(8).fill(0);
  for (let i = 7; i >= 0; i--) {
    let s = 0;
    for (let j = i + 1; j < 8; j++) s += a[i][j] * x[j];
    x[i] = (b[i] - s) / a[i][i];
  }
  return x;
}

/** Calculates a perspective transform from four pairs of corresponding points. */
export function getPerspectiveTransform(src: Point[], dst: Point[]): Matrix3x3 {
  const a: number[][] = Array.from(Array(8), () => new Array(8).fill(0));
  const b: number[] = new Array(8);
  for (let i = 0; i < 4; i++) {
    const sX = src[i].x, sY = src[i].y, dX = dst[i].x, dY = dst[i].y;
    a[i][0] = sX; a[i][1] = sY; a[i][2] = 1;
    a[i][6] = -sX * dX; a[i][7] = -sY * dX;
    b[i] = dX;
    a[i + 4][3] = sX; a[i + 4][4] = sY; a[i + 4][5] = 1;
    a[i + 4][6] = -sX * dY; a[i + 4][7] = -sY * dY;
    b[i + 4] = dY;
  }
  const res = solve8x8(a, b);
  return res ? [...res, 1] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
}

/** Row-major 3x3 matrix multiplication (a * b) */
export function mmul(a: Matrix3x3, b: Matrix3x3): Matrix3x3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8]
  ];
}

export const matTranslate = (x: number, y: number): Matrix3x3 => [1, 0, x, 0, 1, y, 0, 0, 1];
export const matScale = (sx: number, sy: number): Matrix3x3 => [sx, 0, 0, 0, sy, 0, 0, 0, 1];
export const matRotate = (deg: number): Matrix3x3 => {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
};

export function transformPoint(p: Point, m: Matrix3x3): Point {
  let w = p.x * m[6] + p.y * m[7] + m[8];
  w = 1 / w;
  return {
    x: (p.x * m[0] + p.y * m[1] + m[2]) * w,
    y: (p.x * m[3] + p.y * m[4] + m[5]) * w
  };
}

export function transformPointSafe(p: Point, m: Matrix3x3): Point | null {
  let w = p.x * m[6] + p.y * m[7] + m[8];
  if (w <= 0.000001) return null;
  w = 1 / w;
  return {
    x: (p.x * m[0] + p.y * m[1] + m[2]) * w,
    y: (p.x * m[3] + p.y * m[4] + m[5]) * w
  };
}

export function transformSimpleLine(line: [Point, Point], m: Matrix3x3): [Point, Point] {
  return [transformPoint(line[0], m), transformPoint(line[1], m)];
}

export function getPerspectiveMatrix(dst: Point[], w: number, h: number, reverse = false): Matrix3x3 {
  if (dst.length < 4) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const src = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  return reverse ? getPerspectiveTransform(dst, src) : getPerspectiveTransform(src, dst);
}

export function toMatrix3dString(m: Matrix3x3): string {
  return `matrix3d(${m[0]}, ${m[3]}, 0, ${m[6]}, ${m[1]}, ${m[4]}, 0, ${m[7]}, 0, 0, 1, 0, ${m[2]}, ${m[5]}, 0, ${m[8]})`;
}

export function getPointInQuad(pts: Point[], u: number, v: number): Point {
  if (pts.length < 4) return { x: 0, y: 0 };
  const src = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const mat = getPerspectiveTransform(src, pts);
  return transformPoint({ x: u, y: v }, mat);
}

export function getNormalizedCoords(p: Point, pts: Point[]) {
  if (pts.length < 4) return { u: 0.5, v: 0.5 };
  const src = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const invMat = getPerspectiveTransform(pts, src);
  const unitP = transformPoint(p, invMat);
  return { u: Math.max(0.001, unitP.x), v: Math.max(0.001, unitP.y) };
}

export function isQuadConvex(pts: Point[]): boolean {
  if (pts.length < 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const pPrev = pts[(i + 3) % 4];
    const pCurr = pts[i];
    const pNext = pts[(i + 1) % 4];
    const dx1 = pCurr.x - pPrev.x;
    const dy1 = pCurr.y - pPrev.y;
    const dx2 = pNext.x - pCurr.x;
    const dy2 = pNext.y - pCurr.y;
    const cp = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(cp) < 1e-6) return false;
    if (sign === 0) {
      sign = cp > 0 ? 1 : -1;
    } else if ((cp > 0 ? 1 : -1) !== sign) {
      return false;
    }
  }
  return true;
}

export function isQuadConvexProjective(pts: Point[], width = 1, height = 1): boolean {
  if (!isQuadConvex(pts)) return false;
  const m = getPerspectiveMatrix(pts, width, height);
  const wCorners = [
    m[8],
    m[6] * width + m[8],
    m[6] * width + m[7] * height + m[8],
    m[7] * height + m[8]
  ];
  return Math.min(...wCorners) > 0.05;
}

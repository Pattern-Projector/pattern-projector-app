/**
 * Reading SVG path data and transforms into plain points (curves sampled into short straight runs).
 */
import { IDENTITY_MATRIX, type Matrix2D, type Point2D } from "./types";

export function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function applyMatrix(m: Matrix2D, x: number, y: number): Point2D {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

export function parseSvgTransformAttr(transformStr: string | null): Matrix2D {
  if (!transformStr) return IDENTITY_MATRIX;
  let result: Matrix2D = IDENTITY_MATRIX;
  const regex = /(matrix|translate|scale|rotate)\s*\(([^)]+)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(transformStr)) !== null) {
    const fn = match[1].toLowerCase();
    const args = match[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .filter((n) => !isNaN(n));
    let m: Matrix2D = IDENTITY_MATRIX;
    if (fn === "matrix" && args.length >= 6) {
      m = [args[0], args[1], args[2], args[3], args[4], args[5]];
    } else if (fn === "translate" && args.length >= 1) {
      m = [1, 0, 0, 1, args[0], args[1] || 0];
    } else if (fn === "scale" && args.length >= 1) {
      const sx = args[0];
      const sy = args.length >= 2 ? args[1] : sx;
      m = [sx, 0, 0, sy, 0, 0];
    } else if (fn === "rotate" && args.length >= 1) {
      const rad = (args[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (args.length >= 3) {
        const cx = args[1];
        const cy = args[2];
        m = multiplyMatrix(
          [1, 0, 0, 1, cx, cy],
          multiplyMatrix([cos, sin, -sin, cos, 0, 0], [1, 0, 0, 1, -cx, -cy])
        );
      } else {
        m = [cos, sin, -sin, cos, 0, 0];
      }
    }
    result = multiplyMatrix(result, m);
  }
  return result;
}

/**
 * Parses an SVG path `d` attribute into an array of subpaths (each an array of 2D points).
 */
export function parsePathSubpaths(d: string, transform: Matrix2D): { points: Point2D[]; closed: boolean }[] {
  const subpaths: { points: Point2D[]; closed: boolean }[] = [];
  if (!d) return subpaths;

  const tokenRegex = /([a-df-zA-DF-Z])|([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)/g;
  const tokens: (string | number)[] = [];
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(d)) !== null) {
    if (match[1]) tokens.push(match[1]);
    else tokens.push(parseFloat(match[2]));
  }

  let idx = 0;
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let lastCmd = "";
  let currentPoints: Point2D[] = [];

  const pushPoint = (x: number, y: number) => {
    const pt = applyMatrix(transform, x, y);
    if (currentPoints.length > 0) {
      const prev = currentPoints[currentPoints.length - 1];
      if (Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1e-3) return;
    }
    currentPoints.push(pt);
  };

  const sampleCubic = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    const steps = 4;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3;
      const y = mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3;
      pushPoint(x, y);
    }
  };

  const sampleQuad = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
    const steps = 4;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const x = mt * mt * x0 + 2 * mt * t * x1 + t * t * x2;
      const y = mt * mt * y0 + 2 * mt * t * y1 + t * t * y2;
      pushPoint(x, y);
    }
  };

  let cmd = "";
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (typeof tok === "string") {
      cmd = tok;
      idx++;
    } else if (!cmd) {
      break;
    }

    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === "M") {
      if (idx + 1 >= tokens.length) break;
      const nx = (tokens[idx++] as number) + (isRel ? curX : 0);
      const ny = (tokens[idx++] as number) + (isRel ? curY : 0);
      if (currentPoints.length >= 2) {
        const first = currentPoints[0];
        const last = currentPoints[currentPoints.length - 1];
        const closed = currentPoints.length > 2 && Math.hypot(last.x - first.x, last.y - first.y) < 1.0;
        subpaths.push({ points: currentPoints, closed });
      }
      currentPoints = [];
      curX = startX = nx;
      curY = startY = ny;
      pushPoint(curX, curY);
      lastCmd = cmd;
      cmd = isRel ? "l" : "L";
    } else if (upper === "L") {
      if (idx + 1 >= tokens.length) break;
      curX = (tokens[idx++] as number) + (isRel ? curX : 0);
      curY = (tokens[idx++] as number) + (isRel ? curY : 0);
      pushPoint(curX, curY);
      lastCmd = cmd;
    } else if (upper === "H") {
      if (idx >= tokens.length) break;
      curX = (tokens[idx++] as number) + (isRel ? curX : 0);
      pushPoint(curX, curY);
      lastCmd = cmd;
    } else if (upper === "V") {
      if (idx >= tokens.length) break;
      curY = (tokens[idx++] as number) + (isRel ? curY : 0);
      pushPoint(curX, curY);
      lastCmd = cmd;
    } else if (upper === "C") {
      if (idx + 5 >= tokens.length) break;
      const x1 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y1 = (tokens[idx++] as number) + (isRel ? curY : 0);
      const x2 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y2 = (tokens[idx++] as number) + (isRel ? curY : 0);
      const x3 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y3 = (tokens[idx++] as number) + (isRel ? curY : 0);
      sampleCubic(curX, curY, x1, y1, x2, y2, x3, y3);
      lastCtrlX = x2;
      lastCtrlY = y2;
      curX = x3;
      curY = y3;
      lastCmd = cmd;
    } else if (upper === "S") {
      if (idx + 3 >= tokens.length) break;
      const prevUpper = lastCmd.toUpperCase();
      const x1 = prevUpper === "C" || prevUpper === "S" ? 2 * curX - lastCtrlX : curX;
      const y1 = prevUpper === "C" || prevUpper === "S" ? 2 * curY - lastCtrlY : curY;
      const x2 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y2 = (tokens[idx++] as number) + (isRel ? curY : 0);
      const x3 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y3 = (tokens[idx++] as number) + (isRel ? curY : 0);
      sampleCubic(curX, curY, x1, y1, x2, y2, x3, y3);
      lastCtrlX = x2;
      lastCtrlY = y2;
      curX = x3;
      curY = y3;
      lastCmd = cmd;
    } else if (upper === "Q") {
      if (idx + 3 >= tokens.length) break;
      const x1 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y1 = (tokens[idx++] as number) + (isRel ? curY : 0);
      const x2 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y2 = (tokens[idx++] as number) + (isRel ? curY : 0);
      sampleQuad(curX, curY, x1, y1, x2, y2);
      lastCtrlX = x1;
      lastCtrlY = y1;
      curX = x2;
      curY = y2;
      lastCmd = cmd;
    } else if (upper === "T") {
      if (idx + 1 >= tokens.length) break;
      const prevUpper = lastCmd.toUpperCase();
      const x1 = prevUpper === "Q" || prevUpper === "T" ? 2 * curX - lastCtrlX : curX;
      const y1 = prevUpper === "Q" || prevUpper === "T" ? 2 * curY - lastCtrlY : curY;
      const x2 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y2 = (tokens[idx++] as number) + (isRel ? curY : 0);
      sampleQuad(curX, curY, x1, y1, x2, y2);
      lastCtrlX = x1;
      lastCtrlY = y1;
      curX = x2;
      curY = y2;
      lastCmd = cmd;
    } else if (upper === "A") {
      if (idx + 6 >= tokens.length) break;
      idx += 5; // skip rx, ry, rot, largeArc, sweep
      curX = (tokens[idx++] as number) + (isRel ? curX : 0);
      curY = (tokens[idx++] as number) + (isRel ? curY : 0);
      pushPoint(curX, curY);
      lastCmd = cmd;
    } else if (upper === "Z") {
      pushPoint(startX, startY);
      curX = startX;
      curY = startY;
      if (currentPoints.length >= 2) {
        subpaths.push({ points: currentPoints, closed: true });
      }
      currentPoints = [];
      lastCmd = cmd;
      cmd = "";
    } else {
      break;
    }
  }

  if (currentPoints.length >= 2) {
    const first = currentPoints[0];
    const last = currentPoints[currentPoints.length - 1];
    const closed = currentPoints.length > 2 && Math.hypot(last.x - first.x, last.y - first.y) < 1.0;
    subpaths.push({ points: currentPoints, closed });
  }

  return subpaths;
}

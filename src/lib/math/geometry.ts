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

/** How far (in pixels) the fitted line may stray from the true offset before it's split in two. */
const OFFSET_TOLERANCE = 0.25;
/** How many times a curve may be split in two to follow its offset (up to 2^4 = 16 pieces). */
const OFFSET_MAX_SPLITS = 4;

function cubicAt(l: EditLine, t: number): Point {
  const m = 1 - t;
  const a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t;
  return {
    x: a * l.x1 + b * l.cx1! + c * l.cx2! + d * l.x2,
    y: a * l.y1 + b * l.cy1! + c * l.cy2! + d * l.y2,
  };
}

/** The curve cut in two at `t`, each half the same shape as the part it came from. */
function splitCubic(l: EditLine, t: number): [EditLine, EditLine] {
  const mix = (a: Point, b: Point): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const p0 = { x: l.x1, y: l.y1 }, p1 = { x: l.cx1!, y: l.cy1! }, p2 = { x: l.cx2!, y: l.cy2! }, p3 = { x: l.x2, y: l.y2 };
  const a = mix(p0, p1), b = mix(p1, p2), c = mix(p2, p3);
  const d = mix(a, b), e = mix(b, c), m = mix(d, e);
  return [
    { x1: p0.x, y1: p0.y, cx1: a.x, cy1: a.y, cx2: d.x, cy2: d.y, x2: m.x, y2: m.y },
    { x1: m.x, y1: m.y, cx1: e.x, cy1: e.y, cx2: c.x, cy2: c.y, x2: p3.x, y2: p3.y },
  ];
}

/**
 * A curve moved `d` to its left (negative: right), as a few curves that stay `d` from it all the
 * way along. Moving a curve's control points by `d` only works when it's nearly straight: on a
 * tight bend the line drawn drifts away from the allowance, so this fits the line to points that
 * are exactly `d` away, and splits the curve where one curve can't follow. `start` and `end` are
 * where the first and last pieces begin and end (a corner may have moved them along the offset).
 */
function offsetCubic(curve: EditLine, d: number, start: Point, end: Point, splits = 0): EditLine[] {
  const t0 = getBezierNormal(curve, 0);
  const t1 = getBezierNormal(curve, 1);
  // Unit tangents: the normal turned a quarter back.
  const tan0 = { x: t0.y, y: -t0.x };
  const tan1 = { x: t1.y, y: -t1.x };
  const target = (t: number): Point => {
    const n = getBezierNormal(curve, t);
    const p = cubicAt(curve, t);
    return { x: p.x + n.x * d, y: p.y + n.y * d };
  };

  // Least squares for how far each handle reaches along its tangent.
  const SAMPLES = 8;
  let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
  for (let i = 1; i < SAMPLES; i++) {
    const t = i / SAMPLES;
    const m = 1 - t;
    const B0 = m * m * m, B1 = 3 * m * m * t, B2 = 3 * m * t * t, B3 = t * t * t;
    const q = target(t);
    const rx = q.x - (start.x * (B0 + B1) + end.x * (B2 + B3));
    const ry = q.y - (start.y * (B0 + B1) + end.y * (B2 + B3));
    const ux = tan0.x * B1, uy = tan0.y * B1;
    const vx = -tan1.x * B2, vy = -tan1.y * B2;
    a11 += ux * ux + uy * uy;
    a12 += ux * vx + uy * vy;
    a22 += vx * vx + vy * vy;
    b1 += ux * rx + uy * ry;
    b2 += vx * rx + vy * ry;
  }
  const det = a11 * a22 - a12 * a12;
  const chord = Math.hypot(end.x - start.x, end.y - start.y);
  let reachA = chord / 3;
  let reachB = chord / 3;
  if (Math.abs(det) > 1e-9) {
    const a = (b1 * a22 - b2 * a12) / det;
    const b = (a11 * b2 - a12 * b1) / det;
    // A handle can't point backwards: that's a curve that loops, which this can't follow.
    if (a > 0 && b > 0) {
      reachA = a;
      reachB = b;
    }
  }
  const fitted: EditLine = {
    x1: start.x, y1: start.y,
    x2: end.x, y2: end.y,
    cx1: start.x + tan0.x * reachA, cy1: start.y + tan0.y * reachA,
    cx2: end.x - tan1.x * reachB, cy2: end.y - tan1.y * reachB,
  };

  let worst = 0;
  for (let i = 0; i < 2 * SAMPLES; i++) {
    const t = (i + 0.5) / (2 * SAMPLES);
    const q = target(t);
    const f = cubicAt(fitted, t);
    worst = Math.max(worst, Math.hypot(q.x - f.x, q.y - f.y));
  }
  if (worst <= OFFSET_TOLERANCE || splits >= OFFSET_MAX_SPLITS) return [fitted];

  const [first, second] = splitCubic(curve, 0.5);
  const middle = target(0.5);
  return [...offsetCubic(first, d, start, middle, splits + 1), ...offsetCubic(second, d, middle, end, splits + 1)];
}

interface OffsetOptions {
  /**
   * Where the line turns in and a side is curved, each side's offset runs its whole length and
   * the two are joined straight across, crossing, for the caller to cut where they cross. Meeting
   * where the sides' tangents cross instead bends the curves off their true offset.
   */
  crossAtCurvedInnerCorners?: boolean;
}

export function offsetPath(path: EditLine[], distancesPx: number | number[], isClosed: boolean, options: OffsetOptions = {}): EditLine[] {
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
      const n0 = getBezierNormal(curr, 0);
      const n1 = getBezierNormal(curr, 1);
      return offsetCubic(
        curr as EditLine,
        d,
        { x: curr.x1 + n0.x * d, y: curr.y1 + n0.y * d },
        { x: curr.x2 + n1.x * d, y: curr.y2 + n1.y * d },
      );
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

    if (!isConvex && options.crossAtCurvedInnerCorners && (curr.cx1 !== undefined || prev.cx1 !== undefined)) {
      corners.push({ in: pPrev, out: pCurr });
      continue;
    }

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
      offsetLines.push(...offsetCubic(curr, d, startCorner.out, endCorner.in));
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

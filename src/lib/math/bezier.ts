import { Point } from "@/lib/canvas-utils";
import type { EditLine } from "./geometry";

export function getBezierPoint(line: EditLine, t: number): Point {
  const p0 = { x: line.x1, y: line.y1 };
  const p3 = { x: line.x2, y: line.y2 };
  
  if (line.cx1 !== undefined && line.cy1 !== undefined && line.cx2 !== undefined && line.cy2 !== undefined) {
    const p1 = { x: line.cx1, y: line.cy1 };
    const p2 = { x: line.cx2, y: line.cy2 };
    const mt = 1 - t;
    return {
      x: mt*mt*mt*p0.x + 3*mt*mt*t*p1.x + 3*mt*t*t*p2.x + t*t*t*p3.x,
      y: mt*mt*mt*p0.y + 3*mt*mt*t*p1.y + 3*mt*t*t*p2.y + t*t*t*p3.y
    };
  }
  
  const legacyLine = line as any;
  if (legacyLine.cx !== undefined && legacyLine.cy !== undefined) {
    const p1 = { x: legacyLine.cx, y: legacyLine.cy };
    const mt = 1 - t;
    return {
      x: mt*mt*p0.x + 2*mt*t*p1.x + t*t*p3.x,
      y: mt*mt*p0.y + 2*mt*t*p1.y + t*t*p3.y
    };
  }

  // Straight line
  return {
    x: p0.x + (p3.x - p0.x) * t,
    y: p0.y + (p3.y - p0.y) * t
  };
}
export function getBezierNormal(line: EditLine, t: number): Point {
  const p0 = { x: line.x1, y: line.y1 };
  const p3 = { x: line.x2, y: line.y2 };
  let dx = 0, dy = 0;
  
  if (line.cx1 !== undefined && line.cy1 !== undefined && line.cx2 !== undefined && line.cy2 !== undefined) {
    const p1 = { x: line.cx1, y: line.cy1 };
    const p2 = { x: line.cx2, y: line.cy2 };
    const mt = 1 - t;
    dx = 3*mt*mt*(p1.x - p0.x) + 6*mt*t*(p2.x - p1.x) + 3*t*t*(p3.x - p2.x);
    dy = 3*mt*mt*(p1.y - p0.y) + 6*mt*t*(p2.y - p1.y) + 3*t*t*(p3.y - p2.y);

    // If control point coincides with endpoint (e.g. one-sided handle), first derivative is 0 at t=0 or t=1.
    // Fall back to second derivative or chord direction.
    if (Math.hypot(dx, dy) < 1e-4) {
      if (t < 0.5) {
        dx = p2.x - p0.x;
        dy = p2.y - p0.y;
      } else {
        dx = p3.x - p1.x;
        dy = p3.y - p1.y;
      }
      if (Math.hypot(dx, dy) < 1e-4) {
        dx = p3.x - p0.x;
        dy = p3.y - p0.y;
      }
    }
  } else {
    const legacyLine = line as any;
    if (legacyLine.cx !== undefined && legacyLine.cy !== undefined) {
      const p1 = { x: legacyLine.cx, y: legacyLine.cy };
      const mt = 1 - t;
      dx = 2*mt*(p1.x - p0.x) + 2*t*(p3.x - p1.x);
      dy = 2*mt*(p1.y - p0.y) + 2*t*(p3.y - p1.y);
      if (Math.hypot(dx, dy) < 1e-4) {
        dx = p3.x - p0.x;
        dy = p3.y - p0.y;
      }
    } else {
      dx = p3.x - p0.x;
      dy = p3.y - p0.y;
    }
  }
  
  // Tangent is (dx, dy). Normal (left-facing) is (-dy, dx).
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: 0, y: 1 };
  return { x: -dy / len, y: dx / len };
}
export function findClosestT(line: EditLine, point: Point): number {
  let bestT = 0;
  let bestDistSq = Infinity;
  const steps = 100;
  
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = getBezierPoint(line, t);
    const distSq = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestT = t;
    }
  }
  
  return bestT;
}
export function splitLineAtT(line: EditLine, t: number): [EditLine, EditLine] {
  const p0 = { x: line.x1, y: line.y1 };
  const p3 = { x: line.x2, y: line.y2 };

  if (line.cx1 !== undefined && line.cy1 !== undefined && line.cx2 !== undefined && line.cy2 !== undefined) {
    const p1 = { x: line.cx1, y: line.cy1 };
    const p2 = { x: line.cx2, y: line.cy2 };

    const p01 = { x: p0.x + t * (p1.x - p0.x), y: p0.y + t * (p1.y - p0.y) };
    const p12 = { x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) };
    const p23 = { x: p2.x + t * (p3.x - p2.x), y: p2.y + t * (p3.y - p2.y) };

    const p012 = { x: p01.x + t * (p12.x - p01.x), y: p01.y + t * (p12.y - p01.y) };
    const p123 = { x: p12.x + t * (p23.x - p12.x), y: p12.y + t * (p23.y - p12.y) };

    const p0123 = { x: p012.x + t * (p123.x - p012.x), y: p012.y + t * (p123.y - p012.y) };

    const line1: EditLine = {
      x1: p0.x, y1: p0.y,
      x2: p0123.x, y2: p0123.y,
      cx1: p01.x, cy1: p01.y,
      cx2: p012.x, cy2: p012.y,
      isGrainline: line.isGrainline,
      grainlineArrows: line.grainlineArrows,
      pathId: line.pathId
    };
    const line2: EditLine = {
      x1: p0123.x, y1: p0123.y,
      x2: p3.x, y2: p3.y,
      cx1: p123.x, cy1: p123.y,
      cx2: p23.x, cy2: p23.y,
      isGrainline: line.isGrainline,
      grainlineArrows: line.grainlineArrows,
      pathId: line.pathId
    };
    return [line1, line2];
  }

  const mid = getBezierPoint(line, t);
  const line1: EditLine = {
    x1: p0.x, y1: p0.y,
    x2: mid.x, y2: mid.y,
    isGrainline: line.isGrainline,
    grainlineArrows: line.grainlineArrows,
    pathId: line.pathId
  };
  const line2: EditLine = {
    x1: mid.x, y1: mid.y,
    x2: p3.x, y2: p3.y,
    isGrainline: line.isGrainline,
    grainlineArrows: line.grainlineArrows,
    pathId: line.pathId
  };
  return [line1, line2];
}
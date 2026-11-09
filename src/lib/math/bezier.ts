import { Point } from "@/lib/canvas-utils";
import type { EditLine } from "./geometry";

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

import { describe, it, expect } from "vitest";
import type { SizedOutline } from "./blend-sizes";
import { gradePiece } from "./grade-sizes";
import type { Loop } from "./loops";
import { cornersOf } from "./match-sizes";
import { bboxOf, signedArea } from "./polygon";
import type { Point2D } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const loopOf = (points: Point2D[]): Loop => ({ points, strokeIds: [], styleKeys: [], bridgedGaps: [], area: Math.abs(signedArea(points)), bbox: bboxOf(points) });

/** A square with points between its corners, centred on the origin. */
const square = (side: number): Point2D[] => {
  const h = side / 2;
  const n = 10;
  const pts: Point2D[] = [];
  for (let i = 0; i < n; i++) pts.push(P(-h + (side * i) / n, -h));
  for (let i = 0; i < n; i++) pts.push(P(h, -h + (side * i) / n));
  for (let i = 0; i < n; i++) pts.push(P(h - (side * i) / n, h));
  for (let i = 0; i < n; i++) pts.push(P(-h, h - (side * i) / n));
  return pts;
};
/** Sizes 0, 1 and 2: squares 300, 340 and 380 across. */
const squares: SizedOutline[] = [0, 1, 2].map((size) => ({ size, loop: loopOf(square(300 + 40 * size)) }));
const halfSide = (pts: readonly Point2D[]) => Math.max(...pts.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));

/**
 * A piece with a rounded top: straight sides and bottom, and a half circle across the top, drawn
 * as straight sides, `steps` of them, starting `turn` of a step round. Each size draws its curve
 * with its points in different places, as patterns do.
 */
const domed = (radius: number, steps: number, turn: number): Point2D[] => {
  const pts: Point2D[] = [P(radius, 0), P(radius, 300), P(-radius, 300), P(-radius, 0)];
  for (let k = 0; k < steps; k++) {
    const a = Math.PI - (Math.PI * (k + turn)) / steps;
    if (a < Math.PI && a > 0) pts.push(P(radius * Math.cos(a), -radius * Math.sin(a)));
  }
  return pts;
};

/** Whether any two sides of a closed outline cross. */
function selfCrosses(pts: readonly Point2D[]): boolean {
  const ccw = (a: Point2D, b: Point2D, c: Point2D) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, d] = [pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]];
      if (ccw(a, b, c) * ccw(a, b, d) < 0 && ccw(c, d, a) * ccw(c, d, b) < 0) return true;
    }
  }
  return false;
}

const graded = (outlines: readonly SizedOutline[], value: number) => {
  const result = gradePiece(outlines, value);
  if (!result || !("outline" in result)) throw new Error("not graded");
  return result;
};

describe("gradePiece", () => {
  it("grades the size above the largest and below the smallest as the sizes grow", () => {
    expect(halfSide(graded(squares, 3).outline)).toBeCloseTo(210);
    expect(halfSide(graded(squares, -1).outline)).toBeCloseTo(130);
  });

  it("is drawn from the nearest size, point for point", () => {
    const result = graded(squares, 3);
    expect(result.nearest.size).toBe(2);
    expect(result.outline).toHaveLength(squares[2].loop.points.length);
  });

  it("goes on from a size graded before as from the sizes drawn", () => {
    const three = graded(squares, 3);
    const four = graded([...squares, { size: 3, loop: loopOf(three.outline) }], 4);
    expect(halfSide(four.outline)).toBeCloseTo(230);
  });

  it("grades a curve drawn differently on each size smoothly, with the same corners and no crossings", () => {
    // Each size's curve has its points in different places along it.
    const sizes: SizedOutline[] = [0, 1, 2].map((size) => ({ size, loop: loopOf(domed(150 + 20 * size, 12 + 3 * size, [0.2, 0.7, 0.45][size])) }));
    for (const value of [3, -1]) {
      const { outline, nearest } = graded(sizes, value);
      expect(selfCrosses(outline)).toBe(false);
      expect(cornersOf(outline)).toHaveLength(cornersOf(nearest.loop.points).length);
      // The curve is near the circle of the new size's radius (the sizes' straight sides are a
      // little inside theirs), and how far off it is goes smoothly along it: no zigzag.
      const radius = 150 + 20 * value;
      const off = outline.filter((q) => q.y < -1).map((p) => Math.hypot(p.x, p.y) - radius);
      for (const d of off) expect(Math.abs(d)).toBeLessThan(3);
      // A zigzag goes out and in at every point: a slow wave turns back far less often.
      const steps = off.slice(1).map((d, k) => Math.sign(d - off[k]));
      const turns = steps.slice(1).filter((d, k) => d !== 0 && d !== steps[k]).length;
      expect(turns).toBeLessThan(off.length / 4);
    }
  });

  it("puts the nearest size's notches where the sizes' notches go", () => {
    const withNotch = squares.map((o) => ({ ...o, notches: [P(0, -(300 + 40 * o.size) / 2)] }));
    const { notches, notchesMatched } = graded(withNotch, 3);
    expect(notchesMatched).toBe(true);
    expect(notches[0].x).toBeCloseTo(0);
    expect(notches[0].y).toBeCloseTo(-210);
  });

  it("moves markings with the outline", () => {
    const { move } = graded(squares, 3);
    expect(move(P(0, 0)).x).toBeCloseTo(0);
    const corner = move(P(190, 190));
    expect(corner.x).toBeCloseTo(210);
    expect(corner.y).toBeCloseTo(210);
  });

  it("skips a piece with one size, or not drawn in the size next to the new one", () => {
    expect(gradePiece(squares.slice(0, 1), 1)).toBeNull();
    expect(gradePiece(squares.slice(0, 2), 3)).toBeNull();
  });

  it("says why when the sizes can't be matched", () => {
    const triangle = loopOf([P(0, 0), P(300, 0), P(0, 300)]);
    const result = gradePiece([squares[0], { size: 1, loop: triangle }], 2);
    expect(result && "reason" in result ? result.reason : null).toBe("corner-count");
  });
});

import { describe, it, expect } from "vitest";
import { mmul, transformPoint, getPerspectiveTransform, Point, Matrix3x3 } from "./engine";

describe("project-engine matrix math", () => {
  it("multiplies 3x3 matrices correctly", () => {
    const a: Matrix3x3 = [
      1, 2, 3,
      4, 5, 6,
      7, 8, 9
    ];
    const b: Matrix3x3 = [
      9, 8, 7,
      6, 5, 4,
      3, 2, 1
    ];
    
    const result = mmul(a, b);
    
    // row 1: 1*9 + 2*6 + 3*3 = 9 + 12 + 9 = 30
    // row 2: 4*9 + 5*6 + 6*3 = 36 + 30 + 18 = 84
    // row 3: 7*9 + 8*6 + 9*3 = 63 + 48 + 27 = 138
    expect(result).toEqual([
      30, 24, 18,
      84, 69, 54,
      138, 114, 90
    ]);
  });

  it("transforms a point correctly with translation", () => {
    // Translation matrix tx=10, ty=20
    const m: Matrix3x3 = [
      1, 0, 10,
      0, 1, 20,
      0, 0, 1
    ];
    const p: Point = { x: 5, y: 5 };
    const result = transformPoint(p, m);
    expect(result).toEqual({ x: 15, y: 25 });
  });

  it("transforms a point correctly with scale", () => {
    // Scale matrix sx=2, sy=3
    const m: Matrix3x3 = [
      2, 0, 0,
      0, 3, 0,
      0, 0, 1
    ];
    const p: Point = { x: 5, y: 5 };
    const result = transformPoint(p, m);
    expect(result).toEqual({ x: 10, y: 15 });
  });

  it("calculates a perspective transform matrix between 4 points", () => {
    const src: Point[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
      { x: 100, y: 100 }
    ];
    // Scale by 2 and translate by 10
    const dst: Point[] = [
      { x: 10, y: 10 },
      { x: 210, y: 10 },
      { x: 10, y: 210 },
      { x: 210, y: 210 }
    ];
    
    const transform = getPerspectiveTransform(src, dst);
    
    // Apply transform to original points to verify
    for (let i = 0; i < 4; i++) {
      const p = transformPoint(src[i], transform);
      expect(p.x).toBeCloseTo(dst[i].x, 3);
      expect(p.y).toBeCloseTo(dst[i].y, 3);
    }
  });
});

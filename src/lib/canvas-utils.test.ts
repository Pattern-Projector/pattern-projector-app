import { describe, it, expect } from "vitest";
import {
  solve8x8,
  matTranslate,
  matScale,
  matRotate,
  transformSimpleLine,
  getPerspectiveMatrix,
  toMatrix3dString,
  flatMatrixAt,
  getPointInQuad,
  getNormalizedCoords,
  mmul,
  transformPoint,
  getPerspectiveTransform,
  isQuadConvex,
  isQuadConvexProjective
} from "./canvas-utils";

describe("canvas-utils", () => {
  it("solve8x8 solves an identity 8x8 system", () => {
    const a = Array.from({ length: 8 }, (_, i) => {
      const row = new Array(8).fill(0);
      row[i] = 1;
      return row;
    });
    const b = [1, 2, 3, 4, 5, 6, 7, 8];
    const result = solve8x8(a, b);
    expect(result).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("solve8x8 returns null for singular matrix", () => {
    const a = Array.from({ length: 8 }, () => new Array(8).fill(0));
    const b = [1, 2, 3, 4, 5, 6, 7, 8];
    const result = solve8x8(a, b);
    expect(result).toBeNull();
  });

  it("matTranslate creates translation matrix", () => {
    expect(matTranslate(10, 20)).toEqual([1, 0, 10, 0, 1, 20, 0, 0, 1]);
  });

  it("matScale creates scale matrix", () => {
    expect(matScale(2, 3)).toEqual([2, 0, 0, 0, 3, 0, 0, 0, 1]);
  });

  it("matRotate creates rotation matrix", () => {
    const deg0 = matRotate(0);
    expect(deg0).toEqual([1, -0, 0, 0, 1, 0, 0, 0, 1]); // c=1, s=0

    const deg90 = matRotate(90);
    expect(deg90[0]).toBeCloseTo(0);
    expect(deg90[1]).toBeCloseTo(-1);
    expect(deg90[3]).toBeCloseTo(1);
    expect(deg90[4]).toBeCloseTo(0);
  });

  it("transformSimpleLine transforms a line", () => {
    const line: [{x: number, y: number}, {x: number, y: number}] = [{ x: 0, y: 0 }, { x: 10, y: 10 }];
    const m = matTranslate(5, 5);
    const result = transformSimpleLine(line, m);
    expect(result).toEqual([{ x: 5, y: 5 }, { x: 15, y: 15 }]);
  });

  it("getPerspectiveMatrix creates matrix for 4 points", () => {
    const dst = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    // identity if w=100, h=100
    const mat = getPerspectiveMatrix(dst, 100, 100);
    // Since points are exactly at the corners of 100x100, it should be identity matrix
    expect(mat[0]).toBeCloseTo(1);
    expect(mat[4]).toBeCloseTo(1);
    expect(mat[8]).toBeCloseTo(1);
    expect(mat[2]).toBeCloseTo(0);
    expect(mat[5]).toBeCloseTo(0);
  });

  it("getPerspectiveMatrix returns identity if less than 4 points", () => {
    expect(getPerspectiveMatrix([], 100, 100)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it("toMatrix3dString creates CSS matrix3d string", () => {
    const m = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    // toMatrix3dString logic:
    // matrix3d(m[0], m[3], 0, m[6], m[1], m[4], 0, m[7], 0, 0, 1, 0, m[2], m[5], 0, m[8])
    // 1, 4, 0, 7, 2, 5, 0, 8, 0, 0, 1, 0, 3, 6, 0, 9
    const str = toMatrix3dString(m);
    expect(str).toBe("matrix3d(1, 4, 0, 7, 2, 5, 0, 8, 0, 0, 1, 0, 3, 6, 0, 9)");
  });

  it("getPointInQuad interpolates point within a quadrilateral", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    const center = getPointInQuad(pts, 0.5, 0.5);
    expect(center.x).toBeCloseTo(50);
    expect(center.y).toBeCloseTo(50);
  });

  it("getPointInQuad returns {0,0} if less than 4 points", () => {
    expect(getPointInQuad([], 0.5, 0.5)).toEqual({ x: 0, y: 0 });
  });

  it("getNormalizedCoords returns (0.5, 0.5) if less than 4 points", () => {
    expect(getNormalizedCoords({ x: 0, y: 0 }, [])).toEqual({ u: 0.5, v: 0.5 });
  });

  it("getNormalizedCoords maps a point back to normalized coordinates", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    const result = getNormalizedCoords({ x: 50, y: 50 }, pts);
    expect(result.u).toBeCloseTo(0.5);
    expect(result.v).toBeCloseTo(0.5);
  });
  
  it("getNormalizedCoords enforces a minimum value of 0.001", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    const result = getNormalizedCoords({ x: -10, y: -20 }, pts);
    // x=-10 -> u=-0.1, clamped to 0.001
    expect(result.u).toBe(0.001);
    expect(result.v).toBe(0.001);
  });
  
  it("mmul identity multiplication", () => {
    const m1 = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    expect(mmul(m1, identity)).toEqual(m1);
  });
  
  it("transformPoint with identity matrix", () => {
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    expect(transformPoint({ x: 10, y: -5 }, identity)).toEqual({ x: 10, y: -5 });
  });

  it("getPerspectiveTransform handles identity mapping", () => {
    const src = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 }
    ];
    const transform = getPerspectiveTransform(src, src);
    expect(transform[0]).toBeCloseTo(1);
    expect(transform[4]).toBeCloseTo(1);
    expect(transform[8]).toBeCloseTo(1);
    expect(transform[2]).toBeCloseTo(0);
    expect(transform[5]).toBeCloseTo(0);
  });

  it("isQuadConvex detects convex and concave quadrilaterals", () => {
    // Convex rectangle
    const convexRect = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    expect(isQuadConvex(convexRect)).toBe(true);

    // Convex trapezoid
    const convexTrap = [
      { x: 20, y: 0 },
      { x: 80, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    expect(isQuadConvex(convexTrap)).toBe(true);

    // Concave quad (one vertex pulled inward)
    const concaveQuad = [
      { x: 50, y: 50 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    expect(isQuadConvex(concaveQuad)).toBe(false);

    // Self-intersecting bow-tie quad
    const bowTieQuad = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 }
    ];
    expect(isQuadConvex(bowTieQuad)).toBe(false);

    // Less than 4 points
    expect(isQuadConvex([])).toBe(false);
  });

  it("isQuadConvexProjective detects projective non-convex and near-degenerate homographies", () => {
    const convexRect = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    expect(isQuadConvexProjective(convexRect, 100, 100)).toBe(true);

    const concaveQuad = [
      { x: 50, y: 50 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    expect(isQuadConvexProjective(concaveQuad, 100, 100)).toBe(false);
  });
});

describe("flatMatrixAt", () => {
  // A lot of warp: the far side of the mat is a quarter as wide as the near one.
  const quad = [{ x: 300, y: 100 }, { x: 500, y: 100 }, { x: 800, y: 600 }, { x: 0, y: 600 }];
  const square = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }];
  const warp = getPerspectiveTransform(square, quad);
  const flat = (p: { x: number; y: number }, css: string) => {
    const [a, b, c, d, e, f] = css.slice(7, -1).split(",").map(Number);
    return { x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f };
  };

  it("puts the spot in the middle, and what's near it where the warp does, magnified", () => {
    for (const p of [{ x: 500, y: 500 }, { x: 100, y: 200 }, { x: 900, y: 950 }]) {
      const at = transformPoint(p, warp);
      const css = flatMatrixAt(warp, at, { x: 180, y: 180 }, 4)!;
      const middle = flat(p, css);
      expect(Math.hypot(middle.x - 180, middle.y - 180)).toBeLessThan(0.05);
      const near = { x: p.x + 5, y: p.y - 5 };
      const real = transformPoint(near, warp);
      const shown = flat(near, css);
      expect(Math.hypot(shown.x - 180 - (real.x - at.x) * 4, shown.y - 180 - (real.y - at.y) * 4)).toBeLessThan(0.5);
    }
  });

  it("gives nothing for a spot past the horizon", () => {
    expect(flatMatrixAt(warp, { x: 400, y: -500 }, { x: 180, y: 180 }, 4)).toBeNull();
    // The part of a big pattern past the horizon is what the browser can't work out.
    expect(warp[6] * 500 + warp[7] * 2000 + warp[8]).toBeLessThan(0);
  });
});

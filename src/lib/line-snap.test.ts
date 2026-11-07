import { describe, it, expect } from "vitest";
import {
  straightRunsFromPathData,
  mergeCollinear,
  nearestSegment,
  runFromPoints,
  findLineInRaster,
  segLength,
  type Raster,
  type Pt,
} from "./line-snap";

describe("straight lines in SVG path data", () => {
  it("reads lines, H, V, relative commands and closing", () => {
    const runs = straightRunsFromPathData("M10 10 L110 10 h0 v50 l-100 0 Z");
    expect(runs).toHaveLength(1);
    expect(runs[0].map((s) => [s.a, s.b])).toEqual([
      [{ x: 10, y: 10 }, { x: 110, y: 10 }],
      [{ x: 110, y: 10 }, { x: 110, y: 60 }],
      [{ x: 110, y: 60 }, { x: 10, y: 60 }],
      [{ x: 10, y: 60 }, { x: 10, y: 10 }],
    ]);
  });

  it("takes implicit lines after M, and numbers run together", () => {
    const runs = straightRunsFromPathData("m0,0 10,0 10-5.5.5.5");
    expect(runs[0]).toHaveLength(3);
    expect(runs[0][2].b).toEqual({ x: 20.5, y: -5 });
  });

  it("counts a curve drawn straight as a line, and a real curve as a break", () => {
    const straight = straightRunsFromPathData("M0 0 C10 0 20 0 30 0 L40 0");
    expect(mergeCollinear(straight[0])).toEqual([{ a: { x: 0, y: 0 }, b: { x: 40, y: 0 } }]);
    const curved = straightRunsFromPathData("M0 0 L10 0 C20 10 30 10 40 0 L50 0");
    expect(curved).toHaveLength(2);
  });

  it("joins pieces of one straight edge, and a closed shape's last piece into its first", () => {
    const run = runFromPoints([{ x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }, { x: 0, y: 0 }], true);
    const merged = mergeCollinear(run);
    expect(merged).toHaveLength(4);
    expect(merged.some((s) => s.a.x === 0 && s.a.y === 0 && s.b.x === 100 && s.b.y === 0)).toBe(true);
  });
});

describe("the nearest line", () => {
  const edge = { a: { x: 0, y: 0 }, b: { x: 500, y: 0 } };
  const tick = { a: { x: 200, y: -3 }, b: { x: 200, y: 20 } };
  it("within the tolerance, long enough", () => {
    expect(nearestSegment([edge], { x: 100, y: 5 }, 10, 24)).toBe(edge);
    expect(nearestSegment([edge], { x: 100, y: 15 }, 10, 24)).toBeNull();
    expect(nearestSegment([tick], { x: 202, y: 5 }, 10, 24)).toBeNull(); // too short
  });
  it("prefers the long edge to a short mark on it", () => {
    const mark = { a: { x: 190, y: 1 }, b: { x: 230, y: 1 } };
    expect(nearestSegment([edge, mark], { x: 200, y: 2 }, 12, 24)).toBe(edge);
  });
});

/** A white image with black lines drawn in it. */
function canvas(w: number, h: number): Raster & { line: (a: Pt, b: Pt, width: number, dash?: number) => void } {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  return {
    width: w,
    height: h,
    data,
    line(a, b, width, dash = 0) {
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const ux = (b.x - a.x) / L;
      const uy = (b.y - a.y) / L;
      for (let s = 0; s <= L; s += 0.25) {
        if (dash && Math.floor(s / dash) % 2 === 1) continue;
        for (let o = -width / 2; o <= width / 2; o += 0.25) {
          const x = Math.round(a.x + ux * s - uy * o);
          const y = Math.round(a.y + uy * s + ux * o);
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const k = (y * w + x) * 4;
          data[k] = data[k + 1] = data[k + 2] = 0;
        }
      }
    },
  };
}

const near = (p: Pt, q: Pt, tol: number) => Math.hypot(p.x - q.x, p.y - q.y) <= tol;
const ends = (got: { a: Pt; b: Pt }, a: Pt, b: Pt, tol: number) =>
  (near(got.a, a, tol) && near(got.b, b, tol)) || (near(got.a, b, tol) && near(got.b, a, tol));
const opts = { searchRadius: 10, minLength: 20, maxGap: 8 };

describe("a straight line in pixels", () => {
  it("follows a slanted line to its ends", () => {
    const c = canvas(400, 300);
    const a = { x: 40, y: 60 };
    const b = { x: 360, y: 220 };
    c.line(a, b, 2);
    const got = findLineInRaster(c, { x: 200, y: 145 }, opts);
    expect(got).not.toBeNull();
    expect(ends(got!, a, b, 3)).toBe(true);
    expect(got!.reachesEdge).toBe(false);
  });

  it("across the gaps of a dashed line, and through a line crossing it", () => {
    const c = canvas(400, 300);
    const a = { x: 20, y: 150 };
    const b = { x: 380, y: 150 };
    c.line(a, b, 2, 6);
    c.line({ x: 200, y: 20 }, { x: 200, y: 280 }, 3);
    const got = findLineInRaster(c, { x: 100, y: 152 }, opts);
    expect(got).not.toBeNull();
    expect(ends(got!, a, b, 8)).toBe(true);
  });

  it("stops at a corner, not following the line round it", () => {
    const c = canvas(400, 300);
    c.line({ x: 50, y: 250 }, { x: 300, y: 250 }, 2);
    c.line({ x: 300, y: 250 }, { x: 300, y: 40 }, 2);
    const got = findLineInRaster(c, { x: 150, y: 250 }, opts);
    expect(got).not.toBeNull();
    expect(ends(got!, { x: 50, y: 250 }, { x: 300, y: 250 }, 4)).toBe(true);
  });

  it("only as far as a curve stays straight; nothing for a blob or blank paper", () => {
    const c = canvas(300, 300);
    // A circle: no straight line long enough.
    for (let k = 0; k < 720; k++) {
      const t0 = (k / 720) * Math.PI * 2;
      const t1 = ((k + 1) / 720) * Math.PI * 2;
      c.line({ x: 150 + 100 * Math.cos(t0), y: 150 + 100 * Math.sin(t0) }, { x: 150 + 100 * Math.cos(t1), y: 150 + 100 * Math.sin(t1) }, 2);
    }
    const onCircle = findLineInRaster(c, { x: 250, y: 150 }, { ...opts, minLength: 60 });
    expect(onCircle).toBeNull();
    const blank = canvas(100, 100);
    expect(findLineInRaster(blank, { x: 50, y: 50 }, opts)).toBeNull();
  });

  it("says when the line runs off the edge of what it was given", () => {
    const c = canvas(200, 100);
    c.line({ x: -10, y: 50 }, { x: 150, y: 50 }, 2);
    const got = findLineInRaster(c, { x: 80, y: 50 }, opts);
    expect(got?.reachesEdge).toBe(true);
    expect(segLength(got!)).toBeGreaterThan(140);
  });
});

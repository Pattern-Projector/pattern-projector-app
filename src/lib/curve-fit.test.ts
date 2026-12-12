import { describe, it, expect } from "vitest";
import { cubicPoint, fitCubic, fitError, hobby, hobbyWithin, inkAlongCurve, nearestT, type Cubic } from "./curve-fit";
import type { Pt, Raster } from "./line-snap";

const p0 = { x: 0, y: 0 };
const p3 = { x: 100, y: 0 };
const near = (a: Pt, b: Pt, tol = 0.5) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;
const passesThrough = (c: Cubic, p: Pt, tol = 0.5) => near(cubicPoint(c, nearestT(c, p)), p, tol);

describe("fitting a curve through waypoints", () => {
  it("is a straight line with none", () => {
    const c = fitCubic(p0, p3, []);
    expect(c.c1.y).toBe(0);
    expect(c.c2.y).toBe(0);
  });

  it("goes through one waypoint, keeping its ends", () => {
    const w = { x: 30, y: 25, w: 1 };
    const c = fitCubic(p0, p3, [w]);
    expect(c.p0).toEqual(p0);
    expect(c.p3).toEqual(p3);
    expect(passesThrough(c, w)).toBe(true);
  });

  it("bends evenly through one waypoint in the middle, as a drag does", () => {
    const c = fitCubic(p0, p3, [{ x: 50, y: 30, w: 1 }]);
    expect(c.c1.y).toBeCloseTo(c.c2.y, 3);
    expect(c.c1.x + c.c2.x).toBeCloseTo(100, 3);
  });

  it("goes through two waypoints", () => {
    const pts = [{ x: 20, y: 30, w: 1 }, { x: 70, y: 10, w: 1 }];
    const c = fitCubic(p0, p3, pts);
    for (const p of pts) expect(passesThrough(c, p)).toBe(true);
  });

  it("finds a curve again from points on it", () => {
    const real: Cubic = { p0, c1: { x: 10, y: 60 }, c2: { x: 80, y: 40 }, p3 };
    const pts = [0.15, 0.3, 0.5, 0.7, 0.9].map((t) => ({ ...cubicPoint(real, t), w: 1 }));
    const c = fitCubic(p0, p3, pts);
    expect(fitError(c, pts)).toBeLessThan(0.5);
  });

  it("keeps the points in the order given, rather than going back on itself", () => {
    // Given in order along the line; the curve's places for them go the same way.
    const pts = [{ x: 30, y: 30, w: 1 }, { x: 45, y: 35, w: 1 }, { x: 60, y: 30, w: 1 }, { x: 80, y: 10, w: 1 }];
    const c = fitCubic(p0, p3, pts);
    for (let i = 1; i < c.ts.length; i++) expect(c.ts[i]).toBeGreaterThan(c.ts[i - 1]);
    for (let k = 1; k <= 20; k++) expect(cubicPoint(c, k / 20).x).toBeGreaterThan(cubicPoint(c, (k - 1) / 20).x);
  });

  it("stays nearer a heavier point", () => {
    const pts = [{ x: 25, y: 20, w: 1 }, { x: 50, y: 40, w: 20 }, { x: 75, y: 0, w: 1 }];
    const c = fitCubic(p0, p3, pts);
    expect(passesThrough(c, pts[1], 2)).toBe(true);
  });
});

/** A white image with a dark arc (a printed curve) on it, 3 pixels thick. */
function arcImage(w: number, h: number, curve: Cubic): Raster {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let k = 0; k <= 2000; k++) {
    const p = cubicPoint(curve, k / 2000);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = Math.round(p.x + dx), y = Math.round(p.y + dy);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const j = (y * w + x) * 4;
      data[j] = data[j + 1] = data[j + 2] = 20;
    }
  }
  return { width: w, height: h, data };
}

describe("following the ink", () => {
  const printed: Cubic = { p0: { x: 10, y: 80 }, c1: { x: 40, y: 20 }, c2: { x: 120, y: 20 }, p3: { x: 150, y: 80 } };
  const image = arcImage(160, 100, printed);

  it("finds the printed line near a curve that's a little off it", () => {
    const guess = fitCubic(printed.p0, printed.p3, [{ x: 80, y: 40, w: 1 }]);
    const ink = inkAlongCurve(image, guess, { radius: 8, samples: 20 });
    expect(ink.length).toBeGreaterThan(12);
    for (const p of ink) expect(fitError(printed, [p])).toBeLessThan(1);
  });

  it("brings the curve onto the line when fitted to the ink", () => {
    let c = fitCubic(printed.p0, printed.p3, [{ x: 80, y: 40, w: 1 }]);
    for (let k = 0; k < 3; k++) c = fitCubic(printed.p0, printed.p3, inkAlongCurve(image, c, { radius: 8, samples: 20 }).map((p) => ({ ...p, w: 1 })));
    for (let k = 1; k < 10; k++) expect(fitError(printed, [cubicPoint(c, k / 10)])).toBeLessThan(1);
  });

  it("finds nothing on a blank page or far from the line", () => {
    const blank: Raster = { width: 50, height: 50, data: new Uint8ClampedArray(50 * 50 * 4).fill(255) };
    expect(inkAlongCurve(blank, { p0: { x: 5, y: 5 }, c1: { x: 15, y: 5 }, c2: { x: 30, y: 5 }, p3: { x: 45, y: 5 } }, { radius: 5, samples: 10 })).toEqual([]);
    const far = { p0: { x: 10, y: 95 }, c1: { x: 60, y: 95 }, c2: { x: 100, y: 95 }, p3: { x: 150, y: 95 } };
    expect(inkAlongCurve(image, far, { radius: 4, samples: 10 })).toEqual([]);
  });
});

describe("hobby", () => {
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  /** The direction a cubic leaves or arrives in. */
  const dirOut = (c: Cubic) => Math.atan2(c.c1.y - c.p0.y, c.c1.x - c.p0.x);
  const dirIn = (c: Cubic) => Math.atan2(c.p3.y - c.c2.y, c.p3.x - c.c2.x);

  it("goes through every knot, one cubic between each two", () => {
    const knots = [{ x: 0, y: 0 }, { x: 50, y: 40 }, { x: 120, y: 30 }, { x: 200, y: 80 }];
    const curve = hobby(knots);
    expect(curve).toHaveLength(3);
    curve.forEach((c, k) => {
      expect(near(c.p0, knots[k])).toBeLessThan(1e-9);
      expect(near(c.p3, knots[k + 1])).toBeLessThan(1e-9);
    });
  });

  it("turns smoothly through each knot: no corner", () => {
    const curve = hobby([{ x: 0, y: 0 }, { x: 60, y: 50 }, { x: 140, y: -20 }, { x: 200, y: 30 }]);
    for (let k = 1; k < curve.length; k++) expect(Math.abs(Math.sin(dirIn(curve[k - 1]) - dirOut(curve[k])))).toBeLessThan(1e-9);
  });

  it("is straight through knots in a row", () => {
    const curve = hobby([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }]);
    for (const c of curve) {
      expect(c.c1.y).toBeCloseTo(0);
      expect(c.c2.y).toBeCloseTo(0);
    }
  });

  it("through knots on a circle, stays near the circle", () => {
    const knots = [0, 1, 2, 3, 4].map((k) => ({ x: 100 * Math.cos((k * Math.PI) / 8), y: 100 * Math.sin((k * Math.PI) / 8) }));
    for (const c of hobby(knots)) {
      for (let s = 1; s < 8; s++) expect(Math.abs(Math.hypot(cubicPoint(c, s / 8).x, cubicPoint(c, s / 8).y) - 100)).toBeLessThan(1);
    }
  });

  it("bending one way, keeps its handles inside the turn, so it can't loop", () => {
    // A sharp turn: without the limit, the handles run out past where the two directions meet.
    for (const c of hobby([{ x: 0, y: 0 }, { x: 100, y: 10 }, { x: 0, y: 20 }])) {
      const d = { x: c.p3.x - c.p0.x, y: c.p3.y - c.p0.y };
      const side = (p: { x: number; y: number }) => d.x * (p.y - c.p0.y) - d.y * (p.x - c.p0.x);
      // Both handles on the same side of the chord, and neither past the other's end.
      expect(Math.sign(side(c.c1))).toBe(Math.sign(side(c.c2)));
      const along = (p: { x: number; y: number }) => ((p.x - c.p0.x) * d.x + (p.y - c.p0.y) * d.y) / (d.x * d.x + d.y * d.y);
      expect(along(c.c1)).toBeLessThanOrEqual(along(c.c2) + 1e-9);
    }
  });

  it("is the same turned round: it doesn't favour one end", () => {
    const knots = [{ x: 0, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 0 }];
    const [first, second] = hobby(knots);
    expect(first.c1.y).toBeCloseTo(second.c2.y);
    expect(first.c1.x).toBeCloseTo(100 - second.c2.x);
  });
});

describe("hobbyWithin", () => {
  const knots = [{ x: 0, y: 0 }, { x: 40, y: 30 }, { x: 90, y: -25 }, { x: 140, y: 35 }, { x: 190, y: -20 }, { x: 240, y: 0 }];
  const missed = (cubics: Cubic[], p: { x: number; y: number }) =>
    Math.min(...cubics.map((c) => { const q = cubicPoint(c, nearestT(c, p)); return Math.hypot(q.x - p.x, q.y - p.y); }));

  it("a gentle curve through one knot is one cubic, near the knot", () => {
    const { cubics, starts } = hobbyWithin([{ x: 0, y: 0 }, { x: 100, y: 30 }, { x: 200, y: 0 }], 1);
    expect(cubics).toHaveLength(1);
    expect(starts).toEqual([0]);
    expect(missed(cubics, { x: 100, y: 30 })).toBeLessThan(1);
  });

  it("a wavy line takes more cubics, and every knot is within the tolerance", () => {
    const { cubics, starts } = hobbyWithin(knots, 1);
    expect(cubics.length).toBeGreaterThan(1);
    expect(starts[0]).toBe(0);
    for (const p of knots) expect(missed(cubics, p)).toBeLessThanOrEqual(1);
    // Each cubic starts on its knot and the last ends on the last knot.
    cubics.forEach((c, k) => expect(Math.hypot(c.p0.x - knots[starts[k]].x, c.p0.y - knots[starts[k]].y)).toBeLessThan(1e-9));
    expect(cubics[cubics.length - 1].p3).toEqual(knots[knots.length - 1]);
  });

  it("joins its cubics smoothly", () => {
    const { cubics } = hobbyWithin(knots, 1);
    for (let k = 1; k < cubics.length; k++) {
      const a = cubics[k - 1], b = cubics[k];
      const inDir = Math.atan2(a.p3.y - a.c2.y, a.p3.x - a.c2.x), outDir = Math.atan2(b.c1.y - b.p0.y, b.c1.x - b.p0.x);
      expect(Math.abs(Math.sin(inDir - outDir))).toBeLessThan(1e-6);
    }
  });

  it("with no tolerance, is Hobby's curve itself: one cubic for each two knots", () => {
    expect(hobbyWithin(knots, 0).cubics).toHaveLength(knots.length - 1);
  });
});

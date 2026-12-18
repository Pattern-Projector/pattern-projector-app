import { describe, it, expect } from "vitest";
import { findDarts } from "./darts";
import type { Point2D } from "./types";

const IN = 96;
const p = (x: number, y: number): Point2D => ({ x: x * IN, y: y * IN });

/** A skirt front, 10" wide, with a waist dart 1" deep and 4" long cut into its outline as a V. */
const skirtWithV = [p(0, 0), p(4.5, 0), p(5, 4), p(5.5, 0), p(10, 0), p(10, 20), p(0, 20)];

describe("findDarts", () => {
  it("finds a V cut into an outline", () => {
    const darts = findDarts([{ points: skirtWithV, closed: true }]);
    expect(darts).toHaveLength(1);
    expect(darts[0].drawn).toBe("outline");
    expect(darts[0].point).toEqual(p(5, 4));
    expect(darts[0].legs).toEqual(expect.arrayContaining([p(4.5, 0), p(5.5, 0)]));
  });

  it("finds a dart drawn as one line down a leg and back up the other", () => {
    const darts = findDarts([{ points: [p(4.5, 0), p(5, 4), p(5.5, 0)], closed: false }]);
    expect(darts.map((d) => d.drawn)).toEqual(["v"]);
  });

  it("finds a dart drawn as two lines meeting at its point, with legs split into several points", () => {
    const darts = findDarts([
      { points: [p(4.5, 0), p(4.75, 2), p(5, 4)], closed: false },
      { points: [p(5.5, 0), p(5, 4)], closed: false },
    ]);
    expect(darts).toHaveLength(1);
    expect(darts[0].drawn).toBe("lines");
    expect(darts[0].point.x).toBeCloseTo(5 * IN);
    expect(darts[0].point.y).toBeCloseTo(4 * IN);
  });

  it("works in other units", () => {
    const pts = [p(4.5, 0), p(5, 4), p(5.5, 0)].map((q) => ({ x: (q.x * 72) / IN, y: (q.y * 72) / IN }));
    expect(findDarts([{ points: pts, closed: false }], { unitsPerInch: 72 })).toHaveLength(1);
  });

  it("doesn't take a notch, an arrowhead, a square corner or a crooked V for a dart", () => {
    const notch = { points: [p(0, 0), p(0.1, 0.25), p(0.2, 0)], closed: false };
    const arrowhead = { points: [p(0, 0.3), p(0.5, 0), p(0, -0.3)], closed: false };
    const corner = { points: [p(0, 4), p(0, 0), p(4, 0)], closed: false };
    const lopsided = { points: [p(4.5, 0), p(5, 4), p(5.3, 2)], closed: false };
    const bent = { points: [p(4.5, 0), p(4.9, 2), p(5, 4), p(5.5, 0)], closed: false };
    expect(findDarts([notch, arrowhead, corner, lopsided, bent])).toEqual([]);
  });

  it("doesn't take two parallel lines, or lines that don't meet, for a dart", () => {
    const parallel = [
      { points: [p(0, 0), p(0, 5)], closed: false },
      { points: [p(0.05, 0), p(0.05, 5)], closed: false },
    ];
    const apart = [
      { points: [p(4.5, 0), p(4.9, 4)], closed: false },
      { points: [p(5.5, 0), p(5.2, 4)], closed: false },
    ];
    expect(findDarts([...parallel, ...apart])).toEqual([]);
  });

  it("keeps a dart once when it's drawn both as a V in the outline and as lines", () => {
    const darts = findDarts([
      { points: skirtWithV, closed: true },
      { points: [p(4.5, 0), p(5, 4)], closed: false },
      { points: [p(5.5, 0), p(5, 4)], closed: false },
    ]);
    expect(darts).toHaveLength(1);
  });
});

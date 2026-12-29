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

  /** A leg from `a` to `b` in 8 parts, bowed out sideways by `bow` inches in the middle. */
  const bowed = (a: [number, number], b: [number, number], bow: number): Point2D[] => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const length = Math.hypot(dx, dy);
    return Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      const off = (4 * bow * t * (1 - t)) / length;
      return p(a[0] + dx * t - dy * off, a[1] + dy * t + dx * off);
    });
  };
  const ends = (darts: ReturnType<typeof findDarts>) => darts.map(({ point, legs }) => [point, ...[...legs].sort((a, b) => a.x - b.x)].map(({ x, y }) => [Number((x / IN).toFixed(2)), Number((y / IN).toFixed(2))]));

  it("follows legs that curve a little to their ends, in one line or two", () => {
    const [left, right] = [bowed([5, 8], [4, 0], 0.2), bowed([5, 8], [6, 0], -0.2)];
    const dart = [[[5, 8], [4, 0], [6, 0]]];
    expect(ends(findDarts([{ points: left, closed: false }, { points: right, closed: false }]))).toEqual(dart);
    expect(ends(findDarts([{ points: [...left].reverse().concat(right.slice(1)), closed: false }]))).toEqual(dart);
  });

  it("follows a leg that's straight by the point and curves further on to its end", () => {
    const leg = (side: 1 | -1) => [p(5, 8), p(5 + side * 0.35, 4), p(5 + side * 0.5, 2.5), p(5 + side * 0.7, 1), p(5 + side * 0.9, 0)];
    expect(ends(findDarts([{ points: [...leg(-1).reverse(), ...leg(1).slice(1)], closed: false }]))).toEqual([[[5, 8], [4.1, 0], [5.9, 0]]]);
  });

  it("lets a curved leg be longer than a straight one", () => {
    const v = (bow: number) => [{ points: bowed([5, 12], [4, 0], bow).reverse().concat(bowed([5, 12], [6, 0], -bow).slice(1)), closed: false }];
    expect(findDarts(v(0.3))).toHaveLength(1);
    expect(findDarts(v(0))).toEqual([]);
  });

  it("doesn't take legs with a corner in them, or curved seams in an outline", () => {
    const bent = [p(4.5, 0), p(4.6, 1), p(5, 2), p(5, 4)];
    expect(findDarts([{ points: bent, closed: false }, { points: [p(5.5, 0), p(5, 4)], closed: false }])).toEqual([]);
    const cutIn = (left: Point2D[], right: Point2D[]) => [{ points: [p(0, 0), ...left.reverse(), ...right.slice(1), p(10, 0), p(10, 20), p(0, 20)], closed: true }];
    /** A leg that starts nearly straight up from the point and turns outward in steps of 0.6 inches. */
    const strap = (side: 1 | -1) => {
      const leg = [p(5, 6)];
      for (const turn of [2, 6.5, 11, 11, 11, 11, 11, 11, 11]) {
        const { x, y } = leg[leg.length - 1];
        const angle = (turn * Math.PI) / 180;
        leg.push({ x: x + side * 0.6 * IN * Math.sin(angle), y: y - 0.6 * IN * Math.cos(angle) });
      }
      return leg;
    };
    expect(findDarts(cutIn(strap(-1), strap(1)))).toEqual([]);
    // One that's straight for long enough by the point is a dart, followed to its end.
    expect(ends(findDarts(cutIn(bowed([5, 6], [4, 0], 0.04), bowed([5, 6], [6, 0], -0.04))))).toEqual([[[5, 6], [4, 0], [6, 0]]]);
  });

  it("finds both ends of a fish-eye dart, to where it's widest", () => {
    const fishEye = [p(5, 0), p(5.3, 3), p(5.5, 5), p(5.3, 7), p(5, 10), p(4.7, 7), p(4.5, 5), p(4.7, 3)];
    const both = [[[5, 0], [4.5, 5], [5.5, 5]], [[5, 10], [4.5, 5], [5.5, 5]]];
    expect(ends(findDarts([{ points: fishEye, closed: true }]))).toEqual(both);
    expect(ends(findDarts([{ points: [...fishEye, fishEye[0]], closed: true }]))).toEqual(both);
  });

  it("finds a dart whose legs stop just short of its point, with its own leg and not another size's", () => {
    const size = (x: number) => [
      { points: [p(x - 0.7, 0), p(x - 0.04, 5)], closed: false },
      { points: [p(x + 0.7, 0), p(x + 0.04, 5)], closed: false },
    ];
    expect(ends(findDarts(size(5)))).toEqual([[[5, 5], [4.3, 0], [5.7, 0]]]);
    expect(ends(findDarts([...size(5), ...size(5.2)])).map(([[x], [a], [b]]) => [x, a, b]).sort()).toEqual([[5, 4.3, 5.7], [5.2, 4.5, 5.9]]);
  });

  it("doesn't take a zigzag, where two darts touch, or the inside of a 4 for a dart", () => {
    const zigzag = [[p(3, 0), p(0, 0.8)], [p(0, 0.8), p(3, 1.6)], [p(3, 1.6), p(0, 2.4)], [p(0, 2.4), p(3, 3.2)]].map((points) => ({ points, closed: false }));
    expect(findDarts(zigzag)).toEqual([]);
    // Two fish-eyes side by side, which touch where they're widest.
    const eye = (y: number) => [p(0, y), p(10, y)].flatMap((tip) => [y - 0.2, y + 0.2].map((at) => ({ points: [tip, p(5, at)], closed: false })));
    expect(findDarts([...eye(0), ...eye(0.4)]).map((d) => Math.round(d.point.x / IN)).sort((a, b) => a - b)).toEqual([0, 0, 10, 10]);
    expect(findDarts([{ points: [p(0, 1.1), p(0.65, 0), p(0.65, 1.1)], closed: true }])).toEqual([]);
  });

  const pair = (...lines: Point2D[][]) => lines.map((points) => ({ points, closed: false }));

  it("leaves out an upside-down dart between two sizes' darts, whose legs curve the other way", () => {
    const size = (x: number) => pair(bowed([x, 6], [x - 0.5, 0], -0.15), bowed([x, 6], [x + 0.5, 0], 0.15));
    expect(ends(findDarts([...size(5), ...size(6)])).map(([tip]) => tip).sort()).toEqual([[5, 6], [6, 6]]);
  });

  it("leaves out short lines, like two arrows, that stop well short of each other", () => {
    const arrows = (length: number) => pair([p(0.04, 0), p(0.04 + length * 0.3, length)], [p(-0.04, 0), p(-0.04 - length * 0.3, length)]);
    expect(findDarts(arrows(1.2))).toEqual([]);
    expect(findDarts(arrows(4))).toHaveLength(1);
  });

  it("leaves out two nearly parallel lines where one goes on further", () => {
    expect(findDarts(pair([p(0, 0), p(0, 5.4)], [p(0, 0), p(0.15, 4.45)]))).toEqual([]);
  });

  it("only takes narrow curves for a dart where they meet, and narrow straight lines where they nearly do", () => {
    const narrow = (gap: number, bow: number) => pair(bowed([-gap / 2, 5], [-0.2, 0], -bow), bowed([gap / 2, 5], [0.2, 0], bow));
    expect(findDarts(narrow(0, 0.06))).toHaveLength(1);
    expect(findDarts(narrow(0.03, 0.06))).toEqual([]);
    expect(findDarts(narrow(0.03, 0))).toHaveLength(1);
  });
});

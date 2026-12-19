import { describe, it, expect } from "vitest";
import {
  blendPiece,
  guessLevels,
  levelValue,
  markingsToKeep,
  valueAlongGrain,
  type SizedOutline,
} from "./blend-sizes";
import type { Loop } from "./loops";
import { bboxOf, signedArea } from "./polygon";
import type { Point2D } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const loopOf = (points: Point2D[]): Loop => ({
  points,
  strokeIds: [],
  styleKeys: [],
  bridgedGaps: [],
  area: Math.abs(signedArea(points)),
  bbox: bboxOf(points),
});
/** A square with its corners and points between them, centred on the origin. */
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
/** Three sizes: squares 300, 340 and 380 across. */
const sizes: SizedOutline[] = [3, 2, 1].map((k) => ({
  size: 3 - k + 1,
  loop: loopOf(square(260 + 40 * (4 - k))),
}));
/** Half the side of the square at a size. */
const half = (size: number) => (260 + 40 * size) / 2;
/** Whether a point is on the square of a size. */
const onSquare = (p: Point2D, size: number) =>
  Math.abs(Math.max(Math.abs(p.x), Math.abs(p.y)) - half(size)) < 1e-6;

/** Whether any two sides of a closed outline cross. */
function selfCrosses(pts: readonly Point2D[]): boolean {
  const ccw = (a: Point2D, b: Point2D, c: Point2D) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, d] = [pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]];
      if (ccw(a, b, c) * ccw(a, b, d) < 0 && ccw(c, d, a) * ccw(c, d, b) < 0)
        return true;
    }
  }
  return false;
}

/** The outline of a blended piece, or why not. */
const blendOutline = (
  outlines: readonly SizedOutline[],
  value: (p: Point2D) => number
) => {
  const piece = blendPiece(outlines, value);
  return "outline" in piece ? piece.outline : piece;
};

describe("levelValue", () => {
  const levels = [
    { along: 100, size: 1 },
    { along: 300, size: 3 },
  ];
  it("keeps the first size above the first level and the last below the last", () => {
    expect(levelValue(levels, 0)).toBe(1);
    expect(levelValue(levels, 100)).toBe(1);
    expect(levelValue(levels, 300)).toBe(3);
    expect(levelValue(levels, 900)).toBe(3);
  });

  it("blends smoothly between levels, with no kink at a level line", () => {
    expect(levelValue(levels, 200)).toBe(2);
    const slope = (at: number) =>
      (levelValue(levels, at + 0.01) - levelValue(levels, at - 0.01)) / 0.02;
    expect(slope(100.5)).toBeLessThan(0.01);
    expect(slope(299.5)).toBeLessThan(0.01);
    expect(slope(200)).toBeGreaterThan(0.01);
  });

  it("puts the levels in order itself", () => {
    expect(levelValue([...levels].reverse(), 200)).toBe(2);
  });
});

describe("blendOutline", () => {
  it("gives back a size's outline when that size is wanted everywhere", () => {
    for (const size of [1, 2, 3]) {
      const out = blendOutline(sizes, () => size);
      expect(Array.isArray(out)).toBe(true);
      expect((out as Point2D[]).every((p) => onSquare(p, size))).toBe(true);
      expect((out as Point2D[]).length).toBe(40);
    }
  });

  it("takes the sizes at the two ends of a piece from the size values there", () => {
    // Size 1 above the middle of the piece and size 3 below it.
    const out = blendOutline(sizes, (p) =>
      p.y < -100 ? 1 : p.y > 100 ? 3 : 2
    ) as Point2D[];
    // The top left corner is a corner of size 1, and the bottom left one a corner of size 3.
    expect(
      out.some(
        (p) => Math.abs(p.x + half(1)) < 1e-6 && Math.abs(p.y + half(1)) < 1e-6
      )
    ).toBe(true);
    expect(
      out.some(
        (p) => Math.abs(p.x + half(3)) < 1e-6 && Math.abs(p.y - half(3)) < 1e-6
      )
    ).toBe(true);
  });

  it("blends from size 1 to size 3 through size 2, closed and without crossing itself", () => {
    const value = valueAlongGrain(
      [
        { along: -half(1), size: 1 },
        { along: half(3), size: 3 },
      ],
      P(0, 0),
      P(0, 1)
    );
    const out = blendOutline(sizes, value) as Point2D[];
    expect(out.length).toBeGreaterThan(8);
    expect(selfCrosses(out)).toBe(false);
    // Between the smallest and the largest, and its top and bottom are those of sizes 1 and 3.
    const area = Math.abs(signedArea(out));
    expect(area).toBeGreaterThan(Math.abs(signedArea(sizes[0].loop.points)));
    expect(area).toBeLessThan(Math.abs(signedArea(sizes[2].loop.points)));
    expect(Math.min(...out.map((p) => p.y))).toBeCloseTo(-half(1), 6);
    expect(Math.max(...out.map((p) => p.y))).toBeCloseTo(half(3), 6);
  });

  it("passes through size 2's outline where the value is 2", () => {
    // Size 2 for the top half of the piece, size 3 for the bottom half.
    const out = blendOutline(sizes, (p) => (p.y < 0 ? 2 : 3)) as Point2D[];
    const top = out.filter(
      (p) =>
        p.y <= -half(2) + 1e-6 && p.x > -half(2) + 1e-6 && p.x < half(2) - 1e-6
    );
    expect(top.length).toBeGreaterThan(0);
    expect(top.every((p) => onSquare(p, 2))).toBe(true);
  });

  it("says which size couldn't be matched, and why", () => {
    const triangle = loopOf(
      [P(-100, -100), P(100, -100), P(0, 100)].flatMap((p, i, all) => [
        p,
        P((p.x + all[(i + 1) % 3].x) / 2, (p.y + all[(i + 1) % 3].y) / 2),
      ])
    );
    const out = blendOutline([{ size: 0, loop: triangle }, ...sizes], () => 1);
    expect(out).toEqual({ reason: "corner-count", counts: [4, 3], size: 0 });
  });

  it("places each notch on the blended outline, between where the sizes have it", () => {
    // A notch half way along the top of each size.
    const withNotch = sizes.map((o) => ({
      ...o,
      notches: [P(0, -half(o.size))],
    }));
    const at2 = blendPiece(withNotch, () => 2);
    expect("notches" in at2 && at2.notches).toEqual([P(0, -half(2))]);
    const mid = blendPiece(withNotch, () => 2.5);
    if (!("notches" in mid)) throw new Error("no blend");
    expect(mid.notches[0].x).toBeCloseTo(0, 6);
    expect(mid.notches[0].y).toBeCloseTo(-(half(2) + half(3)) / 2, 6);
    expect(mid.outline.some((p) => Math.abs(p.y + half(2.5)) < 1e-6)).toBe(
      true
    );
  });

  it("follows a notch that sits at a different share of its stretch on each size", () => {
    const shifted = sizes.map((o) => ({
      ...o,
      notches: [P(-half(o.size) + (o.size - 1) * 40 + 40, -half(o.size))],
    }));
    const out = blendPiece(shifted, () => 1.5);
    if (!("notches" in out)) throw new Error("no blend");
    const share = (o: SizedOutline) =>
      (o.notches![0].x + half(o.size)) / (2 * half(o.size));
    const want = (share(shifted[0]) + share(shifted[1])) / 2;
    const h = half(1.5);
    expect(out.notches[0].y).toBeCloseTo(-h, 6);
    expect((out.notches[0].x + h) / (2 * h)).toBeCloseTo(want, 6);
  });

  it("still blends the outline when a size has a different number of notches, leaving the notches out", () => {
    const withNotch = sizes.map((o, i) => ({ ...o, notches: i === 0 ? [] : [P(0, -half(o.size))] }));
    const piece = blendPiece(withNotch, () => 2);
    if (!("outline" in piece)) throw new Error("no blend");
    expect(piece.notchesMatched).toBe(false);
    expect(piece.notches).toEqual([]);
    expect(piece.outline.every((p) => onSquare(p, 2))).toBe(true);
  });

  it("gives the one outline there is when there's one size", () => {
    expect(blendOutline([sizes[0]], () => 1)).toBe(sizes[0].loop.points);
  });
});

describe("markingsToKeep", () => {
  const marks = [
    { id: "p10", size: 1, centre: P(0, 0) },
    { id: "p12", size: 2, centre: P(0, 0) },
    { id: "p14", size: 3, centre: P(0, 0) },
    { id: "shared", size: -1, centre: P(0, 0) },
  ];

  it("keeps the markings of the size nearest the size value at their centre", () => {
    expect([...markingsToKeep(marks, () => 2.2, [1, 2, 3])].sort()).toEqual([
      "p12",
      "shared",
    ]);
    expect([...markingsToKeep(marks, () => 2.7, [1, 2, 3])].sort()).toEqual([
      "p14",
      "shared",
    ]);
  });

  it("takes the nearest size that there is when one is missing", () => {
    expect([...markingsToKeep(marks, () => 1.9, [1, 3])].sort()).toEqual([
      "p10",
      "shared",
    ]);
  });
});

describe("guessLevels", () => {
  it("finds the bust at the widest point near the top, then the waist, then the hip", () => {
    // Widths down a piece 600 long: 200 at the top, 300 at 150 (bust), 220 at 330 (waist), 320 at 480 (hip), 300 at the bottom.
    const rows: [number, number][] = [[0, 200], [150, 300], [330, 220], [480, 320], [600, 300]];
    const left = rows.map(([y, w]) => P(-w / 2, y));
    const right = rows.map(([y, w]) => P(w / 2, y)).reverse();
    const levels = guessLevels([...left, ...right], P(0, 0), P(0, 1));
    expect(levels.bust).toBeGreaterThan(100);
    expect(levels.bust).toBeLessThan(200);
    expect(levels.waist).toBeGreaterThan(levels.bust);
    expect(levels.waist).toBeGreaterThan(280);
    expect(levels.waist).toBeLessThan(380);
    expect(levels.hip).toBeGreaterThan(levels.waist);
    expect(levels.hip).toBeGreaterThan(430);
  });
});

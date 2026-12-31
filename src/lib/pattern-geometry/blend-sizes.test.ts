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
import { bboxOf, signedArea, selfCrosses } from "./polygon";
import { cornersOnMore, startingCorners } from "./match-sizes";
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

/** The outline of a blended piece, or why not. */
const blendOutline = (
  outlines: readonly SizedOutline[],
  value: (p: Point2D) => number
) => {
  const piece = blendPiece(outlines, value);
  return "outline" in piece ? piece.outline : piece;
};

describe("blendPiece with clipped corners", () => {
  // Three sizes, the largest with its corners clipped and the others' square.
  const h = half(3);
  const clipped = [P(-h + 20, -h), P(h - 20, -h), P(h, -h + 20), P(h, h - 20), P(h - 20, h), P(-h + 20, h), P(-h, h - 20), P(-h, -h + 20)];
  const mixed: SizedOutline[] = [...sizes.filter((s) => s.size !== 3), { size: 3, loop: loopOf(clipped) }];

  it("gives back each size's own outline, clipped or square", () => {
    const large = blendOutline(mixed, () => 3);
    const small = blendOutline(mixed, () => 1);
    if (!Array.isArray(large) || !Array.isArray(small)) throw new Error("no match");
    for (const c of clipped) expect(large.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 1e-6)).toBe(true);
    for (const p of small) expect(onSquare(p, 1)).toBe(true);
  });

  it("goes from the larger size at the top to the smaller at the bottom without crossing itself", () => {
    const outline = blendOutline(mixed, (p) => levelValue([{ along: -100, size: 3 }, { along: 100, size: 1 }], p.y));
    if (!Array.isArray(outline)) throw new Error("no match");
    expect(selfCrosses(outline)).toBe(false);
    expect(Math.min(...outline.map((p) => p.y))).toBeCloseTo(-half(3));
    expect(Math.max(...outline.map((p) => p.y))).toBeCloseTo(half(1));
  });
});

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

  it("keeps a notch drawn in the outline whole, though it's at a different share of its stretch on each size", () => {
    // Out 10, along 8 and back, further along the top on each size.
    const drawnIn = sizes.map((o) => {
      const [y, x] = [-half(o.size), 40 * o.size - 80];
      const top = o.loop.points.filter((p) => p.y === y && (p.x < x || p.x > x + 8));
      const tab = [P(x, y), P(x, y - 10), P(x + 8, y - 10), P(x + 8, y)];
      return { ...o, loop: loopOf([...top.filter((p) => p.x < x), ...tab, ...top.filter((p) => p.x > x), ...o.loop.points.filter((p) => p.y !== y)]) };
    });
    const out = blendPiece(drawnIn, () => 1.5);
    if (!("outline" in out)) throw new Error("no blend");
    const above = out.outline.filter((p) => p.y < -half(1.5) - 1e-6);
    expect(Math.min(...above.map((p) => p.y))).toBeCloseTo(-half(1.5) - 10, 6);
    expect(Math.min(...above.map((p) => p.x))).toBeCloseTo(-20, 6);
    expect(Math.max(...above.map((p) => p.x))).toBeCloseTo(-12, 6);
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

describe("blendPiece with corners matched by hand", () => {
  /** The corners of each square, top left first, going round clockwise. */
  const corner = (size: number, i: number) => {
    const h = half(size);
    return [P(-h, -h), P(h, -h), P(h, h), P(-h, h)][i];
  };
  const byHand = (order: number[], on = [1, 2, 3]) => order.map((i) => Object.fromEntries(on.map((size) => [size, corner(size, i)])));
  const value = (p: Point2D) => levelValue([{ along: -100, size: 3 }, { along: 100, size: 1 }], p.y);

  it("is the same as when the app found them, whatever order they're given in", () => {
    expect(blendPiece(sizes, value, undefined, byHand([2, 0, 3, 1]))).toEqual(blendPiece(sizes, value));
  });

  it("goes the same way round a size drawn the other way", () => {
    const turned = sizes.map((s) => (s.size === 1 ? { ...s, loop: loopOf([...square(260 + 40)].reverse()) } : s));
    const piece = blendPiece(turned, () => 1, undefined, byHand([0, 1, 2, 3]));
    if (!("outline" in piece)) throw new Error("no match");
    for (const p of piece.outline) expect(onSquare(p, 1)).toBe(true);
  });

  it("matches sizes with a different number of corners, which can't be done by itself", () => {
    // The smallest is a triangle: its point goes with the top left corner.
    const triangle = loopOf([P(-150, -150), P(150, 150), P(-150, 150)]);
    const mixed: SizedOutline[] = [{ size: 1, loop: triangle }, ...sizes.filter((s) => s.size === 3)];
    expect(blendPiece(mixed, () => 1)).toHaveProperty("reason");
    const corners = [0, 2, 3].map((i) => ({ 1: triangle.points[[0, -1, 1, 2][i]], 3: corner(3, i) }));
    const piece = blendPiece(mixed, () => 3, undefined, corners);
    if (!("outline" in piece)) throw new Error("no match");
    for (const p of piece.outline) expect(onSquare(p, 3)).toBe(true);
  });

  it("takes a place near the line to the line", () => {
    const near = byHand([0, 1, 2, 3]).map((c, i) => (i === 0 ? { ...c, 2: P(corner(2, 0).x - 4, corner(2, 0).y - 4) } : c));
    expect(blendPiece(sizes, value, undefined, near)).toEqual(blendPiece(sizes, value));
  });

  it("says which corner is out of order, and on which size", () => {
    const crossed = byHand([0, 1, 2, 3]);
    crossed[1] = { ...crossed[1], 2: P(-half(2), 0) };
    expect(blendPiece(sizes, value, undefined, crossed)).toEqual({ reason: "corner-order", corner: 1, size: 2 });
  });

  it("takes a corner given twice as one", () => {
    expect(blendPiece(sizes, value, undefined, byHand([0, 1, 1, 2, 3]))).toEqual(blendPiece(sizes, value));
    expect(blendPiece(sizes, value, undefined, byHand([0, 0]))).toMatchObject({ reason: "no-corners" });
  });

  it("starts from the corners the app finds, on every size", () => {
    const corners = startingCorners(sizes);
    expect(corners).toHaveLength(4);
    expect(blendPiece(sizes, value, undefined, corners)).toEqual(blendPiece(sizes, value));
  });

  it("starts from the sizes that match, when one doesn't", () => {
    const triangle = loopOf([P(-150, -150), P(150, 150), P(-150, 150)]);
    const mixed = sizes.map((s) => (s.size === 3 ? { size: 3, loop: triangle } : s));
    const corners = startingCorners(mixed);
    expect(corners).toHaveLength(4);
    for (const c of corners) expect(Object.keys(c)).toEqual(["1", "2"]);
  });

  it("puts corners matched on two sizes on another that matches one of them", () => {
    const filled = cornersOnMore(byHand([0, 1, 2, 3], [1, 3]), sizes);
    filled.forEach((c, i) => {
      expect(c[2].x).toBeCloseTo(corner(2, i).x);
      expect(c[2].y).toBeCloseTo(corner(2, i).y);
    });
  });

  it("needs two corners that are on every size", () => {
    expect(blendPiece(sizes, value, undefined, byHand([0]))).toMatchObject({ reason: "no-corners" });
    expect(blendPiece(sizes, value, undefined, [...byHand([0]), ...byHand([1, 2], [1, 3])])).toMatchObject({ reason: "no-corners" });
    expect(blendPiece(sizes, value, undefined, byHand([0, 2]))).toHaveProperty("outline");
  });
});

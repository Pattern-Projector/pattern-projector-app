import { describe, it, expect } from "vitest";
import {
  cornersOf,
  DEFAULT_MATCH_OPTIONS,
  matchNotches,
  matchOutlines,
  notchesOn,
  pointOnB,
  type Mark,
  type OutlineMatch,
} from "./match-sizes";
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
/** A square with each side cut into steps of 20, so points lie along every stretch. */
const dense = (x: number, y: number, side: number): Point2D[] => {
  const pts: Point2D[] = [];
  const n = Math.round(side / 20);
  for (let i = 0; i < n; i++) pts.push(P(x + (side * i) / n, y));
  for (let i = 0; i < n; i++) pts.push(P(x + side, y + (side * i) / n));
  for (let i = 0; i < n; i++) pts.push(P(x + side - (side * i) / n, y + side));
  for (let i = 0; i < n; i++) pts.push(P(x, y + side - (side * i) / n));
  return pts;
};
const isMatch = (m: ReturnType<typeof matchOutlines>): m is OutlineMatch =>
  !("reason" in m);

describe("cornersOf", () => {
  it("finds the four corners of a square", () => {
    expect(cornersOf(dense(0, 0, 400))).toHaveLength(4);
  });

  it("doesn't count a small step in the line as a corner", () => {
    // A notch drawn as a step out of the top edge: out 10, along 8, back in 10.
    const edge = dense(0, 0, 400);
    const at = edge.findIndex((p) => p.x === 100 && p.y === 0);
    const outline = [
      ...edge.slice(0, at + 1),
      P(100, -10),
      P(108, -10),
      P(108, 0),
      ...edge.slice(at + 1),
    ];
    expect(
      cornersOf(outline, { ...DEFAULT_MATCH_OPTIONS, stepSide: 0 }).length
    ).toBeGreaterThan(4);
    expect(cornersOf(outline)).toHaveLength(4);
  });
});

describe("matchOutlines", () => {
  it("pairs the corners of two squares and the points between by share of length", () => {
    const m = matchOutlines(
      loopOf(dense(0, 0, 400)),
      loopOf(dense(-20, -20, 440))
    );
    expect(isMatch(m)).toBe(true);
    if (!isMatch(m)) return;
    // The first point of the small square (its top left) pairs with the large square's top left.
    const first = pointOnB(m, 0);
    expect(first.x).toBeCloseTo(-20);
    expect(first.y).toBeCloseTo(-20);
    // Half way along the small square's top is half way along the large one's.
    const half = pointOnB(m, 200);
    expect(half.x).toBeCloseTo(200);
    expect(half.y).toBeCloseTo(-20);
    // A quarter of the way down its right side.
    const down = pointOnB(m, 400 + 100);
    expect(down.x).toBeCloseTo(420);
    expect(down.y).toBeCloseTo(-20 + 110);
  });

  it("pairs points on a curve by their share of the length", () => {
    // A half-round piece: a straight bottom with corners at each end, and an arc over it.
    const piece = (r: number, cx: number, cy: number) => {
      const pts: Point2D[] = [];
      for (let k = 0; k <= 60; k++) {
        const a = Math.PI - (Math.PI * k) / 60;
        pts.push(P(cx + r * Math.cos(a), cy - r * Math.sin(a)));
      }
      return pts;
    };
    const small = piece(200, 0, 0);
    const big = piece(240, 0, 0);
    const m = matchOutlines(loopOf(small), loopOf(big));
    expect(isMatch(m)).toBe(true);
    if (!isMatch(m)) return;
    // The top of the arc, half way round it, pairs with the top of the other.
    const arc = Math.PI * 200;
    const top = pointOnB(m, arc / 2);
    expect(top.x).toBeCloseTo(0, 0);
    expect(top.y).toBeCloseTo(-240, 0);
  });

  it("leaves out a corner that's along the other outline, as in a jog in the line", () => {
    // A square, and the same with a notch-sized ledge in its right side.
    const ledge = [P(0, 0), P(400, 0), P(400, 150), P(380, 150), P(380, 400), P(0, 400)];
    const m = matchOutlines(loopOf(dense(0, 0, 400)), loopOf(ledge));
    expect(m).not.toHaveProperty("reason");
  });

  it("gives a reason, not a guess, when the corner counts differ", () => {
    const triangle = [P(0, 0), P(400, 0), P(0, 400)];
    const m = matchOutlines(
      loopOf(dense(0, 0, 400)),
      loopOf(
        triangle.flatMap((p, i) => [
          p,
          P(
            (p.x + triangle[(i + 1) % 3].x) / 2,
            (p.y + triangle[(i + 1) % 3].y) / 2
          ),
        ])
      )
    );
    expect(m).toEqual({ reason: "corner-count", counts: [4, 3] });
  });

  it("matches outlines wound opposite ways", () => {
    const m = matchOutlines(
      loopOf(dense(0, 0, 400)),
      loopOf(dense(-20, -20, 440).reverse())
    );
    expect(isMatch(m)).toBe(true);
    if (!isMatch(m)) return;
    const half = pointOnB(m, 200);
    expect(half.x).toBeCloseTo(200);
    expect(half.y).toBeCloseTo(-20);
  });

  it("says when an outline has no corners", () => {
    const round = Array.from({ length: 72 }, (_, k) =>
      P(200 * Math.cos((k * Math.PI) / 36), 200 * Math.sin((k * Math.PI) / 36))
    );
    expect(matchOutlines(loopOf(round), loopOf(round))).toEqual({
      reason: "no-corners",
    });
  });
});

describe("matchNotches", () => {
  const mark = (id: string, size: number, a: Point2D, b: Point2D): Mark => ({
    id,
    size,
    points: [a, b],
    box: bboxOf([a, b]),
  });

  it("pairs notches by order within each stretch", () => {
    const small = loopOf(dense(0, 0, 400));
    const big = loopOf(dense(-20, -20, 440));
    const m = matchOutlines(small, big);
    if (!isMatch(m)) throw new Error("no match");
    // Two notches on the top of each, and one on the left of each.
    const marks = [
      mark("s1", 0, P(100, 0), P(100, 10)),
      mark("s2", 0, P(300, 0), P(300, 10)),
      mark("s3", 0, P(0, 200), P(10, 200)),
      mark("b1", 1, P(110, -20), P(110, -10)),
      mark("b2", 1, P(330, -20), P(330, -10)),
      mark("b3", 1, P(-20, 220), P(-10, 220)),
    ];
    const na = notchesOn(small, 0, marks);
    const nb = notchesOn(big, 1, marks);
    expect(na).toHaveLength(3);
    expect(nb).toHaveLength(3);
    const pairs = matchNotches(m, na, nb);
    expect(pairs).not.toBeNull();
    expect(new Set(pairs).size).toBe(3);
    // The first notch of a on the top pairs with the first on the big top.
    const topA = na.findIndex((p) => p.x === 100);
    expect(nb[pairs![topA]].x).toBe(110);
  });

  it("gives null when a stretch has a different number on each", () => {
    const small = loopOf(dense(0, 0, 400));
    const big = loopOf(dense(-20, -20, 440));
    const m = matchOutlines(small, big);
    if (!isMatch(m)) throw new Error("no match");
    expect(matchNotches(m, [P(100, 0), P(300, 0)], [P(110, -20)])).toBeNull();
  });
});

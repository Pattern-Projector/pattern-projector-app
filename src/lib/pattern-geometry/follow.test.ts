import { describe, expect, it } from "vitest";
import { lineOf, pointOn } from "./along";
import { followLine, sameLine, shapeOf } from "./follow";
import { DEFAULT_MATCH_OPTIONS } from "./match-sizes";
import type { Point2D } from "./types";

const P = (...xy: [number, number][]) => xy.map(([x, y]) => ({ x, y }));
/** A front: straight centre, sloped shoulder and hem, so no two sides are the same. */
const FRONT = P([0, 0], [150, -60], [300, 180], [200, 500], [0, 480]);

/** Where the point on `was` at `p` (one of its points) is on `now`. */
function follow(was: Point2D[], now: Point2D[], p: number, closed = true) {
  const [a, b] = [lineOf(was, closed), lineOf(now, closed)];
  const found = followLine(shapeOf(a, DEFAULT_MATCH_OPTIONS), shapeOf(b, DEFAULT_MATCH_OPTIONS));
  return found && { ...found, at: pointOn(b, found.place(a.at[p])) };
}
const expectAt = (got: { at: Point2D } | null, want: Point2D) => {
  expect(got).not.toBeNull();
  expect(got!.at.x).toBeCloseTo(want.x, 0);
  expect(got!.at.y).toBeCloseTo(want.y, 0);
};

describe("finding a place on a line that's changed", () => {
  it("moves, turns and flips with it", () => {
    const turned = FRONT.map((p) => ({ x: 900 - p.y, y: p.x + 50 }));
    const flipped = FRONT.map((p) => ({ x: 700 - p.x, y: p.y }));
    FRONT.forEach((_, i) => {
      expectAt(follow(FRONT, turned, i), turned[i]);
      expectAt(follow(FRONT, flipped, i), flipped[i]);
    });
    expect(follow(FRONT, turned, 0)!.mirrored).toBe(false);
    expect(follow(FRONT, flipped, 0)!.mirrored).toBe(true);
    const inside = follow(FRONT, flipped, 0)!.moved!({ x: 40, y: 100 });
    expect(inside.x).toBeCloseTo(660, 1);
    expect(inside.y).toBeCloseTo(100, 1);
  });

  it("finds the same corners however the line's drawn: from another point, or the other way", () => {
    const again = [...FRONT.slice(3), ...FRONT.slice(0, 3)].reverse();
    FRONT.forEach((p, i) => expectAt(follow(FRONT, again, i), p));
  });

  it("follows the corners of a piece made longer", () => {
    const longer = FRONT.map((p) => (p.y > 300 ? { x: p.x, y: p.y + 96 } : p));
    FRONT.forEach((_, i) => expectAt(follow(FRONT, longer, i), longer[i]));
    expect(follow(FRONT, longer, 0)!.moved).toBeNull();
  });

  it("keeps to the corners there were when a dart adds more", () => {
    const dart = [...FRONT.slice(0, 4), ...P([120, 492], [100, 350], [80, 488]), FRONT[4]];
    FRONT.forEach((p, i) => expectAt(follow(FRONT, dart, i), p));
  });

  it("follows the ends of an open line", () => {
    const was = P([0, 0], [0, 200], [150, 200]);
    const now = P([10, 0], [10, 260], [160, 260]);
    was.forEach((_, i) => expectAt(follow(was, now, i, false), now[i]));
  });

  it("keeps a rectangle's sides as they were when it's moved", () => {
    const square = P([0, 0], [200, 0], [200, 200], [0, 200]);
    const moved = square.map((p) => ({ x: p.x + 300, y: p.y }));
    square.forEach((_, i) => expectAt(follow(square, moved, i), moved[i]));
  });

  it("says when it's another line altogether", () => {
    expect(follow(FRONT, P([0, 0], [900, 0], [900, 20], [0, 20]), 0)).toBeNull();
    const shape = shapeOf(lineOf(FRONT, true), DEFAULT_MATCH_OPTIONS);
    expect(sameLine(shape, shape)).toBe(true);
    expect(sameLine(shape, shapeOf(lineOf(FRONT.map((p) => ({ x: p.x + 5, y: p.y })), true), DEFAULT_MATCH_OPTIONS))).toBe(false);
  });
});

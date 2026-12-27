import { describe, it, expect } from "vitest";
import { bboxOf, polygonArea } from "./polygon";
import { placeAmongSizes } from "./size-place";
import type { SizedPiece } from "./size-outlines";
import type { Point2D, Polyline } from "./types";

/** A piece with its right side curved in further, the larger the size: a square with a notch cut out of it. */
const corners = (size: number): Point2D[] => {
  const [from, to] = [-10 * size, 400 + 10 * size];
  const cut = 300 - 20 * size;
  return [[from, from], [to, from], [to, 100], [cut, 100], [cut, 300], [to, 300], [to, to], [from, to]].map(([x, y]) => ({ x, y }));
};
/** A piece drawn in these sizes, by their places among the sizes. `drawn` are how big each is. */
const piece = (drawn: Record<number, number>): SizedPiece => ({
  outlines: Object.entries(drawn).map(([size, big]) => {
    const points = corners(big);
    return { size: Number(size), shared: false, loop: { points, strokeIds: [], styleKeys: [], bridgedGaps: [], area: polygonArea(points), bbox: bboxOf(points) } };
  }),
  missing: [],
});
const outline = (big: number): Polyline[] => [{ points: corners(big), closed: true }];

describe("where a missed size goes", () => {
  it("is between the outlines it runs between, where larger ones cut further in too", () => {
    const pieces = [piece({ 0: 1, 1: 2, 2: 4, 3: 5 })];
    expect(placeAmongSizes(outline(3), pieces, 4)).toBe(2);
    // Only the part that's cut in.
    expect(placeAmongSizes([{ points: [{ x: 240, y: 120 }, { x: 240, y: 280 }], closed: false }], pieces, 4)).toBe(2);
  });

  it("can be before the smallest or after the largest", () => {
    const pieces = [piece({ 0: 2, 1: 3, 2: 4 })];
    expect(placeAmongSizes(outline(1), pieces, 3)).toBe(0);
    expect(placeAmongSizes(outline(5), pieces, 3)).toBe(3);
  });

  it("is settled by a piece with more of the sizes", () => {
    const some = piece({ 0: 1, 3: 5 });
    const all = piece({ 0: 1, 1: 2, 2: 4, 3: 5 });
    expect(placeAmongSizes(outline(3), [some, all], 4)).toBe(2);
  });

  it("isn't guessed for lines beside no piece", () => {
    expect(placeAmongSizes([{ points: [{ x: 2000, y: 0 }, { x: 2000, y: 400 }], closed: false }], [piece({ 0: 1, 1: 2 })], 2)).toBeNull();
  });
});

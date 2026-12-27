import { describe, expect, it } from "vitest";
import { bboxOf, polygonArea } from "./polygon";
import { shortOutlines } from "./short-sizes";
import type { SizedPiece, SizeOutline } from "./size-outlines";

/** A size's outline, `height` tall. */
const outline = (size: number, height = 600 + 10 * size, left = 0): SizeOutline => {
  const [l, r] = [left - 5 * size, left + 300 + 5 * size];
  const points = [{ x: l, y: 0 }, { x: r, y: 0 }, { x: r, y: height }, { x: l, y: height }];
  return { size, shared: false, loop: { points, strokeIds: [], styleKeys: [], bridgedGaps: [], area: polygonArea(points), bbox: bboxOf(points) } };
};
const piece = (outlines: SizeOutline[]): SizedPiece => ({ outlines, missing: [0, 1, 2, 3, 4].filter((n) => !outlines.some((o) => o.size === n)) });
const found = (pieces: SizedPiece[]) => shortOutlines(pieces).map((s) => [s.outline.size, pieces.indexOf(s.piece), s.stray.length]);

describe("finding sizes that are cut short", () => {
  it("finds one much smaller than the sizes next to it, and only where it leaves them", () => {
    const pieces = [piece([outline(4), outline(3), outline(2, 420), outline(1), outline(0)])];
    expect(found(pieces)).toEqual([[2, 0, 1]]);
    expect(Math.min(...shortOutlines(pieces)[0].stray[0].map((p) => p.y))).toBeGreaterThan(400);
  });

  it("finds two next to each other", () => {
    expect(found([piece([outline(4), outline(3, 420), outline(2, 420), outline(1), outline(0)])]).map(([size]) => size)).toEqual([3, 2]);
  });

  it("finds ones so short they were taken for a piece of their own", () => {
    const pieces = [piece([outline(4), outline(1), outline(0)]), piece([outline(3, 300), outline(2, 300)])];
    expect(found(pieces)).toEqual([[3, 0, 1], [2, 0, 1]]);
  });

  it("leaves sizes that only grow a lot, a piece drawn inside another, and one beside it", () => {
    expect(found([piece([outline(2, 900), outline(1, 750), outline(0, 600)])])).toEqual([]);
    expect(found([piece([outline(2), outline(1), outline(0)]), piece([outline(2, 300), outline(1, 290)])])).toEqual([]);
    expect(found([piece([outline(4), outline(1), outline(0)]), piece([outline(3, 300, 900), outline(2, 300, 900)])])).toEqual([]);
  });
});

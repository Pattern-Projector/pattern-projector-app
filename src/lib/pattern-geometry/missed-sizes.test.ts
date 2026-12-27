import { describe, it, expect } from "vitest";
import { missedBetween } from "./missed-sizes";
import { bboxOf, polygonArea } from "./polygon";
import type { SizeOutline } from "./size-outlines";
import type { Point2D, Stroke } from "./types";

/** A square's corners, centred on (400, 400). */
const corners = (side: number): Point2D[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({ x: 400 + (x * side) / 2, y: 400 + (y * side) / 2 }));
const outline = (size: number, side: number): SizeOutline => {
  const points = corners(side);
  return { size, shared: false, loop: { points, strokeIds: [`o${size}`], styleKeys: [], bridgedGaps: [], area: polygonArea(points), bbox: bboxOf(points) } };
};
const line = (id: string, styleKey: string, points: Point2D[], closed = false): Stroke => ({ id, styleKey, polylines: [{ points, closed }] });

describe("lines of sizes that were missed", () => {
  const two = [outline(0, 320), outline(1, 400)];
  const missed = (...strokes: Stroke[]) => missedBetween(two, strokes, ["a", "b", "c"]);

  it("are the ones between two outlines, even when they don't close", () => {
    expect(missed(line("open", "x", corners(360)))).toEqual(["open"]);
  });

  it("can be in several bits", () => {
    const [p, q, r, s] = corners(360);
    expect(missed(line("1", "x", [p, q]), line("2", "x", [r, s])).sort()).toEqual(["1", "2"]);
  });

  it("can be of several sizes, each along a little of the way", () => {
    const [p, q, r] = corners(360);
    expect(missed(line("1", "x", [p, q]))).toEqual([]);
    expect(missed(line("1", "x", [p, q]), line("2", "y", [q, r])).sort()).toEqual(["1", "2"]);
  });

  it("aren't one side of another size, from a piece drawn over this one", () => {
    const [p, q, r] = corners(360);
    expect(missed(line("side", "c", [p, q]), line("side 2", "x", [q, { x: q.x, y: (q.y + r.y) / 2 }]))).toEqual([]);
  });

  it("aren't lines inside the smaller or outside the larger", () => {
    expect(missed(line("stitching", "x", corners(300), true), line("allowance", "y", corners(430), true))).toEqual([]);
  });

  it("aren't the outlines' own lines, or a size due between them", () => {
    expect(missed(line("o0", "a", corners(320), true), line("again", "z", corners(400), true))).toEqual([]);
    const ends = [outline(0, 320), outline(2, 400)];
    expect(missedBetween(ends, [line("due", "b", corners(360))], ["a", "b", "c"])).toEqual([]);
  });

  it("can be in the style of a size found elsewhere", () => {
    expect(missed(line("shared", "c", corners(360)))).toEqual(["shared"]);
  });

  it("aren't a page's lines that only cross, or notches", () => {
    const across = Array.from({ length: 40 }, (_, i) => line(`page${i}`, "page", [{ x: 0, y: 220 + 9 * i }, { x: 800, y: 220 + 9 * i }]));
    const notches = [300, 400, 500].map((x, i) => line(`notch${i}`, "notch", [{ x, y: 205 }, { x, y: 235 }]));
    expect(missed(...across, ...notches)).toEqual([]);
  });

  it("aren't a marking that's drawn beside every size", () => {
    const sizes = [320, 360, 400, 440].map((side, i) => outline(i, side));
    const marks = (n: number) => [340, 380, 420].slice(0, n).map((side) => line(`mark${side}`, "mark", corners(side)));
    const keys = ["a", "b", "c", "d"];
    expect(missedBetween(sizes, marks(3), keys)).toEqual([]);
    expect(missedBetween(sizes, marks(1), keys)).toEqual(["mark340"]);
    // Only the first sizes' step is used, but the rest still tell it's a marking.
    expect(missedBetween(sizes, marks(3), keys, keys, 2)).toEqual([]);
    expect(missedBetween(sizes, [line("far", "x", corners(420))], keys, keys, 2)).toEqual([]);
  });
});

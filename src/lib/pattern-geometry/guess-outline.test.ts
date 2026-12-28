import { describe, expect, it } from "vitest";
import { DEFAULT_GUESS_OPTIONS, guessOutline } from "./guess-outline";
import { distanceToLines } from "./near-lines";
import { polygonArea, bboxOf, samplePolyline } from "./polygon";
import type { SizeOutline } from "./size-outlines";
import type { Point2D, Stroke } from "./types";

const KEYS = ["s0", "s1", "s2", "s3", "s4"];
/** A piece like a skirt panel: wider and longer by a step a size, with a slanted side. */
const corners = (size: number): Point2D[] => [{ x: 0, y: 0 }, { x: 300 + 12 * size, y: 0 }, { x: 360 + 18 * size, y: 600 + 10 * size }, { x: 0, y: 600 + 10 * size }];
const side = (size: number, i: number) => [corners(size)[i], corners(size)[(i + 1) % 4]];
const line = (id: string, styleKey: string, points: Point2D[]): Stroke => ({ id, styleKey, polylines: [{ points, closed: false }] });
const closed = (size: number): SizeOutline => {
  const points = corners(size);
  return { size, shared: false, loop: { points, strokeIds: [`whole ${size}`], styleKeys: [], bridgedGaps: [], area: polygonArea(points), bbox: bboxOf(points) } };
};
/** The furthest the guess is from where the size really runs. */
const off = (points: Point2D[], size: number) => {
  const from = distanceToLines([[...corners(size), corners(size)[0]]], 200);
  return Math.max(...samplePolyline([...points, points[0]], 300).map(from));
};
const guess = (sizes: number[], size: number, strokes: Stroke[]) => guessOutline(sizes.map(closed), size, strokes, KEYS);

describe("guessing the outline of a size that didn't close", () => {
  const threeSides = (size: number) => [0, 1, 3].map((i) => line(`side ${i}`, KEYS[size], side(size, i)));

  it.each([["the sizes either side", [1, 3], 2], ["two smaller ones", [0, 1], 2], ["two bigger ones", [3, 4], 2]])("goes by %s, and follows its own lines", (_, from, size) => {
    const found = guess(from as number[], size as number, threeSides(size as number))!;
    expect(found.enough).toBe(true);
    expect(off(found.loop.points, size as number)).toBeLessThan(1);
    expect(found.loop.strokeIds.sort()).toEqual(["side 0", "side 1", "side 3"]);
    const guessed = found.loop.runs!.filter((r) => r.guessed);
    expect(guessed).toHaveLength(1);
    // Only the hem.
    expect(Math.min(...guessed[0].points.map((p) => p.y))).toBeGreaterThan(610);
  });

  it("goes just where its own lines do when they're a little off from what the sizes say, and meets them where they end", () => {
    const moved = (p: Point2D) => ({ x: p.x + 3, y: p.y });
    const strokes = [0, 1, 3].map((i) => line(`side ${i}`, KEYS[2], side(2, i).map(moved)));
    const runs = guess([1, 3], 2, strokes)!.loop.runs!;
    const hem = runs.find((r) => r.guessed)!.points;
    const ends = [hem[0], hem[hem.length - 1]].map((p) => p.x).sort((a, b) => a - b);
    expect(ends[0]).toBeCloseTo(3, 1);
    expect(ends[1]).toBeCloseTo(399, 1);
  });

  it("takes a line every size shares only where the others' outlines use it", () => {
    const fold = line("fold", "all", side(2, 3));
    const inside = line("inside", "all", side(2, 1).map((p) => ({ x: p.x - 3, y: p.y })));
    const from = [1, 3].map((size) => ({ ...closed(size), loop: { ...closed(size).loop, strokeIds: ["fold"] } }));
    const found = guessOutline(from, 2, [line("a", KEYS[2], side(2, 0)), line("b", KEYS[2], side(2, 2)), fold, inside], KEYS, { ...DEFAULT_GUESS_OPTIONS, leastOwn: 0.3 })!;
    expect(found.drawn).toBeGreaterThan(found.own + 0.25);
    expect(found.loop.strokeIds.sort()).toEqual(["a", "b", "fold"]);
  });

  it("doesn't guess from one size, from sizes that don't match, or with too little of its own to follow", () => {
    expect(guess([1], 2, threeSides(2))).toBeNull();
    const triangle = { ...closed(3), loop: { ...closed(3).loop, points: corners(3).slice(0, 3) } };
    expect(guessOutline([closed(1), triangle], 2, threeSides(2), KEYS)).toBeNull();
    expect(guess([1, 3], 2, [line("one", KEYS[2], side(2, 0))])!.enough).toBe(false);
    // Another size's lines aren't its own.
    expect(guess([1, 3], 2, threeSides(2).map((s) => ({ ...s, styleKey: KEYS[1] })))!.own).toBe(0);
  });
});

import { describe, it, expect } from "vitest";
import { findCutOptions } from "./cut-options";
import { cutsOnSizes, type SizeToCut } from "./cut-sizes";
import type { Loop } from "./loops";
import { bboxOf, polygonArea } from "./polygon";
import type { Point2D, Stroke } from "./types";

const IN = 72;
/** A piece `w` inches wide and `h` long, with a line across at each of `across` (inches down, or a list of places). */
function sized(w: number, h: number, across: (number | number[][])[], { reversed = false, id = "" } = {}): SizeToCut {
  const pt = ([x, y]: number[]): Point2D => ({ x: x * IN, y: y * IN });
  const points = [[0, 0], [w, 0], [w, h], [0, h]].map(pt);
  if (reversed) points.reverse();
  const strokes: Stroke[] = across.map((y, i) => ({ id: `${id}${i}`, styleKey: "cut", polylines: [{ points: (typeof y === "number" ? [[0, y], [w, y]] : y).map(pt), closed: false }] }));
  const loop: Loop = { points, strokeIds: ["outline"], styleKeys: ["cut"], bridgedGaps: [], area: polygonArea(points), bbox: bboxOf(points) };
  return { loop, options: findCutOptions(strokes, points, ["cut"], { unitsPerInch: IN }) };
}
const heights = (cuts: ReturnType<typeof cutsOnSizes>) => cuts.map((row) => row.map((c) => c && Math.round((c.points[0].y / IN) * 10) / 10)).sort((a, b) => Number(a.find((y) => y !== null)) - Number(b.find((y) => y !== null)));

describe("the same line to cut on, on every size", () => {
  it("pairs up lines by where they are on each size", () => {
    const cuts = cutsOnSizes([sized(11, 42, [2, 21, 32], { id: "a" }), sized(10.5, 41, [32 * (41 / 42), 2, 20.5], { id: "b" }), sized(10, 40, [20, 2, 30.5], { id: "c" })], IN);
    expect(heights(cuts)).toEqual([[2, 2, 2], [21, 20.5, 20], [32, 31.2, 30.5]]);
  });

  it("leaves a size out rather than take another line for it", () => {
    const cuts = cutsOnSizes([sized(11, 42, [20, 30], { id: "a" }), sized(10, 40, [28.5], { id: "b" })], IN);
    expect(heights(cuts)).toEqual([[20, null], [30, 28.5]]);
  });

  it("tells apart two lines with the same ends by how they bend", () => {
    const bend = (w: number, y: number, by: number) => [[0, y], [w / 2, y + by], [w, y]];
    const cuts = cutsOnSizes([sized(11, 42, [bend(11, 30, 1), bend(11, 30, 4)], { id: "a" }), sized(10, 40, [bend(10, 28.6, 4), bend(10, 28.6, 1)], { id: "b" })], IN);
    const deepest = cuts.map((row) => row.map((c) => Math.round((Math.max(...c!.points.map((p) => p.y)) / IN) * 10) / 10));
    expect(deepest.sort((a, b) => a[0] - b[0])).toEqual([[31, 29.6], [34, 32.6]]);
  });

  it("cuts off the same part on every size, however their outlines go round", () => {
    const cuts = cutsOnSizes([sized(11, 42, [21.5], { id: "a" }), sized(10.5, 41, [20.2], { reversed: true, id: "b" }), sized(10, 40, [19.6], { id: "c" })], IN);
    expect(cuts).toHaveLength(1);
    // The smaller part is below the line on one size, and above it on the others.
    const isBelow = cuts[0].map((c, i) => Math.abs(c!.share - (1 - [21.5 / 42, 20.2 / 41, 19.6 / 40][i])) < 0.01);
    expect(new Set(isBelow).size).toBe(1);
  });

  it("takes a line drawn once for all the sizes as the same one, however different they are", () => {
    const cuts = cutsOnSizes([sized(11, 60, [20]), sized(10, 40, [20])], IN);
    expect(heights(cuts)).toEqual([[20, 20]]);
  });
});

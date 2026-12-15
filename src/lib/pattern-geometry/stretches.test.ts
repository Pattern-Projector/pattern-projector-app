import { describe, it, expect } from "vitest";
import { stretchesOf } from "./stretches";

const square = [
  { x: 0, y: 0 },
  { x: 96, y: 0 },
  { x: 96, y: 96 },
  { x: 0, y: 96 },
];

describe("the lines between a path's corners", () => {
  it("gives each side of a square, with its middle", () => {
    const s = stretchesOf(square, true);
    expect(s.map((x) => Math.round(x.length))).toEqual([96, 96, 96, 96]);
    expect(s.map((x) => [Math.round(x.middle.x), Math.round(x.middle.y)])).toEqual([[48, 0], [96, 48], [48, 96], [0, 48]]);
  });

  it("goes round a curve without a corner in it, by its arc length", () => {
    // The top is a half circle of radius 48, drawn with many points.
    const arc = Array.from({ length: 41 }, (_, i) => {
      const a = Math.PI - (i / 40) * Math.PI;
      return { x: 48 + 48 * Math.cos(a), y: -48 * Math.sin(a) };
    });
    const shape = [...arc, { x: 96, y: 96 }, { x: 0, y: 96 }];
    // Only the bottom corners turn: the arc runs smoothly into the sides.
    const s = stretchesOf(shape, true);
    expect(s).toHaveLength(2);
    expect(Math.max(...s.map((x) => x.length))).toBeCloseTo(96 + Math.PI * 48 + 96, 0);
  });

  it("starts and stops an open line at its ends", () => {
    const l = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    const s = stretchesOf(l, false);
    expect(s.map((x) => Math.round(x.length))).toEqual([100, 100]);
  });

  it("gives a circle's whole way round as one line", () => {
    const c = Array.from({ length: 60 }, (_, i) => ({ x: 48 * Math.cos((i / 60) * 2 * Math.PI), y: 48 * Math.sin((i / 60) * 2 * Math.PI) }));
    const s = stretchesOf(c, true);
    expect(s).toHaveLength(1);
    expect(s[0].length).toBeCloseTo(2 * Math.PI * 48, -1);
  });
});

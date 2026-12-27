import { describe, it, expect } from "vitest";
import { drawAsFilled } from "@/views/edit/engine/filled-dashes.testing";
import { dashOf, filledRows, type FilledShape } from "./filled-dashes";
import { polylineLength } from "./polygon";
import type { Point2D } from "./types";

const P = (...xy: number[]): Point2D[] => Array.from({ length: xy.length / 2 }, (_, i) => ({ x: xy[2 * i], y: xy[2 * i + 1] }));
let last = 0;
const shapes = (points: Point2D[], dashes: number[], width = 1.5, paint = "black"): FilledShape[] => drawAsFilled(points, dashes, width, false).map((p) => ({ id: String(++last), paint, points: p }));
const rounded = (row: { dashes: number[] }) => row.dashes.map((n) => Math.round(n * 10) / 10);

describe("lines whose dashes are filled shapes", () => {
  it("reads a strip as a dash, a square as a dot, and a triangle or a letter as neither", () => {
    expect(dashOf({ id: "", paint: "", points: P(0, 0, 10, 0, 10, 2, 0, 2) })).toMatchObject({ width: 2, length: 10, middle: P(10, 1, 0, 1) });
    expect(dashOf({ id: "", paint: "", points: P(0, 0, 2, 0, 2, 2, 0, 2) })!.middle).toEqual(P(1, 1));
    expect(dashOf({ id: "", paint: "", points: P(0, 0, 10, 0, 5, 9) })).toBeNull();
    expect(dashOf({ id: "", paint: "", points: P(0, 0, 10, 0, 10, 2, 6, 2, 6, 12, 4, 12, 4, 2, 0, 2) })).toBeNull();
  });

  it("makes one line of a row, with its dashes and gaps", () => {
    const [row, ...others] = filledRows(shapes(P(0, 0, 400, 0), [12, 6]));
    expect(others).toEqual([]);
    expect(row.width).toBeCloseTo(1.5, 1);
    expect(rounded(row)).toEqual([12, 6]);
    expect(polylineLength(row.points)).toBeGreaterThan(390);
    expect(row.ids).toHaveLength(23);
  });

  it("finds dash and dot, whichever way the line was drawn", () => {
    const there = filledRows(shapes(P(0, 0, 600, 0), [20, 6, 1.5, 4]));
    const back = filledRows(shapes(P(600, 0, 0, 0), [20, 6, 1.5, 4]));
    expect(there).toHaveLength(1);
    expect(rounded(there[0])).toEqual([20, 6, 1.5, 4]);
    expect(back[0].dashes.map((n) => Math.round(n))).toEqual(there[0].dashes.map((n) => Math.round(n)));
  });

  it("goes round corners and curves", () => {
    const curve = Array.from({ length: 60 }, (_, i) => ({ x: 300 + 100 * Math.sin((i * Math.PI) / 118), y: 200 - 100 * Math.cos((i * Math.PI) / 118) }));
    for (const gapAt of [0, 3, 7, 10, 14]) {
      const line = [{ x: gapAt, y: 400 }, { x: gapAt, y: 100 }, ...curve, { x: 400, y: 400 }];
      const rows = filledRows(shapes(line, [12, 6]));
      expect(rows).toHaveLength(1);
      expect(Math.abs(polylineLength(rows[0].points) - polylineLength(line))).toBeLessThan(20);
    }
  });

  it("goes by where dashes are when they aren't drawn in order", () => {
    const mixed = shapes(P(0, 0, 400, 0), [12, 6]);
    const [row, ...others] = filledRows(mixed.map((_, i) => mixed[(i * 7) % mixed.length]));
    expect(others).toEqual([]);
    expect(row.ids).toHaveLength(mixed.length);
  });

  it("keeps lines that run over each other apart", () => {
    const rows = filledRows([...shapes(P(0, 0, 400, 0, 400, 300), [12, 6]), ...shapes(P(0, 0, 400, 0, 500, 300), [24, 4]), ...shapes(P(0, 0, 400, 0, 600, 300), [3, 3])]);
    expect(rows.map(rounded)).toEqual([[12, 6], [24, 4], [3, 3]]);
  });

  it("leaves no shapes over from a line drawn twice", () => {
    const once = shapes(P(0, 0, 60, 0), [12, 6]);
    const rows = filledRows([...once, ...once.map((s) => ({ ...s, id: `${s.id} again` }))]);
    expect(rows.flatMap((r) => r.ids)).toHaveLength(2 * once.length);
  });

  it("makes no line of notches in a row, a few marks, or shapes any distance apart", () => {
    const notches = Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, paint: "black", points: P(20 * i, 0, 20 * i + 8, 0, 20 * i + 4, 7) }));
    const uneven = [0, 13, 45, 52, 90, 131, 139, 180, 197].map((x, i) => ({ id: `u${i}`, paint: "black", points: P(x, 100, x + 4 + (i % 4), 100, x + 4 + (i % 4), 102, x, 102) }));
    expect(filledRows([...notches, ...uneven, ...shapes(P(0, 300, 26, 300), [10, 6])])).toEqual([]);
  });
});
